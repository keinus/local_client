/* eslint-disable no-console */
const { createToolRegistry } = require('../src/agentic/toolRegistry');
const { executeToolCalls, executeToolWithTimeout } = require('../src/agentic/runtime/toolExecutor');
const { mock } = require('node:test');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  for (const name of ['search_files', 'read_file']) {
    let done: any = null;
    let failure: any = null;
    try {
      await executeToolWithTimeout({ execute() {
        return new Promise((resolve) => {
          done = setTimeout(() => resolve({ ok: true }), 600);
        });
      } }, { name, arguments: {} }, { timeoutMs: 200 });
    } catch (err) { failure = err; } finally {
      clearTimeout(done);
    }
    assert(name === 'search_files' ? !failure : failure?.code === 'agentic_tool_timeout',
      'silent search_files must finish beyond the configured timeout without changing other tool deadlines');
  }
  const controller = new AbortController();
  let searchSignal: AbortSignal;
  let cancelFailure: any = null;
  const cancelTimer = setTimeout(() => controller.abort('cancel-search'), 250);
  try {
    await executeToolWithTimeout({ execute(_name, _input, ctx) {
      searchSignal = ctx.signal;
      return new Promise(() => {});
    } }, { name: 'search_files', arguments: {} }, { timeoutMs: 100, signal: controller.signal });
  } catch (err) { cancelFailure = err; } finally { clearTimeout(cancelTimer); }
  assert(cancelFailure?.name === 'AbortError' && cancelFailure.message === 'cancel-search',
    'silent search must remain cancellable even if the handler does not settle');
  assert(searchSignal.aborted && searchSignal.reason === 'cancel-search', 'cancellation must reach the search backend');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let finishSearch;
    const pending = executeToolWithTimeout({ execute: () => new Promise(resolve => { finishSearch = resolve; }) },
      { name: 'search_files', arguments: {} }, { timeoutMs: 100 });
    mock.timers.tick(2 * 60 * 60 * 1000);
    finishSearch({ ok: true, results: [{ path: 'found-after-long-scan.ts' }] });
    const result: any = await pending;
    assert(result.ok && result.results[0].path === 'found-after-long-scan.ts', 'search must not inherit an absolute tool deadline');
  } finally { mock.timers.reset(); }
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

  registry.register({
    name: 'strict_tool', toolset: 'test',
    schema: { parameters: { type: 'object', properties: {
      count: { type: 'integer', minimum: 1, maximum: 3 },
      role: { type: 'string', enum: ['leaf'] },
      nested: { type: 'object', properties: { value: { type: ['string', 'null'] } }, required: ['value'], additionalProperties: false }
    }, required: ['count', 'role', 'nested'], additionalProperties: false } },
    handler: async () => { handlerCalls += 1; return { ok: true }; }
  });
  const validArgs = { count: 2, role: 'leaf', nested: { value: null } };
  for (const args of [{ ...validArgs, count: true }, { ...validArgs, count: '2' }, { ...validArgs, count: 4 }, { ...validArgs, role: 'root' }, { ...validArgs, nested: {} }]) {
    const result = await executeToolCalls(registry, [{ name: 'strict_tool', arguments: args }]);
    assert(!result.results[0].ok, `invalid nested/enum/bound/type call executed: ${JSON.stringify(args)}`);
  }
  assert(handlerCalls === 2, 'invalid calls must never reach handlers');
  await registry.execute('strict_tool', validArgs);
  assert(handlerCalls === 3, 'required nullable property should be accepted');
  let rejected = false;
  try { await registry.execute('strict_tool', { ...validArgs, count: true }); } catch { rejected = true; }
  assert(rejected, 'direct registry execution must use the same validation');
  registry.register({ name: 'invalid_schema', schema: { parameters: { type: 'invalid' } }, handler: async () => { throw new Error('must not execute'); } });
  assert(!registry.getAvailableToolNames().includes('invalid_schema'), 'invalid schema must be unavailable');
  registry.register({ name: 'draft2020', schema: { parameters: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties: { value: { $ref: '#/$defs/item' } }, $defs: { item: { type: 'integer' } }, required: ['value'] } }, handler: async () => ({ ok: true }) });
  await registry.execute('draft2020', { value: 1 });
  const malformed = await executeToolCalls(registry, [{ name: 'draft2020', arguments: '{broken' }]);
  assert(!malformed.results[0].ok, 'malformed arguments must not become an empty object');
  const { normalizeInputSchema } = require('../src/agentic/mcpManager');
  const refSchema = { $defs: { input: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } }, $ref: '#/$defs/input' };
  assert(normalizeInputSchema(refSchema) === refSchema, 'MCP schema normalization must preserve root refs');
  registry.register({ name: 'deny_schema', schema: { parameters: normalizeInputSchema(false) }, handler: async () => { throw new Error('must not execute'); } });
  const denied = await executeToolCalls(registry, [{ name: 'deny_schema', arguments: {} }]);
  assert(!denied.results[0].ok, 'boolean false schema must never be widened into an empty object');
  registry.register({ name: 'null_schema', schema: { parameters: normalizeInputSchema(null) }, handler: async () => { throw new Error('must not execute'); } });
  assert(!registry.getAvailableToolNames().includes('null_schema'), 'invalid MCP schema must be disabled');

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
