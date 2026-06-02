/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticSession, appendAgenticMessage, completeAgenticSession } = require('../src/agentic/sessionDb');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-session-search-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo-a');
  const otherRoot = path.join(tempRoot, 'repo-b');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.mkdirSync(otherRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const other = ensureAgenticWorkspace(dataRoot, otherRoot);

  createAgenticSession(dataRoot, { id: 'prior-a', workspaceId: workspace.id, threadId: 'prior-a' });
  appendAgenticMessage(dataRoot, 'prior-a', { role: 'user', content: 'alpha workspace reusable decision' });
  completeAgenticSession(dataRoot, 'prior-a');

  createAgenticSession(dataRoot, { id: 'prior-b', workspaceId: other.id, threadId: 'prior-b' });
  appendAgenticMessage(dataRoot, 'prior-b', { role: 'user', content: 'alpha other workspace decision' });
  completeAgenticSession(dataRoot, 'prior-b');

  createAgenticSession(dataRoot, { id: 'parent-session', workspaceId: workspace.id, threadId: 'parent' });
  appendAgenticMessage(dataRoot, 'parent-session', { role: 'user', content: 'alpha parent lineage should be excluded' });
  createAgenticSession(dataRoot, { id: 'current-session', workspaceId: workspace.id, threadId: 'current', parentSessionId: 'parent-session' });
  appendAgenticMessage(dataRoot, 'current-session', { role: 'user', content: 'alpha current session should be excluded' });
  createAgenticSession(dataRoot, { id: 'child-session', workspaceId: workspace.id, threadId: 'child', parentSessionId: 'current-session' });
  appendAgenticMessage(dataRoot, 'child-session', { role: 'user', content: 'alpha child lineage should be excluded' });

  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'current',
    sessionId: 'current-session',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolsets: ['session']
  });
  assert(registry.names().includes('session_search'), 'session toolset should expose session_search');
  const current = await registry.execute('session_search', { query: 'alpha', scope: 'current_workspace', limit: 10 });
  assert(current.results.some((row) => row.session_id === 'prior-a'), 'current_workspace should include same workspace prior session');
  assert(!current.results.some((row) => row.session_id === 'prior-b'), 'current_workspace should exclude other workspace');
  assert(!current.results.some((row) => row.session_id === 'current-session'), 'session_search should exclude current session');
  assert(!current.results.some((row) => row.session_id === 'parent-session'), 'session_search should exclude parent lineage');
  assert(!current.results.some((row) => row.session_id === 'child-session'), 'session_search should exclude child lineage');
  assert(Array.isArray(current.sessions) && current.sessions.some((row) => row.session_id === 'prior-a'), 'session_search should group results by session');

  const all = await registry.execute('session_search', { query: 'alpha', scope: 'all_profile', limit: 10 });
  assert(all.results.some((row) => row.session_id === 'prior-a'), 'all_profile should include same workspace');
  assert(all.results.some((row) => row.session_id === 'prior-b'), 'all_profile should include other workspace');

  console.log(JSON.stringify({ ok: true, current: current.results.length, all: all.results.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
