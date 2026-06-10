/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function startEmptyUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      id: `chatcmpl-agentic-empty-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: body.model || 'gemma4:26b',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '' },
          finish_reason: 'stop'
        }
      ]
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function startProvider({ upstream, dataRoot, logs }) {
  const providerKey = 'provider-smoke-key';
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: (line) => logs.push(String(line || '')),
    getRuntimeState: () => ({
      upstreamToken: '',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 5000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'gemma4:26b'
        },
        rag: {
          enabledDefault: false
        },
        wiki: {}
      }
    })
  });
  return { provider, providerKey };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-recovery-repeat-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'Agentic recovery repeat smoke.\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const upstream = await startEmptyUpstream();
  const logs = [];
  const { provider, providerKey } = startProvider({ upstream, dataRoot, logs });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;
  const threadId = 'agentic-recovery-repeat-smoke';

  try {
    const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'gemma4:26b',
        messages: [{ role: 'user', content: '도구를 사용해 workspace를 점검하고 답변해줘.' }],
        stream: false,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 8 },
          thread_id: threadId
        }
      })
    });
    assert(resp.status === 502, `repeated recovery should fail fast with 502, got ${resp.status}`);
    const payload = await resp.json();
    const message = String(payload?.error?.message || '');
    assert(/empty_response/.test(message), 'failure message should include repeated recovery reason');
    assert(/반복/.test(message), 'failure message should be user-visible Korean repeat failure');
    assert(upstream.calls.length === 6, `same recovery reason should stop after 3 recoveries with one empty-response repair each, got ${upstream.calls.length} model calls`);

    const runs = createAgenticSessionStore(dataRoot).listRuns(threadId, 1, { includeEvents: true });
    assert(runs.length === 1, 'stored failed run missing');
    assert(runs[0].status === 'failed', `stored run should be failed, got ${runs[0].status}`);
    const events = runs[0].events;
    const recoveryEvents = events.filter((event) => event.type === 'recovery');
    assert(recoveryEvents.length === 3, `expected 3 recovery events, got ${recoveryEvents.length}`);
    assert(recoveryEvents.every((event) => event.output?.reason === 'empty_response'), 'recovery events should expose reason');
    assert(recoveryEvents[2].output?.count === 3, 'third recovery event should expose repeat count');
    assert(events.some((event) => event.type === 'recovery_limit' && event.output?.reason === 'empty_response'), 'recovery limit event missing');
    assert(events.some((event) => event.type === 'runtime_error' && /empty_response/.test(String(event.message || ''))), 'runtime error should include recovery reason');
    assert(logs.some((line) => /agentic_recovery reason=empty_response/.test(line)), 'provider log should expose recovery reason');
    assert(logs.some((line) => /agentic_recovery_limit reason=empty_response/.test(line)), 'provider log should expose recovery limit');

    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length, recoveries: recoveryEvents.length }));
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
