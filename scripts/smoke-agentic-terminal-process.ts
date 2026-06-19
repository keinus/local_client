/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { listPendingApprovals } = require('../src/agentic/approvalStore');
const { initWiki } = require('../src/wikiStore');
const { decodeProcessOutputChunk } = require('../src/agentic/processOutput');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function expectReject(promise, code) {
  try {
    await promise;
  } catch (err) {
    assert(String(err.message || '').includes(code), `expected ${code}, got ${err.message}`);
    return;
  }
  throw new Error(`expected rejection ${code}`);
}

async function main() {
  assert(
    decodeProcessOutputChunk(Buffer.from('wsl: utf16 warning', 'utf16le')) === 'wsl: utf16 warning',
    'terminal output should decode utf16le chunks without NUL separators'
  );
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-terminal-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const baseContext = {
    workspaceId: workspace.id,
    workspaceRoot: workspace.root,
    policy: workspace.policy,
    policyHash: workspace.policyHash
  };

  const askRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'terminal-smoke',
    workspaceContext: baseContext,
    toolsets: ['terminal']
  });
  assert(askRegistry.names().includes('terminal'), 'terminal toolset should expose terminal');
  const pending = await askRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'console.log("approval")']
  });
  assert(pending.approval_required === true, 'terminal should request approval by default');
  assert(listPendingApprovals(dataRoot, workspace.id).some((row) => row.id === pending.approvalId), 'terminal approval should be stored');
  await expectReject(askRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'console.log("outside")'],
    workdir: '..'
  }), 'workspace_path_escape');

  const streamEvents = [];
  const allowRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'terminal-smoke',
    workspaceContext: {
      ...baseContext,
      policy: { ...workspace.policy, executeMode: 'allow' }
    },
    toolsets: ['terminal'],
    onEvent: (event) => streamEvents.push(event)
  });
  const out = await allowRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'console.log(process.cwd())'],
    timeoutMs: 5000
  });
  assert(out.ok === true && out.stdout.includes(workspace.root), 'foreground command should run in workspace cwd');
  assert(
    streamEvents.some((event) => event.type === 'tool_delta' && event.output?.stream === 'stdout' && String(event.output?.text || '').includes(workspace.root)),
    'foreground command stdout should stream as tool_delta'
  );

  const bg = await allowRegistry.execute('terminal', {
    command: process.platform === 'win32' ? 'ping 127.0.0.1 -n 30' : 'printf bg-stream; sleep 30',
    background: true
  });
  assert(bg.ok === true && bg.processId, 'background command should return process id');
  await delay(1000);
  assert(
    streamEvents.some((event) => event.type === 'tool_delta' && event.output?.background === true && event.output?.stream === 'stdout'),
    'background command stdout should stream as tool_delta'
  );
  const listed = await allowRegistry.execute('process', { operation: 'list' });
  assert(listed.processes.some((row) => row.id === bg.processId), 'background process should be listed');
  const killed = await allowRegistry.execute('process', { operation: 'kill', processId: bg.processId });
  assert(killed.ok === true, 'background process should be killable');

  console.log(JSON.stringify({ ok: true, processId: bg.processId }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
