const { fetch: undiciFetch } = require('undici');

// Keep discovery on the configured server and proxy prefix. Other compatible
// providers must not receive LM Studio-specific requests or generation options.
function lmStudioModelsUrl(runtime: any = {}) {
  try {
    const url = new URL(runtime.baseUrl);
    const kind = String(runtime.contextWindowProvider || runtime.modelMeta?.contextWindowProvider || runtime.modelMeta?.serverKind || '').toLowerCase();
    if (url.port !== '1234' && !['lmstudio', 'lm-studio'].includes(kind)) return '';
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    const pathname = url.pathname.replace(/\/$/, '');
    if (pathname && !/\/v1(?:\/chat\/completions)?$/.test(pathname)) return '';
    url.pathname = pathname ? pathname.replace(/\/v1(?:\/chat\/completions)?$/, '/api/v1/models') : '/api/v1/models';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch { return ''; }
}

function loadedModelContext(payload: any, model: string) {
  for (const row of Array.isArray(payload?.models) ? payload.models : []) {
    if (row.type !== 'llm') continue;
    const instances = Array.isArray(row.loaded_instances) ? row.loaded_instances : [];
    const exact = instances.filter((instance) => instance.id === model);
    const selected = exact.length ? exact : row.key === model || row.selected_variant === model ? instances : [];
    if (!selected.length) continue;
    const lengths = selected.map((instance) => Number(instance.config?.context_length));
    if (lengths.some((length) => !Number.isSafeInteger(length) || length <= 0)) continue;
    // A model key can address multiple loaded instances. Use their safe common
    // capacity; max_context_length is only the model's theoretical maximum.
    return { contextWindowTokens: Math.min(...lengths), instanceIds: selected.map((instance) => instance.id),
      reasoningOptions: Array.isArray(row.capabilities?.reasoning?.allowed_options)
        ? row.capabilities.reasoning.allowed_options.filter(value => ['off', 'on', 'low', 'medium', 'high'].includes(value)) : [] };
  }
  return null;
}

async function fetchLmStudioModels(runtime: any = {}, options: any = {}) {
  const url = lmStudioModelsUrl(runtime);
  if (!url) return null;
  const timeout = AbortSignal.timeout(1500);
  try {
    const response = await (options.fetchImpl || undiciFetch)(url, {
      method: 'GET', redirect: 'error',
      headers: { Accept: 'application/json', ...(runtime.token ? { Authorization: `Bearer ${runtime.token}` } : {}) },
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    });
    if (!response.ok) return null;
    const payload = await response.json();
    return Array.isArray(payload?.models) ? payload : null;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return null;
  }
}

module.exports = { lmStudioModelsUrl, loadedModelContext, fetchLmStudioModels };
