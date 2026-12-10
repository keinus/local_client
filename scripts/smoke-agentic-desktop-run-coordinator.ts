import assert from 'node:assert/strict';

const { createDesktopRunCoordinator } = require('../src/agentic/desktopRunCoordinator');
const { createDesktopFollowUps } = require('../src/agentic/desktopFollowUps');

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function baseRun(runId) {
  return {
    runId,
    workspaceId: 'workspace-1',
    workspaceRoot: 'D:/workspace',
    threadId: 'thread-1',
    model: 'model-1',
    status: 'running'
  };
}

async function checkFollowUpRaces() {
  const requested = [];
  const providerReply = deferred();
  const terminalPersistStarted = deferred();
  const terminalPersist = deferred();
  let firstQueuedId = '';
  const runs = createDesktopRunCoordinator({
    runService: {
      async execute({ kind, onEvent }) {
        if (kind === 'question') onEvent({ type: 'codex_user_input', output: { kind: 'question' } });
        if (kind === 'sending_failed') throw new Error('reply not accepted');
        if (kind === 'reply') onEvent({ type: 'codex_user_input_answered', output: { runId: 'question' } });
        if (kind === 'queued') await providerReply.promise;
        return { status: 'completed' };
      }
    },
    persistRun(snapshot) {
      if (snapshot.runId === firstQueuedId && snapshot.status === 'completed') {
        terminalPersistStarted.resolve();
        return terminalPersist.promise;
      }
    },
    onSettled: run => followUps.settled(run)
  });
  const followUps = createDesktopFollowUps({ runs, publish: () => {},
    startRun: async (input) => {
      assert.equal(input.model, 'model-2', 'start with the model selected at queue time');
      requested.push(input.runId);
      runs.start({ run: baseRun(input.runId), executeOptions: { kind: 'queued' } });
    }
  });
  const input = { rawPrompt: 'Follow-up work', attachments: [] };
  const question = baseRun('question');
  const queueState = () => followUps.snapshot(question.workspaceId).threads[0];
  runs.start({ run: question, executeOptions: { kind: 'question' } });
  firstQueuedId = followUps.enqueue(question, { ...input, model: 'model-2' }, true);
  assert.equal(queueState().items[0].model, 'model-2');
  await runs.waitForRun('question');
  assert.equal(queueState().paused, 'needs_reply');
  await assert.rejects(followUps.change(question, 'resume', ''), /agentic_follow_up_reply_required/);
  runs.start({ run: baseRun('sending-failed'), executeOptions: { kind: 'sending_failed' } });
  await runs.waitForRun('sending-failed');
  assert.equal(queueState().paused, 'needs_reply', 'a failed reply must not clear the question');
  const reply = baseRun('reply');
  runs.start({ run: reply, executeOptions: { kind: 'reply' } });
  await runs.waitForRun('reply');
  assert.deepEqual(requested, [firstQueuedId]);
  const lateQueuedId = followUps.enqueue(reply, input, true);
  assert.equal(queueState().items[0].model, reply.model, 'legacy requests inherit the active model');
  providerReply.resolve();
  await terminalPersistStarted.promise;
  const stop = runs.cancel(firstQueuedId);
  terminalPersist.resolve();
  await stop;
  assert.equal(queueState().paused, 'cancelled', 'Stop during the terminal save must pause the rest of the queue');
  assert.deepEqual(queueState().items.map(item => item.id), [lateQueuedId]);
  assert.deepEqual(requested, [firstQueuedId]);
}

