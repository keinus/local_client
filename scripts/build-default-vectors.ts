const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const Database = require('better-sqlite3');
const { initWiki, seedBundledDefaultWiki, knowledgeStoreInternals } = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { embedTextsDirect, closeLocalEmbeddingRuntimes } = require('../src/wikiVectorStore');
const { DEFAULT_LOCAL_EMBEDDING_MODEL } = require('../src/wikiEmbeddingDefaults');

// Only index the public archive in an isolated DB. Never package a user's profile.
function representativePassage(doc) {
  const lines = doc.body_markdown.split('\n').map(line => line.trim());
  const headings = lines.filter(line => /^#{2,5} /.test(line) && !/메타데이터|검증|참고|출처/.test(line))
    .map(line => line.replace(/^#+\s*/, '')).join(' · ');
  const prose = lines.filter(line => line.length >= 24 && !/^[|#<]|^https?:/.test(line))
    .map(line => line.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'));
  const sample = [prose[0], prose[Math.floor(prose.length / 2)], prose.at(-1)];
  return [doc.title, doc.summary, headings.slice(0, 90), ...new Set(sample.map(line => line?.slice(0, 105)))]
    .filter(Boolean).join('\n').slice(0, 460);
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-seed-vectors-'));
  const cfg = { wiki: { searchSyncMode: 'manual', embeddingProvider: 'local_transformers' } };
  const target = path.resolve('resources/models/default-kb-tiny-v1.sqlite');
  const file = path.resolve('output/default-kb-tiny-v1.build.sqlite');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const out = new Database(file);
  try {
    initWiki(tmp, cfg);
    const count = seedBundledDefaultWiki(tmp, path.resolve('docs/default-kb'), cfg);
    if (count < 10000) throw new Error('default_kb_incomplete');
    const source = knowledgeStoreInternals.openWikiDb(tmp, cfg);
    out.exec('PRAGMA page_size=8192; CREATE TABLE IF NOT EXISTS embeddings (key TEXT PRIMARY KEY, vector BLOB NOT NULL CHECK(length(vector)=1536)) WITHOUT ROWID');
    const cached = out.prepare('SELECT 1 FROM embeddings WHERE key=?');
    const write = out.prepare('INSERT INTO embeddings VALUES(?,?)');
    const docs = source.prepare("SELECT title,summary,body_markdown FROM wiki_docs WHERE layer='wiki' AND status='active' ORDER BY path");
    let done = 0;
    const start = Date.now();
    for (const doc of docs.iterate()) {
      const key = createHash('sha256').update(JSON.stringify([DEFAULT_LOCAL_EMBEDDING_MODEL, doc.title, doc.summary, doc.body_markdown])).digest('hex');
      if (!cached.get(key)) {
        const [v] = await embedTextsDirect([representativePassage(doc)], cfg.wiki, { inputType: 'passage' });
        if (v.length !== 384 || !v.every(Number.isFinite)) throw new Error('invalid_vector');
        write.run(key, Buffer.from(Float32Array.from(v).buffer));
      }
      if (++done % 250 === 0) console.log(done, count, Math.round((Date.now() - start) / 1000));
    }
    if (done !== count || out.prepare('SELECT count(*) AS n FROM embeddings').get().n !== count) throw new Error('seed_vector_count');
    out.exec('VACUUM');
    out.close();
    fs.copyFileSync(file, target);
    console.log('Default documents embedded', count);
  } finally {
    if (out.open) out.close();
    await closeLocalEmbeddingRuntimes();
    closeAllAppDbs();
    if (path.dirname(tmp) === path.resolve(os.tmpdir()) && /^pa-seed-vectors-/.test(path.basename(tmp))) {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
