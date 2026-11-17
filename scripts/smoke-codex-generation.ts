import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createChatService } = require('../src/chatService');
const { defaultConfig } = require('../src/config');
const { ensureDataLayout } = require('../src/paths');
const { chatCompletion } = require('../src/llmClient');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { initWiki, createWikiDoc, rebuildWikiSearchIndex } = require('../src/wikiStore');
const { closeWikiSearchDbs } = require('../src/wikiSearchStore');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');
const { installCodexGeneration, shutdownCodexGeneration } = require('../src/codexGeneration');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-generation-'));
  let onBlockedRequest;
  let providerFailure;
  const blocked = new Promise<void>((resolve) => { onBlockedRequest = resolve; });
  const provider = await startCodexResponseServer(({ body, res }) => {
    const unexpectedTools = (body.tools || []).filter(tool => tool.name !== 'request_user_input');
    if (unexpectedTools.length) providerFailure = new Error('Unexpected generation tools: ' + unexpectedTools.map(tool => tool.name).join(', '));
    if (JSON.stringify(body.input).includes('cancel this request')) {
      onBlockedRequest();
      return;
    }
    if (JSON.stringify(body.input).includes('limit this request')) {
      replyCodexText(res, 'Partial answer.', 'max_output_tokens');
      return;
    }
    replyCodexText(res, body.text?.format?.type === 'json_schema' ? '{"title":"Wiki"}' : 'Codex chat reply');
  });
  let service;
  try {
    installCodexGeneration(dataRoot);
    ensureDataLayout(dataRoot);
    const config = defaultConfig();
    config.upstream.baseUrl = provider.baseUrl;
    config.upstream.model = 'oss-test';
    config.rag.enabledDefault = false;
    Object.assign(config.wiki, { searchSyncMode: 'manual', semanticSearchEnabled: false, annEnabled: false, embeddingProvider: 'disabled' });
    initWiki(dataRoot, config);
    createWikiDoc(dataRoot, { layer: 'wiki', type: 'concept', path: 'wiki/concepts/axle-check.md',
      title: 'Axle Calibration', bodyMarkdown: '# Axle Calibration\n\nThe calibration reference is CODEX_RAG_EVIDENCE_2374.' }, config);
    assert((await rebuildWikiSearchIndex(dataRoot, {}, config)).ok);
    service = createChatService({ dataRoot, getRuntimeState: () => ({ appliedConfig: config }), onLog: () => {} });
    const signal = AbortSignal.timeout(30000);
    const chat = await service.request({ model: 'oss-test', stream: true, metadata: { rag: { enabled: false } },
      messages: [{ role: 'system', content: 'Chat fixture instructions' }, { role: 'user', content: 'First question' },
        { role: 'assistant', content: 'Earlier answer' }, { role: 'user', content: 'Latest question' }]
    }, { signal });
    assert.equal(chat.status, 200);
    const streamed = await chat.text();
    assert.match(streamed, /Codex chat reply/);
    assert.match(streamed, /data: \[DONE\]/);
    assert.match(JSON.stringify(provider.requests[0].body), /Chat fixture instructions/);
    assert.match(JSON.stringify(provider.requests[0].body.input), /Earlier answer/);
    assert.match(JSON.stringify(provider.requests[0].body.input), /Latest question/);
    assert.equal(provider.requests[0].url, '/v1/responses', 'saved default paths must not duplicate the API prefix');

    const runtime = { baseUrl: provider.baseUrl, model: 'oss-test' };
    const schema = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false };
    const wiki = await chatCompletion({ runtime, signal, body: { model: runtime.model,
      messages: [{ role: 'system', content: 'Use wiki:fixture as citation.' }, { role: 'user', content: 'Generate a wiki title.' }],
      max_tokens: 256,
      response_format: { type: 'json_schema', json_schema: { name: 'wiki', schema, strict: true } }
    } });
    assert.deepEqual(JSON.parse(wiki.completion.content), { title: 'Wiki' });
    assert.deepEqual(provider.requests[1].body.text.format.schema, schema);
    assert.equal(provider.requests[1].body.max_output_tokens, 256);
    assert.match(JSON.stringify(provider.requests[1].body), /wiki:fixture/);
    const rag = await service.request({ model: runtime.model, stream: false, metadata: { rag: { enabled: true } },
      messages: [{ role: 'user', content: 'Find the Axle Calibration reference.' }]
    }, { signal });
    assert.equal(rag.status, 200);
    assert.equal((await rag.json()).choices[0].message.content, 'Codex chat reply');
    assert.match(JSON.stringify(provider.requests[2].body), /CODEX_RAG_EVIDENCE_2374/);
    assert.match(JSON.stringify(provider.requests[2].body), /wiki\/concepts\/axle-check\.md/);

    const limited = await chatCompletion({ runtime, signal, body: { model: runtime.model,
      max_tokens: 16, messages: [{ role: 'user', content: 'limit this request' }] } });
    assert.equal(limited.completion.finishReason, 'length');
    assert.equal(limited.completion.content, 'Partial answer.');
    const cancel = new AbortController();
    const pending = chatCompletion({ runtime, signal: AbortSignal.any([cancel.signal, signal]), body: { model: runtime.model,
      messages: [{ role: 'user', content: 'cancel this request' }] } });
    await Promise.race([blocked, pending.then(() => assert.fail('cancel fixture returned early'))]);
    cancel.abort('user_cancel');
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(provider.requests.length, 5);
    const token = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJzbW9rZSJ9.fixture';
    for (const prefix of ['/openai', '/proxy/openai', '/tenant/inference']) {
      for (const maxTokens of [undefined, 64]) {
        const result = await chatCompletion({
          runtime: { ...runtime, baseUrl: new URL(prefix, provider.baseUrl).href, token, apiPaths: config.apiPaths },
          signal: AbortSignal.timeout(30000),
          body: { model: runtime.model, messages: [{ role: 'user', content: 'Base URL fixture' }],
            ...(maxTokens ? { max_tokens: maxTokens } : {}) }
        });
        assert.equal(result.completion.content, 'Codex chat reply');
        const request = provider.requests.at(-1);
        assert.equal(request.url, `${prefix}/responses`, 'native and gateway requests must preserve the entered Base URL');
        assert.equal(request.authorization, `Bearer ${token}`, 'JWT must reach the configured host as a Bearer token');
        if (maxTokens) assert.equal(request.body.max_output_tokens, maxTokens);
      }
    }
    if (providerFailure) throw providerFailure;
    console.log('PASS: Chat streaming, RAG citations, Wiki schemas, token limits and cancellation through Codex');
  } finally {
    await shutdownCodexGeneration();
    await service?.closeAsync();
    await provider.close();
    await closeWikiSearchDbs(dataRoot);
    closeAllAppDbs();
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

void main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
