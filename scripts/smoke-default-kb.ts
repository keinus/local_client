const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeZipArchive } = require('../src/wiki/kbZipCodec');
const { closeAllAppDbs } = require('../src/sqliteDb');
const {
  createWikiDoc, deleteWikiFolder, getWikiDoc, initWiki, knowledgeStoreInternals, listWikiDocs, listWikiFolders, seedBundledDefaultWiki
} = require('../src/wikiStore');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-default-kb-'));
  const bundle = path.join(root, 'bundle');
  const fresh = path.join(root, 'fresh');
  const occupied = path.join(root, 'occupied');
  const retry = path.join(root, 'retry');
  const config = { wiki: { searchSyncMode: 'manual' } };
  const sourceUri = 'https://www.rfc-editor.org/info/rfc9411';
  const file = path.join(bundle, 'index.md');

  try {
    fs.mkdirSync(bundle);
    fs.writeFileSync(file, [
      '---', 'source: ' + sourceUri, 'tags: [benchmark, RFC 9411]', '---',
      '# 평가 자료', '', '재현 가능한 지표를 기록합니다.'
    ].join('\n'));

    const archiveDocPath = 'wiki/legacy/original.md';
    const exactBody = '# 원본 문서\r\n\r\n본문은 그대로 보존합니다.\r\n';
    const archiveFile = path.join(bundle, 'original-wiki.zip');
    writeZipArchive(archiveFile, [
      { name: 'kb-export.json', data: JSON.stringify({
        schemaVersion: 2, exportedAt: '2026-11-24T00:00:00.000Z',
        docs: [{ layer: 'wiki', path: archiveDocPath, title: '원본 문서', tags: ['legacy'] }],
        folders: [{ layer: 'wiki', path: 'wiki/legacy', name: '이전 KB' }],
        sourceLinks: [], claims: [], evidence: []
      }) },
      { name: archiveDocPath, data: exactBody }
    ]);

    const { buildWikiSeed } = require('./build-wiki-seed');
    const { installWikiSeed } = require('../src/wikiSeed');
    const output = path.join(root, 'seed');
    const installed = path.join(root, 'installed');
    fs.mkdirSync(installed);
    const target = require('../src/sqliteDb').appDbPath(installed, config);
    const manifest = await buildWikiSeed(bundle, output, 2);
    const metadata = path.join(output, 'wiki-seed.json');
    await assert.rejects(installWikiSeed(target, path.join(root, 'missing')), /wiki_seed_missing/);
    fs.writeFileSync(metadata, JSON.stringify({ ...manifest, sha256: '0'.repeat(64) }));
    await assert.rejects(installWikiSeed(target, output), /wiki_seed_integrity/);
    assert(!fs.existsSync(target) && !fs.existsSync(target + '.seed.tmp'));
    fs.writeFileSync(metadata, JSON.stringify(manifest));
    const archive = path.join(output, 'wiki-seed.sqlite.br');
    const original = fs.readFileSync(archive);
    fs.truncateSync(archive, 4);
    await assert.rejects(installWikiSeed(target, output), /wiki_seed_invalid/);
    assert(!fs.existsSync(target));
    fs.writeFileSync(archive, original);
    await assert.rejects(installWikiSeed(target, output, AbortSignal.abort()), { name: 'AbortError' });
    assert(!fs.existsSync(target));
    fs.writeFileSync(target + '.seed.tmp', 'interrupted');
    assert.equal(await installWikiSeed(target, output), true);
    initWiki(installed, config);
    assert.equal(getWikiDoc(installed, archiveDocPath, config).body_markdown, exactBody);
    deleteWikiFolder(installed, { layer: 'wiki', path: 'wiki/legacy' }, config);
    closeAllAppDbs();
    assert.equal(await installWikiSeed(target, path.join(root, 'missing')), false);
    assert.equal(listWikiDocs(installed, { layer: 'wiki' }, config).length, 1);

    initWiki(fresh, config);
    assert.equal(seedBundledDefaultWiki(fresh, bundle, config), 2);
    const doc = getWikiDoc(fresh, 'wiki/default-security-kb/index.md', config);
    assert.equal(doc.path, 'wiki/default-security-kb/index.md');
    assert.equal(doc.title, '평가 자료');
    assert.equal(doc.source_uri, sourceUri);
    assert(listWikiFolders(fresh, { layer: 'wiki' }, config).some((folder) => folder.name === '기본 보안 KB'));
    assert.equal(seedBundledDefaultWiki(fresh, bundle, config), 0);
    deleteWikiFolder(fresh, { layer: 'wiki', path: 'wiki/default-security-kb' }, config);
    deleteWikiFolder(fresh, { layer: 'wiki', path: 'wiki/legacy' }, config);
    knowledgeStoreInternals.openWikiDb(fresh, config).prepare('DELETE FROM wiki_events').run();
    closeAllAppDbs();
    assert.equal(seedBundledDefaultWiki(fresh, bundle, config), 0);
    assert.equal(listWikiDocs(fresh, { layer: 'wiki' }, config).length, 0);

    initWiki(occupied, config);
    const userDoc = createWikiDoc(occupied, { title: '사용자 문서', bodyMarkdown: '# 사용자 문서' }, config);
    assert.equal(seedBundledDefaultWiki(occupied, path.join(root, 'missing'), config), 0);
    assert.deepEqual(listWikiDocs(occupied, { layer: 'wiki' }, config).map((entry) => entry.id), [userDoc.id]);

    initWiki(retry, config);
    const invalidFile = path.join(bundle, 'z-invalid.md');
    fs.writeFileSync(invalidFile, ' \n');
    assert.throws(() => seedBundledDefaultWiki(retry, bundle, config), /default_kb_empty_document/);
    assert.equal(listWikiDocs(retry, { layer: 'wiki' }, config).length, 0);
    fs.unlinkSync(invalidFile);

    const goodArchive = fs.readFileSync(archiveFile);
    fs.unlinkSync(archiveFile);
    assert.throws(() => seedBundledDefaultWiki(retry, bundle, config), { code: 'ENOENT' });
    assert.equal(listWikiDocs(retry, { layer: 'wiki' }, config).length, 0);
    fs.writeFileSync(archiveFile, 'invalid archive');
    assert.throws(() => seedBundledDefaultWiki(retry, bundle, config), /kb_zip_invalid/);
    assert.equal(listWikiDocs(retry, { layer: 'wiki' }, config).length, 0);

    fs.writeFileSync(archiveFile, goodArchive);
    assert.equal(seedBundledDefaultWiki(retry, bundle, config), 2);
    const seeded = listWikiDocs(retry, { layer: 'wiki' }, config);
    assert.equal(seeded.length, 2);
    assert.equal(getWikiDoc(retry, archiveDocPath, config).body_markdown, exactBody);
    assert.equal(seedBundledDefaultWiki(retry, bundle, config), 0);
    console.log(JSON.stringify({ ok: true, suite: 'default-kb' }));
  } finally {
    closeAllAppDbs();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^pa-default-kb-/);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error('SMOKE FAIL:', error.stack || error);
  process.exitCode = 1;
});
