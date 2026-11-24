const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { closeAllAppDbs } = require('../src/sqliteDb');
const {
  createWikiDoc, deleteWikiFolder, initWiki, knowledgeStoreInternals, listWikiDocs, listWikiFolders, seedBundledDefaultWiki
} = require('../src/wikiStore');

function main() {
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

    initWiki(fresh, config);
    assert.equal(seedBundledDefaultWiki(fresh, bundle, config), 1);
    const [doc] = listWikiDocs(fresh, { layer: 'wiki' }, config);
    assert.equal(doc.path, 'wiki/default-security-kb/index.md');
    assert.equal(doc.title, '평가 자료');
    assert.equal(doc.source_uri, sourceUri);
    assert.equal(listWikiFolders(fresh, { layer: 'wiki' }, config)[0].name, '기본 보안 KB');
    assert.equal(seedBundledDefaultWiki(fresh, bundle, config), 0);
    deleteWikiFolder(fresh, { layer: 'wiki', path: 'wiki/default-security-kb' }, config);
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
    assert.equal(seedBundledDefaultWiki(retry, bundle, config), 1);
    console.log(JSON.stringify({ ok: true, suite: 'default-kb' }));
  } finally {
    closeAllAppDbs();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^pa-default-kb-/);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error('SMOKE FAIL:', error.stack || error);
  process.exitCode = 1;
}
