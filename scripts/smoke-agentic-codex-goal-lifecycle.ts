import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { completionForRun } = require('../src/agentic/completionStatus');
const { codexSessionPaths, saveCodexSession } = require('../src/agentic/codexSessionStore');

async function checkScenario(scenario) {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'goal-lifecycle-'));
  const cancel = new AbortController();
  let goal: any = scenario === 'resume-cancel' || scenario === 'late-turn' ? { status: 'active', objective: 'finish' } : null;
  const requests = [];
  let closed = false;
  let shutdown = Promise.resolve();
  const options = { dataRoot, threadId: 'conversation', signal: cancel.signal,
    runtime: { model: 'fixture', baseUrl: 'http://127.0.0.1:1/v1' },
    workspaceContext: { workspaceId: 'workspace', workspaceRoot: dataRoot },
    agenticCommand: scenario === 'late-turn' ? null : { command: 'goal', prompt: scenario === 'long' ? '목'.repeat(4001) : 'finish' },
    messages: [{ role: 'assistant', content: 'previous context '.repeat(500) }, { role: 'user', content: [
      { type: 'text', text: 'finish\n<attached_file>' + 'attachment '.repeat(500) + '</attached_file>' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,fixture' } }
    ] }] };
  if (scenario === 'resume-cancel' || scenario === 'late-turn') saveCodexSession(codexSessionPaths(options).file, { threadId: 'native' });
  const service = createCodexRunService({ recordEvent: () => {}, createClient: (_options, handlers) => {
    const emit = (method, params) => handlers.onNotification({ method, params: { threadId: 'native', ...params } });
    const finish = (start = true) => {
      if (start) emit('turn/started', { turn: { id: 't2' } });
      emit('item/completed', { turnId: 't2', item: { type: 'agentMessage', id: 'answer', text: 'FINAL_T2', phase: 'final_answer' } });
      goal = { ...goal, status: scenario === 'blocked' ? 'blocked' : 'complete' };
      emit('thread/goal/updated', { goal });
      emit('turn/completed', { turn: { id: 't2', status: 'completed' } });
    };
    return { notify: () => {}, onClose: () => () => {}, close: async () => { closed = true; },
      request: async (method, params) => {
        if (closed) throw new Error('codex_client_closed');
        requests.push({ method, params });
        if (method === 'thread/resume') {
          if (scenario === 'resume-cancel') cancel.abort('user_cancelled');
          else emit('thread/goal/updated', { goal });
          return { thread: { id: 'native' } };
        }
        if (method === 'thread/start') return { thread: { id: 'native' } };
        if (method === 'turn/start') {
          emit('turn/started', { turn: { id: 't1' } });
          if (scenario === 'late-turn') {
            emit('turn/completed', { turn: { id: 't1', status: 'completed' } });
            emit('turn/started', { turn: { id: 't2' } });
            emit('turn/completed', { turn: { id: 't1', status: 'interrupted' } });
            setImmediate(() => finish(false));
          } else if (scenario === 'blocked') {
            emit('turn/completed', { turn: { id: 't1', status: 'completed' } });
          } else if (scenario === 'initial-failure') emit('turn/completed', { turn: { id: 't1', status: 'failed', error: { message: 'initial failure' } } });
          return { turn: { id: 't1' } };
        }
        if (method === 'thread/goal/get') return { goal };
        if (method === 'thread/goal/set') {
          if (params.status === 'active' && scenario === 'shutdown-cancel') {
            shutdown = shutdownCodexRuns();
            await new Promise(resolve => setImmediate(resolve));
          }
          if (params.status === 'active' && scenario === 'goal-cancel') {
            cancel.abort('user_cancelled');
            await new Promise(resolve => setImmediate(resolve));
          }
          goal = { objective: 'finish', ...goal, status: params.status };
          if (params.status === 'active' && ['initial-failure', 'blocked'].includes(scenario)) setImmediate(finish);
          return { goal };
        }
        if (method === 'turn/interrupt') emit('turn/completed', { turn: { id: 't1', status: 'interrupted' } });
        return {};
      }
    };
  } });
  try {
    if (scenario.endsWith('cancel')) {
      await assert.rejects(service.execute(options), { name: 'AbortError' });
      await shutdown;
      assert.equal(goal.status, 'paused', `cancel during ${scenario} must stop durable goal state`);
    } else if (scenario === 'long') {
      await assert.rejects(service.execute(options), /goal_objective_too_long/);
      assert.equal(requests.length, 0, 'invalid goal must fail before starting work');
    } else {
      const result = await service.execute(options);
      assert.equal(result.finalText, 'FINAL_T2');
      assert.equal(result.codexTurnId, 't2', 'late first-turn response must not overwrite the automatic next turn');
      if (scenario === 'blocked') {
        assert.equal(result.goal.status, 'blocked');
        assert.equal(completionForRun({ events: result.events }).taskStatus, 'blocked', 'RPC activation must survive event replay');
      }
      if (scenario === 'initial-failure') {
        assert.equal(result.goal.status, 'complete', 'activation after an initial failed turn must wait for native continuation');
        assert.equal(completionForRun(result).taskStatus, 'complete');
        const input = requests.find(row => row.method === 'turn/start').params.input;
        assert(input.some(part => part.type === 'image'));
        assert(JSON.stringify(input).includes('previous context'));
        assert(JSON.stringify(input).includes('<attached_file>'));
        assert.equal(requests.find(row => row.method === 'thread/goal/set').params.objective, 'finish');
      }
    }
  } finally {
    await shutdownCodexRuns();
    assert(fs.realpathSync(dataRoot).startsWith(fs.realpathSync(os.tmpdir()) + path.sep));
    await fs.promises.rm(dataRoot, { recursive: true, force: true });
  }
}

async function main() {
  for (const scenario of ['goal-cancel', 'resume-cancel', 'shutdown-cancel', 'late-turn', 'blocked', 'initial-failure', 'long']) await checkScenario(scenario);
  console.log('SMOKE PASS: native goal RPC/notification races, cancellation, input preservation and objective limit');
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
