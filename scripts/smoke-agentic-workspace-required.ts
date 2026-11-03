/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startChatTestServer } = require('./chat-test-server');
const { initWiki } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
const { readAgenticSseResponse } = require('./agentic-smoke-http');
const { completionProtocolReply } = require('./fixtures/agentic-completion');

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
      id: `chatcmpl-agentic-workspace-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'smoke-model',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: completionProtocolReply(body) || 'workspace contract ok' },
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
  const provider = startChatTestServer({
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

async function postRequest(baseUrl, providerKey, metadata) {
  const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${providerKey}`
    },
    body: JSON.stringify({
      model: 'smoke-model',
      messages: [{ role: 'user', content: 'Explain the agentic workspace contract smoke.' }],
      stream: false,
      metadata
    })
  });
  if (String(resp.headers.get('content-type') || '').includes('text/event-stream')) {
    return await readAgenticSseResponse(resp);
  }
  const payload = await resp.json();
  return { status: resp.status, payload, finalText: '', doneSeen: false };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-workspace-required-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);

  const upstream = await startUpstream();
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const missing = await postRequest(baseUrl, providerKey, {
      rag: { enabled: false },
      agentic: { enabled: true },
      thread_id: 'missing-workspace'
    });
    assert(missing.status === 400, `missing workspace should be 400, got ${missing.status}`);
    assert(missing.payload.error?.code === 'agentic_workspace_required', 'missing workspace error code mismatch');
    assert(upstream.calls.length === 0, 'missing workspace must be rejected before any upstream request');

    const unknown = await postRequest(baseUrl, providerKey, {
      rag: { enabled: false },
      agentic: { enabled: true, workspace_id: 'ws_00000000000000000000' },
      thread_id: 'unknown-workspace'
    });
    assert(unknown.status === 400, `unknown workspace should be 400, got ${unknown.status}`);
    assert(unknown.payload.error?.code === 'agentic_workspace_not_found', 'unknown workspace error code mismatch');
    assert(upstream.calls.length === 0, 'unknown workspace must be rejected before any upstream request');

    const valid = await postRequest(baseUrl, providerKey, {
      rag: { enabled: false },
      agentic: { enabled: true, workspace_id: workspace.id, max_steps: 2 },
      thread_id: 'valid-workspace'
    });
    assert(valid.status === 200, `valid workspace should be 200, got ${valid.status}`);
    assert(valid.doneSeen, 'valid workspace SSE completion missing');
    assert(valid.finalText.includes('workspace contract ok'), 'valid workspace response missing');
    const contractCalls = upstream.calls.filter((body) => body.messages.some((message) => {
      if (message.role !== 'user') return false;
      try { return JSON.parse(message.content).actualUserRequest === 'Explain the agentic workspace contract smoke.'; }
      catch { return false; }
    }));
    assert(contractCalls.length === 1, 'valid workspace should request one completion contract');
    const completionCalls = upstream.calls.filter((body) => completionProtocolReply(body));
    assert(completionCalls.length === 2, 'valid workspace should request one completion contract and one review');
    assert(upstream.calls.length - completionCalls.length === 1, 'valid workspace should request one answer');
    const runs = createAgenticSessionStore(dataRoot).listRuns('valid-workspace', 1);
    assert(runs.length === 1 && runs[0].workspace_id === workspace.id, 'stored run should include workspace id');

    console.log(JSON.stringify({ ok: true, workspaceId: workspace.id, upstreamCalls: upstream.calls.length }));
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
