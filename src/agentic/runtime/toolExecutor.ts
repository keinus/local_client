const { maybePersistToolResult } = require('../toolOutput');

function anySignal(signals) {
  const controller = new AbortController();
  const abort = (reason) => {
    if (!controller.signal.aborted) controller.abort(reason || 'aborted');
  };
  for (const signal of Array.isArray(signals) ? signals : []) {
    if (!signal) continue;
    if (signal.aborted) abort(signal.reason);
    signal.addEventListener?.('abort', () => abort(signal.reason), { once: true });
  }
  return controller.signal;
}

async function executeToolWithTimeout(registry, call, options: any = {}) {
  const timeoutMs = Math.max(100, Math.min(120000, Number(options.timeoutMs || 15000)));
  const controller = new AbortController();
  let timer: any = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort('agentic_tool_timeout');
      reject(new Error('agentic_tool_timeout'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      registry.execute(call.name, call.arguments || {}, {
        signal: anySignal([options.signal, controller.signal])
      }),
      timeout
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function normalizeCall(call: any = {}, index = 0) {
  return {
    id: String(call.id || call.callId || `call_${index}`),
    name: String(call.name || call.function?.name || '').trim(),
    arguments: call.arguments && typeof call.arguments === 'object'
      ? call.arguments
      : {}
  };
}

function fileTargetForCall(call) {
  const args = call.arguments || {};
  return String(args.path || args.file || args.target || '').replaceAll('\\', '/').trim().toLowerCase();
}

function shouldParallelizeToolBatch(registry, calls) {
  const rows = (Array.isArray(calls) ? calls : []).map(normalizeCall).filter((call) => call.name);
  if (rows.length <= 1) return false;
  const targets = new Set();
  for (const call of rows) {
    const entry = typeof registry.getEntry === 'function' ? registry.getEntry(call.name) : null;
    if (!entry) return false;
    if (entry.interactive === true) return false;
    if (entry.readOnly === true) continue;
    if (['read_file', 'search_files', 'session_search', 'skills_list', 'skill_view'].includes(call.name)) continue;
    if (!['write_file', 'patch', 'patch_file'].includes(call.name)) return false;
    const target = fileTargetForCall(call);
    if (!target || targets.has(target)) return false;
    targets.add(target);
  }
  return true;
}

async function executeOne(registry, call, options: any = {}) {
  const normalized = normalizeCall(call);
  try {
    const rawOutput = await executeToolWithTimeout(registry, normalized, options);
    const output = maybePersistToolResult(options.dataRoot, normalized.name, rawOutput, options.toolOutput || {});
    return {
      callId: normalized.id,
      name: normalized.name,
      ok: true,
      output
    };
  } catch (err) {
    return {
      callId: normalized.id,
      name: normalized.name,
      ok: false,
      error: err?.message || String(err || 'tool_failed')
    };
  }
}

async function executeToolCalls(registry, calls, options: any = {}) {
  const rows = (Array.isArray(calls) ? calls : []).map(normalizeCall).filter((call) => call.name);
  const parallel = shouldParallelizeToolBatch(registry, rows);
  if (parallel) {
    const results = await Promise.all(rows.map((call) => executeOne(registry, call, options)));
    return { parallel: true, results };
  }
  const results = [];
  for (const call of rows) {
    results.push(await executeOne(registry, call, options));
    if (options.signal?.aborted) break;
  }
  return { parallel: false, results };
}

module.exports = {
  executeToolWithTimeout,
  executeToolCalls,
  shouldParallelizeToolBatch
};
