import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { mock } from 'node:test';
import { createNetworkRecovery } from '../src/agentic/codexNetworkRecovery';

const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { openCodexAgenticGateway } = require('../src/codexResponsesGateway');
const { replyCodexText, replyCodexCall } = require('./fixtures/codex-responses');
const model = 'qwen3.8-flash-next-iq3_s';

async function checkNetworkDeadline() {
  const controller = new AbortController();
  const offline = Object.assign(new Error('offline'), { code: 'EHOSTUNREACH' });
  let now = 1;
  const clock = mock.method(performance, 'now', () => now);
  try {
    let attempts = 0;
    const recover = createNetworkRecovery(() => {}, async ms => { now += ms; });
    const run = () => recover(controller.signal, () => { attempts++; throw offline; });
    await assert.rejects(run(), { code: 'MODEL_NETWORK_TIMEOUT' });
    assert.equal(now, 180001);
    await assert.rejects(run(), { code: 'MODEL_NETWORK_TIMEOUT' });
    assert.equal(attempts, 90, 'native retries must not restart the three-minute wait');
    const cancel = createNetworkRecovery(() => controller.abort());
    await assert.rejects(cancel(controller.signal, () => { throw offline; }), { name: 'AbortError' });
  } finally {
    clock.mock.restore();
  }
}

