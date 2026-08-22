/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function tempDataRoot(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
}

function tempExportDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${name}-export-`));
}

function wikiVectorDir(dataRoot) {
  return path.join(String(dataRoot || ''), 'lancedb', 'wiki_vectors');
}

function sampleRawMarkdown(title = 'Sample Source') {
  return `# ${title}

This source says LLM wiki systems should keep raw sources immutable.
It also says claims need stable evidence identifiers and locators.

## Details

Draft changes should be reviewed through diff and approve steps before they become wiki pages.
`;
}

function smokeEmbeddingVector(text, dimensions = 8) {
  const vector = Array.from({ length: dimensions }, () => 0);
  String(text || '').toLowerCase().split(/[^a-z0-9가-힣_./-]+/).filter(Boolean).forEach((token) => {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i += 1) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    vector[Math.abs(hash) % dimensions] += (hash & 1) ? 1 : -1;
  });
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => value / norm);
}

function startSmokeEmbeddingServer(options: any = {}) {
  const dimensions = Math.max(1, Math.floor(Number(options.dimensions || 8)));
  const model = String(options.model || 'smoke-embedding-model');
  let requestCount = 0;
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || !String(req.url || '').endsWith('/embeddings')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString('utf8');
      if (body.length > 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      requestCount += 1;
      let payload: any = {};
      try {
        payload = JSON.parse(body || '{}');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }
      const input = Array.isArray(payload.input) ? payload.input : [payload.input || ''];
      const dims = Math.max(1, Math.floor(Number(payload.dimensions || dimensions)));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        object: 'list',
        model,
        data: input.map((text, index) => ({
          object: 'embedding',
          index,
          embedding: smokeEmbeddingVector(text, dims)
        }))
      }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address: any = server.address();
      resolve({
        config: {
          wiki: {
            semanticSearchEnabled: true,
            embeddingProvider: 'openai_compatible',
            embeddingModel: model,
            embeddingDimensions: dimensions,
            embeddingBaseUrl: `http://127.0.0.1:${address.port}`,
            embeddingTokenEnv: '',
            embeddingTimeoutMs: 10000
          }
        },
        get requestCount() {
          return requestCount;
        },
        close: () => new Promise((closeResolve, closeReject) => {
          server.close((err) => (err ? closeReject(err) : closeResolve(undefined)));
          server.closeIdleConnections?.();
          server.closeAllConnections?.();
        })
      });
    });
  });
}

module.exports = {
  assert,
  tempDataRoot,
  tempExportDir,
  wikiVectorDir,
  sampleRawMarkdown,
  smokeEmbeddingVector,
  startSmokeEmbeddingServer
};
