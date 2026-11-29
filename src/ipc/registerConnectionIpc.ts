const fs = require('node:fs');
const path = require('node:path');
const { saveOpenWebUiToken, saveOpenWebUiTokenWithConfig, hasOpenWebUiToken, loadOpenWebUiToken, tokenFilename } = require('../secretStore');
const { defaultConfig, loadRuntimeConfig, saveRuntimeConfig, normalizeRuntimeConfig } = require('../config');
const { fetchModelCatalog, fallbackModelCatalog } = require('../modelCatalog');
const { applyHotReloadConfig, refreshRuntimeTokenState, upstreamAddressProfileId } = require('../runtimeState');
const { upstreamAddressKey } = require('../urlUtils');
const { resetEmbeddingHost } = require('../embeddingHost');
const { asObject, asString } = require('./payload');

function redactConfigSecrets(config) {
  const cloned = JSON.parse(JSON.stringify(config || {}));
  if (cloned.upstream && Object.prototype.hasOwnProperty.call(cloned.upstream, 'token')) {
    delete cloned.upstream.token;
  }
  return cloned;
}

function buildConfigSnapshot(dataRoot, appliedConfig) {
  const savedConfig = loadRuntimeConfig(dataRoot);
  return {
    defaults: redactConfigSecrets(defaultConfig()),
    applied: redactConfigSecrets(appliedConfig),
    saved: redactConfigSecrets(savedConfig),
    restartRequired: JSON.stringify(savedConfig) !== JSON.stringify(appliedConfig)
  };
}

function buildTokenMeta(dataRoot, profileId) {
  const tokenFile = tokenFilename(profileId);
  const tokenPath = path.join(dataRoot, 'secrets', tokenFile);
  const exists = hasOpenWebUiToken(dataRoot, profileId);
  let sizeBytes = 0;
  let modifiedAt = 0;
  if (exists) {
    try {
      const stat = fs.statSync(tokenPath);
      sizeBytes = stat.size;
      modifiedAt = stat.mtimeMs;
    } catch {
      // Best-effort metadata only.
    }
  }
  return {
    profileId,
    exists,
    tokenFile,
    tokenPath,
    sizeBytes,
    modifiedAt
  };
}

function embeddingRuntimeConfigFingerprint(configValue: any = null) {
  const cfg = asObject(configValue);
  const wiki = asObject(cfg.wiki || cfg);
  const semanticSearchEnabled = wiki.semanticSearchEnabled !== false;
  const provider = semanticSearchEnabled
    ? String(wiki.embeddingProvider || wiki.provider || 'disabled').trim().toLowerCase().replace(/-/g, '_')
    : 'disabled';
  if (provider !== 'local_transformers') return JSON.stringify({ provider });
  return JSON.stringify({
    provider,
    model: String(wiki.embeddingModel || wiki.model || '').trim(),
    device: String(wiki.embeddingDevice || wiki.device || 'cpu').trim().toLowerCase(),
    dtype: String(wiki.embeddingDtype || wiki.dtype || 'q8').trim().toLowerCase()
  });
}

function shouldResetEmbeddingHostForConfigSave(previousConfig, nextConfig) {
  return embeddingRuntimeConfigFingerprint(previousConfig) !== embeddingRuntimeConfigFingerprint(nextConfig);
}

function configureMcpAfterSave(savedConfig, configureMcpHost, onError = (_err: any) => {}) {
  if (typeof configureMcpHost !== 'function') return Promise.resolve(null);
  const agenticConfig = savedConfig?.agentic && typeof savedConfig.agentic === 'object'
    ? savedConfig.agentic
    : {};
  return Promise.resolve()
    .then(() => configureMcpHost(agenticConfig))
    .catch((err) => {
      try {
        onError(err);
      } catch {
        // Configuration is already saved; diagnostics must not reject the save response.
      }
      return null;
    });
}

