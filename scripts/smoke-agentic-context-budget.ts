const assert = require('node:assert/strict');
const { fetchLmStudioModels, loadedModelContext, lmStudioModelsUrl } = require('../src/lmStudioContext');
const { fetchModelCatalog } = require('../src/modelCatalog');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { resolveAuthoritativeContextWindowTokens } = require('../src/agentic/runtime/contextRecovery');
const { compactMessagesForContinuation, sanitizeToolPairsForContinuation } = require('../src/agentic/runtime/contextCompressor');
const { estimateBudgetInputTokens, calibratedInputTokenScale, truncationContextPressure } = require('../src/agentic/runtime/contextBudget');
const { estimateChatBodyTokens } = require('../src/contextWindow/tokenEstimation');
const { requestToolChat } = require('../src/agentic/openAiToolClient');

const model = 'qwen3.8-27b@q4_k_s';
const server = { baseUrl: 'http://127.0.0.1:1234/v1', model };
const catalog = (length = 65536) => ({ models: [{ type: 'llm', key: model, max_context_length: 262144,
  loaded_instances: [{ id: 'loaded-qwen', config: { context_length: length } }] }] });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const stream = (finishReason = 'stop', usage = { prompt_tokens: 40000, completion_tokens: 10 }) => new Response([
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: finishReason === 'length' ? { reasoning_content: 'unfinished reasoning' } : { content: '검증 완료' }, finish_reason: finishReason }] })}\n\n`,
  `data: ${JSON.stringify({ choices: [], usage })}\n\n`,
  'data: [DONE]\n\n'
].join(''), { headers: { 'content-type': 'text/event-stream' } });

async function main() {
  assert.equal(lmStudioModelsUrl({ baseUrl: 'https://api.example.com/v1' }), '');
  assert.equal(lmStudioModelsUrl({ baseUrl: 'https://example.com/proxy/v1', contextWindowProvider: 'lmstudio' }), 'https://example.com/proxy/api/v1/models');
  assert.equal(loadedModelContext(catalog(), model).contextWindowTokens, 65536);
  const toggled = { models: [{ ...catalog().models[0], capabilities: { reasoning: { allowed_options: ['off', 'on'] } } }] };
  assert.deepEqual(loadedModelContext(toggled, model).reasoningOptions, ['off', 'on']);
  assert.equal(loadedModelContext(catalog(), 'other'), null);
  const unloaded = catalog();
  unloaded.models[0].loaded_instances = [];
  assert.equal(loadedModelContext(unloaded, model), null, 'theoretical capacity cannot replace an unloaded instance');
  const multi = catalog();
  multi.models[0].loaded_instances.push({ id: 'small', config: { context_length: 4096 } });
  assert.equal(loadedModelContext(multi, model).contextWindowTokens, 4096);
  assert.equal(loadedModelContext(multi, 'loaded-qwen').contextWindowTokens, 65536);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(fetchLmStudioModels(server, { signal: abort.signal, fetchImpl: async (_url, init) => { init.signal.throwIfAborted(); } }));
  assert.equal(await fetchLmStudioModels(server, { fetchImpl: async () => json({}, 404) }), null);

  const refreshed = await fetchModelCatalog({ ...server, token: '', fetchImpl: async (url) => String(url).includes('/api/v1/models')
    ? json(catalog()) : json({ data: [{ id: model, object: 'model', context_length: 262144 }] }) });
  assert.equal(refreshed.models[0].contextWindow, 65536);
  assert.equal(refreshed.models[0].contextWindowProvider, 'lmstudio');
  const calls = [];
  const events = [];
  const agent = new PrivateAgentRuntime({ onEvent: event => events.push(event) });
  const fetchImpl = async (url, init: any = {}) => {
    calls.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
    return init.method === 'GET' ? json(catalog()) : stream();
  };
  const prepared = await agent.prepareProviderContext(server, { fetchImpl });
  assert.equal(resolveAuthoritativeContextWindowTokens({ runtime: prepared }), 65536);
  assert.equal(resolveAuthoritativeContextWindowTokens({ runtime: { ...prepared, modelMeta: { context_length: 4096 } } }), 65536, 'fresh loaded capacity overrides stale catalog metadata');
  assert.equal(resolveAuthoritativeContextWindowTokens({ runtime: { ...prepared, contextWindowTokens: 32768 } }), 32768);
  assert.equal(resolveAuthoritativeContextWindowTokens({ runtime: { ...prepared, contextWindowTokens: 262144 } }), 65536);
  assert.equal(resolveAuthoritativeContextWindowTokens({ runtime: { ...prepared, model: 'other' } }), 0);
  await agent.prepareProviderContext(server, { fetchImpl });
  assert.equal(calls.length, 1, 'discovery is cached between immediate tool retries');
  agent.providerContextCache.clear();
  const reloaded = await agent.prepareProviderContext(server, { fetchImpl: async () => json(catalog(32768)) });
  assert.equal(resolveAuthoritativeContextWindowTokens({ runtime: reloaded }), 32768);
  agent.providerContextCache.clear();

  const prompt = `START ${'k'.repeat(160000)} END`;
  const call = { id: 'read-1', type: 'function', function: { name: 'read_file', arguments: '{"path":"src/planner.ts"}' } };
  const history = [{ role: 'user', content: prompt },
    { role: 'assistant', content: '', reasoning_content: 'long reasoning '.repeat(7000), tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, name: 'read_file', content: 'verified code '.repeat(1000) }];
  const compressed = compactMessagesForContinuation(history, { maxChars: 12000, preserveLatestUser: true });
  assert.equal(compressed.messages.find(row => row.role === 'user' && !row.agenticInternal).content, prompt);
  assert.deepEqual(sanitizeToolPairsForContinuation(compressed.messages).messages, compressed.messages);
  assert(JSON.stringify(compressed.messages).length < JSON.stringify(history).length - 80000, 'reasoning history must actually shrink');

  agent.systemMessage = { role: 'system', content: 'Verify the supplied material.' };
  agent.messages = history;
  await agent.requestToolChatWithFallback({ runtime: server, tools: [], toolChoice: 'none', fetchImpl }, 1);
  const outbound = calls.filter(row => row.body).at(-1).body;
  assert(outbound.messages.some(row => row.role === 'user' && row.content === prompt));
  assert.equal(outbound.stream_options.include_usage, true);
  assert(estimateBudgetInputTokens(outbound, prepared) <= 65536 - 8192);
  assert(events.some(event => event.type === 'context_compression' && event.output.phase === 'completed'));
  assert(events.some(event => event.type === 'context_usage' && event.output.contextWindowKnown && event.output.estimateMethod === 'conservative_heuristic'));
  assert(events.some(event => event.type === 'model_usage' && event.output.available));

  assert.equal(calibratedInputTokenScale(1.15, 50, 500), 1.15, 'small prompt overhead must not distort long prompt calibration');
  assert(calibratedInputTokenScale(1.15, 40000, 50000) > 1.3);
  assert(truncationContextPressure({ contextWindowTokens: 65536, usage: { available: true, inputTokens: 65424, outputTokens: 110 } }));
  assert(!truncationContextPressure({ contextWindowTokens: 65536, estimatedInputTokens: 12000, usage: { available: true, inputTokens: 10000, outputTokens: 512 } }), 'an ordinary output cap must not discard history');

  const saturated = new PrivateAgentRuntime({});
  saturated.systemMessage = { role: 'system', content: 'Summarize the supplied material.' };
  const shorterPrompt = `START ${'k'.repeat(120000)} END`;
  saturated.messages = [{ role: 'user', content: shorterPrompt }, { role: 'assistant', content: 'prior findings '.repeat(4000) }];
  const requests = [];
  const params = { runtime: { baseUrl: 'http://context-budget.invalid/v1', model: 'smoke-model', contextWindowTokens: 65536 }, tools: [], toolChoice: 'none',
    fetchImpl: async (_url, init: any) => {
      requests.push(JSON.parse(init.body));
      return stream(requests.length === 1 ? 'length' : 'stop', requests.length === 1 ? { prompt_tokens: 65424, completion_tokens: 110 } : { prompt_tokens: 40100, completion_tokens: 10 });
    } };
  const truncated = await saturated.requestToolChatWithFallback(params, 1);
  assert.equal(truncated.finishReason, 'length');
  assert(await saturated.recoverTruncatedContext(truncated, 1));
  await saturated.recover('truncation', 1);
  await saturated.requestToolChatWithFallback(params, 2);
  assert.notDeepEqual(requests[0], requests[1], 'capacity recovery must not replay the saturated request');
  assert(estimateChatBodyTokens(requests[1]) < estimateChatBodyTokens(requests[0]));
  assert.equal(requests[1].messages.find(row => row.content === shorterPrompt).content, shorterPrompt);

  // A provider need only implement chat completions. Neither a model catalog
  // nor usage reporting is required for Agentic to run and recover.
  const unknownEvents = [], unknownRequests = [];
  const unknown = new PrivateAgentRuntime({ onEvent: event => unknownEvents.push(event) });
  unknown.systemMessage = { role: 'system', content: 'Continue the task.' };
  unknown.messages = [{ role: 'user', content: prompt },
    { role: 'assistant', content: 'prior observations '.repeat(4000) }];
  const unknownParams = { runtime: { baseUrl: 'https://chat-only-provider.invalid/v1', model: 'custom-model' }, tools: [], toolChoice: 'none',
    fetchImpl: async (url, init: any) => {
      assert.equal(init.method, 'POST', 'chat-only provider must not receive metadata requests');
      assert(String(url).endsWith('/v1/chat/completions'));
      const body = JSON.parse(init.body);
      assert.equal(body.stream_options, undefined, 'unverified provider must not receive usage options');
      unknownRequests.push(body);
      return stream(unknownRequests.length < 3 ? 'length' : 'stop', null);
    } };
  for (let step = 1; step <= 3; step++) {
    const response = await unknown.requestToolChatWithFallback(unknownParams, step);
    if (step === 3) { assert.equal(response.finishReason, 'stop'); break; }
    assert.equal(await unknown.recoverTruncatedContext(response, step), step === 2);
    await unknown.recover('truncation', step);
  }
  assert(unknownRequests.every(body => body.messages.some(row => row.content === prompt)));
  assert(estimateChatBodyTokens(unknownRequests[2]) < estimateChatBodyTokens(unknownRequests[1]));
  assert(unknownEvents.filter(event => event.type === 'context_usage').every(event => event.output.contextWindowKnown === false));
  assert(unknownEvents.filter(event => event.type === 'model_usage').every(event => event.output.available === false));
  assert.equal(unknown.providerTokenScales.size, 0);
  const unknownSmall = new PrivateAgentRuntime({});
  unknownSmall.messages = [{ role: 'user', content: '작은 요청' }];
  const unknownSmallResponse = await unknownSmall.requestToolChatWithFallback({ ...unknownParams,
    fetchImpl: async () => stream('length', null) }, 1);
  await unknownSmall.recover('truncation', 1);
  assert.equal(await unknownSmall.recoverTruncatedContext(unknownSmallResponse, 2), false,
    'unknown capacity must not turn an unclassified output cap into an input-limit error');

  const unavailable = new PrivateAgentRuntime({});
  unavailable.messages = [{ role: 'user', content: '테스트' }];
  let discoveryCalls = 0, generationCalls = 0;
  const unavailableFetch = async (_url, init: any) => {
    if (init.method === 'GET') { discoveryCalls++; return json({ error: 'not supported' }, 404); }
    generationCalls++;
    assert.equal(JSON.parse(init.body).stream_options, undefined);
    return stream('stop', null);
  };
  const unavailableParams = { runtime: server, tools: [], toolChoice: 'none', fetchImpl: unavailableFetch };
  await unavailable.requestToolChatWithFallback(unavailableParams, 1);
  await unavailable.requestToolChatWithFallback(unavailableParams, 2);
  assert.equal(discoveryCalls, 1, 'unsupported discovery must use the negative cache');
  assert.equal(generationCalls, 2, 'discovery failure must not block generation');
  const explicit = await unavailable.prepareProviderContext({ ...server, contextWindowTokens: 32768 }, unavailableParams);
  assert.equal(resolveAuthoritativeContextWindowTokens({ runtime: explicit }), 32768, 'explicit capacity remains usable without discovery');
  assert.equal(resolveAuthoritativeContextWindowTokens({ runtime: { ...explicit, contextWindowTokens: undefined, modelOverrides: { [model]: { contextWindow: 24576 } } } }), 24576);
  assert.equal(await fetchLmStudioModels(server, { fetchImpl: async () => { throw new Error('metadata_timeout'); } }), null);
  let repairCalls = 0;
  const repaired = await requestToolChat({ runtime: { baseUrl: 'https://repair-provider.invalid/v1', model }, strategy: 'qwen_xml_fallback',
    messages: [{ role: 'user', content: 'Summarize this material. '.repeat(500) }], tools: [], toolChoice: 'none',
    fetchImpl: async () => {
      repairCalls++;
      return json({ choices: [{ message: { role: 'assistant', content: repairCalls === 1 ? '' : '검토 완료', reasoning_content: 'reasoning' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: repairCalls === 1 ? 1500 : 1550, completion_tokens: 20 } });
    } });
  assert.equal(repairCalls, 2);
  assert.equal(repaired.usage.inputTokens, 3050, 'billing usage includes repair attempts');
  assert.equal(repaired.requestUsage.inputTokens, 1550, 'context calibration uses only the final request');
  assert(repaired.requestEstimatedInputTokens > 0);
  const interrupted = new PrivateAgentRuntime({});
  interrupted.systemMessage = { role: 'system', content: 'Finish the requested task.' };
  interrupted.messages = [{ role: 'user', content: prompt }];
  const interruptedParams = { runtime: { baseUrl: 'https://interrupted.invalid/v1', model: 'smoke-model', contextWindowTokens: 65536, fileWriteChunkingEnabled: true }, tools: [], toolChoice: 'none',
    fetchImpl: async () => json({ choices: [{ message: { content: '', reasoning_content: 'prior analysis '.repeat(4000) + 'NEXT_ACTION_SENTINEL: run the tests' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 40100, completion_tokens: 25436 } }) };
  const unfinished = await interrupted.requestToolChatWithFallback(interruptedParams, 1);
  assert(await interrupted.recoverTruncatedContext(unfinished, 1));
  assert.equal(interrupted.responseChunkLimits.size, 0, 'reasoning truncation must not reduce later file write sizes');
  assert(interrupted.messages.some(row => row.agenticInternal === 'context_summary' && row.content.includes('NEXT_ACTION_SENTINEL')),
    'interrupted reasoning must retain its endpoint instead of starting over');
  assert(interrupted.messages.some(row => row.content === prompt));
  const outputLimited = new PrivateAgentRuntime({});
  outputLimited.systemMessage = { role: 'system', content: 'Finish the requested task.' };
  outputLimited.messages = [{ role: 'user', content: 'Compare the final document with the original.' }];
  const outputLimitedResponse = await outputLimited.requestToolChatWithFallback({
    runtime: { baseUrl: 'https://output-limit.invalid/v1', model: 'smoke-model', contextWindowTokens: 32768 },
    tools: [], toolChoice: 'none', maxTokens: 8192,
    fetchImpl: async () => json({ choices: [{ message: { content: '', reasoning_content: 'Completed comparison notes. '.repeat(500) + 'NEXT_ACTION_SENTINEL: report the compared last section' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 1000, completion_tokens: 8192 } })
  }, 1);
  assert(await outputLimited.recoverTruncatedContext(outputLimitedResponse, 1));
  assert(outputLimited.messages.some(row => row.agenticInternal === 'context_summary' && row.content.includes('NEXT_ACTION_SENTINEL')),
    'reasoning-only output caps must retain working progress even when the context window is not full');
  const qwenContinuation = outputLimited.buildRequestMessages({ profile: require('../src/openAiModelProfile').resolveOpenAiModelProfile(model) });
  assert.notEqual(qwenContinuation.at(-1).role, 'assistant',
    'unfinished notes must not become an assistant prefill after Qwen folds recovery instructions into system');
  outputLimited.messages.find(row => row.agenticInternal === 'context_summary').role = 'assistant';
  assert.notEqual(outputLimited.buildRequestMessages({ profile: require('../src/openAiModelProfile').resolveOpenAiModelProfile(model) }).at(-1).role, 'assistant',
    'restored notes from older sessions must use the same safe message boundary');
  outputLimited.messages = [{ role: 'user', content: 'G'.repeat(512) }];
  assert.equal(await outputLimited.recoverTruncatedContext({ ...outputLimitedResponse, reasoning: 'G'.repeat(8192) }, 2), false);
  assert(!outputLimited.messages.some(row => row.agenticInternal === 'context_summary'), 'single-character provider corruption is not a working checkpoint');
  outputLimited.messages.push({ role: 'assistant', agenticInternal: 'context_summary',
    content: '[Unfinished working notes from an interrupted response; these are not verified results.]\nContinue the task.\n\n' + 'G'.repeat(4000) });
  const cleanedNotes = outputLimited.buildRequestMessages({});
  assert(cleanedNotes.some(row => row.role === 'user' && row.content === 'G'.repeat(512)), 'real user text is preserved even when repetitive');
  assert(!cleanedNotes.some(row => String(row.content).includes('G'.repeat(4000))), 'restored corrupt internal notes must not poison the next request');
  const noProgress = new PrivateAgentRuntime({});
  noProgress.systemMessage = { role: 'system', content: 'Continue.' };
  noProgress.messages = [{ role: 'user', content: prompt }, {
    role: 'user', agenticInternal: 'recovery',
    content: require('../src/agentic/runtime/responseRecovery').recoveryInstruction('truncation')
  }];
  const noProgressResponse = await noProgress.requestToolChatWithFallback({
    ...interruptedParams,
    fetchImpl: async () => json({ choices: [{ message: { content: '' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 40100, completion_tokens: 25436 } })
  }, 1);
  await assert.rejects(noProgress.recoverTruncatedContext(noProgressResponse, 1),
    error => error.code === 'upstream_input_too_large_after_history_reset',
    'removing and reinserting the same recovery instruction is not compaction progress');
  const backupAgent = new PrivateAgentRuntime({});
  backupAgent.messages = [{ role: 'user', content: '계속 진행해 주세요.' }];
  let backupCalls = 0;
  const backup = await backupAgent.requestToolChatWithFallback({ runtime: { ...server,
    fallbacks: [{ baseUrl: 'https://chat-only-backup.invalid/v1', model: 'backup-model' }] }, tools: [], toolChoice: 'none',
    fetchImpl: async (url, init: any) => {
      if (String(url).includes('chat-only-backup.invalid')) {
        backupCalls++;
        assert.equal(init.method, 'POST');
        assert.equal(JSON.parse(init.body).stream_options, undefined, 'LM Studio capability must not leak into a backup provider');
        return stream('stop', null);
      }
      return init.method === 'GET' ? json(catalog()) : json({ error: { message: 'temporarily unavailable' } }, 503);
    } }, 1);
  assert.equal(backup.finishReason, 'stop');
  assert.equal(backupCalls, 1);
  assert.equal(backupAgent.lastModelRequest.budget, null, 'unknown backup capacity must not inherit the primary limit');
  console.log(JSON.stringify({ ok: true, checks: 'loaded capacity, refresh, provenance, usage, calibration, long input compaction, truncation recovery, chat-only and unavailable metadata providers' }));
}

main().catch(error => { console.error('SMOKE FAIL:', error.stack || error); process.exitCode = 1; });
