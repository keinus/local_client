/* eslint-disable no-console */
const {
  buildContextCompressionEvent,
  buildMinimalContinuationMessages,
  isUpstreamInputTooLargeError,
  resolveAuthoritativeContextWindowTokens,
  terminalContextCapacityError
} = require('../src/agentic/runtime/contextRecovery');
const {
  compactMessagesForContinuation
} = require('../src/agentic/runtime/contextCompressor');
const {
  __test: sessionManagerTest
} = require('../src/agentic/runtime/sessionManager');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { __test: providerTest } = require('../src/providerServer');
const { chunkText } = require('../src/agentic/runtime/llmContextCompactor');
const { estimateTextTokens, estimateChatBodyTokens } = require('../src/contextWindow/tokenEstimation');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function streamResponse(content) {
  const chunks = [
    {
      id: 'chatcmpl-context-recovery',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { content }, finish_reason: null }]
    },
    {
      id: 'chatcmpl-context-recovery',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
    }
  ];
  return new Response(`${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  });
}

async function main() {
  const structured: any = new Error('agentic_llm_request_failed:413');
  structured.code = 'upstream_input_too_large';
  structured.status = 413;
  assert(isUpstreamInputTooLargeError(structured), 'structured upstream size error should be detected');
  const providerVariants = [
    Object.assign(
      new Error('Engine protocol predict stream returned an error: {"code":500,"message":"Context size has been exceeded.","type":"server_error"}'),
      { status: 500, code: 'provider_stream_error' }
    ),
    Object.assign(
      new Error('agentic_llm_request_failed:400:This model maximum context length is 32768 tokens'),
      { code: 'context_length_exceeded', status: 400 }
    ),
    Object.assign(
      new Error('agentic_llm_request_failed:413:prompt is too long'),
      { code: 'http_413', status: 413 }
    ),
    Object.assign(
      new Error('agentic_llm_request_failed:400:model context window exceeded'),
      { code: 'http_400', status: 400 }
    ),
    Object.assign(
      new Error('agentic_llm_request_failed:400:invalid request'),
      {
        code: 'invalid_request_error',
        status: 400,
        responseBody: JSON.stringify({
          error: {
            code: 'exceed_context_size_error',
            message: 'Input token length is too long'
          }
        })
      }
    )
  ];
  for (const providerError of providerVariants) {
    assert(
      isUpstreamInputTooLargeError(providerError),
      `provider context variant should be detected: ${providerError.code}`
    );
    assert(
      sessionManagerTest.isUnexpectedRetryableError(providerError) === false,
      `provider context variant must not enter persistent retry: ${providerError.code}`
    );
  }
  assert(
    !isUpstreamInputTooLargeError(new Error('ordinary provider failure')),
    'ordinary provider errors must not enter capacity recovery'
  );
  assert(
    !isUpstreamInputTooLargeError(new Error('context deadline exceeded')),
    'timeout errors must not be misclassified as context capacity'
  );
  assert(
    resolveAuthoritativeContextWindowTokens({
      runtime: { model: 'unknown-model' },
      modelProfile: { limit: { context: 131072 }, contextWindowSource: 'estimated' }
    }) === 0,
    'built-in context estimates must not become hard agentic limits'
  );
  assert(
    resolveAuthoritativeContextWindowTokens({
      runtime: { modelMeta: { contextWindow: 128000 } }
    }) === 0,
    'legacy contextWindow values without provider/configured provenance must remain soft estimates'
  );
  assert(
    resolveAuthoritativeContextWindowTokens({
      runtime: { modelMeta: { context_length: 91136 } }
    }) === 91136,
    'OpenAI-compatible model metadata should provide the hard context window'
  );
  assert(
    resolveAuthoritativeContextWindowTokens({
      runtime: {
        model: 'configured-model',
        modelOverrides: {
          'configured-model': { contextWindow: 65536 }
        }
      }
    }) === 65536,
    'explicit per-model override should provide the hard context window'
  );
  const tokenBoundChunks = chunkText('한글 context chunk '.repeat(2000), 48000, 500);
  assert(resolveAuthoritativeContextWindowTokens({
    runtime: { model: 'selected', modelMeta: { id: 'selected', raw: { context_length: 65536 } } }
  }) === 65536, 'stored provider metadata should retain authoritative context capacity');
  assert(resolveAuthoritativeContextWindowTokens({
    runtime: { model: 'selected', modelMeta: { id: 'selected', contextWindow: 66560, contextWindowSource: 'provider', raw: { max_context_length: 262144 } } }
  }) === 66560, 'raw theoretical capacity must not override normalized provider capacity');
  assert(resolveAuthoritativeContextWindowTokens({
    runtime: { model: 'selected', modelMeta: { id: 'other', contextWindow: 4096, contextWindowSource: 'provider' } },
    modelProfile: { id: 'other', limit: { context: 4096 }, contextWindowSource: 'provider' }
  }) === 0, 'another model metadata/profile must not impose its context capacity');
  assert(tokenBoundChunks.length > 1, 'known context window should split LLM compactor input by tokens');
  assert(
    tokenBoundChunks.every((chunk) => estimateTextTokens(chunk) <= 500),
    'LLM compactor chunk should stay within the known token budget'
  );

  const exactUser = `EXACT_LATEST_USER\n${'u'.repeat(6000)}\nEND_EXACT_USER`;
  const sourceMessages: any[] = [
    { role: 'user', content: 'old request' },
    { role: 'assistant', content: 'old answer' },
    { role: 'user', content: exactUser },
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.ts"}' } }]
    },
    { role: 'tool', tool_call_id: 'call-1', name: 'read_file', content: 'large result '.repeat(500) },
    ...Array.from({ length: 40 }, (_, index) => ({
      role: 'user',
      content: `[Agentic runtime recovery] retry ${index}`,
      agenticInternal: 'recovery'
    }))
  ];
  const compacted = compactMessagesForContinuation(sourceMessages, {
    maxChars: 8000,
    parentSessionId: 'parent'
  });
  const retainedExactUser = compacted.messages.find((message) => message.role === 'user' && message.content === exactUser);
  assert(retainedExactUser, 'deterministic compaction must preserve latest real user content exactly');
  assert(
    !compacted.messages.some((message) => String(message.content || '').includes('[Agentic runtime recovery]')),
    'deterministic compaction must discard internal recovery turns'
  );
  const retainedTool = compacted.messages.find((message) => message.role === 'tool');
  const retainedToolCall = compacted.messages.find((message) => Array.isArray(message.tool_calls));
  assert(Boolean(retainedTool) === Boolean(retainedToolCall), 'tool call and result must be retained or removed atomically');

  const minimal = buildMinimalContinuationMessages(sourceMessages, {
    workState: 'active todo: implement recovery',
    workspaceRoot: 'D:\\study\\local_client',
    artifactTargets: ['src/agentic/runtime/contextRecovery.ts']
  });
  assert(minimal.messages.length <= 3, `minimal continuation should stay bounded, got ${minimal.messages.length}`);
  assert(
    minimal.messages.some((message) => message.role === 'user' && message.content === exactUser),
    'minimal continuation must preserve exact latest user content'
  );
  assert(
    !minimal.messages.some((message) => message.role === 'assistant' || message.role === 'tool'),
    'minimal continuation must remove prior assistant and tool history'
  );

  const event = buildContextCompressionEvent({
    strategy: 'llm',
    phase: 'completed',
    step: 3,
    requestAttempt: 3,
    recoveryAttempt: 2,
    beforeMessages: sourceMessages,
    afterMessages: minimal.messages,
    reason: 'upstream_input_too_large',
    summaryChars: 1234
  });
  assert(event.type === 'context_compression', 'compaction event type mismatch');
  assert(event.output.strategy === 'llm' && event.output.phase === 'completed', 'compaction stage fields missing');
  assert(event.output.beforeMessageCount === sourceMessages.length, 'before message count missing');
  assert(event.output.afterMessageCount === minimal.messages.length, 'after message count missing');
  assert(event.output.beforeEstimatedTokens > event.output.afterEstimatedTokens, 'token reduction metrics missing');
  const compactionLogs = [];
  providerTest.logAgenticRecoveryDetail((line) => compactionLogs.push(line), 'req-smoke', event);
  assert(
    providerTest.agenticEventLogLabel(event) === 'context_compression:llm:completed:3',
    `compaction event log label mismatch: ${providerTest.agenticEventLogLabel(event)}`
  );
  assert(
    compactionLogs.some((line) =>
      line.includes('agentic_context_compaction=1') &&
      line.includes('strategy=llm') &&
      line.includes(`before_messages=${sourceMessages.length}`) &&
      line.includes(`after_messages=${minimal.messages.length}`)
    ),
    `structured compaction log missing: ${compactionLogs.join('\n')}`
  );

  const terminal = terminalContextCapacityError(structured);
  assert(terminal.code === 'upstream_input_too_large_after_history_reset', 'terminal error code mismatch');
  assert(terminal.retryable === false && terminal.terminal === true, 'terminal error must be marked non-retryable');
  assert(
    sessionManagerTest.isUnexpectedRetryableError(terminal) === false,
    'session manager must not retry terminal capacity errors'
  );
  for (const code of ['agentic_completion_incomplete', 'agentic_final_response_invalid']) {
    assert(
      sessionManagerTest.isUnexpectedRetryableError({ code }) === false,
      `session manager must not retry deterministic completion error ${code}`
    );
  }
  assert(
    sessionManagerTest.isUnexpectedRetryableError({
      code: 'agentic_recovery_repeated',
      recoveryReason: 'artifact_incomplete'
    }) === false,
    'session manager must not retry repeated artifact completion failures'
  );
  assert(
    sessionManagerTest.isUnexpectedRetryableError({
      code: 'agentic_recovery_repeated',
      recoveryReason: 'empty_response'
    }) === true,
    'session manager should continue retrying repeated transient response failures'
  );
  assert(
    sessionManagerTest.isUnexpectedRetryableError({ code: 'fetch_failed' }) === true,
    'session manager should continue retrying unexpected transport errors'
  );
  assert(
    sessionManagerTest.isUnexpectedRetryableError({ code: 'invalid_api_key', status: 401 }) === false,
    'session manager must fail fast on authentication errors'
  );
  assert(
    sessionManagerTest.isUnexpectedRetryableError({ code: 'http_503', status: 503 }) === true,
    'session manager should retry bounded server errors'
  );
  assert(
    sessionManagerTest.isUnexpectedRetryableError({ code: 'ECONNRESET' }) === true,
    'session manager should retry bounded transport errors'
  );
  assert(
    sessionManagerTest.isUnexpectedRetryableError({ code: 'unknown_permanent_failure' }) === false,
    'session manager must not retry unclassified errors'
  );

  const runtimeEvents = [];
  const requestKinds = [];
  const runtime = new PrivateAgentRuntime({
    workspaceContext: { workspaceRoot: 'D:\\study\\local_client' },
    onEvent: (event) => runtimeEvents.push(event)
  });
  runtime.systemMessage = { role: 'system', content: 'essential system contract' };
  runtime.messages = [
    { role: 'user', content: 'old task' },
    { role: 'assistant', content: `old answer ${'o'.repeat(50000)}` },
    { role: 'user', content: 'CURRENT_TASK_EXACT' }
  ];
  const recovered = await runtime.requestToolChatWithFallback({
    runtime: {
      baseUrl: 'http://context-recovery.invalid/v1/chat/completions',
      model: 'smoke-model'
    },
    messages: runtime.messages,
    tools: [],
    toolChoice: 'none',
    stream: true,
    fetchImpl: async (_url, init: any = {}) => {
      const body = JSON.parse(String(init.body || '{}'));
      const contents = (Array.isArray(body.messages) ? body.messages : [])
        .map((message) => String(message?.content || ''))
        .join('\n');
      if (contents.includes('Compress agentic history for a continuation request.')) {
        requestKinds.push('llm_compactor');
        return jsonResponse({
          choices: [{ message: { role: 'assistant', content: require('./fixtures/agentic-history').historyCheckpoint('compact work ledger '.repeat(40)) }, finish_reason: 'stop' }]
        });
      }
      if (contents.includes('[Minimal agentic continuation after context-capacity recovery]')) {
        requestKinds.push('history_reset');
        return streamResponse('recovered after minimal reset');
      }
      requestKinds.push('generation_too_large');
      return jsonResponse({
        error: {
          code: 'context_length_exceeded',
          type: 'invalid_request_error',
          message: 'This model maximum context length is 32768 tokens'
        }
      }, 400);
    }
  }, 1);
  assert(recovered.content === 'recovered after minimal reset', 'history-reset retry should return the final generation');
  assert(
    requestKinds.join('|') === 'generation_too_large|generation_too_large|llm_compactor|llm_compactor|llm_compactor|generation_too_large|history_reset',
    `recovery request order mismatch: ${requestKinds.join('|')}`
  );
  const completedStrategies = runtimeEvents
    .filter((event) => event.type === 'context_compression' && event.output?.phase === 'completed')
    .map((event) => event.output?.strategy);
  assert(
    completedStrategies.join('|') === 'deterministic|llm|history_reset',
    `compaction event order mismatch: ${completedStrategies.join('|')}`
  );
  const completedRuntimeCompactions = runtimeEvents
    .filter((item) => item.type === 'context_compression' && item.output?.phase === 'completed');
  assert(
    completedRuntimeCompactions.every((item) =>
      item.output.afterRequestTokens < item.output.beforeRequestTokens &&
      item.output.afterRequestBytes < item.output.beforeRequestBytes
    ),
    'every applied compaction must reduce the full request in both tokens and bytes'
  );

  const largeRequestRuntime = new PrivateAgentRuntime({
    workspaceContext: { workspaceRoot: 'D:\\study\\local_client' }
  });
  largeRequestRuntime.systemMessage = { role: 'system', content: 'system' };
  largeRequestRuntime.messages = [{ role: 'user', content: `LARGE_EXACT_USER_${'x'.repeat(120000)}` }];
  let largeRequestBytes = 0;
  await largeRequestRuntime.requestToolChatWithFallback({
    runtime: {
      baseUrl: 'http://large-agentic-request.invalid/v1/chat/completions',
      model: 'unknown-context-model'
    },
    messages: largeRequestRuntime.messages,
    tools: [],
    toolChoice: 'none',
    stream: true,
    fetchImpl: async (_url, init: any = {}) => {
      largeRequestBytes = Buffer.byteLength(String(init.body || ''), 'utf8');
      return streamResponse('large request accepted');
    }
  }, 1);
  assert(largeRequestBytes > 100000, `agentic request should not be capped at 100KB, got ${largeRequestBytes}`);

  const preflightEvents = [];
  const preflightRuntime = new PrivateAgentRuntime({
    workspaceContext: { workspaceRoot: 'D:\\study\\local_client' },
    onEvent: (event) => preflightEvents.push(event)
  });
  preflightRuntime.systemMessage = { role: 'system', content: 'essential system' };
  preflightRuntime.messages = [
    { role: 'user', content: 'old request' },
    { role: 'assistant', content: 'old context '.repeat(5000) },
    { role: 'user', content: 'LATEST_PREFLIGHT_USER_EXACT' }
  ];
  preflightRuntime.preflightCompressContextForRequest({
    runtime: {
      model: 'known-context-model',
      modelMeta: { context_length: 4096 }
    },
    messages: preflightRuntime.messages,
    tools: [],
    toolChoice: 'none'
  }, 1);
  assert(
    preflightEvents.some((item) =>
      item.type === 'context_compression' &&
      item.output?.reason === 'model_context_preflight' &&
      item.output?.phase === 'completed'
    ),
    'authoritative model context should trigger token preflight compaction'
  );
  assert(
    preflightRuntime.messages.some((message) => message.content === 'LATEST_PREFLIGHT_USER_EXACT'),
    'token preflight must preserve latest user input exactly'
  );
  let compactedRequestCount = 0;
  await preflightRuntime.requestToolChatWithFallback({
    runtime: { baseUrl: 'http://budget-fit.invalid/v1/chat/completions', model: 'known-context-model', modelMeta: { context_length: 4096 } },
    messages: preflightRuntime.messages, tools: [], toolChoice: 'none', stream: true,
    fetchImpl: async (_url, init: any = {}) => {
      const body = JSON.parse(init.body);
      compactedRequestCount += 1;
      assert(estimateChatBodyTokens(body) <= 3072, 'wire request must fit after reserving output tokens');
      assert(body.messages.some((message) => message.content === 'LATEST_PREFLIGHT_USER_EXACT'), 'wire request must retain the latest instruction');
      return streamResponse('budgeted request accepted');
    }
  }, 1);
  assert(compactedRequestCount === 1, 'successful budget compaction should send exactly one generation request');

  const schemaRuntime = new PrivateAgentRuntime({ workspaceContext: { workspaceRoot: 'D:\\study\\local_client' } });
  schemaRuntime.systemMessage = { role: 'system', content: 'system' };
  schemaRuntime.messages = [{ role: 'user', content: 'Keep this instruction exactly.' }];
  let schemaRequests = 0;
  let schemaError: any;
  try {
    await schemaRuntime.requestToolChatWithFallback({
      runtime: { baseUrl: 'http://schema-budget.invalid/v1/chat/completions', model: 'known-context-model', contextWindowTokens: 4096 },
      messages: schemaRuntime.messages,
      tools: [{ type: 'function', function: { name: 'large_schema', description: 'x'.repeat(20000), parameters: { type: 'object', properties: {} } } }],
      toolChoice: 'auto', stream: true,
      fetchImpl: async () => { schemaRequests += 1; return streamResponse('must not be requested'); }
    }, 1);
  } catch (error) { schemaError = error; }
  assert(schemaError?.code === 'upstream_input_too_large_after_history_reset', 'irreducible schema budget must terminate through capacity recovery');
  assert(schemaRequests === 0, 'schema overhead must be included before any model request');
  assert(schemaRuntime.messages.some((message) => message.content === 'Keep this instruction exactly.'), 'budget rejection must not shorten the latest user input');

  const longHistoryRuntime = new PrivateAgentRuntime({ workspaceContext: { workspaceRoot: 'D:\\study\\local_client' } });
  const exactLongUser = `LONG_LATEST_BEGIN_${'q'.repeat(160000)}_LONG_LATEST_END`;
  longHistoryRuntime.systemMessage = { role: 'system', content: 'system' };
  longHistoryRuntime.messages = [
    { role: 'assistant', content: 'old result '.repeat(40000) },
    { role: 'user', content: exactLongUser }
  ];
  let longHistoryRequests = 0;
  await longHistoryRuntime.requestToolChatWithFallback({
    runtime: { baseUrl: 'http://long-history.invalid/v1/chat/completions', model: 'known-context-model', contextWindowTokens: 65536 },
    messages: longHistoryRuntime.messages, tools: [], toolChoice: 'none', stream: true,
    fetchImpl: async (_url, init: any = {}) => {
      const body = JSON.parse(init.body);
      longHistoryRequests += 1;
      assert(estimateChatBodyTokens(body) <= 57344, 'long input must fit together with retained history and output reserve');
      assert(body.messages.some((message) => message.content === exactLongUser), 'capacity recovery must preserve a latest input larger than the compaction character hint');
      return streamResponse('long input with reduced history accepted');
    }
  }, 1);
  assert(longHistoryRequests === 1, 'long latest input should reach the model once after reducing old history');

  const stalledPreflightRuntime = new PrivateAgentRuntime({
    workspaceContext: { workspaceRoot: 'D:\\study\\local_client' }
  });
  stalledPreflightRuntime.systemMessage = { role: 'system', content: 'system' };
  stalledPreflightRuntime.messages = [
    { role: 'assistant', content: 'non shrinking context '.repeat(5000) },
    { role: 'user', content: 'LATEST_STALLED_PREFLIGHT_USER' }
  ];
  let stalledCompressionCalls = 0;
  stalledPreflightRuntime.maybeCompressContext = () => {
    stalledCompressionCalls += 1;
    return true;
  };
  const stalledParams = stalledPreflightRuntime.preflightCompressContextForRequest({
    runtime: {
      model: 'known-context-model',
      modelMeta: { context_length: 4096 }
    },
    messages: stalledPreflightRuntime.messages,
    tools: [],
    toolChoice: 'none'
  }, 1);
  assert(stalledCompressionCalls === 1, `non-shrinking preflight should stop after one compression, got ${stalledCompressionCalls}`);
  assert(
    stalledParams.messages.some((message) => message.content === 'LATEST_STALLED_PREFLIGHT_USER'),
    'non-shrinking preflight must preserve latest user input'
  );

  const rejectedEvents = [];
  const rejectedRuntime = new PrivateAgentRuntime({
    workspaceContext: { workspaceRoot: 'D:\\study\\local_client' },
    onEvent: (item) => rejectedEvents.push(item)
  });
  rejectedRuntime.systemMessage = { role: 'system', content: 'system' };
  rejectedRuntime.messages = [{ role: 'user', content: `EXACT_ONLY_${'e'.repeat(12000)}` }];
  const rejectedBefore = JSON.stringify(rejectedRuntime.messages);
  const rejected = rejectedRuntime.maybeCompressContext({}, 1, {
    force: true,
    maxChars: 1200,
    reason: 'non_shrinking_regression'
  });
  assert(rejected === false, 'non-shrinking compression candidate must be rejected');
  assert(JSON.stringify(rejectedRuntime.messages) === rejectedBefore, 'rejected compression must not mutate runtime history');
  const rejectedEvent = rejectedEvents.find((item) =>
    item.type === 'context_compression' &&
    item.output?.phase === 'failed' &&
    item.output?.reason === 'non_shrinking_candidate'
  );
  assert(rejectedEvent, 'non-shrinking candidate rejection event missing');
  assert(
    rejectedEvent.output.afterRequestTokens >= rejectedEvent.output.beforeRequestTokens,
    'rejected compression metrics should expose the missing token reduction'
  );
  assert(
    rejectedEvent.output.afterRequestBytes >= rejectedEvent.output.beforeRequestBytes,
    'rejected compression metrics should expose the missing byte reduction'
  );

  const terminalEvents = [];
  const terminalRuntime = new PrivateAgentRuntime({
    workspaceContext: { workspaceRoot: 'D:\\study\\local_client' },
    onEvent: (item) => terminalEvents.push(item)
  });
  terminalRuntime.systemMessage = { role: 'system', content: 'system' };
  terminalRuntime.messages = [{ role: 'user', content: 'UNSPLITTABLE_CURRENT_INPUT' }];
  let terminalCalls = 0;
  let terminalRuntimeError: any = null;
  try {
    await terminalRuntime.requestToolChatWithFallback({
      runtime: {
        baseUrl: 'http://terminal-context-recovery.invalid/v1/chat/completions',
        model: 'smoke-model',
        fallbacks: [{ baseUrl: 'http://must-not-run.invalid/v1/chat/completions', model: 'fallback-model' }]
      },
      messages: terminalRuntime.messages,
      tools: [],
      toolChoice: 'none',
      stream: true,
      fetchImpl: async () => {
        terminalCalls += 1;
        return jsonResponse({
          error: {
            code: 'upstream_input_too_large',
            type: 'invalid_request_error',
            message: 'still too large'
          }
        }, 413);
      }
    }, 1);
  } catch (err) {
    terminalRuntimeError = err;
  }
  assert(
    terminalRuntimeError?.code === 'upstream_input_too_large_after_history_reset',
    `terminal runtime code mismatch: ${terminalRuntimeError?.code}`
  );
  assert(terminalRuntimeError?.retryable === false, 'terminal runtime capacity error should be non-retryable');
  assert(!terminalEvents.some((item) => item.type === 'provider_fallback'), 'capacity recovery must not switch providers');
  assert(
    terminalEvents.some((item) =>
      item.type === 'context_compression' &&
      item.output?.strategy === 'history_reset' &&
      item.output?.phase === 'failed'
    ),
    'terminal history-reset failure event missing'
  );

  console.log(JSON.stringify({
    ok: true,
    retained: compacted.messages.length,
    minimal: minimal.messages.length,
    beforeTokens: event.output.beforeEstimatedTokens,
    afterTokens: event.output.afterEstimatedTokens,
    requestKinds,
    largeRequestBytes,
    terminalCalls,
    stalledCompressionCalls
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
