import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const processes = require('../src/agentic/codexProcess');
const clients = require('../src/agentic/codexClient');
const originalSpawn = processes.spawnCodexProcess;
const originalCreateClient = clients.createCodexClient;
const children: any[] = [];
let onSpawn;
let disconnectBeforeThread = false;
let deferInterruptedTurn = false;
let sawDeferredInterrupt = false;
processes.spawnCodexProcess = options => {
  const child = originalSpawn(options);
  children.push(child);
  onSpawn?.(child);
  return child;
};
clients.createCodexClient = (child, callbacks) => {
  let acknowledgeInterrupt;
  const interruptAcknowledged = new Promise<void>(resolve => { acknowledgeInterrupt = resolve; });
  const client = originalCreateClient(child, {
    ...callbacks,
    onNotification(message) {
      if (deferInterruptedTurn && message.method === 'turn/completed' && message.params?.turn?.status === 'interrupted') {
        sawDeferredInterrupt = true;
        void interruptAcknowledged.then(() => setImmediate(() => callbacks.onNotification?.(message)));
      } else callbacks.onNotification?.(message);
    }
  });
  const request = client.request;
  client.request = async (method, ...args) => {
    if (disconnectBeforeThread && method === 'thread/start') {
      disconnectBeforeThread = false;
      child.stdout.emit('end');
    }
    const result = await request(method, ...args);
    if (deferInterruptedTurn && method === 'turn/interrupt') acknowledgeInterrupt();
    return result;
  };
  return client;
};
const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { installCodexGeneration, shutdownCodexGeneration } = require('../src/codexGeneration');
const { getUpstreamLlmClient } = require('../src/upstreamLlmClient');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-connections-'));
  let blocked;
  const failures = new Map<string, number>();
  const provider = await startCodexResponseServer(({ body, res }) => {
    const latest = JSON.stringify((body.input || []).filter(row => row.role === 'user').at(-1));
    if (latest.includes('HOLD_CONNECTION_PROBE')) { blocked?.(res); return; }
    const failure = /PROVIDER_FAILURE_(headers|stream|eof|http)/.exec(latest)?.[1];
    if (failure) {
      failures.set(failure, (failures.get(failure) || 0) + 1);
      if (failure === 'headers') {
        if (failures.get(failure) === 1) return res.destroy();
        return replyCodexText(res, 'RECOVERED_AFTER_RESET');
      }
      if (failure === 'http') {
        res.writeHead(422, { 'Content-Type': 'application/json', 'x-request-id': 'fixture-http-id' });
        return res.end(JSON.stringify({ error: { message: 'FIXTURE_RESPONSE_BODY', code: 'fixture_error' } }));
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'x-request-id': 'fixture-stream-id' });
      if (failure === 'eof') return res.end(': fixture\n\n');
      return res.write(': fixture\n\n', () => res.destroy());
    }
    replyCodexText(res, 'Reply ' + latest);
  });
  const authorizations = [];
  provider.server.on('request', req => { if (req.url.endsWith('/responses')) authorizations.push(req.headers.authorization); });
  const runtime = { model: 'oss-test', baseUrl: provider.baseUrl };
  const signal = AbortSignal.timeout(45000);
  const service = createCodexRunService({ recordEvent: () => {} });
  const options = { dataRoot, runtime, signal, threadId: 'alpha',
    workspaceContext: { workspaceId: 'workspace', workspaceRoot: dataRoot },
    messages: [{ role: 'user', content: 'ALPHA_PRIVATE' }] };
  try {
    const alpha = await service.execute(options);
    assert.equal(children.length, 1);
    assert.equal(children[0].exitCode, null, 'completed Agentic requests must retain their Codex process');
    const followup = await service.execute({ ...options, messages: [{ role: 'user', content: 'ALPHA_FOLLOWUP' }] });
    assert.equal(followup.codexThreadId, alpha.codexThreadId);
    assert.equal(children.length, 1, 'follow-up must reuse the initialized connection');
    assert.match(JSON.stringify(provider.requests.at(-1).body.input), /ALPHA_PRIVATE/);
    const beta = await service.execute({ ...options, threadId: 'beta', messages: [{ role: 'user', content: 'BETA_ONLY' }] });
    assert.notEqual(beta.codexThreadId, alpha.codexThreadId);
    assert.equal(children.length, 1, 'new conversations can share an idle process');
    assert.doesNotMatch(JSON.stringify(provider.requests.at(-1).body.input), /ALPHA_PRIVATE|ALPHA_FOLLOWUP/);
    await service.execute({ ...options, messages: [{ role: 'user', content: 'BACK_TO_ALPHA' }] });
    assert.match(JSON.stringify(provider.requests.at(-1).body.input), /ALPHA_PRIVATE/);
    assert.doesNotMatch(JSON.stringify(provider.requests.at(-1).body.input), /BETA_ONLY/);

    const cancel = new AbortController();
    const waiting = new Promise<void>(resolve => { blocked = resolve; });
    const cancelLogs = [];
    const pending = service.execute({ ...options, threadId: 'cancel', signal: AbortSignal.any([signal, cancel.signal]),
      runId: 'cancel-probe', onLog: line => cancelLogs.push(line),
      messages: [{ role: 'user', content: 'HOLD_CONNECTION_PROBE' }] });
    const rejected = assert.rejects(pending, { name: 'AbortError' });
    await waiting;
    const independent = await service.execute({ ...options, threadId: 'parallel', messages: [{ role: 'user', content: 'INDEPENDENT' }] });
    assert.match(independent.finalText, /INDEPENDENT/);
    assert.equal(children.length, 2, 'a busy connection must not be reassigned');
    cancel.abort('user_cancelled');
    await rejected;
    assert(!cancelLogs.some(line => line.startsWith('agentic_codex_provider ')), 'a cancelled request is not a provider failure');
    await service.execute({ ...options, threadId: 'cancel', messages: [{ role: 'user', content: 'AFTER_CANCEL' }] });
    assert.equal(children.length, 2, 'a settled interruption must preserve its connection');

    const crashWaiting = new Promise<void>(resolve => { blocked = resolve; });
    const crashing = service.execute({ ...options, threadId: 'crash', messages: [{ role: 'user', content: 'HOLD_CONNECTION_PROBE' }] });
    const crashRejected = assert.rejects(crashing, /codex_process_exit|codex_stdout_closed|codex_client_closed/);
    await crashWaiting;
    const beforeCrash = provider.requests.length;
    children[0].kill();
    await crashRejected;
    assert.equal(provider.requests.length, beforeCrash, 'a disconnected turn must never be automatically replayed');
    const recovered = await service.execute({ ...options, threadId: 'crash', messages: [{ role: 'user', content: 'AFTER_CRASH' }] });
    assert.match(recovered.finalText, /AFTER_CRASH/);

    await service.execute({ ...options, runtime: { ...runtime, token: 'fixture-token-v2' }, messages: [{ role: 'user', content: 'NEW_CREDENTIALS' }] });
    assert.equal(authorizations.at(-1), 'Bearer fixture-token-v2');
    await service.execute({ ...options, messages: [{ role: 'user', content: 'ORIGINAL_CREDENTIALS' }] });
    assert.equal(authorizations.at(-1), undefined, 'a retained gateway must not use another runtime credential');

    async function checkProviderFailure(failure, errorPattern, count) {
      const logs: string[] = [];
      const runId = `diagnostics-${failure}`;
      await assert.rejects(service.execute({ ...options, runId, onLog: line => logs.push(line),
        messages: [{ role: 'user', content: `PROVIDER_FAILURE_${failure}` }] }), errorPattern);
      assert.equal(failures.get(failure), count, 'native retries must have a single bounded budget');
      const prefix = 'agentic_codex_provider ';
      const records = logs.filter(line => line.startsWith(prefix)).map(line => JSON.parse(line.slice(prefix.length)));
      assert(records.length > 0, 'the retained gateway must report failures to the current run');
      assert(records.every(row => row.runId === runId));
      assert.doesNotMatch(logs.join('\n'), /FIXTURE_RESPONSE_BODY|PROVIDER_FAILURE_|fixture-token-v2/);
      return records;
    }
    // A pre-header reset is retried inside the gateway before Codex sees a response.
    const retryLogs: string[] = [];
    const recoveredHeaders = await service.execute({ ...options, runId: 'diagnostics-headers',
      onLog: line => retryLogs.push(line), messages: [{ role: 'user', content: 'PROVIDER_FAILURE_headers' }] });
    assert.equal(recoveredHeaders.finalText, 'RECOVERED_AFTER_RESET');
    assert.equal(failures.get('headers'), 2);
    assert.deepEqual(provider.requests.at(-1).body, provider.requests.at(-2).body);
    const prefix = 'agentic_codex_provider ';
    const retries = retryLogs.filter(line => line.startsWith(prefix)).map(line => JSON.parse(line.slice(prefix.length)));
    assert.deepEqual(retries.filter(row => row.phase === 'network_retry'),
      [{ runId: 'diagnostics-headers', phase: 'network_retry', code: 'ECONNRESET', maxWaitMs: 180000 }]);
    assert.doesNotMatch(retryLogs.join('\n'), /PROVIDER_FAILURE_|fixture-token-v2/);
    const stream = await checkProviderFailure('stream', /stream.*(?:closed|disconnected)/i, 3);
    assert(stream.some(row => row.phase === 'upstream_stream' && ['ECONNRESET', 'ERR_STREAM_PREMATURE_CLOSE'].includes(row.code)
      && row.upstreamStatus === 200 && row.upstreamRequestId === 'fixture-stream-id'));
    const eof = await checkProviderFailure('eof', /stream.*(?:closed|disconnected)/i, 3);
    assert(eof.some(row => row.phase === 'codex_stream' && row.code === 'responseStreamDisconnected' && row.willRetry === true));
    const http = await checkProviderFailure('http', /FIXTURE_RESPONSE_BODY/, 3);
    assert(http.some(row => row.phase === 'upstream_http' && row.upstreamStatus === 422 && row.upstreamRequestId === 'fixture-http-id'));

    const startupCancel = new AbortController();
    onSpawn = () => startupCancel.abort('startup_cancelled');
    await assert.rejects(service.execute({ ...options, threadId: 'startup', runtime: { ...runtime, model: 'startup' },
      signal: AbortSignal.any([signal, startupCancel.signal]) }), { name: 'AbortError' });
    onSpawn = null;

    installCodexGeneration(dataRoot);
    const generate = (text, extra: any = {}, requestSignal = signal) => getUpstreamLlmClient().request({
      signal: requestSignal, generation: { runtime, body: { model: runtime.model, max_tokens: 64,
        messages: [{ role: 'user', content: text }], ...extra } }
    });
    const beforeStartup = provider.requests.length;
    onSpawn = child => {
      onSpawn = null;
      process.nextTick(() => child.stdout.emit('end'));
    };
    await generate('CHAT_PRIVATE');
    assert.equal(provider.requests.length, beforeStartup + 1, 'startup recovery must send the prompt exactly once');
    const agentWaiting = new Promise<any>(resolve => { blocked = resolve; });
    const agent = service.execute({ ...options, threadId: 'during-chat',
      messages: [{ role: 'user', content: 'HOLD_CONNECTION_PROBE' }] });
    const agentResponse = await agentWaiting;
    const beforeChat = provider.requests.length;
    disconnectBeforeThread = true;
    try {
      assert.match((await generate('CHAT_DURING_AGENT')).content, /CHAT_DURING_AGENT/);
      assert.equal(provider.requests.length, beforeChat + 1);
    } finally {
      replyCodexText(agentResponse, 'AGENT_STILL_RUNNING');
      assert.match((await agent).finalText, /AGENT_STILL_RUNNING/);
    }
    const generationCount = children.length;
    assert.equal(children.at(-1).exitCode, null, 'Chat must retain its process after a generation');
    const chat = await generate('CHAT_NEW_CONVERSATION');
    assert.match(chat.content, /CHAT_NEW_CONVERSATION/);
    assert.equal(children.length, generationCount);
    assert.doesNotMatch(JSON.stringify(provider.requests.at(-1).body.input), /CHAT_PRIVATE|ALPHA_PRIVATE/);
    const chatCancel = new AbortController();
    const chatWaiting = new Promise<void>(resolve => { blocked = resolve; });
    const interrupted = generate('HOLD_CONNECTION_PROBE', {}, AbortSignal.any([signal, chatCancel.signal]));
    const chatRejected = assert.rejects(interrupted, { name: 'AbortError' });
    await chatWaiting;
    deferInterruptedTurn = true;
    chatCancel.abort('user_cancelled');
    await chatRejected;
    await generate('CHAT_AFTER_CANCEL');
    deferInterruptedTurn = false;
    assert.equal(children.length, generationCount, 'a terminal notification after the interrupt reply must preserve the Chat connection');
    assert(sawDeferredInterrupt, 'the regression must exercise a delayed terminal notification');
    assert.doesNotMatch(JSON.stringify(provider.requests.at(-1).body.input), /HOLD_CONNECTION_PROBE/);
    await generate('DIFFERENT_LIMIT', { max_tokens: 128 });
    assert.equal(provider.requests.at(-1).body.max_output_tokens, 128);
    await generate('ORIGINAL_LIMIT');
    assert.equal(provider.requests.at(-1).body.max_output_tokens, 64);

    const duringTurn = new Promise<void>(resolve => { blocked = resolve; });
    const sent = provider.requests.length;
    const disconnected = assert.rejects(generate('HOLD_CONNECTION_PROBE'), /codex_stdout_closed/);
    await duringTurn;
    children[generationCount - 1].stdout.emit('end');
    await disconnected;
    assert.equal(provider.requests.length, sent + 1, 'a disconnected Chat turn must not be replayed');

    const beforeFailures = children.length;
    onSpawn = child => process.nextTick(() => child.stdout.emit('end'));
    await assert.rejects(generate('REPEATED_DISCONNECT', { model: 'broken-startup' }), /codex_stdout_closed/);
    assert.equal(children.length, beforeFailures + 2, 'only retry initialization once');
    assert.equal(provider.requests.length, sent + 1);

    const generationStartupCancel = new AbortController();
    onSpawn = () => generationStartupCancel.abort('startup_cancelled');
    await assert.rejects(generate('CANCEL_STARTUP', { model: 'generation-startup' },
      AbortSignal.any([signal, generationStartupCancel.signal])), { name: 'AbortError' });
    onSpawn = null;

    const blockedRoot = path.join(dataRoot, 'blocked-state');
    const generationHome = path.join(blockedRoot, 'codex', 'generation');
    const blockedFile = path.join(generationHome, 'state_5.sqlite');
    fs.mkdirSync(blockedFile, { recursive: true });
    installCodexGeneration(blockedRoot);
    const beforeRecovery = provider.requests.length;
    assert.match((await generate('CHAT_STATE_RECOVERY')).content, /CHAT_STATE_RECOVERY/);
    assert.equal(provider.requests.length, beforeRecovery + 1);
    assert(fs.statSync(blockedFile).isDirectory());
    await shutdownCodexGeneration();
    assert(!fs.readdirSync(generationHome).some(name => name.startsWith('retry-db-')));
  } finally {
    onSpawn = null;
    deferInterruptedTurn = false;
    await shutdownCodexGeneration();
    await shutdownCodexRuns();
    processes.spawnCodexProcess = originalSpawn;
    clients.createCodexClient = originalCreateClient;
    await provider.close();
    assert(children.every(child => child.exitCode !== null || child.signalCode !== null), 'shutdown must close idle and active Codex processes');
    assert(fs.realpathSync(dataRoot).startsWith(fs.realpathSync(os.tmpdir()) + path.sep));
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  console.log('SMOKE PASS: retained Codex connections, provider diagnostics, bounded retries, cancellation and generation settings');
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
