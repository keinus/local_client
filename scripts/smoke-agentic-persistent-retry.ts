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

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-persistent-retry-'));
  const workspaceRoot = path.join(dataRoot, 'workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'Persistent retry smoke.\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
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
        requestBodies.push(body);
        const retryContinuation = (Array.isArray(body.messages) ? body.messages : [])
          .some((message) => String(message?.content || '').includes('[Agentic runtime recovery]'));
        return streamResponse(retryContinuation ? 'persistent retry completed' : '');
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
    assert(events.some((event) => event.type === 'recovery_limit' && event.output?.retrying === true), 'former recovery stop should be surfaced as a retrying error');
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
    assert(boundedCalls === 3, `bounded retry should stop after initial call plus 2 retries, got ${boundedCalls}`);
    assert(
      boundedEvents.filter((event) => event.type === 'runtime_retry').length === 2,
      'bounded retry should emit exactly two runtime_retry events'
    );

    console.log(JSON.stringify({
      ok: true,
      calls: requestBodies.length,
      retryEvents: events.filter((event) => event.type === 'runtime_retry').length,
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
