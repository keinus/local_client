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
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');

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

async function startUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      id: `chatcmpl-agentic-runtime-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'smoke-model',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'private runtime final' },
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

function startProvider({ upstream, dataRoot }) {
  const providerKey = 'provider-smoke-key';
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: () => {},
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
          model: 'smoke-model'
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
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-runtime-loop-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'Runtime smoke project context.\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const runtime = new PrivateAgentRuntime({
    agenticConfig: {
      approvals: { alwaysAllow: true },
      terminal: { backend: 'local' },
      toolOutput: {}
    }
  });
  const alwaysAllowRegistry = runtime.buildRegistry({
    dataRoot,
    wikiConfig: {},
    historyStore: null,
    threadId: 'agentic-runtime-loop-smoke',
    sessionId: 'agentic-runtime-loop-smoke',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    runtime: {
      baseUrl: 'http://127.0.0.1/unused',
      model: 'smoke-model'
    },
    agenticConfig: {
      approvals: { alwaysAllow: true },
      terminal: { backend: 'local' },
      toolOutput: {}
    },
    toolsets: ['file', 'terminal']
  });
  const allowedTerminal = await alwaysAllowRegistry.execute('terminal', {
    command: process.platform === 'win32' ? 'Write-Output agentic-always-allow' : 'printf agentic-always-allow'
  });
  assert(allowedTerminal.ok === true, 'PrivateAgentRuntime should pass admin alwaysAllow to terminal tools');
  const allowedWrite = await alwaysAllowRegistry.execute('write_file', { path: 'always-allow.txt', content: 'allowed\n' });
  assert(allowedWrite.ok === true, 'PrivateAgentRuntime should pass admin alwaysAllow to file tools');
  assert(fs.readFileSync(path.join(workspaceRoot, 'always-allow.txt'), 'utf8') === 'allowed\n', 'alwaysAllow write content mismatch');
  const upstream = await startUpstream();
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const prompt = 'Inspect the runtime smoke project context and answer briefly.';
    const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: prompt }],
        stream: false,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 2 },
          thread_id: 'agentic-runtime-loop-smoke'
        }
      })
    });
    assert(resp.status === 200, `runtime status ${resp.status}`);
    const payload = await resp.json();
    assert(payload.choices?.[0]?.message?.content.includes('private runtime final'), 'final text missing');
    assert(upstream.calls.length === 1, `private loop should make one direct model call, got ${upstream.calls.length}`);
    const firstCall = upstream.calls[0] || {};
    const toolNames = Array.isArray(firstCall.tools)
      ? firstCall.tools.map((tool) => tool?.function?.name).filter(Boolean)
      : [];
    assert(toolNames.includes('todo'), 'private loop request should expose todo');
    assert(toolNames.includes('search_files'), 'private loop request should expose search_files');
    assert(toolNames.includes('read_file'), 'private loop request should expose read_file');
    assert(toolNames.includes('write_file'), 'private loop request should expose write_file');
    assert(!firstCall.messages?.some((msg) => String(msg?.content || '').includes('long-form-plan')), 'private loop should not enter long-form planner');
    const runs = createAgenticSessionStore(dataRoot).listRuns('agentic-runtime-loop-smoke', 1, { includeEvents: true, includeMessages: true });
    assert(runs.length === 1, 'stored run missing');
    assert(runs[0].messages.length > 0, 'incremental session messages missing');
    assert(runs[0].messages.length <= 4, 'agentic runtime should not duplicate stored messages');
    const events = runs[0].events;
    assert(events.some((event) => event.type === 'private_runtime_start'), 'private runtime start event missing');
    assert(events.some((event) => event.type === 'prompt_snapshot'), 'prompt snapshot event missing');
    assert(events.some((event) => event.type === 'workspace_context'), 'workspace context event missing');

    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length, events: events.length }));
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
