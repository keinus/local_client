import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';

const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { replyCodexText, replyCodexCall } = require('./fixtures/codex-responses');
const model = 'qwen3.8-flash-next-iq3_s';

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-context-'));
  const requests: string[] = [];
  const commands: string[] = [];
  let mode = 'auto';
  let regular = 0;
  let compaction = 0;
  let serverError;
  const rejectWindow = (res) => res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({
    error: { message: 'request exceeds the context window: prompt (141421 tokens) leaves no room to answer in the context (131072); requests are never truncated',
      type: 'invalid_request_error', param: 'input', code: 'context_length_exceeded' }
  }));
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url?.startsWith('/v1/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          data: [{ id: model, meta: { n_ctx: mode === 'auto' ? 131072 : 196608, n_ctx_train: 1000000 } }]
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
        requests.push('compact');
        if (mode === 'retry' && ++compaction === 1) return rejectWindow(res);
        return replyCodexText(res, 'Compacted history. The prior command was already executed.');
      }
      requests.push('turn');
      regular += 1;
      if (mode === 'retry' && regular === 1) {
        return replyCodexCall(res, 'ssh_run_command', { command: 'pwd', cwd: '.' }, 'tool-before-overflow');
      }
      if (mode === 'retry' && regular === 2) return rejectWindow(res);
      if (mode === 'repeat') return rejectWindow(res);
      if (mode === 'retry') {
        assert.match(JSON.stringify(body.input), /Do not repeat completed tool actions/);
        assert.match(JSON.stringify(body.input), /Compacted history/);
      }
      replyCodexText(res, 'Final answer.', '', mode === 'auto' && regular === 1 ? 110000 : 20);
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
    runtime: { model, baseUrl: 'http://127.0.0.1:' + (server.address() as any).port + '/v1' },
    messages: [{ role: 'user', content }], signal: AbortSignal.timeout(30000)
  });
  try {
    const first = await execute('auto', 'Keep the task context for a follow-up.');
    const usageIndex = first.events.findIndex(row => row.type === 'context_window');
    assert(usageIndex >= 0 && usageIndex < first.events.findIndex(row => row.type === 'model_usage'),
      'context usage must be emitted during the turn');
    assert.deepEqual(first.events[usageIndex].output, { usedTokens: 110005, contextWindowTokens: 124518 });
    const followup = await execute('auto', 'Continue with the next part.');
    assert.equal(followup.codexThreadId, first.codexThreadId);
    assert.deepEqual(requests, ['turn', 'compact', 'turn']);
    assert(followup.events.some(row => row.type === 'context_compression' && row.output.phase === 'completed'));
    assert.deepEqual(followup.events.filter(row => row.type === 'context_window').at(-1)?.output,
      { usedTokens: 25, contextWindowTokens: 124518 }, 'context display must follow the latest usage after compaction');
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
    assert(windows[0] > windows.at(-1), 'retry must run Codex with a smaller model window');
    requests.length = 0;
    mode = 'repeat';
    await assert.rejects(execute('repeat', 'Check the retry limit.'), /request exceeds the context window/);
    assert.deepEqual(requests, ['turn', 'compact', 'turn'], 'a second overflow must stop rather than loop');
    console.log('PASS: Codex auto-compacted for Qwen, recovered an oversized request with a smaller window, and did not repeat the command');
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
