/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  initWiki,
  importMarkdownFolder,
  getWikiDoc
} = require('../src/wikiStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function writeText(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text, 'utf8');
}

function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-import');
  const sourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-folder-'));
  const baseName = path.basename(sourceRoot);
  const baseWikiPath = `wiki/${baseName}`;
  initWiki(dataRoot);

  writeText(path.join(sourceRoot, 'intro.md'), [
    '---',
    'title: Intro Page',
    'summary: Imported intro summary',
    'tags: [intro, import]',
    'category: manuals',
    '---',
    '# Intro',
    '',
    'Imported intro body.'
  ].join('\n'));
  writeText(path.join(sourceRoot, 'nested', 'api.md'), [
    '# API Guide',
    '',
    'See [Intro](../intro.md) before using the API.'
  ].join('\n'));
  writeText(path.join(sourceRoot, 'large.md'), `${'# Large\n\n'}${'x'.repeat(256)}`);
  writeText(path.join(sourceRoot, 'nested', 'ignore.txt'), 'not markdown');

  const first = importMarkdownFolder(dataRoot, {
    folderPath: sourceRoot,
    targetMode: 'folder_name',
    conflictPolicy: 'skip'
  }, { maxWikiPageChars: 32 });
  assert(first.ok, 'folder import should succeed');
  assert(first.baseWikiPath === baseWikiPath, 'folder_name target path should use selected folder name');
  assert(first.stats.scanned === 3, 'should scan md files recursively');
  assert(first.stats.imported === 3, 'should import all markdown files');
  assert(first.stats.skipped === 0, 'initial import should not skip files');

  const intro = getWikiDoc(dataRoot, `${baseWikiPath}/intro.md`);
  assert(intro.title === 'Intro Page', 'frontmatter title should be imported');
  assert(intro.summary === 'Imported intro summary', 'frontmatter summary should be imported');
  assert(intro.category === 'manuals', 'frontmatter category should be imported');
  assert(intro.tags.includes('intro') && intro.tags.includes('import'), 'frontmatter tags should be imported');
  assert(!intro.body_markdown.includes('title: Intro Page'), 'frontmatter should be stripped from body');

  const api = getWikiDoc(dataRoot, `${baseWikiPath}/nested/api.md`);
  assert(api.body_markdown.includes(`[[${baseWikiPath}/intro.md|Intro]]`), 'relative markdown links should become wiki links');

  const large = getWikiDoc(dataRoot, `${baseWikiPath}/large.md`);
  assert(large.body_markdown.length > 100, 'import should not apply wiki page size split limits');

  writeText(path.join(sourceRoot, 'intro.md'), [
    '---',
    'title: Updated Intro',
    'tags:',
    '  - updated',
    '---',
    '# Updated Intro',
    '',
    'Updated body.'
  ].join('\n'));

  const overwrite = importMarkdownFolder(dataRoot, {
    folderPath: sourceRoot,
    targetMode: 'folder_name',
    conflictPolicy: 'overwrite'
  });
  assert(overwrite.stats.updated === 3, 'overwrite should update existing wiki docs');
  const updated = getWikiDoc(dataRoot, `${baseWikiPath}/intro.md`);
  assert(updated.title === 'Updated Intro', 'overwrite should refresh title');
  assert(updated.tags.includes('updated'), 'overwrite should parse block-list tags');

  const skip = importMarkdownFolder(dataRoot, {
    folderPath: sourceRoot,
    targetMode: 'folder_name',
    conflictPolicy: 'skip'
  });
  assert(skip.stats.imported === 0, 'skip policy should leave existing docs untouched');
  assert(skip.stats.skipped === 3, 'skip policy should report skipped existing docs');

  const custom = importMarkdownFolder(dataRoot, {
    folderPath: sourceRoot,
    targetMode: 'custom',
    targetPath: 'wiki/custom-import',
    conflictPolicy: 'rename'
  });
  assert(custom.baseWikiPath === 'wiki/custom-import', 'custom target path should be honored');
  const renamed = importMarkdownFolder(dataRoot, {
    folderPath: sourceRoot,
    targetMode: 'custom',
    targetPath: 'wiki/custom-import',
    conflictPolicy: 'rename'
  });
  assert(renamed.stats.renamed === 3, 'rename policy should allocate alternate paths on conflict');
  assert(getWikiDoc(dataRoot, 'wiki/custom-import/intro-2.md'), 'renamed import should create suffixed path');

  console.log(JSON.stringify({ ok: true, imported: first.stats.imported, renamed: renamed.stats.renamed }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
