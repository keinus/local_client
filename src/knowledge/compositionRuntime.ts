// Shared by the desktop IPC path and real-model evaluation runners.
const DEFAULT_COMPOSITION_TIMEOUTS = Object.freeze({
  firstResponseTimeoutMs: 180000,
  idleTimeoutMs: 60000,
  overallTimeoutMs: 600000
});
const COMPOSITION_TIMEOUT_CONFIG_KEYS = Object.freeze({
  firstResponseTimeoutMs: 'compositionFirstResponseTimeoutMs',
  idleTimeoutMs: 'compositionIdleTimeoutMs',
  overallTimeoutMs: 'compositionOverallTimeoutMs'
});

function compositionTimeouts(overrides: any = {}) {
  const result: any = {};
  for (const [key, fallback] of Object.entries(DEFAULT_COMPOSITION_TIMEOUTS)) {
    const value = overrides[key] === undefined ? fallback : overrides[key];
    if (!Number.isInteger(value) || value < 1 || value > 2147483647) {
      throw new Error('invalid_config: Wiki ' + key + ' must be an integer between 1 and 2147483647');
    }
    result[key] = value;
  }
  return result;
}

function buildKnowledgeRuntime(config: any = {}, token = '') {
  const upstream = config.upstream || {};
  const upstreamMaxBytes = Number(config.rag?.upstreamMaxBytes || 0) || undefined;
  const timeouts = Object.fromEntries(Object.entries(COMPOSITION_TIMEOUT_CONFIG_KEYS)
    .map(([key, configKey]) => [key, config.wiki?.[configKey]]));
  return {
    baseUrl: upstream.baseUrl || '', model: upstream.model || '',
    modelMeta: upstream.modelMeta || {}, modelOverrides: upstream.modelOverrides || {},
    apiPaths: config.apiPaths || {}, token,
    timeoutMs: Number(config.provider?.upstreamTimeoutMs || 900000),
    upstreamMaxBytes, maxBodyBytes: upstreamMaxBytes,
    compositionTimeouts: compositionTimeouts(timeouts)
  };
}

function compositionRequestRuntime(runtime: any = {}) {
  const timeouts = compositionTimeouts(runtime.compositionTimeouts);
  return {...runtime, timeoutMs: timeouts.idleTimeoutMs,
    firstResponseTimeoutMs: timeouts.firstResponseTimeoutMs, overallTimeoutMs: timeouts.overallTimeoutMs};
}

module.exports = {DEFAULT_COMPOSITION_TIMEOUTS, COMPOSITION_TIMEOUT_CONFIG_KEYS,
  compositionTimeouts, buildKnowledgeRuntime, compositionRequestRuntime};
