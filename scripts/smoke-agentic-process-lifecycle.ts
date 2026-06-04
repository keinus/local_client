/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-process-life-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'process-lifecycle',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: { ...workspace.policy, executeMode: 'allow' },
      policyHash: workspace.policyHash
    },
    toolsets: ['terminal']
  });

  const bg = await registry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'console.log("watch-ready"); setTimeout(() => process.exit(0), 100)'],
    background: true,
    notifyOnComplete: true,
    watchPatterns: ['watch-ready']
  });
  assert(bg.ok === true && bg.processId, 'background process should start');
  const waited = await registry.execute('process', { operation: 'wait', processId: bg.processId, timeoutMs: 5000 });
  assert(waited.ok === true, 'process wait should complete');
  const logs = await registry.execute('process', { operation: 'logs', processId: bg.processId, limit: 20 });
  assert(logs.logs.some((row) => String(row.text || '').includes('watch-ready')), 'process logs should persist output');
  const notifications = await registry.execute('process', { operation: 'notifications', processId: bg.processId, limit: 20 });
  assert(notifications.notifications.some((row) => row.type === 'complete'), 'notify_on_complete should emit complete notification');
  assert(notifications.notifications.some((row) => row.type === 'watch_pattern'), 'watch pattern should emit notification');
  const closed = await registry.execute('process', { operation: 'close', processId: bg.processId });
  assert(closed.ok === true, 'process close should mark an exited process closed');

  console.log(JSON.stringify({ ok: true, processId: bg.processId }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
