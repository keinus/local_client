const {hash} = require('../src/knowledge/contracts');

// Seed old-format originals before the isolated app starts. Production IPC must
// never regain Source creation just to support a compatibility fixture.
function seedLegacyRawDocs(dataRoot, documents) {
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(require('electron'), [__filename, dataRoot, JSON.stringify(documents)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30000
  });
  if (result.error || result.status !== 0) {
    throw new Error(`legacy_fixture_failed:${result.error?.message || result.stderr || result.status}`);
  }
}

function markLegacyImportSession(service, session, collectionPath?) {
  const row = service.db.prepare('SELECT input_json FROM wiki_import_sessions WHERE id=?').get(session.id);
  const input = JSON.parse(row.input_json);
  delete input.wikiOnly;
  if (collectionPath !== undefined) input.collectionPath = collectionPath;
  const data = JSON.stringify(input);
  service.db.prepare('UPDATE wiki_import_sessions SET input_json=?, input_digest=? WHERE id=?').run(data,hash(data),session.id);
  return service.get({sessionId:session.id});
}
module.exports = {markLegacyImportSession, seedLegacyRawDocs};

if (require.main === module) {
  try {
    const { initWiki, addRawSource } = require('../src/wikiStore');
    const { loadRuntimeConfig } = require('../src/config');
    const dataRoot = process.argv[2];
    const documents = JSON.parse(process.argv[3]);
    const config = loadRuntimeConfig(dataRoot);
    initWiki(dataRoot, config);
    for (const document of documents) addRawSource(dataRoot, document, config);
  } catch (err) {
    console.error(`SMOKE FAIL: ${err.message || err}`);
    process.exitCode = 1;
  }
}
