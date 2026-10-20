const { hasOpenWebUiToken, loadOpenWebUiToken } = require('./secretStore');
const { COMPOSITION_TIMEOUT_CONFIG_KEYS } = require('./knowledge/compositionRuntime');

function clone(value) {
  return JSON.parse(JSON.stringify(value || {}));
}

function normalizeProfileId(value) {
  return String(value || 'default').trim() || 'default';
}

function resolveRuntimeUpstream(dataRoot, appliedConfig) {
  const profileId = normalizeProfileId(appliedConfig?.upstream?.profileId);
  const storedTokenExists = hasOpenWebUiToken(dataRoot, profileId);
  const secretToken = loadOpenWebUiToken(dataRoot, profileId);
  const explicitToken = String(appliedConfig?.upstream?.token || '').trim();
  const upstreamToken = explicitToken || String(secretToken || '');

  return {
    upstreamProfileId: profileId,
    upstreamToken,
    upstreamTokenConfigured: Boolean(upstreamToken),
    upstreamTokenFromSecret: Boolean(!explicitToken && storedTokenExists)
  };
}

function createRuntimeState(dataRoot, appliedConfig) {
  const state = {
    appliedConfig: clone(appliedConfig)
  };
  return refreshRuntimeTokenState(state, dataRoot);
}

function mergeHotReloadableConfig(appliedConfig, savedConfig) {
  const current = clone(appliedConfig);
  const saved = clone(savedConfig);

  return {
    ...current,
    provider: {
      ...current.provider,
      requestBodyMaxBytes: saved?.provider?.requestBodyMaxBytes,
      upstreamTimeoutMs: saved?.provider?.upstreamTimeoutMs,
      upstreamTimeoutVersion: saved?.provider?.upstreamTimeoutVersion,
      rateLimitRpm: saved?.provider?.rateLimitRpm
    },
    apiPaths: saved.apiPaths || current.apiPaths,
    rag: saved.rag,
    agentic: saved.agentic || current.agentic,
    upstream: saved.upstream,
    wiki: {...current.wiki, ...Object.fromEntries(
      Object.values(COMPOSITION_TIMEOUT_CONFIG_KEYS)
        .filter((key) => saved.wiki?.[String(key)] !== undefined)
        .map((key) => [String(key), saved.wiki[String(key)]]))},
    logging: current.logging
  };
}

function applyHotReloadConfig(state, dataRoot, savedConfig) {
  state.appliedConfig = mergeHotReloadableConfig(state.appliedConfig, savedConfig);
  return refreshRuntimeTokenState(state, dataRoot);
}

function refreshRuntimeTokenState(state, dataRoot, profileId = '') {
  const currentProfileId = normalizeProfileId(state?.appliedConfig?.upstream?.profileId);
  if (profileId && normalizeProfileId(profileId) !== currentProfileId) {
    return state;
  }
  return Object.assign(state, resolveRuntimeUpstream(dataRoot, state.appliedConfig));
}

module.exports = {
  createRuntimeState,
  mergeHotReloadableConfig,
  applyHotReloadConfig,
  refreshRuntimeTokenState
};
