import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { startComputerUse } = require('../src/agentic/computerUse');
const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { decideCodexApproval, listCodexApprovals } = require('../src/agentic/codexApprovals');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-session-'));
  const options = {
    dataRoot, threadId: 'session', runId: 'run', computerUse: { hwnd: 100, pid: 1111 },
    workspaceContext: { workspaceId: 'test', workspaceRoot: dataRoot, kind: 'local' },
    runtime: { model: 'test', baseUrl: 'http://localhost:11434/v1', apiKey: 'fixture' },
    messages: [{ role: 'user', content: 'Read the selected window' }], ragEnabled: false,
    agenticConfig: { approvals: { executionMode: 'always', timeoutMs: 100 } }
  };
  let stop, closed = 0, writes = 0, reads = 0;
  let outcome = 'ok';
  const dependencies = {
    globalShortcut: {
      register(key, handler) { assert(!stop); stop = handler; return true; },
      unregister() { stop = null; }
    },
    createComputerHelper: () => ({
      async call(name, args) {
        if (name === 'identify') return { app: 'test', title: 'Test window', session: 'private' };
        if (name === 'observe') {
          assert.equal(args.grant, 'private');
          return [{ id: String(++reads), name: 'Test button', action: 'invoke' }];
        }
        assert.equal(name, 'act');
        writes++;
        return outcome;
      },
      async close() { closed++; }
    })
  };
  const input = { options, dependencies, policy: {}, conversation: { command: {}, latestIndex: 0 },
    signal: new AbortController().signal, stop: () => {} };
  try {
    if (process.platform !== 'win32') {
      assert.throws(() => startComputerUse(input), /unavailable/);
      return;
    }
    for (const change of [
      { previous: { threadId: 'old' } }, { conversation: { command: { command: 'plan' }, latestIndex: 0 } },
      { policy: { executeMode: 'deny' } }, { options: { ...options, workspaceContext: { kind: 'ssh' } } },
      { options: { ...options, noLocalTools: true } }, { options: { ...options, computerUse: { hwnd: -1 } } },
      { dependencies: { globalShortcut: { register: () => false } } }
    ]) assert.throws(() => startComputerUse({ ...input, ...change }), /computer_use_/);
    const abort = new AbortController();
    const session = startComputerUse({ ...input, signal: abort.signal, stop: () => abort.abort() });
    assert.throws(() => startComputerUse(input), /busy/);
    const yes = () => true;
    const action = { element: '1', action: 'invoke' };
    await session.execute('computer_observe', {}, yes, yes);
    let approve;
    const pending = session.execute('computer_act', action, () => new Promise(resolve => { approve = resolve; }), yes);
    assert.equal((await session.execute('computer_observe', {}, yes, yes)).success, false);
    stop();
    assert(abort.signal.aborted);
    approve(true);
    assert.equal((await pending).success, false);
    await session.close();
    assert.equal(writes, 0);
    assert.equal(closed, 1);
    assert(!stop);
    const failed = startComputerUse({ ...input, dependencies: { ...dependencies,
      createComputerHelper: () => ({
        async call() { throw new Error('helper exited'); },
        async close() {}
      })
    } });
    assert(!(await failed.execute('computer_observe', {}, yes, yes)).success);
    assert(!stop);
    assert(!(await failed.execute('computer_observe', {}, yes, yes)).success);

    let approvals = 0;
    const responses = new Map();
    const service = createCodexRunService({
      ...dependencies, recordEvent() {},
      createClient: async (_, handlers) => {
        let id = 0;
        const threadId = 'native', turnId = 'turn';
        const notify = (method, turn) => handlers.onNotification({ method, params: { threadId, turnId, turn } });
        const call = (tool, args = {}) => new Promise<any>(resolve => {
          responses.set(++id, resolve);
          handlers.onRequest({ id, method: 'item/tool/call',
            params: { threadId, turnId, callId: String(id), tool, arguments: args } });
        });
        return {
          async request(method, params) {
            if (method === 'thread/start') {
              assert.deepEqual(params.dynamicTools.map(t => t.name), ['computer_observe', 'computer_act']);
              return { thread: { id: threadId } };
            }
            if (method !== 'turn/start') return { status: 'ready' };
            notify('turn/started', { id: turnId });
            for (const expected of [false, false, true]) {
              assert((await call('computer_observe')).success);
              assert(!(await call('computer_act', action)).success, 'stale ID');
              const current = { ...action, element: String(reads) };
              assert.equal((await call('computer_act', current)).success, expected);
              assert(!(await call('computer_act', current)).success, 'reused ID');
            }
            notify('turn/completed', { id: turnId, status: 'completed' });
            return { turn: { id: turnId } };
          },
          respond(id, value) { responses.get(id)(value); },
          reject() { throw new Error('unexpected rejection'); },
          notify() {}, onClose: () => () => {}, async close() {}
        };
      }
    });
    const result = await service.execute({ ...options, onEvent(event) {
      const row = event.output?.approval;
      if (!row) return;
      assert.equal(row.operation, 'computer_use');
      assert.match(row.arguments.command, /Test window/);
      approvals++;
      if (approvals !== 3) decideCodexApproval(dataRoot, row.id, approvals !== 2);
    } });
    assert(result.ok);
    assert.equal(approvals, 4);
    assert.equal(writes, 1);
    assert.equal(closed, 2);
    assert(!stop);
    assert.equal(listCodexApprovals(dataRoot).length, 0);
    await assert.rejects(service.execute(options), /computer_use_unavailable/);
    for (outcome of ['focus_changed', 'background_unavailable']) {
      const guarded = startComputerUse(input);
      const before = writes;
      assert((await guarded.execute('computer_observe', {}, yes, yes)).success);
      const current = { ...action, element: String(reads) };
      const rejected = await guarded.execute('computer_act', current, yes, yes);
      assert(!rejected.success);
      assert(JSON.stringify(rejected).includes('computer_use_' + outcome));
      assert(!stop);
      assert(!(await guarded.execute('computer_observe', {}, yes, yes)).success);
      assert.equal(writes, before + 1);
    }
    console.log('Computer session OK');
  } finally {
    await shutdownCodexRuns();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error('SMOKE FAIL:', error);
  process.exitCode = 1;
});
