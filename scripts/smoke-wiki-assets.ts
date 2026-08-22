/* eslint-disable no-console */
const {
  initWiki,
  wikiDbPath,
  addRawSource,
  createWikiDoc,
  updateWikiDoc
} = require('../src/wikiStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-assets');
  initWiki(dataRoot);

  const raw = addRawSource(dataRoot, {
    title: 'Asset Source',
    path: 'raw/asset-source.md',
    bodyMarkdown: [
      '# Asset Source',
      '',
      '![Diagram](assets/diagram.png)',
      '![[raw/assets/figure.svg]]',
      '[Non-image link](https://example.com/reference)'
    ].join('\n')
  });
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/asset-reference.md',
    title: 'Asset Reference',
    bodyMarkdown: [
      '# Asset Reference',
      '',
      '![Remote chart](https://example.com/chart.webp)',
      `- Source: [[${raw.path}]]`
    ].join('\n')
  });
  const sharedOne = createWikiDoc(dataRoot, {
    layer: 'wiki',
    path: 'wiki/concepts/shared-asset-one.md',
    title: 'Shared Asset One',
    bodyMarkdown: '# Shared Asset One\n\n![Shared](assets/shared.png)\n'
  });
  const sharedTwo = createWikiDoc(dataRoot, {
    layer: 'wiki',
    path: 'wiki/concepts/shared-asset-two.md',
    title: 'Shared Asset Two',
    bodyMarkdown: '# Shared Asset Two\n\n![Shared](assets/shared.png)\n'
  });

  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(dataRoot));
  const sharedOwners = db.prepare("SELECT owner_doc_id FROM wiki_assets WHERE path = 'assets/shared.png' ORDER BY owner_doc_id").all();
  assert(sharedOwners.length === 2, 'shared asset should retain one owner-scoped row per doc');
  assert(new Set(sharedOwners.map((row) => row.owner_doc_id)).size === 2, 'shared asset owners should remain distinct');
  updateWikiDoc(dataRoot, sharedOne.id, { bodyMarkdown: '# Shared Asset One\n\nNo asset now.\n' });
  const sharedAfterUpdate = db.prepare("SELECT owner_doc_id FROM wiki_assets WHERE path = 'assets/shared.png'").all();
  assert(
    sharedAfterUpdate.length === 1 && sharedAfterUpdate[0].owner_doc_id === sharedTwo.id,
    'removing an asset from one doc should preserve the other owner'
  );
  const assets = db.prepare('SELECT * FROM wiki_assets ORDER BY path').all();
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").all().map((row) => row.name));
  db.close();

  const paths = new Set(assets.map((asset) => asset.path));
  assert(paths.has('assets/diagram.png'), 'markdown image asset missing');
  assert(paths.has('raw/assets/figure.svg'), 'obsidian image asset missing');
  assert(paths.has('https://example.com/chart.webp'), 'remote image asset missing');
  assert(assets.some((asset) => asset.path === 'assets/diagram.png' && asset.mime_type === 'image/png' && asset.role === 'image'), 'png asset metadata mismatch');
  assert(assets.every((asset) => asset.owner_doc_id), 'asset owner_doc_id should be stored');
  ['doc_chunks', 'doc_parents', 'parents'].forEach((name) => assert(!tables.has(name), `chunk table should not exist: ${name}`));

  console.log(JSON.stringify({ ok: true, assets: assets.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
