import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createChatService } = require('../src/chatService');
const { defaultConfig } = require('../src/config');
const { registerIpc, __test: ipcTest } = require('../src/ipc');
const { createRuntimeState } = require('../src/runtimeState');
const { ensureDataLayout } = require('../src/paths');
const { chatCompletion } = require('../src/llmClient');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { initWiki, createWikiDoc, rebuildWikiSearchIndex } = require('../src/wikiStore');
const { closeWikiSearchDbs } = require('../src/wikiSearchStore');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');
const { installCodexGeneration, shutdownCodexGeneration } = require('../src/codexGeneration');

function responseInstructions(body) {
  return [body.instructions, ...body.input
    .filter(({ role }) => role === 'developer' || role === 'system')
    .flatMap(({ content }) => content.map(({ text }) => text))].filter(Boolean).join('\n');
}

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
  let ipc;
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
    const runtimeState = createRuntimeState(dataRoot, config);
    const history = [];
    const historyStore = { appendMessage: (message) => history.push(message) };
    service = createChatService({ dataRoot, getRuntimeState: () => runtimeState, historyStore, onLog: () => {} });
    const handlers = new Map();
    ipc = registerIpc({ runtimeState, chatService: service, dataRoot, logFile: '', historyStore,
      ipcMainDelegate: { handle: (channel, handler) => handlers.set(channel, handler) }
    });
    const event = { senderFrame: { url: ipcTest.trustedRendererUrl() } };
    const ragRequest = { model: 'oss-test', stream: false, metadata: { rag: { enabled: true } },
      messages: [{ role: 'user', content: 'Find the Axle Calibration reference.' }]
    };
    const prepareRag = (request) => handlers.get('provider:prepare-rag-chat')(event, request);
    const baselinePrepared = await prepareRag(ragRequest);
    const personalMarker = 'Put the main point first.';
    const personalPrompt = `${personalMarker}\nInclude the exact terms used by the user.`;
    const savePersonalPrompt = (value) => handlers.get('config:save')(event, {
      config: { ...config, chat: { personalSystemPrompt: value } }
    });
    await savePersonalPrompt(personalPrompt);
    const signal = AbortSignal.timeout(30000);
    const chat = await service.request({ model: 'oss-test', stream: true, metadata: { rag: { enabled: false } },
      messages: [{ role: 'system', content: 'Chat fixture instructions' }, { role: 'user', content: 'First question' },
        { role: 'assistant', content: 'Earlier answer' }, { role: 'user', content: 'Latest question' }]
    }, { signal });
    assert.equal(chat.status, 200);
    const streamed = await chat.text();
    assert.match(streamed, /Codex chat reply/);
    assert.match(streamed, /data: \[DONE\]/);
    const chatInstructions = responseInstructions(provider.requests[0].body);
    assert.match(chatInstructions, /Chat fixture instructions/);
    assert.equal(chatInstructions.split(personalPrompt).length - 1, 1,
      'the next chat must include the saved prompt exactly once as a system instruction');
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
    assert(!JSON.stringify(provider.requests[1].body).includes(personalMarker), 'independent Wiki calls must use their own system instructions');
    const rag = await service.request(ragRequest, { signal });
    assert.equal(rag.status, 200);
    assert.equal((await rag.json()).choices[0].message.content, 'Codex chat reply');
    assert.match(JSON.stringify(provider.requests[2].body), /CODEX_RAG_EVIDENCE_2374/);
    assert.match(JSON.stringify(provider.requests[2].body), /wiki\/concepts\/axle-check\.md/);
    assert.equal(responseInstructions(provider.requests[2].body).split(personalPrompt).length - 1, 1);

    const prepared = await prepareRag(ragRequest);
    assert(prepared.ragTrace.non_rag_prompt_tokens > baselinePrepared.ragTrace.non_rag_prompt_tokens,
      'RAG preparation must reserve input tokens for the personal prompt');
    assert(!JSON.stringify(prepared.messages).includes(personalMarker), 'RAG preparation must reserve the prompt without inserting it into returned messages');
    const preparedChat = await handlers.get('provider:test-chat')(event, {
      ...ragRequest, messages: prepared.messages,
      metadata: { rag: { enabled: true, applied: true }, rag_trace: prepared.ragTrace }
    });
    assert.equal(preparedChat.status, 200);
    const preparedInstructions = responseInstructions(provider.requests[3].body);
    assert.match(preparedInstructions, /CODEX_RAG_EVIDENCE_2374/);
    assert.equal(preparedInstructions.split(personalPrompt).length - 1, 1);
    assert(history.length > 0 && history.every(({ role, content }) =>
      (role === 'user' || role === 'assistant') && !content.includes(personalMarker)), 'personal instructions must stay out of chat history');

    await savePersonalPrompt(' \n ');
    const clearedChat = await service.request({ ...ragRequest, metadata: { rag: { enabled: false } } }, { signal });
    assert.equal(clearedChat.status, 200);
    await clearedChat.json();
    assert(!JSON.stringify(provider.requests[4].body).includes(personalMarker), 'blanking the saved prompt must remove it from the next chat');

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
    assert.equal(provider.requests.length, 7);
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
    console.log('PASS: Personal system instructions, Chat streaming, RAG citations, Wiki schemas, token limits and cancellation through Codex');
  } finally {
    await ipc?.beginShutdown();
    await shutdownCodexGeneration();
    await service?.closeAsync();
    await provider.close();
    await closeWikiSearchDbs(dataRoot);
    closeAllAppDbs();
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

void main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
