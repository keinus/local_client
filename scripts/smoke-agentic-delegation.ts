/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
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
    const system = Array.isArray(body.messages) ? body.messages.find((msg) => msg.role === 'system')?.content || '' : '';
    const contractRequest = (body.messages || []).some((message) => {
      if (message.role !== 'user') return false;
      try { return typeof JSON.parse(message.content).actualUserRequest === 'string'; }
      catch { return false; }
    });
    if (!contractRequest) {
      assert(system.includes('workspace_id:'), 'child execution prompt should include workspace id hint');
      assert(!system.includes('/workspace'), 'child prompt should not assume arbitrary /workspace path');
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      id: `chatcmpl-agentic-delegate-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'smoke-model',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'delegated child result' },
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

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-delegation-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const upstream = await startUpstream();
  try {
    const registry = createAgenticToolRegistry({
      dataRoot,
      wikiConfig: {},
      threadId: 'delegate-parent',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      toolsets: ['delegation']
    });
    assert(registry.names().includes('delegate_task'), 'delegation toolset should expose delegate_task');
    const result = await registry.execute('delegate_task', {
      goal: 'Summarize child work.',
      context: 'Use a tiny smoke response.',
      role: 'leaf',
      tasks: ['Summarize child work.', 'Check child work.'],
      toolsets: ['conversation']
    });
    assert(result.ok === true, 'delegate_task should succeed');
    assert(result.finalText.includes('delegated child result'), 'delegate_task result missing child final text');
    assert(Array.isArray(result.results) && result.results.length === 2, 'delegate_task should return one result per task');
    assert(result.results.every((row) => row.events.some((event) => event.type === 'private_runtime_start')), 'children should run through private runtime');
    assert(upstream.calls.filter((body) => (body.messages || []).some((message) => message.role === 'system' && message.content.includes('workspace_id:'))).length >= 2,
      'both delegated tasks must execute with workspace context');
    const callsBeforeDepthCheck = upstream.calls.length;
    const depthLimitedRegistry = createAgenticToolRegistry({
      dataRoot,
      wikiConfig: {},
      threadId: 'delegate-depth-limit',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      delegationDepth: 1,
      toolsets: ['delegation']
    });
    const depthLimited = await depthLimitedRegistry.execute('delegate_task', {
      task: 'This nested delegation must be rejected.',
      toolsets: ['conversation']
    });
    assert(depthLimited.ok === false && depthLimited.reason === 'delegation_depth_exceeded', 'nested delegation should stop at the configured depth');
    assert(upstream.calls.length === callsBeforeDepthCheck, 'depth-rejected delegation must not call the upstream model');
    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length, events: result.events.length }));
  } finally {
    upstream.server.close();
    await once(upstream.server, 'close');
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
