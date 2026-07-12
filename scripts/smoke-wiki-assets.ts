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

  const legacyRoot = tempDataRoot('local-rag-wiki-assets-legacy');
  const legacyDb = new Database(wikiDbPath(legacyRoot));
  legacyDb.exec(`CREATE TABLE wiki_assets (
    id TEXT PRIMARY KEY,
    owner_doc_id TEXT NOT NULL DEFAULT '',
    path TEXT NOT NULL UNIQUE,
    source_uri TEXT NOT NULL DEFAULT '',
    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    role TEXT NOT NULL DEFAULT 'attachment',
    byte_size INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL DEFAULT '',
    local_path TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  legacyDb.prepare(
    `INSERT INTO wiki_assets(
       id, owner_doc_id, path, source_uri, mime_type, role, byte_size,
       content_hash, local_path, created_at, updated_at
     ) VALUES (?, ?, ?, '', 'image/png', 'image', 0, '', '', ?, ?)`
  ).run('asset_legacy', 'doc_legacy', 'assets/legacy.png', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
  legacyDb.close();
  initWiki(legacyRoot);
  const migratedDb = new Database(wikiDbPath(legacyRoot));
  const migratedSql = String(migratedDb.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'wiki_assets'"
  ).get()?.sql || '');
  const migratedRow = migratedDb.prepare("SELECT owner_doc_id, path FROM wiki_assets WHERE id = 'asset_legacy'").get();
  migratedDb.close();
  assert(/UNIQUE\s*\(\s*owner_doc_id\s*,\s*path\s*\)/i.test(migratedSql), 'legacy asset table should migrate to owner-scoped uniqueness');
  assert(migratedRow?.owner_doc_id === 'doc_legacy' && migratedRow?.path === 'assets/legacy.png', 'asset migration should preserve existing rows');

  console.log(JSON.stringify({ ok: true, assets: assets.length, legacyMigrated: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
