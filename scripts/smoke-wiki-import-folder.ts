/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  initWiki,
  importMarkdownFolder,
  getWikiDoc,
  listWikiDocs,
  listWikiTreeChildren,
  createWikiFolder,
  createWikiDoc
} = require('../src/wikiStore');
const { getAppDb, closeAppDb } = require('../src/sqliteDb');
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

function verifyBulkImportQueue() {
  const taskRoot = tempDataRoot('wiki-import-queue');
  const dataRoot = path.join(taskRoot, 'data');
  const sourceRoot = path.join(taskRoot, 'source');
  const config = { searchSyncMode: 'manual', semanticSearchEnabled: false, embeddingProvider: 'disabled' };
  const count = 128;
  const fileName = (index) => `page-${String(index).padStart(3, '0')}.md`;
  const input = { folderPath: sourceRoot, targetMode: 'custom', targetPath: 'wiki/bulk', conflictPolicy: 'overwrite' };
  const db = getAppDb(dataRoot, config);
  const originalPrepare = db.prepare;
  const preparedSql = [];
  db.prepare = function(sql) {
    preparedSql.push(sql);
    return originalPrepare.call(this, sql);
  };
  try {
    initWiki(dataRoot, config);
    // A pre-existing broken link must be refreshed when its target is imported.
    const referrer = createWikiDoc(dataRoot, {
      path: 'wiki/referrer.md', title: 'Referrer',
      bodyMarkdown: `# Referrer\n\n[[wiki/bulk/${fileName(0)}]]`
    }, config);
    db.prepare('DELETE FROM search_index_sync_queue').run();
    for (let index = 0; index < count; index += 1) {
      writeText(path.join(sourceRoot, fileName(index)),
        `# Page ${index}\n\n${'Bulk import body. '.repeat(200)}\n\n[Next](${fileName((index + 1) % count)})`);
    }
    const preparedBefore = preparedSql.length;
    const result = importMarkdownFolder(dataRoot, input, config);
    assert(result.stats.created === count, 'bulk queue fixture should import every document');
    const prepareCount = preparedSql.length - preparedBefore;
    assert(prepareCount < count * 3, `bulk import should reuse SQL statements, prepared ${prepareCount} for ${count} files`);

    const queuedDocs = () => db.prepare(
      `SELECT q.required_mask, q.target_revision, q.target_content_hash, d.revision, d.content_hash
       FROM search_index_sync_queue q JOIN wiki_docs d ON d.id = q.doc_id
       WHERE d.path LIKE 'wiki/bulk/%'`
    ).all();
    const verifyPending = (revision) => {
      const rows = queuedDocs();
      assert(rows.length === count, 'every imported document must remain queued before background indexing');
      assert(rows.every((row) => row.required_mask === 15), 'incoming links must not drop pending lexical or embedding work');
      assert(rows.every((row) => row.target_revision === revision && row.revision === revision &&
        row.target_content_hash === row.content_hash), 'queued targets must match the committed document revision');
    };
    verifyPending(1);
    const referrerQueue = () => db.prepare('SELECT * FROM search_index_sync_queue WHERE doc_id = ?').get(referrer.id);
    assert(referrerQueue()?.required_mask === 12, 'new target must queue the unresolved incoming link for graph refresh');

    const incomingQuery = preparedSql.find((sql) => sql.includes('FROM wiki_docs d') &&
      sql.includes('FROM wiki_links') && sql.includes('to_doc_id = ?') && sql.includes('target_path = ?'));
    assert(incomingQuery, 'import should resolve incoming links');
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${incomingQuery}`).all(referrer.id, referrer.path)
      .map((row) => String(row.detail || '')).join('\n');
    assert(!/SCAN (?:d|l|wiki_docs|wiki_links)\b/.test(plan), `incoming link lookup must not scan all documents or links: ${plan}`);
    assert(plan.includes('idx_wiki_links_to') && plan.includes('idx_wiki_links_target'),
      `incoming link lookup must index both resolved IDs and unresolved paths: ${plan}`);

    // Also exercise a resolved ID whose stored target path no longer matches.
    const target = getWikiDoc(dataRoot, `wiki/bulk/${fileName(0)}`, config);
    db.prepare('UPDATE wiki_links SET to_doc_id = ?, target_path = ? WHERE from_doc_id = ?')
      .run(target.id, 'wiki/previous-target.md', referrer.id);
    db.prepare('UPDATE search_index_sync_queue SET required_mask = 2 WHERE doc_id = ?').run(referrer.id);
    importMarkdownFolder(dataRoot, input, config);
    verifyPending(2);
    assert(referrerQueue()?.required_mask === 14, 'resolved incoming links must preserve already pending vector work');

    const queueSnapshot = () => JSON.stringify(db.prepare('SELECT * FROM search_index_sync_queue ORDER BY doc_id').all());
    const beforeCancel = queueSnapshot();
    let cancel = false;
    assertThrows(() => importMarkdownFolder(dataRoot, {
      ...input,
      shouldCancel: () => cancel,
      onStatus: (row) => { if (row.phase === 'importing' && row.progress.current >= 1) cancel = true; }
    }, config), 'job_canceled', 'cancel after the first write should roll back the entire import');
    verifyPending(2);
    assert(queueSnapshot() === beforeCancel, 'canceled import must roll back queue changes along with documents');

    // Opening an existing DB adds the lookup index and creates fresh statements.
    db.prepare('DROP INDEX idx_wiki_links_to').run();
    db.prepare = originalPrepare;
    closeAppDb(dataRoot, config);
    const reopened = getAppDb(dataRoot, config);
    assert(reopened.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_wiki_links_to'").get(),
      'existing databases must receive the incoming-link index on reopen');
    const next = importMarkdownFolder(dataRoot, input, config);
    assert(next.stats.updated === count, 'bulk writes should work after reopening the connection');
    assert(getWikiDoc(dataRoot, target.id, config).revision === 3, 'reopened statements must update the current database');
  } finally {
    db.prepare = originalPrepare;
    closeAppDb(dataRoot, config);
    const resolved = path.resolve(taskRoot);
    assert(path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('wiki-import-queue-'),
      'temporary import fixture cleanup must stay within the OS temp directory');
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}

function verifyMarkdownFileNames() {
  const taskRoot = tempDataRoot('wiki-import-names');
  const dataRoot = path.join(taskRoot, 'data');
  const sourceRoot = path.join(taskRoot, 'source');
  const config = { searchSyncMode: 'manual', semanticSearchEnabled: false, embeddingProvider: 'disabled' };
  const names = ['한글 문서 [초안] #1 100%.md', 'UPPER.MD', 'Mixed.Md', 'nested folder/하위 문서.md'];
  try {
    initWiki(dataRoot, config);
    for (const name of names) writeText(path.join(sourceRoot, name), `# ${name}\n\n[Upper](UPPER.MD)`);
    const result = importMarkdownFolder(dataRoot, {
      folderPath: sourceRoot, targetMode: 'custom', targetPath: 'wiki/names', conflictPolicy: 'skip'
    }, config);
    assert(result.stats.imported === names.length && result.stats.skipped === 0,
      'Korean, spaces, punctuation and mixed-case Markdown extensions must all import');
    const docs = listWikiDocs(dataRoot, { layer: 'wiki', status: 'active' }, config);
    for (const name of names) {
      assert(docs.some((doc) => doc.path === `wiki/names/${name.replace(/\.md$/i, '.md')}`),
        `imported document must be visible before indexing: ${name}`);
    }
    const direct = listWikiDocs(dataRoot, { layer: 'wiki', parentPath: 'wiki/names', limit: 2, sortMode: 'title' }, config);
    const next = listWikiDocs(dataRoot, { layer: 'wiki', parentPath: 'wiki/names', limit: 2, offset: 2, sortMode: 'title' }, config);
    assert(direct.length === 2 && next.length === 1 && new Set([...direct, ...next].map((doc) => doc.id)).size === 3,
      'collection pagination must return every direct document once and exclude descendants');
    const nested = listWikiDocs(dataRoot, { layer: 'wiki', parentPath: 'wiki/names/nested folder' }, config);
    assert(nested.length === 1, 'nested collection must load only when queried');
    const selected = listWikiDocs(dataRoot, { layer: 'wiki', paths: [nested[0].path] }, config);
    assert(selected.length === 1 && selected[0].id === nested[0].id, 'favorites must be fetched independently of previously loaded pages');
    assert(listWikiDocs(dataRoot, { layer: 'wiki', paths: [] }, config).length === 0, 'empty favorites must not return all documents');
    createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/empty/nested/leaf' }, config);
    assert(listWikiTreeChildren(dataRoot, { layer: 'wiki', parentPath: 'wiki' }, config).folders.some((folder) => folder.path === 'wiki/empty'),
      'depth-one navigation must expose the ancestor of an empty nested collection');
    const upper = getWikiDoc(dataRoot, 'wiki/names/UPPER.md', config);
    assert(upper.body_markdown.includes('[[wiki/names/UPPER.md|Upper]]'), 'uppercase Markdown links must resolve to the imported path');
    const queueCount = getAppDb(dataRoot, config).prepare('SELECT COUNT(*) AS count FROM search_index_sync_queue').get().count;
    assert(queueCount >= names.length, 'visibility must not depend on draining the search index queue');
  } finally {
    closeAppDb(dataRoot, config);
    const resolved = path.resolve(taskRoot);
    assert(path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('wiki-import-names-'),
      'temporary filename fixture cleanup must stay within the OS temp directory');
    fs.rmSync(resolved, { recursive: true, force: true });
  }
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

  verifyBulkImportQueue();
  verifyMarkdownFileNames();
  console.log(JSON.stringify({ ok: true, imported: first.stats.imported, renamed: renamed.stats.renamed }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
