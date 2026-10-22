/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AgenticSessionManager } = require('../src/agentic/runtime/sessionManager');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function streamResponse(content = '') {
  const chunks = [
    {
      id: `chatcmpl-persistent-retry-${Date.now()}`,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: 'smoke-model',
      choices: [{ index: 0, delta: content ? { content } : {}, finish_reason: null }]
    },
    {
      id: `chatcmpl-persistent-retry-${Date.now()}`,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: 'smoke-model',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
    }
  ];
  const body = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  });
}

async function assertEofWriteRecovery(dataRoot, workspace, scenario, eofError) {
  const manager = new AgenticSessionManager();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort('eof_write_smoke_timeout'), 5000);
  const events = [];
  const fileName = `eof-${scenario}.txt`;
  const target = path.join(workspace.root, fileName);
  const content = '완성된 파일 내용\n';
  let calls = 0;
  const unmarked = ['unmarked', 'buffered-unmarked', 'clean-unmarked', 'clean-buffered-unmarked'].includes(scenario);
  const recoverWithoutRetry = unmarked || ['completed', 'buffered-finish', 'buffered-done'].includes(scenario);
  const expectedRetries = recoverWithoutRetry ? 0 : scenario === 'bounded' ? 2 : 1;
  const toolFrame = (complete, finishReason = complete ? 'tool_calls' : null) => `data: ${JSON.stringify({ choices: [{
    index: 0,
    delta: { tool_calls: [{ index: 0, id: 'eof_write', type: 'function', function: {
      name: 'write_file',
      arguments: complete ? JSON.stringify({ path: fileName, content }) : `{"path":"${fileName}","content":"unfinished`
    } }] },
    finish_reason: finishReason
  }] })}\n\n`;
  let failure = null;
  try {
    await manager.runTurn({
      dataRoot,
      runtime: {
        baseUrl: 'http://eof-write.invalid/v1/chat/completions',
        model: 'qwen3.5-397b-a17b',
        modelMeta: { provider: 'vllm' }
      },
      fetchImpl: async (_url, init: any = {}) => {
        const body = JSON.parse(String(init.body || '{}'));
        const completionReply = require('./fixtures/agentic-completion').completionProtocolReply(body);
        if (completionReply) return streamResponse(completionReply);
        calls += 1;
        assert(body.stream === true && body.tools?.some((tool) => tool.function?.name === 'write_file'), 'EOF retry must retain streaming native file tools');
        if (calls === 1 || scenario === 'bounded') {
          assert(!fs.existsSync(target), 'incomplete tool arguments must never write a file');
          if (scenario === 'forwarded') {
            return new Response(`${toolFrame(false)}data: {"error":{"message":"Invalid EOF state"}}\n\n`, {
              headers: { 'Content-Type': 'text/event-stream' }
            });
          }
          return new Response(new ReadableStream({
            start(streamController) {
              const initialFrame = unmarked ? (scenario.includes('buffered') ? toolFrame(true, null).slice(0, -2) : toolFrame(true, null))
                : scenario === 'buffered-finish' ? toolFrame(true).slice(0, -2)
                : scenario === 'buffered-done' ? `${toolFrame(true, null)}data: [DONE]`
                : scenario === 'buffered-incomplete' ? toolFrame(false).slice(0, -2)
                : toolFrame(scenario === 'completed');
              streamController.enqueue(new TextEncoder().encode(initialFrame));
              if (scenario === 'completed') {
                streamController.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":""}}]},"finish_reason":"tool_calls"}]}\n\n'));
              }
              setTimeout(() => scenario.startsWith('clean-') ? streamController.close() : streamController.error(eofError), 5);
            }
          }), { headers: { 'Content-Type': 'text/event-stream' } });
        }
        if (calls === 2 && !recoverWithoutRetry) {
          assert(!fs.existsSync(target), 'failed file generation must leave no partial file before retry');
          return new Response(`${toolFrame(true)}data: [DONE]\n\n`, {
            headers: { 'Content-Type': 'text/event-stream' }
          });
        }
        assert(fs.readFileSync(target, 'utf8') === content, 'successful retry must write the complete file');
        return streamResponse('파일을 생성했습니다.');
      },
      threadId: `eof-write-${scenario}`,
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: { ...workspace.policy, writeMode: 'allow' },
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: `${fileName} 파일에 "완성된 파일 내용" 한 줄을 저장하세요.` }],
      signal: controller.signal,
      maxSteps: 4,
      unexpectedRetryDelayMs: 10,
      unexpectedRetryMaxAttempts: 2,
      toolsets: ['file', 'conversation'],
      onEvent: (event) => events.push(event)
    });
  } catch (err) {
    failure = err;
  } finally {
    clearTimeout(timer);
    manager.clear();
  }
  if (scenario === 'bounded') {
    assert(failure === eofError && !fs.existsSync(target), 'repeated EOF must stop with its cause and no partial file');
  } else {
    assert(!failure, `${scenario}: EOF file generation should recover, got ${failure?.message}`);
    assert(fs.readFileSync(target, 'utf8') === content, `${scenario}: final file content mismatch`);
  }
  assert(calls === (recoverWithoutRetry ? 2 : 3), `${scenario}: unexpected model request count ${calls}`);
  assert(events.filter((event) => event.type === 'runtime_retry').length === expectedRetries, `${scenario}: incorrect EOF retry count`);
  for (const event of events.filter((row) => row.type === 'runtime_retry')) {
    const details = JSON.parse(JSON.stringify(event.output.errorDetails));
    assert(details.context.currentFunction === 'consumeUpstreamLlmResponse', `${scenario}: failure function must survive runtime retry`);
    assert(details.context.step === 1 && details.context.sessionId, `${scenario}: retry must preserve step/session identity`);
    assert(details.transport.receivedEvents >= 1 && details.transport.doneSeen === false, `${scenario}: stream progress missing`);
    assert(details.transport.toolCalls.some((call) => call.name === 'write_file' && call.argumentsComplete === false), `${scenario}: unfinished file arguments must be recorded`);
    assert(details.transport.responseAssembly.toolCalls.some((call) => call.name === 'write_file' && call.argumentsText.includes('unfinished')), `${scenario}: retry error details must include assembled file arguments`);
  }
  assert(events.filter((event) => event.type === 'tool_start' && event.tool === 'write_file').length === (scenario === 'bounded' ? 0 : 1), `${scenario}: write_file must execute once after completion`);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-persistent-retry-'));
  const workspaceRoot = path.join(dataRoot, 'workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'Persistent retry smoke.\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const codedEof = Object.assign(new Error('HTTP parser failed'), { code: 'HPE_INVALID_EOF_STATE' });
  for (const [scenario, eofError] of [
    ['bare', new Error('Invalid EOF state')],
    ['coded', codedEof],
    ['nested', new Error('Response body failed', { cause: codedEof })],
    ['forwarded', new Error('Invalid EOF state')],
    ['completed', new Error('Invalid EOF state')],
    ['buffered-finish', new Error('Invalid EOF state')],
    ['buffered-done', new Error('Invalid EOF state')],
    ['buffered-incomplete', new Error('Invalid EOF state')],
    ['unmarked', new Error('Invalid EOF state')],
    ['buffered-unmarked', new Error('Invalid EOF state')],
    ['clean-unmarked', new Error('Invalid EOF state')],
    ['clean-buffered-unmarked', new Error('Invalid EOF state')],
    ['bounded', new Error('Invalid EOF state')]
  ]) {
    await assertEofWriteRecovery(dataRoot, workspace, scenario, eofError);
  }
  const manager = new AgenticSessionManager();
  const events = [];
  const requestBodies = [];
  const userPrompt = 'Answer with the persistent retry result.';
  const runController = new AbortController();
  const runTimer = setTimeout(() => {
    console.error(JSON.stringify({ diagnostic: 'persistent_retry_timeout', calls: requestBodies.length, events: events.slice(-10) }));
    runController.abort('persistent_retry_smoke_timeout');
  }, 5000);

  try {
    const result = await manager.runTurn({
      dataRoot,
      runtime: {
        baseUrl: 'http://persistent-retry.invalid/v1/chat/completions',
        model: 'smoke-model'
      },
      fetchImpl: async (_url, init: any = {}) => {
        const body = JSON.parse(String(init.body || '{}'));
        const completionReply = require('./fixtures/agentic-completion').completionProtocolReply(body);
        if (completionReply) return streamResponse(completionReply);
        requestBodies.push(body);
        const retryContinuation = (Array.isArray(body.messages) ? body.messages : [])
          .some((message) => String(message?.content || '').includes('[Agentic runtime recovery]'));
        if (!retryContinuation) {
          throw Object.assign(new Error('fetch failed'), { code: 'ECONNRESET' });
        }
        return streamResponse('persistent retry completed');
      },
      threadId: 'persistent-retry-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: userPrompt }],
      signal: runController.signal,
      maxSteps: 8,
      recoveryRepeatLimit: 2,
      unexpectedRetryDelayMs: 10,
      toolsets: ['conversation'],
      onEvent: (event) => events.push(event)
    });

    assert(result.finalText === 'persistent retry completed', `persistent retry final mismatch: ${result.finalText}`);
    assert(requestBodies.length === 2, 'transient failure should resume the same session once');
    assert(events.some((event) => event.type === 'runtime_retry' && event.output?.status === 'retrying'), 'runtime retry event missing');
    const lastBody = requestBodies[requestBodies.length - 1] || {};
    const originalUserCopies = (Array.isArray(lastBody.messages) ? lastBody.messages : [])
      .filter((message) => String(message?.content || '') === userPrompt).length;
    assert(originalUserCopies === 1, `retry continuation should not duplicate the original user turn, got ${originalUserCopies}`);

    const cancelManager = new AgenticSessionManager();
    const cancelController = new AbortController();
    const cancelEvents = [];
    let cancelCalls = 0;
    let cancelError: any = null;
    try {
      await cancelManager.runTurn({
        dataRoot,
        runtime: {
          baseUrl: 'http://persistent-retry-cancel.invalid/v1/chat/completions',
          model: 'smoke-model'
        },
        fetchImpl: async () => {
          cancelCalls += 1;
          cancelController.abort('agentic_run_cancelled');
          const err: any = new Error('agentic_run_cancelled');
          err.name = 'AbortError';
          throw err;
        },
        signal: cancelController.signal,
        threadId: 'persistent-retry-cancel-thread',
        workspaceContext: {
          workspaceId: workspace.id,
          workspaceRoot: workspace.root,
          policy: workspace.policy,
          policyHash: workspace.policyHash
        },
        messages: [{ role: 'user', content: 'Cancel this run explicitly.' }],
        unexpectedRetryDelayMs: 10,
        toolsets: ['conversation'],
        onEvent: (event) => cancelEvents.push(event)
      });
    } catch (err) {
      cancelError = err;
    }
    assert(cancelError?.name === 'AbortError', 'explicit cancellation should terminate with AbortError');
    assert(cancelCalls === 1, `explicit cancellation must not retry, got ${cancelCalls} calls`);
    assert(!cancelEvents.some((event) => event.type === 'runtime_retry'), 'explicit cancellation must not emit runtime_retry');
    cancelManager.clear();

    const boundedManager = new AgenticSessionManager();
    const boundedController = new AbortController();
    const boundedEvents = [];
    let boundedCalls = 0;
    let boundedError: any = null;
    const boundedTimer = setTimeout(() => {
      boundedController.abort('bounded_retry_smoke_timeout');
    }, 3000);
    try {
      await boundedManager.runTurn({
        dataRoot,
        runtime: {
          baseUrl: 'http://bounded-retry.invalid/v1/chat/completions',
          model: 'smoke-model'
        },
        fetchImpl: async () => {
          boundedCalls += 1;
          const err: any = new Error('fetch failed');
          err.code = 'ECONNRESET';
          throw err;
        },
        signal: boundedController.signal,
        threadId: 'bounded-retry-thread',
        workspaceContext: {
          workspaceId: workspace.id,
          workspaceRoot: workspace.root,
          policy: workspace.policy,
          policyHash: workspace.policyHash
        },
        messages: [{ role: 'user', content: 'Bound this transient retry.' }],
        unexpectedRetryDelayMs: 10,
        unexpectedRetryMaxAttempts: 2,
        toolsets: ['conversation'],
        onEvent: (event) => boundedEvents.push(event)
      });
    } catch (err) {
      boundedError = err;
    } finally {
      clearTimeout(boundedTimer);
      boundedManager.clear();
    }
    assert(boundedError?.code === 'ECONNRESET', `bounded retry should return the original error: ${boundedError?.code}`);
    assert(boundedCalls === 4, `expected one failed contract call, initial answer call and 2 retries, got ${boundedCalls}`);
    assert(
      boundedEvents.filter((event) => event.type === 'runtime_retry').length === 2,
      'bounded retry should emit exactly two runtime_retry events'
    );

    console.log(JSON.stringify({
      ok: true,
      calls: requestBodies.length,
      retryEvents: events.filter((event) => event.type === 'runtime_retry').length,
      eofScenarios: 13,
      cancelCalls,
      boundedCalls
    }));
  } finally {
    clearTimeout(runTimer);
    manager.clear();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