function registerConnectionIpc({
  ipcMain,
  dataRoot,
  runtimeState,
  getAppliedConfig,
  getUpstreamProfileId,
  getUpstreamToken,
  configureMcpHost
}) {
  ipcMain.handle('config:get', async () => {
    return buildConfigSnapshot(dataRoot, getAppliedConfig());
  });

  ipcMain.handle('config:save', async (_event, payload) => {
    const p = asObject(payload);
    const candidateConfig = normalizeRuntimeConfig(asObject(p.config));
    const baseUrl = candidateConfig.upstream.baseUrl;
    const address = upstreamAddressKey(baseUrl);
    // Keep legacy invalid URLs loadable and editable until the user replaces or clears them.
    if (baseUrl !== getAppliedConfig()?.upstream?.baseUrl && baseUrl !== '' && !address) {
      throw new Error('invalid_config: upstream.baseUrl must be an HTTP(S) URL without credentials, query, or fragment');
    }
    if (shouldResetEmbeddingHostForConfigSave(getAppliedConfig(), candidateConfig)) {
      resetEmbeddingHost('embedding_config_saved');
    }
    let token = '';
    if (address && address !== upstreamAddressKey(getAppliedConfig().upstream?.baseUrl)) {
      candidateConfig.upstream.profileId = upstreamAddressProfileId(address);
      token = asString(asObject(p.upstreamConnection), 'token', '', 32768).trim();
    }
    const persistConfig = () => saveRuntimeConfig(dataRoot, candidateConfig);
    const savedConfig = token
      ? saveOpenWebUiTokenWithConfig(dataRoot, candidateConfig.upstream.profileId, token, persistConfig)
      : persistConfig();
    applyHotReloadConfig(runtimeState, dataRoot, savedConfig);
    void configureMcpAfterSave(savedConfig, configureMcpHost);
    return buildConfigSnapshot(dataRoot, getAppliedConfig());
  });

  ipcMain.handle('upstream:token-meta', async (_event, payload) => {
    const p = asObject(payload);
    const profileId = asString(p, 'profileId', getUpstreamProfileId(), 128).trim() || 'default';
    return buildTokenMeta(dataRoot, profileId);
  });

  ipcMain.handle('upstream:save-token', async (_event, payload) => {
    const p = asObject(payload);
    const profileId = asString(p, 'profileId', getUpstreamProfileId(), 128).trim() || 'default';
    const token = asString(p, 'token', '', 32768);
    if (!token) {
      throw new Error('token_required');
    }
    saveOpenWebUiToken(dataRoot, profileId, token);
    refreshRuntimeTokenState(runtimeState, dataRoot, profileId);
    return { ok: true, ...buildTokenMeta(dataRoot, profileId) };
  });

  ipcMain.handle('provider:list-models', async (_event, payload) => {
    const p = asObject(payload);
    const draft = p.draft === true;
    const profileId = asString(p, 'profileId', getUpstreamProfileId(), 128).trim() || 'default';
    const config = getAppliedConfig();
    const appliedBaseUrl = String(config?.upstream?.baseUrl || '').trim();
    const baseUrl = asString(p, 'baseUrl', appliedBaseUrl, 8192).trim();
    const explicitToken = asString(p, 'token', '', 32768).trim();
    const explicitApiPaths = asObject(p.apiPaths);
    const apiPaths = Object.keys(explicitApiPaths).length ? explicitApiPaths : config?.apiPaths;
    const fallbackModels = draft ? [] : fallbackModelCatalog(config?.upstream?.model);
    const address = upstreamAddressKey(baseUrl);

    if (!baseUrl || (draft && !address)) {
      return {
        models: fallbackModels,
        sourceUrl: '',
        fallbackReason: 'missing',
        error: ''
      };
    }

    const matchesApplied = (address && address === upstreamAddressKey(appliedBaseUrl)) || (!draft && baseUrl === appliedBaseUrl);
    let token = explicitToken;
    if (!token && matchesApplied) {
      token = profileId === getUpstreamProfileId() ? getUpstreamToken() : loadOpenWebUiToken(dataRoot, profileId);
    } else if (!token && draft) {
      token = loadOpenWebUiToken(dataRoot, upstreamAddressProfileId(address));
    }
    try {
      const result = await fetchModelCatalog({
        baseUrl,
        token,
        timeoutMs: draft ? 8000 : config.upstream.timeoutMs,
        signal: draft ? AbortSignal.timeout(8000) : undefined,
        apiPaths
      });

      return {
        models: result.models.length ? result.models : fallbackModels,
        sourceUrl: result.models.length ? result.sourceUrl : '',
        fallbackReason: result.models.length ? '' : 'model_catalog_empty',
        error: ''
      };
    } catch (err) {
      return {
        models: fallbackModels,
        sourceUrl: '',
        fallbackReason: 'model_catalog_fetch_failed',
        authRequired: err?.status === 401 || err?.status === 403,
        error: draft ? 'model_catalog_fetch_failed' : String(err?.message || err || 'model_catalog_fetch_failed')
      };
    }
  });
}

module.exports = { registerConnectionIpc, buildConfigSnapshot, configureMcpAfterSave };
