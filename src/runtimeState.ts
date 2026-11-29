const { hasOpenWebUiToken, loadOpenWebUiToken } = require('./secretStore');
const { COMPOSITION_TIMEOUT_CONFIG_KEYS } = require('./knowledge/compositionRuntime');
const { createHash } = require('node:crypto');
const { upstreamAddressKey } = require('./urlUtils');

function clone(value) {
  return JSON.parse(JSON.stringify(value || {}));
}

function normalizeProfileId(value) {
  return String(value || 'default').trim() || 'default';
}

function upstreamAddressProfileId(address) {
  return `url-${createHash('sha256').update(address).digest('hex').slice(0, 40)}`;
}

function resolveRuntimeUpstream(dataRoot, appliedConfig) {
  const profileId = normalizeProfileId(appliedConfig?.upstream?.profileId);
  // Address profiles carry their own credential, independently of the legacy environment token.
  const addressScoped = /^url-[0-9a-f]{40}$/.test(profileId);
  const address = upstreamAddressKey(appliedConfig?.upstream?.baseUrl);
  const canUseSecret = !addressScoped || (Boolean(address) && profileId === upstreamAddressProfileId(address));
  const storedTokenExists = canUseSecret && hasOpenWebUiToken(dataRoot, profileId);
  const secretToken = canUseSecret ? loadOpenWebUiToken(dataRoot, profileId) : '';
  const explicitToken = addressScoped ? '' : String(appliedConfig?.upstream?.token || '').trim();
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
    apiPaths: saved.apiPaths || current.apiPaths,
    chat: saved.chat || current.chat,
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
  refreshRuntimeTokenState,
  upstreamAddressProfileId
};
