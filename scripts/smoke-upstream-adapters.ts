/* eslint-disable no-console */
const {
  buildChatCompletionUrls,
  buildModelCatalogUrls,
  fetchModelCatalog,
  modelCatalogPayload,
  normalizeModelRows
} = require('../src/modelCatalog');
const { shiftSseFrames, extractSseDataLines } = require('../src/sse');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function runModelCatalogSuite() {
  const catalogUrls = buildModelCatalogUrls('https://example.test/api');
  assert(catalogUrls.length === 1, 'model catalog should use a single configured endpoint');
  assert(catalogUrls[0] === 'https://example.test/api/v1/models', 'model catalog primary URL mismatch');
  const v1CatalogUrls = buildModelCatalogUrls('https://example.test/v1');
  assert(v1CatalogUrls.length === 1, 'OpenAI-compatible model catalog should not add fallback endpoints');
  assert(v1CatalogUrls[0] === 'https://example.test/v1/models', 'model catalog /v1 URL mismatch');

  const chatUrls = buildChatCompletionUrls('https://example.test/v1');
  assert(chatUrls.length === 1, 'chat completion should use a single configured endpoint');
  assert(chatUrls[0] === 'https://example.test/v1/chat/completions', 'chat completion /v1 URL mismatch');
  const openWebUiChatUrls = buildChatCompletionUrls('https://example.test/api');
  assert(openWebUiChatUrls.length === 1, 'Open WebUI chat completion should not add fallback endpoints');
  assert(openWebUiChatUrls[0] === 'https://example.test/api/chat/completions', 'chat completion /api URL mismatch');
  assert(buildChatCompletionUrls('https://example.test').length === 0, 'root upstream URL should not imply a chat endpoint');

  const rows = normalizeModelRows({
    data: [
      {
        id: 'm1',
        owned_by: 'local',
        info: {
          meta: {
            description: 'Model One',
            context_length: 8192,
            max_output_tokens: 1024,
            parameter_size: '7B'
          }
        }
      },
      { id: 'm1' },
      { name: 'm2', details: { family: 'llama' } }
    ]
  });
  assert(rows.length === 2, 'model rows should be deduplicated and normalized');
  assert(rows[0].contextWindow === 8192, 'context window should be extracted');
  assert(rows[1].id === 'm2', 'name should be accepted as model id');

  let requestedUrl = '';
  const fetched = await fetchModelCatalog({
    baseUrl: 'https://example.test/api',
    token: 'token',
    timeoutMs: 1000,
    fetchImpl: async (url, options) => {
      requestedUrl = url;
      assert(options.headers.Authorization === 'Bearer token', 'authorization header missing');
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [{ id: 'served-model', owned_by: 'test' }] })
      };
    }
  });
  assert(requestedUrl === 'https://example.test/api/v1/models', 'fetch should use normalized model URL');
  assert(fetched.models[0].id === 'served-model', 'fetched model id mismatch');

  const payload = modelCatalogPayload(fetched.models, 'fallback-model');
  assert(payload.object === 'list', 'model payload object mismatch');
  assert(payload.data[0].id === 'served-model', 'model payload id mismatch');

  let missingCatalogUrl = false;
  try {
    await fetchModelCatalog({
      baseUrl: 'https://example.test',
      token: '',
      timeoutMs: 1000,
      fetchImpl: async () => {
        throw new Error('unexpected_fetch_for_missing_catalog_url');
      }
    });
  } catch (err) {
    missingCatalogUrl = String(err?.message || '').includes('upstream_model_catalog_url_missing');
  }
  assert(missingCatalogUrl, 'unsupported model catalog base URL should fail before fetch');
}

function runSseSuite() {
  const shifted = shiftSseFrames('data: {"a":1}\n\n:data ignored\ndata: [DONE]\n\npartial');
  assert(shifted.frames.length === 2, 'SSE frame count mismatch');
  assert(shifted.remaining === 'partial', 'SSE remaining mismatch');
  assert(extractSseDataLines(shifted.frames[0])[0] === '{"a":1}', 'SSE data extraction mismatch');
  assert(extractSseDataLines(shifted.frames[1])[0] === '[DONE]', 'SSE done extraction mismatch');
}

async function main() {
  await runModelCatalogSuite();
  runSseSuite();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
