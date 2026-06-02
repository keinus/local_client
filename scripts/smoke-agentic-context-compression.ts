/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticSession, appendAgenticMessage, openAgenticSessionDb, listAgenticSessionMessages } = require('../src/agentic/sessionDb');
const { createCompressedContinuationSession } = require('../src/agentic/runtime/contextCompressor');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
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
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      id: `chatcmpl-agentic-compression-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'smoke-model',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'compressed runtime final' },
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
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-context-compression-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  createAgenticSession(dataRoot, {
    id: 'parent-session',
    workspaceId: workspace.id,
    threadId: 'compression-thread',
    model: 'smoke-model'
  });
  appendAgenticMessage(dataRoot, 'parent-session', { role: 'user', content: 'Important active task detail A.' });
  appendAgenticMessage(dataRoot, 'parent-session', { role: 'assistant', content: 'Important active task detail B.' });

  const out = createCompressedContinuationSession(dataRoot, {
    parentSessionId: 'parent-session',
    childSessionId: 'child-session',
    workspaceId: workspace.id,
    threadId: 'compression-thread',
    model: 'smoke-model',
    workspaceRoot: workspace.root,
    policySummary: { writeMode: workspace.policy.writeMode },
    messages: [
      { role: 'user', content: 'Important active task detail A.' },
      { role: 'assistant', content: 'Important active task detail B.' }
    ]
  });
  assert(out.childSessionId === 'child-session', 'child session id mismatch');
  const db = openAgenticSessionDb(dataRoot);
  try {
    const parent = db.prepare('SELECT status, end_reason FROM sessions WHERE id = ?').get('parent-session');
    const child = db.prepare('SELECT parent_session_id, workspace_id FROM sessions WHERE id = ?').get('child-session');
    assert(parent.status === 'compressed' && parent.end_reason === 'context_compression', 'parent should be marked compressed');
    assert(child.parent_session_id === 'parent-session', 'child should link to parent');
    assert(child.workspace_id === workspace.id, 'child should preserve workspace id');
  } finally {
    db.close();
  }
  const childMessages = listAgenticSessionMessages(dataRoot, 'child-session', 5);
  assert(childMessages.some((row) => row.content.includes('Important active task detail A.')), 'summary should preserve active task');
  assert(childMessages.some((row) => row.content.includes('Workspace root:')), 'summary should include workspace root hint');

  const upstream = await startUpstream();
  try {
    const events = [];
    const runtime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'runtime-parent-session',
      threadId: 'runtime-compression-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: `compress me ${'x'.repeat(5000)}` }],
      maxSteps: 1,
      contextCompressionMaxChars: 1200,
      toolsets: ['conversation'],
      onEvent: (event) => events.push(event)
    });
    const runtimeOut = await runtime.runConversation();
    assert(runtimeOut.persistedIncrementally === true, 'runtime compression path should persist incrementally');
    assert(events.some((event) => event.type === 'context_compression'), 'runtime should emit context_compression');
    const db = openAgenticSessionDb(dataRoot);
    try {
      const child = db.prepare("SELECT id, parent_session_id FROM sessions WHERE parent_session_id = ? ORDER BY started_at DESC LIMIT 1")
        .get('runtime-parent-session');
      assert(child?.id, 'runtime compression should create child session');
    } finally {
      db.close();
    }
  } finally {
    upstream.server.close();
    await once(upstream.server, 'close');
  }

  console.log(JSON.stringify({ ok: true, summaryChars: out.summaryChars }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
