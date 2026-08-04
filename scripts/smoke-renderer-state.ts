/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const stateDefaults = require('./fixtures/renderer-state-defaults');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  let sideEffects = 0;
  const { createRendererState } = loadRendererModule(repoRoot, 'renderer/state.ts', {
    window: new Proxy({}, { get() { sideEffects += 1; return undefined; } }),
    document: new Proxy({}, { get() { sideEffects += 1; return undefined; } })
  });
  const first = createRendererState({ initialAgenticThreadId: ' agentic-fixed ' });
  assert(Object.keys(first).length === 198, `state property count changed: ${Object.keys(first).length}`);
  assert(JSON.stringify(first) === JSON.stringify(stateDefaults), 'state defaults or property order changed');
  assert(first.agenticThreadId === 'agentic-fixed', 'injected Agentic thread ID normalization changed');
  assert(sideEffects === 0, `state construction touched browser globals ${sideEffects} times`);

  first.messages.push({ role: 'user' });
  first.agenticContextPanels.git = true;
  first.conversationFind.workspace.query = 'mutated';
  first.wikiTreeChildrenByPath.root = [];
  const second = createRendererState({ initialAgenticThreadId: 'agentic-fixed' });
  assert(second.messages.length === 0, 'message arrays are shared across state instances');
  assert(second.agenticContextPanels.git === false, 'nested panel state is shared');
  assert(second.conversationFind.workspace.query === '', 'conversation find state is shared');
  assert(!Object.hasOwn(second.wikiTreeChildrenByPath, 'root'), 'nested maps are shared');
  console.log(JSON.stringify({ ok: true, properties: Object.keys(first).length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
