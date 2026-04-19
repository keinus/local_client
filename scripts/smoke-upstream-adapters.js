/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { shiftSseFrames, extractSseDataLines } = require('../src/sse');
const { expandQueryDetailed } = require('../src/queryExpansion');
const { rerankCandidates } = require('../src/reranker');
const { contextualizeDocumentRows } = require('../src/contextualizer');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function json(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function startServer(handler) {
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((err) => {
      json(res, 500, {
        error: { message: String(err?.message || err || 'server_error') }
      });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`
  };
}

async function stopServer(server) {
  await new Promise((resolve) => server.close(resolve));
}

function completionPayload(content) {
  return {
    id: 'chatcmpl-test',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'test-model',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }]
  };
}

function buildCandidates() {
  return [
    {
      source_uri: 'doc://trap',
      text: 'provider cache checksum location is /tmp/provider-cache-checksum.txt',
      retrieval_text: 'provider cache checksum location is /tmp/provider-cache-checksum.txt',
      score: 0.042,
      dense_rank: 1,
      sparse_rank: 4
    },
    {
      source_uri: 'doc://answer',
      text: 'provider token file is stored in data/secrets/provider-token.json',
      retrieval_text: 'provider token file is stored in data/secrets/provider-token.json',
      score: 0.038,
      dense_rank: 4,
      sparse_rank: 1
    }
  ];
}

async function testNormalizedChatCompletionUrls() {
  const seenPaths = [];
  const { server, baseUrl } = await startServer(async (req, res) => {
    seenPaths.push(req.url);
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      json(res, 404, { error: { message: 'not_found' } });
      return;
    }

    const body = await readJson(req);
    if (body.model === 'expand-model') {
      json(res, 200, completionPayload(JSON.stringify({ queries: ['provider token file'] })));
      return;
    }
    if (body.model === 'rerank-model') {
      json(
        res,
        200,
        completionPayload(
          JSON.stringify({
            items: [
              { index: 0, score: 1.2, reason: 'weak lexical match', matched_terms: ['provider'] },
              {
                index: 1,
                score: 9.4,
                reason: 'exact token file path match',
                matched_terms: ['provider', 'token', 'file'],
                matched_path_tokens: ['token', 'file']
              }
            ]
          })
        )
      );
      return;
    }
    if (body.model === 'ctx-model') {
      json(res, 200, completionPayload('Context block for provider token storage'));
      return;
    }

    json(res, 400, { error: { message: `unexpected_model:${body.model}` } });
  });

  try {
    const upstreamConfig = { baseUrl: `${baseUrl}/v1`, token: '', timeoutMs: 1000 };

    const expansion = await expandQueryDetailed(
      'provider token file location',
      { queryClass: 'code-symbol' },
      offlineRagConfig({
        queryExpansionProvider: 'openai_compatible',
        queryExpansionModel: 'expand-model',
        queryExpansionFallbackPolicy: 'strict'
      }),
      upstreamConfig
    );
    assert(expansion.queries.includes('provider token file'), 'query expansion did not use normalized /v1 endpoint');

    const reranked = await rerankCandidates({
      query: 'provider token file location',
      candidates: buildCandidates(),
      ragConfig: offlineRagConfig({
        rerankerProvider: 'openai_compatible',
        rerankerModel: 'rerank-model',
        rerankerFallbackPolicy: 'strict'
      }),
      upstreamConfig
    });
    assert(reranked[0].source_uri === 'doc://answer', 'reranker did not use normalized /v1 endpoint');

    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-upstream-adapter-'));
    const contextualized = await contextualizeDocumentRows({
      dataRoot,
      kbId: 'default',
      title: 'Architecture',
      parentRows: [
        {
          parent_id: 'parent-1',
          hash: 'parent-hash',
          section_path: 'Overview',
          body_text: 'The provider token is stored under data/secrets/provider-token.json.'
        }
      ],
      childRows: [
        {
          parent_id: 'parent-1',
          hash: 'child-hash',
          section_path: 'Overview',
          body_text: 'Token file lives in data/secrets/provider-token.json.'
        }
      ],
      ragConfig: offlineRagConfig({
        contextualizationProvider: 'openai_compatible',
        contextualizationModel: 'ctx-model'
      }),
      upstreamConfig
    });
    assert(
      contextualized.childRows[0].retrieval_text === 'Context block for provider token storage',
      'contextualizer did not use normalized /v1 endpoint'
    );

    assert(seenPaths.length === 4, `expected 4 adapter calls got ${seenPaths.length}`);
    assert(seenPaths.every((value) => value === '/v1/chat/completions'), `unexpected adapter paths: ${seenPaths.join(', ')}`);
  } finally {
    await stopServer(server);
  }
}

async function testAdapterTimeouts() {
  const upstreamConfig = { baseUrl: 'http://127.0.0.1:65535/v1', token: '', timeoutMs: 50 };
  const originalFetch = global.fetch;
  global.fetch = (_url, options = {}) =>
    new Promise((resolve, reject) => {
      const signal = options.signal;
      if (signal?.aborted) {
        reject(new Error(String(signal.reason || 'aborted')));
        return;
      }
      signal?.addEventListener(
        'abort',
        () => {
          reject(new Error(String(signal.reason || 'aborted')));
        },
        { once: true }
      );
      void resolve;
    });

  try {
    let expansionError = '';
    try {
      await expandQueryDetailed(
        'provider token file location',
        { queryClass: 'code-symbol' },
        offlineRagConfig({
          queryExpansionProvider: 'openai_compatible',
          queryExpansionModel: 'expand-model',
          queryExpansionFallbackPolicy: 'strict'
        }),
        upstreamConfig
      );
    } catch (err) {
      expansionError = String(err?.message || '');
    }
    assert(expansionError === 'query_expansion_timeout', `unexpected expansion timeout error: ${expansionError}`);

    let rerankerError = '';
    try {
      await rerankCandidates({
        query: 'provider token file location',
        candidates: buildCandidates(),
        ragConfig: offlineRagConfig({
          rerankerProvider: 'openai_compatible',
          rerankerModel: 'rerank-model',
          rerankerFallbackPolicy: 'strict'
        }),
        upstreamConfig
      });
    } catch (err) {
      rerankerError = String(err?.message || '');
    }
    assert(rerankerError === 'reranker_timeout', `unexpected reranker timeout error: ${rerankerError}`);

    let contextualizerError = '';
    try {
      await contextualizeDocumentRows({
        dataRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'rag-upstream-timeout-')),
        kbId: 'default',
        title: 'Architecture',
        parentRows: [
          {
            parent_id: 'parent-1',
            hash: 'parent-hash',
            section_path: 'Overview',
            body_text: 'The provider token is stored under data/secrets/provider-token.json.'
          }
        ],
        childRows: [
          {
            parent_id: 'parent-1',
            hash: 'child-hash',
            section_path: 'Overview',
            body_text: 'Token file lives in data/secrets/provider-token.json.'
          }
        ],
        ragConfig: offlineRagConfig({
          contextualizationProvider: 'openai_compatible',
          contextualizationModel: 'ctx-model'
        }),
        upstreamConfig
      });
    } catch (err) {
      contextualizerError = String(err?.message || '');
    }
    assert(contextualizerError === 'contextualizer_timeout', `unexpected contextualizer timeout error: ${contextualizerError}`);
  } finally {
    global.fetch = originalFetch;
  }
}

function testCrLfSseParsing() {
  const payload =
    'data: {"choices":[{"delta":{"content":"hello"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":" world"}}]}\r\n\r\ndata: [DONE]\r\n\r\n';
  const shifted = shiftSseFrames(payload);
  assert(shifted.frames.length === 3, `expected 3 SSE frames got ${shifted.frames.length}`);
  assert(shifted.remaining === '', 'expected no remaining SSE tail');

  const deltas = extractSseDataLines(shifted.frames[0]).concat(extractSseDataLines(shifted.frames[1]));
  const done = extractSseDataLines(shifted.frames[2]);
  assert(deltas.length === 2, `expected 2 SSE data frames got ${deltas.length}`);
  assert(done[0] === '[DONE]', 'expected [DONE] SSE frame');
}

async function main() {
  testCrLfSseParsing();
  await testNormalizedChatCompletionUrls();
  await testAdapterTimeouts();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
