/* eslint-disable no-console */
const { createToolRegistry } = require('../src/agentic/toolRegistry');
const { executeToolCalls } = require('../src/agentic/runtime/toolExecutor');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const registry = createToolRegistry();
  let handlerCalls = 0;
  registry.register({
    name: 'write_file',
    toolset: 'file',
    mutates: true,
    pathArg: 'path',
    schema: {
      name: 'write_file',
      description: 'write file',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' }
        },
        required: ['path', 'content'],
        additionalProperties: false
      }
    },
    async handler() {
      handlerCalls += 1;
      return { ok: true };
    }
  });

  const missing = await executeToolCalls(registry, [
    { id: 'call_missing', name: 'write_file', arguments: { path: 'a.txt' } }
  ]);
  assert(missing.results[0].ok === false, 'missing required argument should fail preflight');
  assert(String(missing.results[0].error || '').includes('missing_argument:write_file.content'), `unexpected missing arg error: ${missing.results[0].error}`);
  assert(handlerCalls === 0, 'handler should not run when preflight fails');

  const extra = await executeToolCalls(registry, [
    { id: 'call_extra', name: 'write_file', arguments: { path: 'a.txt', content: 'x', unexpected: true } }
  ]);
  assert(extra.results[0].ok === false, 'unexpected argument should fail preflight');
  assert(String(extra.results[0].error || '').includes('unexpected_argument:write_file.unexpected'), `unexpected extra arg error: ${extra.results[0].error}`);
  assert(handlerCalls === 0, 'handler should not run for unexpected arguments');

  const unknown = await executeToolCalls(registry, [
    { id: 'call_unknown', name: 'not_registered', arguments: {} }
  ]);
  assert(unknown.results[0].ok === false, 'unknown tool should fail preflight');
  assert(String(unknown.results[0].error || '').includes('unknown_tool:not_registered'), `unexpected unknown tool error: ${unknown.results[0].error}`);

  const ok = await executeToolCalls(registry, [
    { id: 'call_ok', name: 'write_file', arguments: { path: 'a.txt', content: 'x' } }
  ]);
  assert(ok.results[0].ok === true, 'valid tool call should execute');
  assert(handlerCalls === 1, 'handler should run exactly once for valid call');

  const rawJsonArgs = await executeToolCalls(registry, [
    { id: 'call_raw_json', function: { name: 'write_file', arguments: '{"path":"raw.txt","content":"raw"}' } }
  ]);
  assert(rawJsonArgs.results[0].ok === true, `raw OpenAI function arguments should execute: ${rawJsonArgs.results[0].error}`);
  assert(handlerCalls === 2, 'handler should run for raw JSON string arguments');

  assert(() => {
    try {
      registry.register({ name: 'write_file', toolset: 'file', schema: { name: 'write_file' }, handler: async () => ({ ok: true }) });
    } catch (err) {
      return String(err.message || '').includes('tool_name_shadowed:write_file');
    }
    return false;
  }, 'registry should reject duplicate tool names by default');

  console.log(JSON.stringify({ ok: true, handlerCalls }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
