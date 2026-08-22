/* eslint-disable no-console */
const { defaultConfig } = require('../src/config');
const { startProviderServer } = require('../src/providerServer');
const { retrySearchIndexQueue } = require('../src/wikiStore');
const { tempDataRoot, assert } = require('./wiki-smoke-utils');

function waitForListening(server) {
  if (server.listening) return Promise.resolve();
  return new Promise((resolve) => server.once('listening', resolve));
}

async function closeServer(server) {
  if (!server?.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
  });
}

async function postJson(baseUrl, path, body, headers: any = {}) {
  const resp = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers
    },
    body: JSON.stringify(body)
  });
  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { resp, json };
}

async function getJson(baseUrl, path, headers: any = {}) {
  const resp = await fetch(`${baseUrl}${path}`, {
    method: 'GET',
    headers
  });
  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { resp, json };
}

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-rest-api');
  const config = defaultConfig();
  config.provider.listenHost = '127.0.0.1';
  config.provider.port = 0;
  config.provider.rateLimitRpm = 0;
  config.apiPaths.providerModelsPath = '/local/v9/models';
  config.apiPaths.providerChatCompletionsPath = '/local/v9/chat/completions';
  config.apiPaths.providerWikiDocsPath = '/local/wiki/docs';
  config.apiPaths.providerWikiQueryPath = '/local/wiki/query';
  config.upstream.baseUrl = '';
  config.upstream.model = 'local-mvp-model';
  config.wiki.semanticSearchEnabled = false;

  const logs = [];
  const providerKey = 'internal-provider-key';
  const server = startProviderServer({
    host: config.provider.listenHost,
    port: config.provider.port,
    providerKey,
    getRuntimeState: () => ({
      appliedConfig: config,
      upstreamToken: 'stored-upstream-token'
    }),
    dataRoot,
    onLog: (line) => logs.push(line),
    historyStore: null
  });

  try {
    await waitForListening(server);
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const legacyModels = await getJson(baseUrl, '/v1/models', { Authorization: `Bearer ${providerKey}` });
    assert(legacyModels.resp.status === 404, 'legacy provider model route should be disabled when apiPaths override it');
    const customModels = await getJson(baseUrl, config.apiPaths.providerModelsPath, { Authorization: `Bearer ${providerKey}` });
    assert(customModels.resp.status === 200, `custom provider model route expected 200 got ${customModels.resp.status}`);

    const rejectedAuth = await postJson(baseUrl, config.apiPaths.providerWikiDocsPath, {
      path: 'wiki/rest/auth.md',
      bodyMarkdown: '# Auth'
    }, { Authorization: 'Bearer external-token' });
    assert(rejectedAuth.resp.status === 400, 'wiki docs should reject external auth header');
    assert(rejectedAuth.json?.error?.code === 'auth_header_not_supported', 'auth header rejection code mismatch');

    const rejectedRuntime = await postJson(baseUrl, config.apiPaths.providerWikiQueryPath, {
      query: 'token test',
      model: 'external-model'
    });
    assert(rejectedRuntime.resp.status === 400, 'wiki query should reject external runtime input');
    assert(rejectedRuntime.json?.error?.code === 'external_runtime_input_not_allowed', 'runtime input rejection code mismatch');

    const created = await postJson(baseUrl, config.apiPaths.providerWikiDocsPath, {
      mode: 'upsert',
      path: 'wiki/rest/alpha.md',
      title: 'Alpha REST Document',
      summary: 'REST-created wiki document',
      tags: ['rest', 'api'],
      bodyMarkdown: '# Alpha REST Document\n\nAlpha REST integration content for retrieval.'
    });
    assert(created.resp.status === 201, `wiki doc create expected 201 got ${created.resp.status}`);
    assert(created.json?.ok === true, 'wiki doc create should return ok');
    assert(created.json?.doc?.path === 'wiki/rest/alpha.md', 'created wiki path mismatch');

    const updated = await postJson(baseUrl, config.apiPaths.providerWikiDocsPath, {
      mode: 'upsert',
      path: 'wiki/rest/alpha.md',
      title: 'Alpha REST Document Updated',
      bodyMarkdown: '# Alpha REST Document Updated\n\nAlpha REST integration content for retrieval and update.'
    });
    assert(updated.resp.status === 200, `wiki doc upsert expected 200 got ${updated.resp.status}`);
    assert(updated.json?.action === 'updated', 'upsert should update existing doc');

    const invalidPath = await postJson(baseUrl, config.apiPaths.providerWikiDocsPath, {
      path: 'raw/rest/not-allowed.md',
      bodyMarkdown: '# Invalid'
    });
    assert(invalidPath.resp.status === 400, 'wiki docs should reject non-wiki path');
    assert(invalidPath.json?.error?.code === 'invalid_wiki_path', 'invalid path code mismatch');

    const indexed = await retrySearchIndexQueue(dataRoot, { limit: 1000 }, config.wiki);
    assert(indexed?.ok, `wiki search queue should drain before query: ${JSON.stringify(indexed?.errors || [])}`);

    const query = await postJson(baseUrl, config.apiPaths.providerWikiQueryPath, {
      query: 'Alpha REST integration',
      topK: 5
    });
    assert(query.resp.status === 200, `wiki query expected 200 got ${query.resp.status}`);
    assert(query.json?.ok === true, 'wiki query should return ok');
    assert(typeof query.json?.answer === 'string' && query.json.answer.length > 0, 'wiki query answer missing');
    assert(Array.isArray(query.json?.citations), 'wiki query citations missing');
    assert(query.json.citations.some((row) => row.path === 'wiki/rest/alpha.md'), 'wiki query should cite created doc');

    console.log(JSON.stringify({ ok: true, citations: query.json.citations.length, logs: logs.length }));
  } finally {
    await closeServer(server);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
