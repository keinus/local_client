/* eslint-disable no-console */
const {
  buildChatCompletionUrls,
  buildModelCatalogUrls,
  fetchModelCatalog,
  modelCatalogPayload,
  normalizeModelRows
} = require('../src/modelCatalog');
const { shiftSseFrames, extractSseDataLines } = require('../src/sse');
const { DEFAULT_API_PATHS } = require('../src/apiPaths');
const { codexProviderBaseUrl } = require('../src/agentic/codexConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function runBaseUrlSuite() {
  for (const [inputPath, apiRoot] of [
    ['', '/v1'],
    ['/v1', '/v1'],
    ['/v1/', '/v1'],
    ['/proxy/v1', '/proxy/v1'],
    ['/openai', '/openai'],
    ['/proxy/openai/', '/proxy/openai'],
    ['/tenant/inference', '/tenant/inference'],
    ['/v1/chat/completions', '/v1'],
    ['/proxy/openai/models', '/proxy/openai'],
    ['/tenant/inference/responses', '/tenant/inference']
  ]) {
    const baseUrl = `https://example.test${inputPath}`;
    const expectedRoot = `https://example.test${apiRoot}`;
    for (const apiPaths of [undefined, { ...DEFAULT_API_PATHS }]) {
      assert(buildModelCatalogUrls(baseUrl, apiPaths)[0] === `${expectedRoot}/models`, `model Base URL mismatch: ${inputPath}`);
      assert(buildChatCompletionUrls(baseUrl, apiPaths)[0] === `${expectedRoot}/chat/completions`, `chat Base URL mismatch: ${inputPath}`);
      assert(codexProviderBaseUrl({ baseUrl, model: 'oss-test', apiPaths }) === expectedRoot, `Codex Base URL mismatch: ${inputPath}`);
    }
  }
  const customPaths = {
    upstreamModelCatalogPath: '/llm/models',
    upstreamChatCompletionsPath: '/llm/chat/completions',
    upstreamResponsesPath: '/llm/responses'
  };
  for (const suffix of ['/proxy', '/proxy/llm', '/proxy/llm/models']) {
    const baseUrl = `https://example.test${suffix}`;
    assert(buildModelCatalogUrls(baseUrl, customPaths)[0] === 'https://example.test/proxy/llm/models', 'custom model path must be preserved');
    assert(buildChatCompletionUrls(baseUrl, customPaths)[0] === 'https://example.test/proxy/llm/chat/completions', 'custom chat path must be preserved');
    assert(codexProviderBaseUrl({ baseUrl, model: 'oss-test', apiPaths: customPaths }) === 'https://example.test/proxy/llm', 'custom Responses path must be preserved');
  }
  for (const [endpoint, apiPaths, catalogPath, responseRoot] of [
    ['/proxy/custom/catalog', { upstreamModelCatalogPath: '/custom/catalog' }, '/proxy/custom/catalog', '/proxy/v1'],
    ['/proxy/llm/responses', { upstreamResponsesPath: '/llm/responses' }, '/proxy/v1/models', '/proxy/llm']
  ] as const) {
    const baseUrl = `https://example.test${endpoint}`;
    assert(buildModelCatalogUrls(baseUrl, apiPaths)[0] === `https://example.test${catalogPath}`, `mixed custom model mapping changed: ${endpoint}`);
    assert(buildChatCompletionUrls(baseUrl, apiPaths)[0] === 'https://example.test/proxy/v1/chat/completions', `mixed custom chat mapping changed: ${endpoint}`);
    assert(codexProviderBaseUrl({ baseUrl, model: 'oss-test', apiPaths }) === `https://example.test${responseRoot}`, `mixed custom Responses mapping changed: ${endpoint}`);
  }
}

