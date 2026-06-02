/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { readAgenticMemory, writeAgenticMemory } = require('../src/agentic/tools/memoryTool');
const { buildAgenticSystemPrompt } = require('../src/agentic/promptBuilder');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-memory-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);

  writeAgenticMemory(dataRoot, { target: 'user', content: 'User prefers concise Korean answers.' }, workspace.id);
  writeAgenticMemory(dataRoot, { target: 'profile', content: 'Profile memory entry.' }, workspace.id);
  writeAgenticMemory(dataRoot, { target: 'workspace', content: 'Workspace memory entry.' }, workspace.id);
  const memory = readAgenticMemory(dataRoot, workspace.id);
  assert(memory.user.includes('concise Korean'), 'user memory should be readable');
  assert(memory.profile.includes('Profile memory'), 'profile memory should be readable');
  assert(memory.workspace.includes('Workspace memory'), 'workspace memory should be readable');

  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'memory-smoke',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolsets: ['memory']
  });
  assert(registry.names().includes('memory'), 'memory toolset should expose memory');
  const added = await registry.execute('memory', { action: 'add', target: 'workspace', content: 'Tool-written workspace memory.' });
  assert(added.entryId, 'memory add should return entry id');
  const replaced = await registry.execute('memory', {
    action: 'replace',
    target: 'workspace',
    entryId: added.entryId,
    content: 'Tool-replaced workspace memory.'
  });
  assert(replaced.ok === true, 'memory replace should succeed');
  const removed = await registry.execute('memory', {
    action: 'remove',
    target: 'workspace',
    entryId: added.entryId
  });
  assert(removed.ok === true, 'memory remove should succeed');
  await registry.execute('memory', { action: 'add', target: 'workspace', content: 'Tool-written workspace memory.' });
  const viaTool = await registry.execute('memory', { action: 'read' });
  assert(viaTool.workspace.includes('Tool-written workspace memory.'), 'memory read should include tool-written memory');
  assert(!viaTool.workspace.includes('Tool-replaced workspace memory.'), 'memory remove should remove replaced entry');

  const prompt = buildAgenticSystemPrompt({
    dataRoot,
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolNames: registry.names(),
    sessionId: 'memory-session',
    model: 'smoke-model'
  });
  assert(prompt.systemPrompt.includes('User prefers concise Korean answers.'), 'user memory should enter prompt');
  assert(prompt.systemPrompt.includes('Tool-written workspace memory.'), 'workspace memory should enter prompt');

  console.log(JSON.stringify({ ok: true, tools: registry.names().length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