async function main() {
  await checkNetworkDeadline();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-context-'));
  const requests: string[] = [];
  const commands: string[] = [];
  let mode = 'resize';
  let serverWindow = 256000;
  let configuredWindow = 256000;
  let regular = 0;
  let maxCompletionTokens: number | null = 12345;
  let sentLimit;
  let pendingInput;
  let compaction = 0;
  let serverError;
  const attempts: any[][] = [];
  const rejectWindow = (res) => res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({
    error: { message: 'request exceeds the context window: prompt (141421 tokens) leaves no room to answer in the context (131072); requests are never truncated',
      type: 'invalid_request_error', param: 'input', code: 'context_length_exceeded' }
  }));
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url?.startsWith('/v1/models')) {
        const n_ctx = mode === 'resize' ? serverWindow : mode === 'large-window' ? 2097152 : mode === 'auto' ? 131072 : 196608;
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          data: [{ id: model, meta: { n_ctx, n_ctx_train: 2097152 } }]
        }));
        return;
      }
      assert.equal(req.url, '/v1/responses');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      assert.equal(body.model, model);
      const metadata = JSON.parse(String(req.headers['x-codex-turn-metadata'] || '{}'));
      if (metadata.request_kind === 'compaction') {
        if (mode === 'large' || mode === 'blocked') {
          attempts.push(body.input);
          if (mode === 'blocked' || body.input.length > 130) return rejectWindow(res);
          return replyCodexText(res, 'Summary ready');
        }
        requests.push('compact');
        if (mode === 'retry' && ++compaction === 1) return rejectWindow(res);
        return replyCodexText(res, 'Compacted history. The prior command was already executed.');
      }
      requests.push('turn');
      sentLimit = body.max_output_tokens;
      regular += 1;
      if (mode === 'offline') {
        if (regular === 1) return replyCodexCall(res, 'ssh_run_command', { command: 'pwd', cwd: '.' }, 'before-outage');
        assert(body.input.some(item => item.type === 'function_call_output' && item.call_id === 'before-outage'));
        pendingInput ??= body.input;
        assert.deepEqual(body.input, pendingInput);
        if (regular <= 4) return res.destroy();
      }
      if (mode === 'retry' && regular === 1) {
        return replyCodexCall(res, 'ssh_run_command', { command: 'pwd', cwd: '.' }, 'tool-before-overflow');
      }
      if (mode === 'retry' && regular === 2) return rejectWindow(res);
      if (mode === 'repeat') return rejectWindow(res);
      if (mode === 'retry') {
        assert.match(JSON.stringify(body.input), /Do not repeat completed tool actions/);
        assert.match(JSON.stringify(body.input), /Compacted history/);
      }
      const used = mode === 'large-window' ? [300000, 960000][regular - 1] : mode === 'auto' && regular === 1 ? 110000 : 20;
      replyCodexText(res, 'Final answer.', '', used ?? 20);
    } catch (error) {
      serverError = error;
      res.destroy(error);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const service = createCodexRunService({ recordEvent: () => {} });
  const backend = {
    ensureReady: async () => {},
    readFile: async () => Buffer.alloc(0),
    resolvePath: async (file) => ({ relativePath: file, absolutePath: '/workspace' }),
    exec: async (args) => {
      commands.push(args.command);
      return { ok: true, exitCode: 0, stdout: '/workspace\n', stderr: '' };
    }
  };
  const execute = (threadId, content) => service.execute({
    dataRoot, threadId, runId: threadId,
    workspaceContext: { kind: 'ssh', workspaceId: 'fixture', workspaceRoot: '/workspace', backend },
    runtime: { model, baseUrl: 'http://127.0.0.1:' + (server.address() as any).port + '/v1',
      modelProfile: mode === 'resize' ? { contextWindowSource: 'configured', limit: { context: configuredWindow },
        generation: { maxCompletionTokens } }
        : mode === 'large-window' ? { contextWindowSource: 'configured', limit: { context: 1048576 } } : undefined },
    messages: [{ role: 'user', content }], signal: AbortSignal.timeout(30000)
  });
  try {
    const initial = await execute('resize', 'Start.');
    assert.equal(sentLimit, 12345);
    maxCompletionTokens = null;
    await execute('resize', 'Use the server default.');
    assert.equal(sentLimit, undefined);
    configuredWindow = 512000;
    const limited = await execute('resize', 'Continue under the server cap.');
    assert.equal(limited.events.filter(row => row.type === 'context_window').at(-1)?.output.contextWindowTokens, 256000);
    serverWindow = 512000;
    const resized = await execute('resize', 'Continue after the server changes.');
    assert.equal(resized.codexThreadId, initial.codexThreadId);
    assert.equal(resized.events.filter(row => row.type === 'context_window').at(-1)?.output.contextWindowTokens, 512000);
    requests.length = 0;
    regular = 0;
    mode = 'large-window';
    const large = await execute('large-window', 'Start a long conversation.');
    assert.deepEqual(large.events.find(row => row.type === 'context_window')?.output,
      { usedTokens: 300005, contextWindowTokens: 1048576 });
    await execute('large-window', 'Continue without early compaction.');
    assert.deepEqual(requests, ['turn', 'turn']);
    await execute('large-window', 'Continue after the engine compaction threshold.');
    assert.deepEqual(requests, ['turn', 'turn', 'compact', 'turn']);
    requests.length = 0;
    regular = 0;
    mode = 'auto';
    const first = await execute('auto', 'Keep the task context for a follow-up.');
    const usageIndex = first.events.findIndex(row => row.type === 'context_window');
    assert(usageIndex >= 0 && usageIndex < first.events.findIndex(row => row.type === 'model_usage'),
      'context usage must be emitted during the turn');
    assert.deepEqual(first.events[usageIndex].output, { usedTokens: 110005, contextWindowTokens: 131072 });
    const followup = await execute('auto', 'Continue with the next part.');
    assert.equal(followup.codexThreadId, first.codexThreadId);
    assert.deepEqual(requests, ['turn', 'compact', 'turn']);
    assert(followup.events.some(row => row.type === 'context_compression' && row.output.phase === 'completed'));
    assert.deepEqual(followup.events.filter(row => row.type === 'context_window').at(-1)?.output,
      { usedTokens: 25, contextWindowTokens: 131072 }, 'context display must follow the latest usage after compaction');
    requests.length = 0;
    regular = 0;
    mode = 'retry';
    const retry = await execute('retry', 'Run one command and report the result.');
    assert.equal(retry.finalText, 'Final answer.');
    assert.deepEqual(requests, ['turn', 'turn', 'compact', 'compact', 'turn']);
    assert.deepEqual(commands, ['pwd']);
    const retries = retry.events.filter(row => row.type === 'runtime_retry');
    assert.equal(retries.length, 1);
    assert.equal(retries[0].output.contextWindowTokens, 131072);
    assert(retry.events.some(row => row.type === 'context_compression' && row.output.phase === 'completed'));
    const sessionDir = path.join(dataRoot, 'agentic', 'codex', 'sessions');
    const rollout = fs.readdirSync(sessionDir, { recursive: true }).map(String)
      .find(file => file.endsWith(retry.codexThreadId + '.jsonl'));
    assert(rollout);
    const windows = fs.readFileSync(path.join(sessionDir, rollout), 'utf8').trim().split('\n').map(line => JSON.parse(line))
      .filter(row => row.payload?.type === 'task_started').map(row => row.payload.model_context_window);
    assert.equal(windows[0], 196608);
    assert.equal(windows.at(-1), 131072, 'retry must use the server-reported maximum');
    requests.length = 0;
    mode = 'repeat';
    await assert.rejects(execute('repeat', 'Check the retry limit.'), /request exceeds the context window/);
    assert.deepEqual(requests, ['turn', 'compact', 'turn'], 'a second overflow must stop rather than loop');
    const gateway = await openCodexAgenticGateway({ model, baseUrl: 'http://127.0.0.1:' + (server.address() as any).port + '/v1' },
      AbortSignal.timeout(10000));
    try {
      const input = [{ role: 'developer', content: 'Project rules' },
        ...Array.from({ length: 100 }, (_, i) => [
          { type: 'function_call', call_id: String(i), arguments: '{}' },
          { type: 'function_call_output', call_id: String(i), output: 'result' }
        ]).flat(), { role: 'user', content: 'Current task' }, { role: 'user', content: 'Summarize' }];
      const compact = () => fetch(gateway.runtime.baseUrl + '/responses', { method: 'POST',
        headers: { Authorization: 'Bearer ' + gateway.runtime.token,
          'x-codex-turn-metadata': JSON.stringify({ request_kind: 'compaction' }) },
        body: JSON.stringify({ model, stream: true, input }) });
      mode = 'large';
      assert.match(await (await compact()).text(), /Summary ready/);
      assert.deepEqual(attempts[0], input);
      assert(attempts.length <= 5);
      for (const items of attempts) {
        assert.deepEqual(items[0], input[0]);
        assert.deepEqual(items.slice(-2), input.slice(-2));
        assert.deepEqual(items.filter(x => x.type === 'function_call').map(x => x.call_id),
          items.filter(x => x.type === 'function_call_output').map(x => x.call_id));
      }
      attempts.length = 0;
      mode = 'blocked';
      const failure = await compact();
      assert.equal(failure.status, 400);
      assert.match(await failure.text(), /context_length_exceeded/);
      assert(attempts.length <= 5);
    } finally { await gateway.close(); }
    mode = 'offline';
    regular = 0;
    commands.length = 0;
    const recovered = await execute('offline', 'Run one command and report the result.');
    assert.equal(recovered.finalText, 'Final answer.');
    assert.equal(regular, 5);
    assert.deepEqual(commands, ['pwd']);
    assert(recovered.events.some(row => row.type === 'runtime_retry' && row.output.reason === 'network_unavailable'));
    console.log('PASS: Codex honors configured and provider windows, compacts long threads and recovers without repeating commands');
  } catch (error) {
    throw serverError || error;
  } finally {
    await shutdownCodexRuns();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

void main().catch(error => { console.error('SMOKE FAIL:', error.stack || error); process.exitCode = 1; });
