import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { createCodexClient } = require('../src/agentic/codexClient');
const { spawnCodexProcess } = require('../src/agentic/codexProcess');
const { parseAgenticSlashCommandText } = require('../src/agentic/slashCommand');
const { completionForRun, completionPresentation } = require('../src/agentic/completionStatus');
const { replyCodexText } = require('./fixtures/codex-responses');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-goals-'));
  const requests = [];
  const events = [];
  let responseCount = 0;
  let compactionCount = 0;
  let mode = 'complete';
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const compact = JSON.parse(String(req.headers['x-codex-turn-metadata'] || '{}')).request_kind === 'compaction';
    const contextError = () => res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: {
      message: 'request exceeds the context window: prompt (141421 tokens) leaves no room to answer in the context (131072); requests are never truncated',
      type: 'invalid_request_error', param: 'input', code: 'context_length_exceeded'
    } }));
    if (mode === 'recover' && compact) {
      if (++compactionCount === 1) contextError();
      else replyCodexText(res, 'Compacted history; goal work remains.');
      return;
    }
    const count = ++responseCount;
    if (mode === 'recover' && count === 1) {
      await new Promise(resolve => setTimeout(resolve, 100));
      contextError();
      return;
    }
    const id = `response-${mode}-${count}`;
    const tool = (mode === 'complete' && count === 2) || (mode === 'recover' && count === 3);
    const item = tool
      ? { id: `goal-${count}`, type: 'function_call', call_id: `goal-call-${count}`, name: 'update_goal',
        arguments: JSON.stringify({ status: 'complete' }), status: 'completed' }
      : { id: `message-${mode}-${count}`, type: 'message', role: 'assistant', phase: 'final_answer', status: 'completed',
        content: [{ type: 'output_text', text: mode === 'empty' ? '' : count === 1 ? 'First turn finished; goal still active.' : 'GOAL_VERIFIED_FINAL', annotations: [] }] };
    const response = { id, object: 'response', model: body.model, output: [item], status: 'completed',
      usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const event = (type, value) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
    event('response.created', { response: { ...response, output: [], status: 'in_progress' } });
    event('response.output_item.added', { output_index: 0, item });
    event('response.output_item.done', { output_index: 0, item });
    event('response.completed', { response });
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const timeout = AbortSignal.timeout(45000);
  const service = createCodexRunService({
    recordEvent: () => {},
    createClient: (options, handlers) => {
      const client = createCodexClient(spawnCodexProcess(options), handlers);
      return { ...client, request: (method, params, ...args) => {
        requests.push({ method, params });
        return client.request(method, params, ...args);
      } };
    }
  });
  const options = { dataRoot, threadId: 'goal-conversation',
    runtime: { model: 'oss-test', baseUrl: `http://127.0.0.1:${(server.address() as any).port}/v1` },
    workspaceContext: { workspaceId: 'goal-workspace', workspaceRoot: dataRoot },
    signal: timeout, agenticCommand: { command: 'goal', prompt: 'Finish the fixture goal.' },
    messages: [{ role: 'user', content: 'Finish the fixture goal.' }], onEvent: event => events.push(event) };
  let failure;
  try {
    const result = await service.execute(options);
    assert(requests.some(row => row.method === 'thread/goal/set'), 'Agentic must submit the native goal API');
    assert.equal(requests.find(row => row.method === 'thread/goal/set').params.origin, 'user');
    assert.equal(requests.filter(row => row.method === 'turn/start').length, 1, 'only the initial user input is submitted; native goals schedule continuation');
    assert.equal(responseCount, 3, 'connection must survive the first completed turn and goal completion until final output');
    assert.match(result.finalText, /GOAL_VERIFIED_FINAL/);
    assert.equal(result.goal.status, 'complete');
    assert(result.goal.tokensUsed > 0);
    assert(events.some(row => row.type === 'codex_goal' && row.output.goal.status === 'active'));
    assert.equal(parseAgenticSlashCommandText('/goal 목표 구현').prompt, '목표 구현');
    assert.equal(completionPresentation(completionForRun(result)).label, 'Goal 완료 · Codex 판정');
    assert.equal(completionForRun({ events: ['active', 'blocked'].map(status => ({ type: 'codex_goal', output: { engine: 'codex', goal: { status } } })) }).taskStatus, 'blocked');
    for (const status of ['failed', 'completed']) {
      assert.equal(completionForRun({ status, events: [{ type: 'codex_goal', output: { engine: 'codex', goal: { status: 'complete' } } }] }).taskStatus,
        'unverified', 'a previous completed goal must not certify the current ordinary request');
    }

    mode = 'cancel';
    responseCount = 0;
    const cancel = new AbortController();
    await assert.rejects(service.execute({ ...options, signal: AbortSignal.any([timeout, cancel.signal]),
      onEvent: event => {
        events.push(event);
        if (event.type === 'codex_goal' && event.output.goal?.tokensUsed > 0 && event.output.goal.status === 'active') cancel.abort('user_cancelled');
      }
    }), { name: 'AbortError' });
    assert(requests.some(row => row.method === 'thread/goal/set' && row.params.status === 'paused'), 'stop must pause the durable goal');
    assert(events.some(row => row.type === 'codex_goal' && row.output.goal?.status === 'paused'), 'native engine must confirm the paused state');
    mode = 'complete';
    responseCount = 0;
    const resumed = await service.execute(options);
    assert.equal(resumed.codexThreadId, result.codexThreadId);
    assert.equal(resumed.goal.status, 'complete');
    assert.equal(responseCount, 3);
    mode = 'empty';
    responseCount = 0;
    const blocked = await service.execute(options);
    assert.equal(blocked.goal.status, 'blocked', 'native no-progress breaker must end the app run');
    assert.equal(completionForRun(blocked).taskStatus, 'blocked');
    assert(responseCount >= 3 && responseCount <= 4, 'three empty goal turns, plus at most the initial user turn before goal activation');
    mode = 'recover';
    responseCount = 0;
    compactionCount = 0;
    const beforeOrdinary = requests.length;
    const ordinary = await service.execute({ ...options, agenticCommand: null,
      runtime: { ...options.runtime, contextWindowTokens: 196608 } });
    assert.equal(ordinary.goal, undefined, 'ordinary follow-up must not adopt an older blocked goal');
    assert(!requests.slice(beforeOrdinary).some(row => row.method === 'thread/goal/set'), 'context recovery must not reactivate an older blocked goal');
    mode = 'complete';
    responseCount = 0;
    const ssh = await service.execute({ ...options, threadId: 'ssh-goal', workspaceContext: {
      workspaceId: 'ssh-project', workspaceRoot: '/remote/project', kind: 'ssh',
      backend: { ensureReady: async () => {}, readFile: async () => Buffer.from('Remote instructions') }
    } });
    assert.equal(ssh.goal.status, 'complete', 'disabling local tools must not disable SSH Agentic goals');
    mode = 'recover';
    responseCount = 0;
    compactionCount = 0;
    const recovered = await service.execute({ ...options, threadId: 'goal-recovery',
      runtime: { ...options.runtime, contextWindowTokens: 196608 } });
    assert.equal(recovered.goal.status, 'complete', 'context recovery must retain automatic goal continuation');
    assert(compactionCount >= 2);
    assert.equal(responseCount, 4);
    const reactivation = requests.find(row => row.method === 'thread/goal/set' && row.params.origin === 'automatic');
    assert(reactivation);
    assert.equal(reactivation.params.objective, undefined, 'recovery must preserve the goal and its accounting');
    assert.equal(reactivation.params.tokenBudget, undefined);
  } catch (error) {
    failure = error;
  } finally {
    await shutdownCodexRuns();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    assert(fs.realpathSync(dataRoot).startsWith(fs.realpathSync(os.tmpdir()) + path.sep));
    try { await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch (error) { if (!failure) failure = error; }
  }
  if (failure) throw failure;
  console.log('SMOKE PASS: native goal creation, automatic continuation, final output, stop/pause, SSH and conversation resume');
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
