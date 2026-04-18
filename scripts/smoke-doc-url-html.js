/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { ingestUrl } = require('../src/docIngest');
const { ensureKbSeed } = require('../src/ragRetrievers');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const rows = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return Array.isArray(rows) ? rows : [];
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}

async function close(server) {
  await new Promise((resolve) => server.close(() => resolve()));
}

async function main() {
  const ragConfig = offlineRagConfig();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-doc-url-html-'));
  const kbId = 'default';
  ensureKbSeed(dataRoot, kbId, 'default');

  const server = http.createServer((req, res) => {
    if (req.url === '/page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html lang="ko">
          <head>
            <title>HTML Import Test</title>
            <style>.hidden { display:none; }</style>
            <script>window.bad = true;</script>
          </head>
          <body>
            <main>
              <h1>문서 제목</h1>
              <p>첫 번째 문단입니다.</p>
              <p>두 번째 <strong>중요</strong> 문단입니다.</p>
            </main>
          </body>
        </html>`);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  });

  let port = 0;
  try {
    try {
      port = await listen(server);
    } catch (err) {
      if (String(err?.message || '').includes('EPERM')) {
        console.log(JSON.stringify({ ok: true, skipped: true, reason: 'listen_eperm' }));
        return;
      }
      throw err;
    }
    const out = await ingestUrl({
      dataRoot,
      kbId,
      url: `http://127.0.0.1:${port}/page`,
      title: '',
      ragConfig
    });

    const chunks = readJsonArray(path.join(dataRoot, 'doc_kb', kbId, 'chunks.json'));
    const parents = readJsonArray(path.join(dataRoot, 'doc_kb', kbId, 'parents.json'));
    const textJoined = parents.map((row) => String(row.body_text || row.contextual_text || '')).join('\n');

    assert(out.chunks > 0, 'expected html url chunks > 0');
    assert(out.parent_chunks > 0, 'expected html url parent_chunks > 0');
    assert(chunks.length === out.chunks, `expected ${out.chunks} chunks got ${chunks.length}`);
    assert(parents.length === out.parent_chunks, `expected ${out.parent_chunks} parents got ${parents.length}`);
    assert(parents.some((row) => String(row.title || '').includes('HTML Import Test')), 'expected extracted html title');
    assert(textJoined.includes('첫 번째 문단입니다.'), 'expected first paragraph in extracted html');
    assert(textJoined.includes('두 번째 중요 문단입니다.'), 'expected inline html text to be flattened');
    assert(!textJoined.includes('window.bad = true'), 'script content should not be ingested');

    console.log(JSON.stringify({ ok: true, chunks: out.chunks, parent_chunks: out.parent_chunks }));
  } finally {
    if (port) {
      await close(server);
    }
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
