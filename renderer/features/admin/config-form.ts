const { BYTES_PER_MB } = require('../../shared/attachments');
const { setValue, setChecked } = require('../../shared/dom');
const { deepClone } = require('../../shared/format');
const { createModelGenerationForm } = require('./model-generation-form');

const MIN_UPSTREAM_MAX_BYTES = 32768;
const DEFAULT_UPSTREAM_MAX_BYTES = 100 * 1024;

function bytesToAdminMegabytes(value, fallbackBytes = BYTES_PER_MB) {
  const fallback = Number.isFinite(Number(fallbackBytes)) && Number(fallbackBytes) > 0 ? Number(fallbackBytes) : BYTES_PER_MB;
  const normalized = Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
  return Math.max(1, Math.ceil(normalized / BYTES_PER_MB));
}

function previewMegabytesToBytes(raw, fallbackBytes) {
  const fallbackMb = bytesToAdminMegabytes(fallbackBytes, fallbackBytes);
  const mb = previewPositiveInt(raw, fallbackMb);
  return mb * BYTES_PER_MB;
}

function ensureMegabytesToBytes(raw, label, fallbackBytes) {
  const fallbackMb = bytesToAdminMegabytes(fallbackBytes, fallbackBytes);
  const mb = ensurePositiveInt(raw, `${label} (MB)`, fallbackMb);
  return mb * BYTES_PER_MB;
}

function ensurePositiveInt(raw, label, fallback, min = 1) {
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`${label} 값이 올바르지 않습니다.`);
  }
  return value;
}

function ensureUnitNumber(raw, label, fallback) {
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${label} 값이 올바르지 않습니다.`);
  }
  return value;
}

function ensureRangeNumber(raw, label, fallback, min, max) {
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} 값이 올바르지 않습니다.`);
  }
  return value;
}

function previewPositiveInt(raw, fallback, min = 1) {
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) return fallback;
  return Math.floor(value);
}

function previewUnitNumber(raw, fallback) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) return fallback;
  return value;
}

function syncAdminRangePair(numberId, rangeId, options = {}) {
  const numberEl = document.getElementById(numberId);
  const rangeEl = document.getElementById(rangeId);
  if (!numberEl || !rangeEl) return null;

  const min = Number.isFinite(Number(options.min)) ? Number(options.min) : (rangeEl.min === '' ? 1 : Number(rangeEl.min));
  const max = Number.isFinite(Number(options.max)) ? Number(options.max) : Number(rangeEl.max || min) || min;
  const fallback = Number.isFinite(Number(options.fallback)) ? Number(options.fallback) : min;
  const stepped = Number(options.step || rangeEl.step || 1) || 1;
  const rawValue = Number(numberEl.value || rangeEl.value || fallback);
  const finiteValue = Number.isFinite(rawValue) ? rawValue : fallback;
  const clamped = Math.max(min, Math.min(max, Math.round(finiteValue / stepped) * stepped));

  numberEl.value = String(clamped);
  rangeEl.value = String(clamped);
  return clamped;
}

