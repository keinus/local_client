/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { EMBED_DIM, MAX_TOKENS, embedDocuments, embedQuery, tokenize, truncateTokens, lexicalEmbed } = require('../src/embedder');
const { ingestText } = require('../src/docIngest');
const { ensureKbSeed, getDocHits } = require('../src/ragRetrievers');
const { defaultRagSettings } = require('../src/ragOptions');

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
  const ragConfig = {
    ...defaultRagSettings(),
    embeddingProvider: 'openai_compatible',
    embeddingModel: 'text-embedding-3-small',
    embeddingVersion: '1'
  };
  const observedRequests = [];
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || (req.url !== '/v1/embeddings' && req.url !== '/api/v1/embeddings')) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }

    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        observedRequests.push({
          hasEncodingFormat: Object.prototype.hasOwnProperty.call(body, 'encoding_format'),
          hasDimensions: Object.prototype.hasOwnProperty.call(body, 'dimensions'),
          inputIsArray: Array.isArray(body.input)
        });
        const model = String(body.model || '').trim();
        if (model !== ragConfig.embeddingModel) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: `unexpected_model:${model}` }));
          return;
        }
        if (Object.prototype.hasOwnProperty.call(body, 'encoding_format') || Object.prototype.hasOwnProperty.call(body, 'dimensions')) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Internal Server Error');
          return;
        }
        if (Array.isArray(body.input)) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Internal Server Error');
          return;
        }
        const inputs = Array.isArray(body.input) ? body.input : [body.input];
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          object: 'list',
          model,
          data: inputs.map((text, index) => ({
            object: 'embedding',
            index,
            embedding: lexicalEmbed(String(text || ''), EMBED_DIM)
          }))
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: String(err?.message || 'server_error') }));
      }
    });
  });

  let port = 0;
  try {
    port = await listen(server);
    const upstreamConfig = {
      baseUrl: `http://127.0.0.1:${port}`,
      token: '',
      timeoutMs: 1000
    };

    const embedded = await embedDocuments(['hello world'], { ragConfig, upstreamConfig });
    const v1 = embedded.vectors[0];
    const queryEmbedded = await embedQuery('hello world', { ragConfig, upstreamConfig });
    const v2 = queryEmbedded.vector;
    const batchCompat = await embedDocuments(['alpha', 'beta'], { ragConfig, upstreamConfig });
    assert(Array.isArray(v1) && v1.length === EMBED_DIM, `doc embed dim mismatch: ${v1.length}`);
    assert(Array.isArray(v2) && v2.length === EMBED_DIM, `query embed dim mismatch: ${v2.length}`);
    assert(Array.isArray(batchCompat.vectors) && batchCompat.vectors.length === 2, 'batch compat should return two vectors');
    assert(batchCompat.vectors.every((row) => Array.isArray(row) && row.length === EMBED_DIM), 'batch compat dims mismatch');
    assert(embedded.provider.effectiveProviderId === 'openai_compatible', 'doc embedding should use openai_compatible');
    assert(embedded.provider.fallbackUsed === false, 'doc embedding should not use fallback');
    assert(queryEmbedded.provider.effectiveProviderId === 'openai_compatible', 'query embedding should use openai_compatible');
    assert(queryEmbedded.provider.fallbackUsed === false, 'query embedding should not use fallback');
    assert(embedded.provider.modelId === ragConfig.embeddingModel, 'doc embedding model mismatch');
    assert(queryEmbedded.provider.modelId === ragConfig.embeddingModel, 'query embedding model mismatch');
    assert(observedRequests.some((row) => row.hasEncodingFormat), 'should try encoding_format first');
    assert(observedRequests.some((row) => row.hasDimensions), 'should try dimensions first');
    assert(observedRequests.some((row) => !row.hasEncodingFormat && !row.hasDimensions), 'should retry without optional params');
    assert(observedRequests.some((row) => row.inputIsArray), 'should attempt batch input before fallback');
    assert(observedRequests.some((row) => !row.inputIsArray), 'should fallback to scalar input');

    const many = Array.from({ length: MAX_TOKENS + 123 }, (_, i) => `t${i}`).join(' ');
    const tokens = tokenize(many);
    const clipped = truncateTokens(tokens);
    assert(tokens.length > MAX_TOKENS, 'token fixture invalid');
    assert(clipped.length === MAX_TOKENS, `truncate should cap to ${MAX_TOKENS}`);

    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-embed-'));
    ensureKbSeed(dataRoot, 'default', 'default');
    await ingestText({
      dataRoot,
      kbId: 'default',
      sourceUri: 'doc://a',
      title: 'A',
      text: 'provider token path is data secrets',
      docStoreMode: 'json_only',
      ragConfig,
      upstreamConfig
    });
    await ingestText({
      dataRoot,
      kbId: 'default',
      sourceUri: 'doc://b',
      title: 'B',
      text: 'unrelated weather message',
      docStoreMode: 'json_only',
      ragConfig,
      upstreamConfig
    });
    const rows = readJsonArray(path.join(dataRoot, 'doc_kb', 'default', 'chunks.json'));
    assert(rows.length >= 2, `expected indexed chunks got ${rows.length}`);
    assert(rows.every((row) => row.embedding_model_id === ragConfig.embeddingModel), 'stored chunk model should match default actual embedding model');

    const hits = await getDocHits(dataRoot, 'default', 'provider token path', 2, { ragConfig, upstreamConfig });
    assert(hits.length > 0, 'doc hits missing');
    assert(hits[0].source_uri === 'doc://a', 'best hit should be doc://a');

    console.log(JSON.stringify({
      ok: true,
      hits: hits.length,
      provider: embedded.provider.effectiveProviderId,
      model: embedded.provider.modelId
    }));
  } finally {
    if (port) await close(server);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
