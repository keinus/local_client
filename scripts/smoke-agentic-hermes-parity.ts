/* eslint-disable no-console */
const { createToolRegistry } = require('../src/agentic/toolRegistry');
const { normalizeAgenticTransportResponse, classifyAgenticTransportError } = require('../src/agentic/runtime/transport');
const { validateToolCallPreflight, shouldParallelizeToolBatch } = require('../src/agentic/runtime/toolExecutor');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  assert(typeof normalizeAgenticTransportResponse === 'function', 'transport normalization missing');
  assert(classifyAgenticTransportError(new Error('agentic_llm_request_failed:400:tools not supported')).recovery === 'json_fallback', 'explicit unsupported tools should allow fallback');
  assert(!classifyAgenticTransportError(new Error('agentic_llm_request_failed:400:x')).recoverable, 'unrelated 400 must not change protocol');
  const registry = createToolRegistry();
  registry.register({
    name: 'read_file',
    toolset: 'file',
    readOnly: true,
    schema: {
      name: 'read_file',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
        additionalProperties: false
      }
    },
    handler: async () => ({ ok: true })
  });
  assert(validateToolCallPreflight(registry, { name: 'read_file', arguments: { path: 'README.md' } }).ok === true, 'executor preflight missing');
  assert(shouldParallelizeToolBatch(registry, [
    { name: 'read_file', arguments: { path: 'README.md' } },
    { name: 'read_file', arguments: { path: 'manual.md' } }
  ]) === true, 'read-only tool calls should parallelize');
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