function createAdminConfigForm({
  state,
  getCurrentConfig,
  modelService,
  adminAgenticMcpJson,
  renderAdminMcpPanel,
  renderAdminUi,
  renderAdminModelCatalog,
  renderAdminOverview,
  draftState,
  settingFields = [],
  renderDraftState = () => undefined
}) {
  const {
    normalizeStoredModelMeta,
    findAdminModelRecord
  } = modelService;
  const contextWindowDrafts = new Map();
  const contextWindowKeys = ['contextWindowTokens', 'context_window_tokens', 'contextWindow', 'context_window'];
  const generationForm = createModelGenerationForm({ getCurrentConfig, findModel: findAdminModelRecord, modelId: contextModelId });

  function contextModelId() {
    return String(document.getElementById('adminModelSelect')?.value || getCurrentConfig()?.upstream?.model || '').trim();
  }

  function savedContextWindow(modelId) {
    const override = getCurrentConfig()?.upstream?.modelOverrides?.[modelId] || {};
    const value = Number(contextWindowKeys.map(key => override[key]).find(value => value != null) || 0);
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  }

  function changedContextWindows() {
    return [...contextWindowDrafts.entries()]
      .filter(([modelId, value]) => Number(value || 0) !== savedContextWindow(modelId))
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  }

  function syncModelContextWindow() {
    generationForm.sync();
    for (const id of generationForm.ids) validateTrackedField(document.getElementById(id));
    const modelId = contextModelId();
    setValue('adminContextWindowTokens', contextWindowDrafts.get(modelId) ?? savedContextWindow(modelId));
    setValue('adminContextWindowTokensRange', document.getElementById('adminContextWindowTokens')?.value || 0);
    validateTrackedField(document.getElementById('adminContextWindowTokens'));
  }

  function trackedFieldById(id) {
    const key = String(id || '');
    return settingFields.find((field) => field.id === key) || null;
  }

  function readTrackedFieldValue(field) {
    if (generationForm.ids.includes(field.id)) return generationForm.trackedValue(field.id);
    if (field.id === 'adminContextWindowTokens') return JSON.stringify(changedContextWindows());
    const element = document.getElementById(field.id);
    if (!element) return '';
    return element.type === 'checkbox' ? Boolean(element.checked) : String(element.value || '');
  }

  function writeTrackedFieldValue(field, value) {
    const element = document.getElementById(field.id);
    if (!element) return;
    if (element.type === 'checkbox') element.checked = Boolean(value);
    else element.value = String(value ?? '');
    if (field.id === 'adminFileWriteChunkingEnabled') {
      const limit = document.getElementById('adminFileWriteChunkMaxChars');
      if (limit) limit.disabled = !element.checked;
    }
  }

  function readTrackedFieldValues() {
    return Object.fromEntries(
      settingFields.map((field) => [field.id, readTrackedFieldValue(field)])
    );
  }

  function captureTrackedBaseline() {
    draftState.captureBaseline(readTrackedFieldValues());
  }

  function setTrackedFieldError(element, message) {
    const fieldId = String(element?.id || '');
    element?.setAttribute?.('aria-invalid', message ? 'true' : 'false');
    const row = element?.closest?.('[data-admin-setting-id]') || null;
    let error = row?.querySelector?.(`[data-admin-field-error-for="${fieldId}"]`) || null;
    if (!message) {
      error?.remove?.();
      return;
    }
    if (!error && row && typeof document.createElement === 'function') {
      error = document.createElement('span');
      error.className = 'admin-field-error';
      error.dataset.adminFieldErrorFor = fieldId;
      error.setAttribute('role', 'alert');
      const control = row.querySelector?.('.admin-setting-control') || row;
      control.appendChild(error);
    }
    if (error) error.textContent = message;
  }

  function validateTrackedField(target) {
    const validationField = trackedFieldById(target?.id);
    if (!validationField) return true;
    const element = document.getElementById(validationField.id);
    if (!element) return true;
    let message = '';
    if (element.validity && element.validity.valid === false) {
      message = String(element.validationMessage || '올바른 값을 입력하세요.');
    }
    if (!message && validationField.id === 'adminContextWindowTokens') {
      if (Number(element.value) > 0 && !contextModelId()) message = 'AI 연결에서 모델을 먼저 선택하세요.';
      const invalid = changedContextWindows().find(([, value]) => !Number.isSafeInteger(Number(value || 0)) || Number(value) < 0 || Number(value) > 2097152);
      if (invalid) message = `${invalid[0]}의 컨텍스트 윈도우는 0~2,097,152 사이의 정수여야 합니다.`;
    }
    if (!message && generationForm.ids.includes(validationField.id)) message = generationForm.error(validationField.id);
    draftState.setError(validationField.id, message);
    setTrackedFieldError(element, message);
    return !message;
  }

  function trackConfigField(target) {
    if (generationForm.ids.includes(target?.id)) {
      generationForm.capture(target.id);
      for (const id of generationForm.ids) {
        const field = trackedFieldById(id);
        if (field) draftState.update(id, readTrackedFieldValue(field));
        validateTrackedField(document.getElementById(id));
      }
      renderDraftState();
      return true;
    }
    if (target?.id === 'adminFileWriteChunkingEnabled') {
      const limit = document.getElementById('adminFileWriteChunkMaxChars');
      if (limit) limit.disabled = !target.checked;
    }
    // Range controls edit the number field in the same setting row. Track the
    // canonical field, including events originating from its paired slider.
    const trackedField = trackedFieldById(target?.id) || trackedFieldById(target?.closest?.('[data-admin-setting-id]')?.dataset?.adminSettingId);
    if (!trackedField) return false;
    if (trackedField.id === 'adminContextWindowTokens' && contextModelId()) {
      contextWindowDrafts.set(contextModelId(), String(document.getElementById(trackedField.id)?.value || '0'));
    }
    draftState.update(trackedField.id, readTrackedFieldValue(trackedField));
    if (trackedField.id === 'adminBaseUrl') {
      generationForm.sync();
      for (const id of generationForm.ids) validateTrackedField(document.getElementById(id));
    }
    validateTrackedField(document.getElementById(trackedField.id));
    renderDraftState();
    return true;
  }

  function currentConfig() {
    return deepClone(getCurrentConfig());
  }

  function adminApiPathDefaults() {
    return state.configSnapshot?.defaults?.apiPaths || state.configSnapshot?.applied?.apiPaths || state.configSnapshot?.saved?.apiPaths || {};
  }

  function adminApiPaths(config) {
    return { ...adminApiPathDefaults(), ...((config && config.apiPaths) || {}) };
  }

  function readAdminApiPath(id, key) {
    const el = document.getElementById(id);
    return (el ? el.value.trim() : '') || adminApiPathDefaults()[key] || '';
  }

  function buildAdminApiPathsFromForm() {
    return {
      providerModelsPath: readAdminApiPath('adminProviderModelsPath', 'providerModelsPath'),
      providerChatCompletionsPath: readAdminApiPath('adminProviderChatCompletionsPath', 'providerChatCompletionsPath'),
      providerWikiDocsPath: readAdminApiPath('adminProviderWikiDocsPath', 'providerWikiDocsPath'),
      providerWikiQueryPath: readAdminApiPath('adminProviderWikiQueryPath', 'providerWikiQueryPath'),
      upstreamModelCatalogPath: readAdminApiPath('adminUpstreamModelCatalogPath', 'upstreamModelCatalogPath'),
      upstreamChatCompletionsPath: readAdminApiPath('adminUpstreamChatCompletionsPath', 'upstreamChatCompletionsPath')
    };
  }

  function currentProfileId() {
    return String(state.configSnapshot?.saved?.upstream?.profileId || state.configSnapshot?.applied?.upstream?.profileId || 'default');
  }

  function syncConfigForm() {
    const cfg = currentConfig();
    if (!cfg.provider) return;
    contextWindowDrafts.clear();
    generationForm.clear();
    const apiPaths = adminApiPaths(cfg);

    setValue('adminBaseUrl', cfg.upstream?.baseUrl || '');
    setChecked('adminFileWriteChunkingEnabled', cfg.upstream?.fileWriteChunkingEnabled === true);
    setValue('adminFileWriteChunkMaxChars', cfg.upstream?.fileWriteChunkMaxChars ?? 4000);
    const fileWriteLimit = document.getElementById('adminFileWriteChunkMaxChars');
    if (fileWriteLimit) fileWriteLimit.disabled = cfg.upstream?.fileWriteChunkingEnabled !== true;
    setValue('adminProviderModelsPath', apiPaths.providerModelsPath);
    setValue('adminProviderChatCompletionsPath', apiPaths.providerChatCompletionsPath);
    setValue('adminProviderWikiDocsPath', apiPaths.providerWikiDocsPath);
    setValue('adminProviderWikiQueryPath', apiPaths.providerWikiQueryPath);
    setValue('adminUpstreamModelCatalogPath', apiPaths.upstreamModelCatalogPath);
    setValue('adminUpstreamChatCompletionsPath', apiPaths.upstreamChatCompletionsPath);
    setValue('adminUpstreamTimeoutMs', cfg.provider?.upstreamTimeoutMs || 900000);

    setChecked('adminRagEnabledDefault', cfg.rag?.enabledDefault ?? true);
    setChecked('adminRagMcpSearchEnabled', cfg.rag?.mcpSearchEnabled ?? true);
    setValue('adminDocTopKDefault', cfg.rag?.docTopKDefault || 25);
    setValue('adminContextDocsMaxChars', cfg.rag?.contextDocsMaxChars || 52000);
    setValue('adminUpstreamMaxBytes', cfg.rag?.upstreamMaxBytes || DEFAULT_UPSTREAM_MAX_BYTES);
    setChecked('adminReversePacking', cfg.rag?.reversePacking ?? true);
    setChecked('adminWikiSemanticSearchEnabled', cfg.wiki?.annEnabled !== false && cfg.wiki?.semanticSearchEnabled !== false);
    setValue('adminWikiAnnLimit', cfg.wiki?.annLimit || cfg.wiki?.semanticLimit || 60);
    setValue('adminWikiBm25Limit', cfg.wiki?.bm25Limit || 40);
    setValue('adminWikiSearchRankingMode', cfg.wiki?.searchRankingMode || 'vector_first');
    setValue('adminWikiDenseTopK', cfg.wiki?.denseTopK ?? 20);
    setValue('adminWikiBm25AppendTopN', cfg.wiki?.bm25AppendTopN ?? 2);
    setValue('adminWikiBm25MinAppend', cfg.wiki?.bm25MinAppend ?? 0);
    setValue('adminWikiGraphAppendTopN', cfg.wiki?.graphAppendTopN ?? 3);
    setValue('adminGraphContextMaxTokens', cfg.rag?.graphContextMaxTokens ?? 1200);
    setValue('adminWikiNgramLimit', cfg.wiki?.ngramLimit || 40);
    setChecked('adminWikiGraphEnabled', cfg.wiki?.graphEnabled !== false);
    setValue('adminWikiGraphTotalLimit', cfg.wiki?.graphTotalLimit || 10);
    setValue('adminWikiRrfK', cfg.wiki?.rrfK || 60);
    setValue('adminWikiAnnWeight', cfg.wiki?.annWeight ?? 1);
    setValue('adminWikiBm25Weight', cfg.wiki?.bm25Weight ?? 0.85);
    setValue('adminWikiNgramWeight', cfg.wiki?.ngramWeight ?? 0.7);
    setValue('adminWikiExactWeight', cfg.wiki?.exactWeight ?? 1.2);
    setValue('adminWikiGraphWeight', cfg.wiki?.graphWeight ?? 0.2);
    setChecked('adminWikiIncludeNeedsRefreshInRag', cfg.wiki?.includeNeedsRefreshInRag === true);
    setValue('adminWikiSemanticScoreThreshold', cfg.wiki?.semanticScoreThreshold ?? 0.7);
    setValue('adminWikiEmbeddingTimeoutMs', cfg.wiki?.embeddingTimeoutMs || 60000);
    setValue('adminWikiEmbeddingBatchSize', cfg.wiki?.embeddingBatchSize || 16);
    setValue('adminWikiEmbeddingMaxBatchSize', cfg.wiki?.embeddingMaxBatchSize || 32);
    setValue('adminWikiSearchProjectionPipelineDepth', cfg.wiki?.searchProjectionPipelineDepth || 2);
    setChecked('adminWikiSearchLexicalFirst', cfg.wiki?.searchLexicalFirst !== false);
    setChecked('adminWikiEmbeddingCacheEnabled', cfg.wiki?.embeddingCacheEnabled !== false);

    setValue('adminLogLevel', cfg.logging?.level || 'INFO');
    setValue('adminLogRotateMaxBytes', bytesToAdminMegabytes(cfg.logging?.rotateMaxBytes, 20 * BYTES_PER_MB));
    setValue('adminLogRotateMaxFiles', cfg.logging?.rotateMaxFiles || 5);
    setChecked('adminAgenticRagEnabled', cfg.agentic?.rag?.enabled !== false);
    setValue('adminAgenticToolOutputMaxBytes', cfg.agentic?.toolOutput?.maxBytes || 100000);
    setValue('adminAgenticToolPersistOverBytes', cfg.agentic?.toolOutput?.persistOverBytes || 60000);
    setValue('adminAgenticApprovalMode', cfg.agentic?.approvals?.mode || 'manual');
    setValue('adminAgenticApprovalTimeoutMs', cfg.agentic?.approvals?.timeoutMs || 300000);
    setChecked('adminAgenticAlwaysAllow', cfg.agentic?.approvals?.alwaysAllow === true);
    setValue('adminAgenticTerminalBackend', cfg.agentic?.terminal?.backend || 'local');
    setValue('adminAgenticTerminalTimeoutMs', cfg.agentic?.terminal?.defaultTimeoutMs || 300000);
    setValue('adminAgenticPythonPath', cfg.agentic?.codeExecution?.pythonPath || '');
    setValue('adminAgenticCodeMode', cfg.agentic?.codeExecution?.mode || 'project');
    setChecked('adminAgenticSkillManageEnabled', cfg.agentic?.skills?.skillManageEnabled !== false);
    setValue('adminAgenticSkillGuardMode', cfg.agentic?.skills?.guardMode || 'strict');
    setValue('adminAgenticMcpJson', adminAgenticMcpJson(cfg.agentic || {}));
    renderAdminMcpPanel();
    renderAdminUi();
    renderAdminModelCatalog();
    syncModelContextWindow();
    renderAdminOverview();
    captureTrackedBaseline();
    renderDraftState();
  }

  function syncMcpConfig() {
    state.adminAgenticMcpJsonDraft = '';
    state.adminMcpJsonDirty = false;
    setValue('adminAgenticMcpJson', adminAgenticMcpJson(currentConfig()?.agentic || {}));
    renderAdminMcpPanel();
  }

  function resetConfigDraft() {
    state.adminAgenticMcpJsonDraft = '';
    state.adminMcpJsonDirty = false;
    setValue('adminAgenticMcpJson', adminAgenticMcpJson(currentConfig()?.agentic || {}));
    const baselineValues = draftState.resetToBaseline();
    contextWindowDrafts.clear();
    generationForm.clear();
    for (const baselineField of settingFields) {
      if (baselineField.id === 'adminContextWindowTokens' || generationForm.ids.includes(baselineField.id)) continue;
      writeTrackedFieldValue(baselineField, baselineValues[baselineField.id]);
      validateTrackedField(document.getElementById(baselineField.id));
    }
    [
      ['adminDocTopKDefault', 'adminDocTopKDefaultRange'],
      ['adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange'],
      ['adminUpstreamMaxBytes', 'adminUpstreamMaxBytesRange']
    ].forEach(([numberId, rangeId]) => syncAdminRangePair(numberId, rangeId));
    renderAdminUi();
    renderAdminModelCatalog();
    syncModelContextWindow();
    renderAdminOverview();
    renderDraftState();
  }

  function readConfigForm() {
    const cfg = currentConfig();
    cfg.provider = cfg.provider || {};
    cfg.rag = cfg.rag || {};
    cfg.upstream = cfg.upstream || {};
    cfg.apiPaths = cfg.apiPaths || {};
    cfg.wiki = cfg.wiki || {};
    cfg.logging = cfg.logging || {};
    cfg.agentic = cfg.agentic || {};
    cfg.agentic.rag = cfg.agentic.rag || {};
    cfg.agentic.toolOutput = cfg.agentic.toolOutput || {};
    cfg.agentic.approvals = cfg.agentic.approvals || {};
    cfg.agentic.terminal = cfg.agentic.terminal || {};
    cfg.agentic.codeExecution = cfg.agentic.codeExecution || {};
    cfg.agentic.skills = cfg.agentic.skills || {};

    cfg.upstream.baseUrl = document.getElementById('adminBaseUrl').value.trim();
    cfg.upstream.fileWriteChunkingEnabled = Boolean(document.getElementById('adminFileWriteChunkingEnabled')?.checked);
    cfg.upstream.fileWriteChunkMaxChars = ensurePositiveInt(document.getElementById('adminFileWriteChunkMaxChars')?.value, '호출당 파일 내용 최대 길이', 4000, 256);
    if (cfg.upstream.fileWriteChunkMaxChars > 64000) throw new Error('호출당 파일 내용은 최대 64,000자입니다.');
    cfg.apiPaths.providerModelsPath = readAdminApiPath('adminProviderModelsPath', 'providerModelsPath');
    cfg.apiPaths.providerChatCompletionsPath = readAdminApiPath('adminProviderChatCompletionsPath', 'providerChatCompletionsPath');
    cfg.apiPaths.providerWikiDocsPath = readAdminApiPath('adminProviderWikiDocsPath', 'providerWikiDocsPath');
    cfg.apiPaths.providerWikiQueryPath = readAdminApiPath('adminProviderWikiQueryPath', 'providerWikiQueryPath');
    cfg.apiPaths.upstreamModelCatalogPath = readAdminApiPath('adminUpstreamModelCatalogPath', 'upstreamModelCatalogPath');
    cfg.apiPaths.upstreamChatCompletionsPath = readAdminApiPath('adminUpstreamChatCompletionsPath', 'upstreamChatCompletionsPath');
    cfg.upstream.profileId = String(cfg.upstream.profileId || 'default').trim() || 'default';
    cfg.upstream.model = document.getElementById('adminModelSelect').value.trim();
    cfg.upstream.modelMeta = normalizeStoredModelMeta(findAdminModelRecord(cfg.upstream.model));
    generationForm.write(cfg);
    // Keep drafts for every model edited before saving, and preserve unrelated
    // per-model settings such as reasoning and tool compatibility overrides.
    if (contextModelId()) contextWindowDrafts.set(contextModelId(), String(document.getElementById('adminContextWindowTokens')?.value || '0'));
    if (changedContextWindows().length) cfg.upstream.modelOverrides = cfg.upstream.modelOverrides || {};
    for (const [modelId, raw] of changedContextWindows()) {
      const tokens = ensurePositiveInt(raw, '컨텍스트 윈도우 토큰', 0, 0);
      if (tokens > 2097152) throw new Error('컨텍스트 윈도우는 최대 2,097,152토큰입니다.');
      const override = { ...cfg.upstream.modelOverrides[modelId] };
      for (const key of contextWindowKeys) delete override[key];
      if (tokens > 0) override.contextWindow = tokens;
      if (Object.keys(override).length) cfg.upstream.modelOverrides[modelId] = override;
      else delete cfg.upstream.modelOverrides[modelId];
    }

    cfg.provider.upstreamTimeoutMs = ensurePositiveInt(document.getElementById('adminUpstreamTimeoutMs').value, 'Upstream Timeout', 900000);

    cfg.rag.enabledDefault = Boolean(document.getElementById('adminRagEnabledDefault').checked);
    cfg.rag.mcpSearchEnabled = Boolean(document.getElementById('adminRagMcpSearchEnabled')?.checked);
    cfg.rag.docTopKDefault = ensurePositiveInt(document.getElementById('adminDocTopKDefault').value, '통합 근거 Top-K', 25);
    cfg.rag.contextDocsMaxChars = ensurePositiveInt(document.getElementById('adminContextDocsMaxChars').value, '문서 컨텍스트 예산', 52000);
    cfg.rag.upstreamMaxBytes = ensurePositiveInt(
      document.getElementById('adminUpstreamMaxBytes').value,
      'Upstream max',
      DEFAULT_UPSTREAM_MAX_BYTES,
      MIN_UPSTREAM_MAX_BYTES
    );
    cfg.rag.reversePacking = Boolean(document.getElementById('adminReversePacking').checked);
    cfg.wiki.annEnabled = Boolean(document.getElementById('adminWikiSemanticSearchEnabled')?.checked);
    cfg.wiki.semanticSearchEnabled = cfg.wiki.annEnabled;
    cfg.wiki.annLimit = ensurePositiveInt(document.getElementById('adminWikiAnnLimit')?.value, 'ANN candidate limit', 60);
    cfg.wiki.bm25Limit = ensurePositiveInt(document.getElementById('adminWikiBm25Limit')?.value, 'BM25 candidate limit', 40);
    cfg.wiki.searchRankingMode = document.getElementById('adminWikiSearchRankingMode')?.value || cfg.wiki.searchRankingMode || 'vector_first';
    cfg.wiki.denseTopK = ensurePositiveInt(document.getElementById('adminWikiDenseTopK')?.value, '벡터 우선 수', cfg.wiki.denseTopK ?? 20);
    cfg.wiki.bm25AppendTopN = ensurePositiveInt(document.getElementById('adminWikiBm25AppendTopN')?.value, 'BM25 추가 상한', cfg.wiki.bm25AppendTopN ?? 2, 0);
    cfg.wiki.bm25MinAppend = ensurePositiveInt(document.getElementById('adminWikiBm25MinAppend')?.value, 'BM25 최소 추가', cfg.wiki.bm25MinAppend ?? 0, 0);
    cfg.wiki.graphAppendTopN = ensurePositiveInt(document.getElementById('adminWikiGraphAppendTopN')?.value, '그래프 추가 상한', cfg.wiki.graphAppendTopN ?? 3, 0);
    cfg.rag.graphContextMaxTokens = ensurePositiveInt(document.getElementById('adminGraphContextMaxTokens')?.value, '그래프 토큰 상한', cfg.rag.graphContextMaxTokens ?? 1200, 0);
    if (cfg.wiki.bm25MinAppend > cfg.wiki.bm25AppendTopN) throw new Error('BM25 최소 추가는 추가 상한 이하여야 합니다.');
    cfg.wiki.ngramLimit = ensurePositiveInt(document.getElementById('adminWikiNgramLimit')?.value, 'n-gram candidate limit', 40);
    cfg.wiki.graphEnabled = Boolean(document.getElementById('adminWikiGraphEnabled')?.checked);
    cfg.wiki.graphTotalLimit = ensurePositiveInt(document.getElementById('adminWikiGraphTotalLimit')?.value, 'Graph candidate limit', 10);
    cfg.wiki.rrfK = ensurePositiveInt(document.getElementById('adminWikiRrfK')?.value, 'RRF k', 60);
    cfg.wiki.annWeight = ensureRangeNumber(document.getElementById('adminWikiAnnWeight')?.value, 'ANN weight', 1, 0, 10);
    cfg.wiki.bm25Weight = ensureRangeNumber(document.getElementById('adminWikiBm25Weight')?.value, 'BM25 weight', 0.85, 0, 10);
    cfg.wiki.ngramWeight = ensureRangeNumber(document.getElementById('adminWikiNgramWeight')?.value, 'n-gram weight', 0.7, 0, 10);
    cfg.wiki.exactWeight = ensureRangeNumber(document.getElementById('adminWikiExactWeight')?.value, 'Exact weight', 1.2, 0, 10);
    cfg.wiki.graphWeight = ensureRangeNumber(document.getElementById('adminWikiGraphWeight')?.value, 'Graph weight', 0.2, 0, 10);
    cfg.wiki.includeNeedsRefreshInRag = Boolean(document.getElementById('adminWikiIncludeNeedsRefreshInRag')?.checked);
    cfg.wiki.semanticScoreThreshold = ensureUnitNumber(document.getElementById('adminWikiSemanticScoreThreshold').value, 'Semantic Score Cutoff', 0.7);
    cfg.wiki.embeddingProvider = 'local_transformers';
    cfg.wiki.embeddingModel = 'intfloat/multilingual-e5-small';
    cfg.wiki.embeddingDimensions = 384;
    cfg.wiki.embeddingDevice = 'auto';
    cfg.wiki.embeddingDtype = 'q8';
    cfg.wiki.embeddingBaseUrl = '';
    cfg.wiki.embeddingTokenEnv = 'UPSTREAM_BEARER_TOKEN';
    cfg.wiki.embeddingTimeoutMs = ensurePositiveInt(document.getElementById('adminWikiEmbeddingTimeoutMs').value, 'Embedding Timeout', 60000, 1000);
    cfg.wiki.embeddingBatchMode = 'auto';
    cfg.wiki.embeddingBatchSize = ensurePositiveInt(document.getElementById('adminWikiEmbeddingBatchSize').value, 'Embedding batch', 16, 1);
    cfg.wiki.embeddingMaxBatchSize = ensurePositiveInt(document.getElementById('adminWikiEmbeddingMaxBatchSize').value, 'Embedding max batch', 32, cfg.wiki.embeddingBatchSize);
    cfg.wiki.embeddingMaxBatchTokens = Math.max(512, Number(cfg.wiki.embeddingMaxBatchTokens || 16384));
    cfg.wiki.embeddingCacheEnabled = Boolean(document.getElementById('adminWikiEmbeddingCacheEnabled').checked);
    cfg.wiki.searchLexicalFirst = Boolean(document.getElementById('adminWikiSearchLexicalFirst').checked);
    cfg.wiki.searchProjectionPipelineDepth = ensurePositiveInt(document.getElementById('adminWikiSearchProjectionPipelineDepth').value, 'Projection pipeline', 2, 1);

    cfg.logging.level = document.getElementById('adminLogLevel').value;
    cfg.logging.rotateMaxBytes = ensureMegabytesToBytes(document.getElementById('adminLogRotateMaxBytes').value, 'Rotate Max Size', 20 * BYTES_PER_MB);
    cfg.logging.rotateMaxFiles = ensurePositiveInt(document.getElementById('adminLogRotateMaxFiles').value, 'Rotate Max Files', 5);
    if (document.getElementById('adminAgenticToolOutputMaxBytes')) {
      cfg.agentic.rag.enabled = Boolean(document.getElementById('adminAgenticRagEnabled').checked);
      cfg.agentic.toolOutput.maxBytes = ensurePositiveInt(document.getElementById('adminAgenticToolOutputMaxBytes').value, 'Tool output max bytes', 100000, 1000);
      cfg.agentic.toolOutput.persistOverBytes = ensurePositiveInt(document.getElementById('adminAgenticToolPersistOverBytes').value, 'Persist result over bytes', 60000, 1000);
      cfg.agentic.approvals.mode = document.getElementById('adminAgenticApprovalMode').value || 'manual';
      cfg.agentic.approvals.timeoutMs = ensurePositiveInt(document.getElementById('adminAgenticApprovalTimeoutMs').value, 'Approval timeout', 300000, 1000);
      cfg.agentic.approvals.alwaysAllow = Boolean(document.getElementById('adminAgenticAlwaysAllow')?.checked);
      cfg.agentic.terminal.backend = document.getElementById('adminAgenticTerminalBackend').value || 'local';
      cfg.agentic.terminal.defaultTimeoutMs = ensurePositiveInt(document.getElementById('adminAgenticTerminalTimeoutMs').value, 'Terminal timeout', 300000, 1000);
      cfg.agentic.codeExecution.runtime = 'python';
      cfg.agentic.codeExecution.pythonPath = document.getElementById('adminAgenticPythonPath').value.trim();
      cfg.agentic.codeExecution.mode = document.getElementById('adminAgenticCodeMode').value || 'project';
      cfg.agentic.skills.skillManageEnabled = Boolean(document.getElementById('adminAgenticSkillManageEnabled').checked);
      cfg.agentic.skills.guardMode = document.getElementById('adminAgenticSkillGuardMode').value || 'strict';
      const mcpEditor = document.getElementById('adminAgenticMcpJson');
      if (mcpEditor) {
        try {
          cfg.agentic.mcp = JSON.parse(String(mcpEditor.value || ''));
        } catch (err) {
          throw new Error(`MCP JSON 파싱 실패: ${err.message}`);
        }
      }
    }

    if (Object.prototype.hasOwnProperty.call(cfg.upstream, 'token')) {
      delete cfg.upstream.token;
    }

    return cfg;
  }

  function buildModelCatalogRequestFromForm(options = {}) {
    const baseUrl = document.getElementById('adminBaseUrl')?.value?.trim() || '';
    const token = document.getElementById('upstreamToken')?.value?.trim() || '';
    return {
      baseUrl,
      token,
      profileId: currentProfileId(),
      apiPaths: buildAdminApiPathsFromForm(),
      strict: Boolean(options.strict)
    };
  }

  return {
    buildModelCatalogRequestFromForm,
    resetModelGeneration: () => {
      generationForm.resetModel();
      for (const id of generationForm.ids) {
        const field = trackedFieldById(id);
        if (field) draftState.update(id, readTrackedFieldValue(field));
        validateTrackedField(document.getElementById(id));
      }
      renderDraftState();
    },
    captureTrackedBaseline,
    currentProfileId,
    readConfigForm,
    readTrackedFieldValues,
    resetConfigDraft,
    syncConfigForm,
    syncMcpConfig,
    hasUnsavedChanges: () => draftState.dirtyCount() > 0 || state.adminMcpJsonDirty === true,
    syncModelContextWindow,
    trackConfigField,
    validateTrackedField
  };
}

module.exports = {
  createAdminConfigForm,
  previewMegabytesToBytes,
  previewPositiveInt,
  previewUnitNumber,
  syncAdminRangePair
};