async function runModelCatalogSuite() {
  const customApiPaths = {
    upstreamModelCatalogPath: '/llm/models',
    upstreamChatCompletionsPath: '/llm/chat'
  };
  const catalogUrls = buildModelCatalogUrls('https://example.test');
  assert(catalogUrls.length === 1, 'model catalog should use a single configured endpoint');
  assert(catalogUrls[0] === 'https://example.test/v1/models', 'model catalog primary URL mismatch');
  assert(buildModelCatalogUrls('https://example.test/proxy/v1')[0] === 'https://example.test/proxy/v1/models',
    'model catalog must preserve the proxy prefix without duplicating the API root');
  const v1CatalogUrls = buildModelCatalogUrls('https://example.test/v1/chat/completions');
  assert(v1CatalogUrls.length === 1, 'legacy full chat endpoint should normalize to a single model endpoint');
  assert(v1CatalogUrls[0] === 'https://example.test/v1/models', 'legacy full chat endpoint should map through configured model path');
  const customCatalogUrls = buildModelCatalogUrls('https://example.test/proxy', customApiPaths);
  assert(customCatalogUrls.length === 1, 'custom model catalog should use configured path mapping');
  assert(customCatalogUrls[0] === 'https://example.test/proxy/llm/models', 'custom model catalog URL mismatch');

  const chatUrls = buildChatCompletionUrls('https://example.test');
  assert(chatUrls.length === 1, 'chat completion should use a single configured endpoint');
  assert(chatUrls[0] === 'https://example.test/v1/chat/completions', 'chat completion should append the configured path');
  const customChatUrls = buildChatCompletionUrls('https://example.test/proxy', customApiPaths);
  assert(customChatUrls[0] === 'https://example.test/proxy/llm/chat', 'custom chat completion URL mismatch');
  assert(
    buildChatCompletionUrls('https://example.test/v1/chat/completions')[0] === 'https://example.test/v1/chat/completions',
    'legacy full chat endpoint should not duplicate the configured path'
  );
  const openWebUiApiPaths = {
    upstreamModelCatalogPath: '/api/v1/models',
    upstreamChatCompletionsPath: '/api/chat/completions'
  };
  assert(
    buildModelCatalogUrls('https://example.test/api/v1/models', openWebUiApiPaths)[0] === 'https://example.test/api/v1/models',
    'Open WebUI model endpoint should be represented by the active upstream model path'
  );
  assert(
    buildChatCompletionUrls('https://example.test/api/v1/models', openWebUiApiPaths)[0] === 'https://example.test/api/chat/completions',
    'Open WebUI chat endpoint should be represented by the active upstream chat path'
  );
  let openWebUiRequestedUrl = '';
  const openWebUiFetched = await fetchModelCatalog({
    baseUrl: 'https://example.test',
    token: '',
    timeoutMs: 1000,
    apiPaths: openWebUiApiPaths,
    fetchImpl: async (url) => {
      openWebUiRequestedUrl = String(url);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [{ id: 'openwebui-model' }] })
      };
    }
  });
  assert(openWebUiRequestedUrl === 'https://example.test/api/v1/models', 'Open WebUI active model path should be used for catalog fetch');
  assert(openWebUiFetched.models[0].id === 'openwebui-model', 'Open WebUI catalog fetch should return served models');
  const staleOpenWebUiApiPaths = {
    upstreamModelCatalogPath: '/api/v1/models',
    upstreamChatCompletionsPath: '/api/chat/completions',
    upstreamOpenWebUiModelCatalogPath: '/legacy/openwebui/models',
    upstreamOpenWebUiChatCompletionsPath: '/legacy/openwebui/chat',
    upstreamOpenWebUiV1ChatCompletionsPath: '/legacy/openwebui/v1/chat'
  };
  assert(
    buildModelCatalogUrls('https://example.test/legacy/openwebui/chat', staleOpenWebUiApiPaths)[0] === 'https://example.test/legacy/openwebui/chat/api/v1/models',
    'removed Open WebUI path keys should not participate in catalog URL compatibility mapping'
  );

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
  assert(rows[0].contextWindowSource === 'provider', 'advertised context window should retain provider provenance');
  assert(rows[1].id === 'm2', 'name should be accepted as model id');
  assert(rows[1].contextWindow === null, 'missing context window must remain unknown instead of assuming 128K');
  assert(rows[1].contextWindowSource === 'unknown', 'missing context window provenance should be unknown');

  let requestedUrl = '';
  const fetched = await fetchModelCatalog({
    baseUrl: 'https://example.test/proxy',
    token: 'token',
    timeoutMs: 1000,
    apiPaths: customApiPaths,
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
  assert(requestedUrl === 'https://example.test/proxy/llm/models', 'fetch should use configured model URL');
  assert(fetched.models[0].id === 'served-model', 'fetched model id mismatch');

  const payload = modelCatalogPayload(fetched.models, 'fallback-model');
  assert(payload.object === 'list', 'model payload object mismatch');
  assert(payload.data[0].id === 'served-model', 'model payload id mismatch');

  let missingCatalogUrl = false;
  try {
    await fetchModelCatalog({
      baseUrl: 'not-a-url',
      token: '',
      timeoutMs: 1000,
      fetchImpl: async () => {
        throw new Error('unexpected_fetch_for_missing_catalog_url');
      }
    });
  } catch (err) {
    missingCatalogUrl = String(err?.message || '').includes('upstream_model_catalog_url_missing');
  }
  assert(missingCatalogUrl, 'invalid model catalog base URL should fail before fetch');
}

function runSseSuite() {
  const shifted = shiftSseFrames('data: {"a":1}\n\n:data ignored\ndata: [DONE]\n\npartial');
  assert(shifted.frames.length === 2, 'SSE frame count mismatch');
  assert(shifted.remaining === 'partial', 'SSE remaining mismatch');
  assert(extractSseDataLines(shifted.frames[0])[0] === '{"a":1}', 'SSE data extraction mismatch');
  assert(extractSseDataLines(shifted.frames[1])[0] === '[DONE]', 'SSE done extraction mismatch');
}

async function main() {
  runBaseUrlSuite();
  await runModelCatalogSuite();
  runSseSuite();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
