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

function assertThrows(fn, code, message) {
  try {
    fn();
  } catch (err) {
    const errCode = String(err?.code || '');
    const errMessage = String(err?.message || '');
    assert(errCode === code || errMessage.includes(code), `${message}: expected ${code}, got ${errCode || errMessage}`);
    return err;
  }
  throw new Error(`${message}: expected ${code}`);
}

function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-import');
  const sourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-folder-'));
  const baseName = path.basename(sourceRoot);
  const baseWikiPath = `wiki/${baseName}`;
  initWiki(dataRoot);

  const missingRoot = path.join(sourceRoot, 'missing-folder');
  assertThrows(() => importMarkdownFolder(dataRoot, {
    folderPath: missingRoot,
    targetMode: 'folder_name',
    conflictPolicy: 'skip'
  }), 'markdown_import_folder_not_found', 'missing folder should fail clearly');

  const emptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-empty-folder-'));
  assertThrows(() => importMarkdownFolder(dataRoot, {
    folderPath: emptyRoot,
    targetMode: 'folder_name',
    conflictPolicy: 'skip'
  }), 'markdown_import_no_markdown_files', 'folder without markdown files should fail clearly');

  const filePath = path.join(emptyRoot, 'not-a-folder.md');
  writeText(filePath, '# Not a folder');
  assertThrows(() => importMarkdownFolder(dataRoot, {
    folderPath: filePath,
    targetMode: 'folder_name',
    conflictPolicy: 'skip'
  }), 'markdown_import_not_directory', 'file path should not be accepted as a folder');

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
  });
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
  assert(intro.tags.includes(baseName), 'imported docs should include the selected folder name tag');
  assert(!intro.body_markdown.includes('title: Intro Page'), 'frontmatter should be stripped from body');

  const api = getWikiDoc(dataRoot, `${baseWikiPath}/nested/api.md`);
  assert(api.title === 'API Guide', 'first-line markdown H1 should become the imported title');
  assert(api.tags.includes(baseName), 'docs without frontmatter tags should still include the selected folder name tag');
  assert(api.body_markdown.includes(`[[${baseWikiPath}/intro.md|Intro]]`), 'relative markdown links should become wiki links');

  const large = getWikiDoc(dataRoot, `${baseWikiPath}/large.md`);
  assert(large.body_markdown.length > 100, 'default import limit should accept the large fixture');

  const cappedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-capped-folder-'));
  const cappedPath = `wiki/${path.basename(cappedRoot)}/too-large.md`;
  writeText(path.join(cappedRoot, 'too-large.md'), `${'# Too Large\n\n'}${'x'.repeat(256)}`);
  assertThrows(() => importMarkdownFolder(dataRoot, {
    folderPath: cappedRoot,
    targetMode: 'folder_name',
    conflictPolicy: 'skip'
  }, { maxWikiPageChars: 32 }), 'markdown_import_doc_too_large', 'import should enforce wiki page size limits');
  assert(!getWikiDoc(dataRoot, cappedPath), 'oversized import should roll back without creating the doc');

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
  const customIntro = getWikiDoc(dataRoot, 'wiki/custom-import/intro.md');
  assert(customIntro.tags.includes(baseName), 'custom imports should keep the selected folder name tag');
  assert(customIntro.tags.includes('custom-import'), 'custom imports should include the target folder name tag');
  const renamed = importMarkdownFolder(dataRoot, {
    folderPath: sourceRoot,
    targetMode: 'custom',
    targetPath: 'wiki/custom-import',
    conflictPolicy: 'rename'
  });
  assert(renamed.stats.renamed === 3, 'rename policy should allocate alternate paths on conflict');
  assert(getWikiDoc(dataRoot, 'wiki/custom-import/intro-2.md'), 'renamed import should create suffixed path');

  const bomRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-bom-folder-'));
  const bomBaseWikiPath = `wiki/${path.basename(bomRoot)}`;
  writeText(path.join(bomRoot, 'bom-title.md'), [
    '\uFEFF# BOM First Line Title',
    '',
    'Files saved with a UTF-8 BOM should still use the first markdown H1 as the Wiki title.'
  ].join('\n'));
  writeText(path.join(bomRoot, 'later-heading.md'), [
    'Intro before heading.',
    '',
    '# Later Heading',
    '',
    'The first real markdown H1 should become the imported title even when it is not the first line.'
  ].join('\n'));
  writeText(path.join(bomRoot, 'fenced-heading.md'), [
    '```md',
    '# Fenced Heading Is Not Title',
    '```',
    '',
    '# Real Heading After Fence',
    '',
    'Headings inside fenced code blocks should not become imported titles.'
  ].join('\n'));
  const bomImport = importMarkdownFolder(dataRoot, {
    folderPath: bomRoot,
    targetMode: 'folder_name',
    conflictPolicy: 'skip'
  });
  assert(bomImport.stats.imported === 3, 'BOM title fixture should import markdown files');
  const bomDoc = getWikiDoc(dataRoot, `${bomBaseWikiPath}/bom-title.md`);
  assert(bomDoc.title === 'BOM First Line Title', 'UTF-8 BOM before first-line markdown H1 should not hide the imported title');
  const laterHeadingDoc = getWikiDoc(dataRoot, `${bomBaseWikiPath}/later-heading.md`);
  assert(laterHeadingDoc.title === 'Later Heading', 'markdown import should use the first real H1 as the implicit title');
  const fencedHeadingDoc = getWikiDoc(dataRoot, `${bomBaseWikiPath}/fenced-heading.md`);
  assert(fencedHeadingDoc.title === 'Real Heading After Fence', 'markdown import should ignore fenced H1 text when choosing the title');

  const statusRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-status-folder-'));
  for (let index = 0; index < 120; index += 1) {
    writeText(path.join(statusRoot, `page-${String(index).padStart(3, '0')}.md`), `# Status Page ${index}\n\nBody ${index}`);
  }
  const statusRows = [];
  const statusImport = importMarkdownFolder(dataRoot, {
    folderPath: statusRoot,
    targetMode: 'folder_name',
    conflictPolicy: 'skip',
    onStatus: (row) => statusRows.push(row)
  });
  const importingStatusRows = statusRows.filter((row) => row.phase === 'importing');
  assert(statusImport.stats.imported === 120, 'status throttle fixture should import all markdown files');
  assert(importingStatusRows.length < 30, `markdown import should throttle per-file status updates, got ${importingStatusRows.length}`);
  assert(importingStatusRows.some((row) => Number(row.progress?.current || 0) === 120), 'throttled import status should still emit final progress');

  console.log(JSON.stringify({ ok: true, imported: first.stats.imported, renamed: renamed.stats.renamed }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
