/* eslint-disable no-console */
const { createDelegateTools } = require('../src/agentic/tools/delegateTool');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const tools = createDelegateTools({
    sessionId: 'parent_session',
    threadId: 'parent_thread',
    runtime: {},
    workspaceContext: { workspaceId: 'workspace_1' }
  });
  const schema = tools.delegate_task.dynamicSchemaOverrides();
  assert(String(schema.description || '').includes('AIAgents'), 'delegate dynamic schema should describe child agents');
  const blocked = tools.delegate_task.spec.function.parameters.properties.toolsets.items.type === 'string';
  assert(blocked, 'delegate toolset schema should be present');
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
