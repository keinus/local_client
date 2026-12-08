function createModelService({
  state,
  getAppApi,
  getCurrentConfig,
  onRuntimeModelsChanged,
  onAdminModelsChanged
}) {
  let runtimeModelRequest = 0;
  let adminModelRequest = 0;
  let runtimeCatalogConnection = '';

  function fallbackModelId() {
    return String(state.model || state.configSnapshot?.saved?.upstream?.model || 'local-mvp-model').trim() || 'local-mvp-model';
  }

  function fallbackModelRecord() {
    const cfg = getCurrentConfig();
    const modelMeta = cfg.upstream?.modelMeta && typeof cfg.upstream.modelMeta === 'object' ? cfg.upstream.modelMeta : {};
    const id = String(cfg.upstream?.model || state.model || 'local-mvp-model').trim() || 'local-mvp-model';
    return {
      id,
      label: String(modelMeta.label || id).trim() || id,
      description: String(modelMeta.description || '').trim(),
      ownedBy: String(modelMeta.ownedBy || '').trim(),
      parameterSize: String(modelMeta.parameterSize || '').trim(),
      quantization: String(modelMeta.quantization || '').trim(),
      family: String(modelMeta.family || '').trim(),
      families: Array.isArray(modelMeta.families) ? modelMeta.families : [],
      format: String(modelMeta.format || '').trim(),
      tokenizer: String(modelMeta.tokenizer || '').trim(),
      contextWindow: Number.isFinite(Number(modelMeta.contextWindow)) && Number(modelMeta.contextWindow) > 0
        ? Number(modelMeta.contextWindow)
        : null,
      contextWindowSource: String(modelMeta.contextWindowSource || '').trim() || 'unknown',
      contextWindowProvider: String(modelMeta.contextWindowProvider || '').trim(),
      maxOutputTokens: Number.isFinite(Number(modelMeta.maxOutputTokens)) ? Number(modelMeta.maxOutputTokens) : null,
      supportedParameters: Array.isArray(modelMeta.supportedParameters) ? modelMeta.supportedParameters : [],
      inputModalities: Array.isArray(modelMeta.inputModalities) ? modelMeta.inputModalities : [],
      outputModalities: Array.isArray(modelMeta.outputModalities) ? modelMeta.outputModalities : [],
      toolCallStrategy: String(modelMeta.toolCallStrategy || '').trim(),
      supportsNativeToolCalls: Boolean(modelMeta.supportsNativeToolCalls),
      supportsJsonMode: Boolean(modelMeta.supportsJsonMode),
      supportsTemperature: Boolean(modelMeta.supportsTemperature),
      reasoningMode: String(modelMeta.reasoningMode || '').trim(),
      outputLimitSource: modelMeta.outputLimitSource,
      reasoningEfforts: modelMeta.reasoningEfforts,
      thinkingMandatory: modelMeta.thinkingMandatory,
      serverVersion: modelMeta.serverVersion,
      generationCapabilities: modelMeta.generationCapabilities,
      recommendedForAgentic: modelMeta.recommendedForAgentic !== false,
      profileWarnings: Array.isArray(modelMeta.profileWarnings) ? modelMeta.profileWarnings : []
    };
  }

  function availableModelRecords() {
    return state.modelOptions.length ? state.modelOptions : [fallbackModelRecord()];
  }

  function availableAdminModelRecords() {
    return state.adminModelOptions.length ? state.adminModelOptions : [fallbackModelRecord()];
  }

  function normalizeStoredModelMeta(row) {
    if (!row || typeof row !== 'object') return null;
    return {
      id: String(row.id || '').trim(),
      label: String(row.label || row.id || '').trim(),
      description: String(row.description || '').trim(),
      ownedBy: String(row.ownedBy || '').trim(),
      parameterSize: String(row.parameterSize || '').trim(),
      quantization: String(row.quantization || '').trim(),
      family: String(row.family || '').trim(),
      families: Array.isArray(row.families) ? row.families.map((item) => String(item || '').trim()).filter(Boolean) : [],
      format: String(row.format || '').trim(),
      tokenizer: String(row.tokenizer || '').trim(),
      contextWindow: Number.isFinite(Number(row.contextWindow)) && Number(row.contextWindow) > 0
        ? Number(row.contextWindow)
        : null,
      contextWindowSource: String(row.contextWindowSource || '').trim() || 'unknown',
      contextWindowProvider: String(row.contextWindowProvider || '').trim(),
      maxOutputTokens: Number.isFinite(Number(row.maxOutputTokens)) ? Number(row.maxOutputTokens) : null,
      supportedParameters: Array.isArray(row.supportedParameters) ? row.supportedParameters.map((item) => String(item || '').trim()).filter(Boolean) : [],
      inputModalities: Array.isArray(row.inputModalities) ? row.inputModalities.map((item) => String(item || '').trim()).filter(Boolean) : [],
      outputModalities: Array.isArray(row.outputModalities) ? row.outputModalities.map((item) => String(item || '').trim()).filter(Boolean) : [],
      toolCallStrategy: String(row.toolCallStrategy || row.profile?.toolCallStrategy || '').trim(),
      supportsNativeToolCalls: Boolean(row.supportsNativeToolCalls ?? row.profile?.supportsNativeToolCalls),
      supportsJsonMode: Boolean(row.supportsJsonMode ?? row.profile?.supportsJsonMode),
      supportsTemperature: Boolean(row.supportsTemperature ?? row.profile?.supportsTemperature),
      reasoningMode: String(row.reasoningMode || row.profile?.reasoningMode || '').trim(),
      outputLimitSource: row.outputLimitSource || row.profile?.outputLimitSource,
      reasoningEfforts: row.reasoningEfforts,
      thinkingMandatory: row.thinkingMandatory,
      serverVersion: row.serverVersion,
      generationCapabilities: row.generationCapabilities || row.profile?.generationCapabilities,
      recommendedForAgentic: row.recommendedForAgentic !== false && row.profile?.recommendedForAgentic !== false,
      profileWarnings: Array.isArray(row.profileWarnings)
        ? row.profileWarnings.map((item) => String(item || '').trim()).filter(Boolean)
        : Array.isArray(row.profile?.warnings)
          ? row.profile.warnings.map((item) => String(item || '').trim()).filter(Boolean)
          : []
    };
  }

  function findModelRecord(modelId) {
    const wanted = String(modelId || '').trim();
    if (!wanted) return normalizeStoredModelMeta(fallbackModelRecord());
    const matched = availableModelRecords().find((row) => row.id === wanted);
    if (matched) return normalizeStoredModelMeta(matched);
    const fallback = fallbackModelRecord();
    return normalizeStoredModelMeta(wanted === fallback.id ? fallback : { ...fallback, id: wanted, label: wanted });
  }

  function findAdminModelRecord(modelId) {
    const wanted = String(modelId || '').trim();
    if (!wanted) return normalizeStoredModelMeta(fallbackModelRecord());
    const matched = availableAdminModelRecords().find((row) => row.id === wanted);
    if (matched) return normalizeStoredModelMeta(matched);
    const fallback = fallbackModelRecord();
    return normalizeStoredModelMeta(wanted === fallback.id ? fallback : { ...fallback, id: wanted, label: wanted });
  }

  function agenticCapableModelRecords() {
    return availableModelRecords()
      .map(normalizeStoredModelMeta)
      .filter((row) => row && row.id && row.recommendedForAgentic !== false);
  }

  function defaultAgenticModelId() {
    const capable = agenticCapableModelRecords();
    const configured = String(
      state.configSnapshot?.saved?.upstream?.model ||
      state.configSnapshot?.applied?.upstream?.model ||
      getCurrentConfig()?.upstream?.model ||
      ''
    ).trim();
    return capable.find((row) => row.id === configured)?.id ||
      capable[0]?.id ||
      '';
  }

  async function refreshRuntimeModels() {
    const request = ++runtimeModelRequest;
    const applied = state.configSnapshot?.applied;
    const connection = JSON.stringify([applied?.upstream?.baseUrl, applied?.upstream?.profileId, applied?.apiPaths]);
    const sameConnection = !runtimeCatalogConnection || runtimeCatalogConnection === connection;
    const previousModelOptions = sameConnection && Array.isArray(state.modelOptions) ? state.modelOptions : [];
    state.modelOptionsLoading = true;
    state.modelOptionsError = '';
    state.modelOptionsSourceUrl = '';
    onRuntimeModelsChanged();
    try {
      const result = await getAppApi().listProviderModels();
      if (request !== runtimeModelRequest) return;
      const nextModelOptions = Array.isArray(result?.models) ? result.models : [];
      state.modelOptionsSourceUrl = String(result?.sourceUrl || '').trim();
      state.modelOptionsError = String(result?.error || '').trim();
      if (state.modelOptionsError && previousModelOptions.length) state.modelOptions = previousModelOptions;
      else state.modelOptions = nextModelOptions.length ? nextModelOptions : [fallbackModelRecord()];
    } catch (err) {
      if (request !== runtimeModelRequest) return;
      if (previousModelOptions.length) state.modelOptions = previousModelOptions;
      else state.modelOptions = [fallbackModelRecord()];
      state.modelOptionsError = err.message;
    } finally {
      if (request === runtimeModelRequest) {
        runtimeCatalogConnection = connection;
        state.modelOptionsLoading = false;
        onRuntimeModelsChanged();
      }
    }
  }

  async function refreshAdminModelCatalog(payload) {
    const request = ++adminModelRequest;
    state.adminModelOptionsLoading = true;
    state.adminModelOptionsError = '';
    state.adminModelOptionsSourceUrl = '';
    onAdminModelsChanged();
    if (payload?.strict && !String(payload.baseUrl || '').trim()) {
      state.adminModelOptions = [fallbackModelRecord()];
      state.adminModelOptionsLoading = false;
      state.adminModelOptionsError = '백엔드 URL을 입력하세요.';
      onAdminModelsChanged();
      return;
    }
    try {
      const result = await getAppApi().listProviderModels(payload);
      if (request !== adminModelRequest) return;
      state.adminModelOptions = Array.isArray(result?.models) ? result.models : [];
      state.adminModelOptionsSourceUrl = String(result?.sourceUrl || '').trim();
      state.adminModelOptionsError = String(result?.error || '').trim();
      if (!state.adminModelOptions.length) {
        state.adminModelOptions = [fallbackModelRecord()];
      }
    } catch (err) {
      if (request !== adminModelRequest) return;
      state.adminModelOptions = [fallbackModelRecord()];
      state.adminModelOptionsError = err.message;
    } finally {
      if (request === adminModelRequest) {
        state.adminModelOptionsLoading = false;
        onAdminModelsChanged();
      }
    }
  }

  return {
    fallbackModelId,
    fallbackModelRecord,
    availableModelRecords,
    availableAdminModelRecords,
    normalizeStoredModelMeta,
    findModelRecord,
    findAdminModelRecord,
    agenticCapableModelRecords,
    defaultAgenticModelId,
    refreshRuntimeModels,
    refreshAdminModelCatalog
  };
}

module.exports = { createModelService };
