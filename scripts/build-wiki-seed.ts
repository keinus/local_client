const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { initWiki, seedBundledDefaultWiki } = require('../src/wikiStore');
const { initializeAppDb, appDbPath, closeAllAppDbs } = require('../src/sqliteDb');

async function buildWikiSeed(bundle, output, minimumDocs) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-wiki-seed-'));
  const config = { wiki: { searchSyncMode: 'manual' } };
  try {
    const db = initializeAppDb(root, config);
    initWiki(root, config);
    const count = seedBundledDefaultWiki(root, bundle, config);
    const active = db.prepare("SELECT COUNT(*) FROM wiki_docs WHERE layer='wiki' AND status='active'").pluck().get();
    if (count < minimumDocs || count !== active || db.pragma('quick_check', { simple: true }) !== 'ok') {
      throw new Error('wiki_seed_incomplete');
    }
    db.pragma('wal_checkpoint(TRUNCATE)');
    closeAllAppDbs();

    fs.mkdirSync(output, { recursive: true });
    const file = appDbPath(root, config);
    const hash = crypto.createHash('sha256');
    const input = fs.createReadStream(file);
    input.on('data', chunk => hash.update(chunk));
    await pipeline(input, zlib.createBrotliCompress({
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 }
    }), fs.createWriteStream(path.join(output, 'wiki-seed.sqlite.br')));
    const manifest = { count, bytes: fs.statSync(file).size, sha256: hash.digest('hex') };
    fs.writeFileSync(path.join(output, 'wiki-seed.json'), JSON.stringify(manifest));
    return manifest;
  } finally {
    closeAllAppDbs();
    if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('pa-wiki-seed-')) {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

if (require.main === module) {
  buildWikiSeed(path.resolve('docs/default-kb'), path.join(__dirname, 'wiki-seed'), 10920)
    .then(result => console.log('[wiki-seed]', result))
    .catch(error => { console.error(error); process.exitCode = 1; });
}

module.exports = { buildWikiSeed };