async function main() {
  const gate = deferred();
  const persisted = [];
  const published = [];
  const ordering = [];
  let executeOptions;
  const coordinator = createDesktopRunCoordinator({
    runService: {
      async execute(options) {
        executeOptions = options;
        options.onEvent({ type: 'step_start', step: 1 });
        options.onEvent({ type: 'text_delta', step: 1, text: 'partial' });
        options.onEvent({ type: 'reasoning_delta', step: 1, reasoning: 'thinking' });
        options.onEvent({ type: 'tool_start', step: 1, tool: 'rag_retrieve' });
        options.onEvent({ type: 'tool_result', step: 1, tool: 'rag_retrieve', output: { ok: true } });
        options.onEvent({ type: 'recovery', step: 1, message: 'recovered' });
        await gate.promise;
        return { ok: true, status: 'completed', finalText: 'done', events: [] };
      }
    },
    persistRun: (snapshot) => {
      persisted.push(structuredClone(snapshot));
      ordering.push(`persist:${snapshot.status}`);
    },
    publishEvent: (envelope) => {
      published.push(structuredClone(envelope));
      ordering.push(`publish:${envelope.event.type}`);
    },
    now: () => '2026-08-11T00:00:00.000Z'
  });

  const accepted = coordinator.start({ run: baseRun('run-1'), executeOptions: {} });
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.status, 'running');
  assert.equal(accepted.workspaceRoot, undefined, 'public snapshot must hide workspaceRoot');
  await new Promise((resolve) => setImmediate(resolve));
  const active = coordinator.getSnapshot('run-1');
  assert.equal(active.lastSequence, 6);
  assert.equal(active.liveOutput, 'partial');
  assert.equal(active.liveThinking, 'thinking');
  assert.deepEqual(published.slice(0, 6).map((row) => row.sequence), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(
    published.slice(0, 6).map((row) => row.event.type),
    ['step_start', 'text_delta', 'reasoning_delta', 'tool_start', 'tool_result', 'recovery']
  );
  assert(published.slice(0, 6).every((row) => row.event.ipcSequence === row.sequence));
  assert(executeOptions.signal instanceof AbortSignal);

  gate.resolve();
  const completed = await coordinator.waitForRun('run-1');
  assert.equal(completed.status, 'completed');
  assert.equal(completed.statusDetail, 'completed');
  assert.equal(completed.finalText, 'done');
  assert.equal(persisted.at(-1).status, 'completed');
  assert.equal(published.at(-1).event.type, 'run_terminal');
  assert.equal(published.at(-1).event.output.statusDetail, completed.statusDetail, 'history and renderer must receive matching state details');
  assert(ordering.lastIndexOf('persist:completed') < ordering.lastIndexOf('publish:run_terminal'));
  assert.equal(coordinator.getSnapshot('run-1'), null);

  const attemptGate = deferred();
  const attemptPublished = [];
  const attemptCoordinator = createDesktopRunCoordinator({
    runService: {
      async execute(options) {
        options.onEvent({ type: 'model_attempt_start', step: 1, attemptId: 'native-attempt' });
        options.onEvent({ type: 'text_delta', step: 1, attemptId: 'native-attempt', text: 'discarded-output' });
        options.onEvent({ type: 'reasoning_delta', step: 1, attemptId: 'native-attempt', reasoning: 'discarded-thinking' });
        options.onEvent({ type: 'model_attempt_superseded', step: 1, attemptId: 'native-attempt', output: { reason: 'invalid_native_tool_call' } });
        options.onEvent({ type: 'model_attempt_start', step: 1, attemptId: 'fallback-attempt' });
        options.onEvent({ type: 'text_delta', step: 1, attemptId: 'fallback-attempt', text: 'committed-output' });
        options.onEvent({ type: 'reasoning_delta', step: 1, attemptId: 'fallback-attempt', reasoning: 'committed-thinking' });
        options.onEvent({ type: 'model_attempt_commit', step: 1, attemptId: 'fallback-attempt' });
        await attemptGate.promise;
        return { ok: true, status: 'completed', finalText: 'committed-output', events: [] };
      }
    },
    persistRun: () => {},
    publishEvent: (envelope) => attemptPublished.push(structuredClone(envelope))
  });
  attemptCoordinator.start({ run: baseRun('attempt-rollback-run'), executeOptions: {} });
  await new Promise((resolve) => setImmediate(resolve));
  const attemptActive = attemptCoordinator.getSnapshot('attempt-rollback-run');
  assert.equal(attemptActive.liveOutput, 'committed-output');
  assert.equal(attemptActive.liveThinking, 'committed-thinking');
  const supersededEvent = attemptPublished.find((row) => row.event.type === 'model_attempt_superseded')?.event;
  assert.equal(supersededEvent?.output?.liveOutputChars, 0);
  assert.equal(supersededEvent?.output?.liveThinkingChars, 0);
  assert(attemptActive.events.some((event) => event.type === 'text_delta' && event.text === 'discarded-output'), 'raw audit events should retain superseded output');
  assert(attemptActive.events.some((event) => event.type === 'reasoning_delta' && event.reasoning === 'discarded-thinking'), 'raw audit events should retain superseded reasoning');
  attemptGate.resolve();
  await attemptCoordinator.waitForRun('attempt-rollback-run');

  const seededPublished = [];
  const seededCoordinator = createDesktopRunCoordinator({
    runService: {
      async execute(options) {
        options.onEvent({ type: 'step_start', step: 2 });
        return { ok: true, status: 'completed', finalText: 'resumed', events: [] };
      }
    },
    persistRun: () => {},
    publishEvent: (envelope) => seededPublished.push(structuredClone(envelope))
  });
  seededCoordinator.start({
    run: {
      ...baseRun('seeded-run'),
      events: [{ type: 'tool_result', ipcSequence: 7 }],
      lastSequence: 7
    },
    executeOptions: {}
  });
  const seeded = await seededCoordinator.waitForRun('seeded-run');
  assert.equal(seededPublished[0].sequence, 8);
  assert.equal(seeded.events[0].ipcSequence, 7);
  assert.equal(seeded.events.at(-1).type, 'run_terminal');

  const publishFailureGate = deferred();
  const publishFailurePersisted = [];
  const publishFailureCoordinator = createDesktopRunCoordinator({
    runService: {
      async execute(options) {
        options.onEvent({ type: 'step_start', step: 1 });
        await publishFailureGate.promise;
        return { ok: true, status: 'completed', finalText: 'survived', events: [] };
      }
    },
    persistRun: (snapshot) => publishFailurePersisted.push(structuredClone(snapshot)),
    publishEvent: () => { throw new Error('renderer_destroyed'); }
  });
  publishFailureCoordinator.start({ run: baseRun('publish-failure'), executeOptions: {} });
  publishFailureGate.resolve();
  const publishFailureResult = await publishFailureCoordinator.waitForRun('publish-failure');
  assert.equal(publishFailureResult.status, 'completed');
  assert.equal(publishFailurePersisted.at(-1).status, 'completed');

  let failedHistoryEnqueues = 0;
  const persistenceFailureCoordinator = createDesktopRunCoordinator({
    runService: {
      async execute() {
        return { ok: true, status: 'completed', finalText: 'in-memory', events: [] };
      }
    },
    persistRun: () => { throw new Error('workspace_unavailable'); },
    onCompletedPersisted: () => { failedHistoryEnqueues++; },
    publishEvent: () => {}
  });
  persistenceFailureCoordinator.start({ run: baseRun('persist-failure'), executeOptions: {} });
  const persistenceFailureResult = await persistenceFailureCoordinator.waitForRun('persist-failure');
  assert.equal(persistenceFailureResult.status, 'completed');
  assert.equal(persistenceFailureResult.finalText, 'in-memory');
  assert.equal(failedHistoryEnqueues, 0, 'unwritten history must not enter project memory');

  const memoryOrder = [];
  const memoryContext = { workspaceContext: { workspaceId: 'workspace-1' } };
  const memoryCoordinator = createDesktopRunCoordinator({
    runService: { execute: async () => ({ status: 'completed', finalText: 'a confirmed decision' }) },
    persistRun(snapshot) {
      memoryOrder.push('persist-' + snapshot.status);
      return { ...snapshot, filePath: 'history-record.json' };
    },
    onCompletedPersisted(saved, context) {
      assert.equal(context, memoryContext);
      assert.equal(saved.filePath, 'history-record.json');
      memoryOrder.push('enqueue-' + saved.status);
    },
    publishEvent(envelope) { if (envelope.event.type === 'run_terminal') memoryOrder.push('finished'); }
  });
  memoryCoordinator.start({ run: baseRun('persist-before-memory'), executeOptions: memoryContext });
  await memoryCoordinator.waitForRun('persist-before-memory');
  assert.deepEqual(memoryOrder, ['persist-running', 'persist-completed', 'enqueue-completed', 'finished']);

  const approvalPublished = [];
  const approvalCoordinator = createDesktopRunCoordinator({
    runService: {
      async execute(options) {
        options.onEvent({ type: 'tool_result', tool: 'write_file', output: { approval_required: true } });
        return { ok: true, status: 'waiting_approval', finalText: 'approval required', events: [] };
      }
    },
    persistRun: () => {},
    publishEvent: (envelope) => approvalPublished.push(structuredClone(envelope))
  });
  approvalCoordinator.start({ run: baseRun('approval-run'), executeOptions: {} });
  const approvalResult = await approvalCoordinator.waitForRun('approval-run');
  assert.equal(approvalResult.status, 'waiting_approval');
  assert.deepEqual(approvalPublished.map((row) => row.sequence), [1, 2]);
  assert.equal(approvalPublished[0].event.output.approval_required, true);
  assert.equal(approvalPublished.filter((row) => row.event.type === 'run_terminal').length, 1);

  const failedPublished = [];
  const failedCoordinator = createDesktopRunCoordinator({
    runService: { execute: async () => { throw new Error('runtime exploded'); } },
    persistRun: () => {},
    publishEvent: (envelope) => failedPublished.push(structuredClone(envelope))
  });
  failedCoordinator.start({ run: baseRun('failed-run'), executeOptions: {} });
  const failed = await failedCoordinator.waitForRun('failed-run');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'runtime exploded');
  assert.equal(failed.statusDetail, 'runtime exploded');
  assert.deepEqual(failedPublished.map((row) => row.event.type), ['run_error', 'run_terminal']);

  const cancelPersisted = [];
  const cancelPublished = [];
  let lateEvent;
  const cancelCoordinator = createDesktopRunCoordinator({
    runService: {
      execute(options) {
        lateEvent = options.onEvent;
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            const error: any = new Error(String(options.signal.reason || 'aborted'));
            error.name = 'AbortError';
            reject(error);
          }, { once: true });
        });
      }
    },
    persistRun: (snapshot) => cancelPersisted.push(structuredClone(snapshot)),
    publishEvent: (envelope) => cancelPublished.push(structuredClone(envelope))
  });
  cancelCoordinator.start({ run: baseRun('cancel-run'), executeOptions: {} });
  await new Promise((resolve) => setImmediate(resolve));
  const cancelled = await cancelCoordinator.cancel('cancel-run', 'smoke_cancel');
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelPersisted.filter((row) => row.status === 'cancelled').length, 1);
  assert.equal(cancelPublished.filter((row) => row.event.type === 'run_terminal').length, 1);
  const cancelEventCount = cancelPublished.length;
  lateEvent({ type: 'text_delta', text: 'too late' });
  assert.equal(cancelPublished.length, cancelEventCount, 'late events must be ignored after terminal state');
  assert.deepEqual(await cancelCoordinator.cancel('cancel-run'), {
    ok: false,
    runId: 'cancel-run',
    reason: 'no_active_run'
  });

  await checkFollowUpRaces();

  console.log(JSON.stringify({ ok: true }));
}

void main().catch((error) => {
  console.error(`SMOKE FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
});
