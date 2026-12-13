const { BYTES_PER_MB } = require('../../shared/attachments');
const { setValue, setChecked } = require('../../shared/dom');
const { deepClone } = require('../../shared/format');
const { createModelGenerationForm } = require('./model-generation-form');
const { upstreamAddressKey } = require('../../../src/urlUtils');

const MIN_UPSTREAM_MAX_BYTES = 32768;
const DEFAULT_UPSTREAM_MAX_BYTES = 100 * 1024;
const ORDERED_FIELDS = [
  { min: 'adminWikiBm25MinAppend', max: 'adminWikiBm25AppendTopN', message: 'BM25 최소 추가는 추가 상한 이하여야 합니다.' },
  { min: 'adminWikiEmbeddingBatchSize', max: 'adminWikiEmbeddingMaxBatchSize', message: '임베딩 배치 크기는 최대 배치 크기 이하여야 합니다.' }
];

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
  const generationForm = createModelGenerationForm({ getUpstream: savedUpstream, findModel: generationModelRecord, modelId: contextModelId });
  const modelFields = ['adminContextWindowTokens', ...generationForm.ids];

  function savedUpstream() {
    return state.configSnapshot?.saved?.upstream || state.configSnapshot?.applied?.upstream || getCurrentConfig()?.upstream || {};
  }

  function generationModelRecord(id) {
    const previewModel = state.adminConnectionDraft?.models.find(row => row.id === id);
    if (previewModel) return previewModel;
    // A catalog miss in findAdminModelRecord can inherit the default model's
    // metadata. Only an exact catalog entry or this model's saved metadata applies.
    const catalog = state.adminModelOptions;
    if (Array.isArray(catalog) && id !== savedUpstream().model && !catalog.some(row => row.id === id)) return null;
    return findAdminModelRecord(id);
  }

  function contextModelId() {
    return String(document.getElementById('adminEditModel')?.value || document.getElementById('adminModelSelect')?.value || savedUpstream().model || '').trim();
  }

  function selectModel(controlId, id) {
    const select = document.getElementById(controlId);
    if (!select) return;
    if (!id) {
      select.value = '';
      return;
    }
    // A reviewed draft may reference a model dropped by a later catalog refresh.
    if (select.options && !Array.from(select.options).some(option => option.value === id)) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = id;
      select.add(option);
    }
    select.value = id;
  }

  function selectModelForField(controlId, preferredModelId = '') {
    if (!modelFields.includes(controlId)) return;
    const current = contextModelId();
    const catalog = state.adminModelOptionsSourceUrl && !state.adminModelOptionsError ? state.adminModelOptions : null;
    const options = Array.isArray(catalog) ? catalog.map(row => row.id)
      : Array.from(document.getElementById('adminEditModel')?.options || [], option => option.value);
    const candidates = !catalog || options.includes(current) || controlId === 'adminContextWindowTokens' ? [current, ...options] : options;
    const selected = preferredModelId || candidates.find(id => id && generationForm.supports(id, controlId));
    if (!selected) return null;
    syncModelContextWindow(selected);
    return selected;
  }

  function savedContextWindow(modelId) {
    const override = savedUpstream().modelOverrides?.[modelId] || {};
    const value = Number(contextWindowKeys.map(key => override[key]).find(value => value != null) || 0);
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  }

  function contextWindowDraft(input) {
    return {
      value: input.value,
      badInput: input.validity?.badInput ? input.validationMessage || '숫자를 입력하세요.' : ''
    };
  }

  function contextWindowChanges(drafts = contextWindowDrafts) {
    const rows = [];
    for (const [modelId, draft] of drafts) {
      const before = savedContextWindow(modelId);
      const value = Number(draft.value);
      if (draft.value !== '' && value === before && !draft.badInput) continue;
      let error = draft.badInput;
      if (!modelId) error = '편집할 모델을 먼저 선택하세요.';
      else if (draft.value === '') error = error || '숫자를 입력하세요. 자동 설정은 0입니다.';
      else if (!Number.isSafeInteger(value) || value < 0 || value > 2097152) error = '전체 문맥 한도는 0~2,097,152 사이의 정수여야 합니다.';
      rows.push({ id: 'adminContextWindowTokens', modelId, before: String(before), after: draft.value, error });
    }
    return rows;
  }

  function updateModelChanges() {
    const changes = [...contextWindowChanges(), ...generationForm.changes()];
    draftState.setModelChanges(changes);
    const modelId = contextModelId();
    for (const id of modelFields) {
      const error = changes.find(row => row.id === id && row.modelId === modelId)?.error || '';
      setTrackedFieldError(document.getElementById(id), error);
    }
  }

  function syncModelContextWindow(modelId = '') {
    if (modelId) {
      selectModel('adminEditModel', modelId);
      renderAdminModelCatalog();
    }
    generationForm.sync();
    const edited = contextModelId();
    setValue('adminContextWindowTokens', contextWindowDrafts.get(edited)?.value ?? savedContextWindow(edited));
    setValue('adminContextWindowTokensRange', document.getElementById('adminContextWindowTokens')?.value || 0);
    updateModelChanges();
  }

  function trackedFieldById(id) {
    const key = String(id || '');
    return settingFields.find((field) => field.id === key) || null;
  }

  function readTrackedFieldValue(field) {
    const element = document.getElementById(field.id);
    if (!element) return '';
    if (field.id === 'adminModelSelect' && state.adminConnectionDraft && !element.value) return savedUpstream().model || '';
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
      settingFields.filter(field => !modelFields.includes(field.id) && field.id !== 'adminEditModel')
        .map(field => [field.id, readTrackedFieldValue(field)])
    );
  }

  function captureTrackedBaseline() {
    draftState.captureBaseline(readTrackedFieldValues());
    for (const field of settingFields) setTrackedFieldError(document.getElementById(field.id), '');
  }

  function setTrackedFieldError(element, message) {
    const fieldId = String(element?.id || '');
    element?.setAttribute?.('aria-invalid', message ? 'true' : 'false');
    const row = element?.closest?.('[data-admin-setting-id]') || null;
    let error = row?.querySelector?.(`[data-admin-field-error-for="${fieldId}"]`) || null;
    if (!message) {
      error?.remove?.();
      element?.removeAttribute?.('aria-errormessage');
      return;
    }
    if (!error && row && typeof document.createElement === 'function') {
      error = document.createElement('span');
      error.className = 'admin-field-error';
      error.id = fieldId + 'Error';
      error.dataset.adminFieldErrorFor = fieldId;
      error.setAttribute('role', 'alert');
      const control = row.querySelector?.('.admin-setting-control') || row;
      control.appendChild(error);
    }
    if (error) element?.setAttribute?.('aria-errormessage', error.id);
    if (error && error.textContent !== message) error.textContent = message;
  }

  function validateTrackedField(target, order = ORDERED_FIELDS.find(pair => pair.min === target?.id || pair.max === target?.id)) {
    const validationField = trackedFieldById(target?.id);
    if (!validationField) return true;
    const element = document.getElementById(validationField.id);
    if (!element) return true;
    if (modelFields.includes(validationField.id)) {
      updateModelChanges();
      return !draftState.errorEntries().some(([id, , modelId]) => id === validationField.id && modelId === contextModelId());
    }
    let message = '';
    if (element.validity && element.validity.valid === false) {
      message = String(element.validationMessage || '올바른 값을 입력하세요.');
    }
    if (!message && target.id === 'adminBaseUrl' && element.value.trim() && !upstreamAddressKey(element.value)) {
      message = '사용자 정보, 쿼리, 프래그먼트가 없는 HTTP(S) 주소를 입력하세요.';
    }
    if (!message && order && draftState.isDirty(target.id)) {
      const min = document.getElementById(order.min)?.value;
      const max = document.getElementById(order.max)?.value;
      if (min && max && Number(min) > Number(max)) message = order.message;
    }
    draftState.setError(validationField.id, message);
    setTrackedFieldError(element, message);
    return !message;
  }

  function trackConfigField(target) {
    if (target?.id === 'adminEditModel') return false;
    if (target?.id === 'adminFileWriteChunkingEnabled') {
      const limit = document.getElementById('adminFileWriteChunkMaxChars');
      if (limit) limit.disabled = !target.checked;
    }
    // Range controls edit the number field in the same setting row. Track the
    // canonical field, including events originating from its paired slider.
    const trackedField = trackedFieldById(target?.id) || trackedFieldById(target?.closest?.('[data-admin-setting-id]')?.dataset?.adminSettingId);
    if (!trackedField) return false;
    if (modelFields.includes(trackedField.id)) {
      if (trackedField.id === 'adminContextWindowTokens') {
        const input = document.getElementById(trackedField.id);
        contextWindowDrafts.set(contextModelId(), contextWindowDraft(input));
      } else {
        generationForm.capture(trackedField.id);
      }
      updateModelChanges();
      renderDraftState();
      return true;
    }
    draftState.update(trackedField.id, readTrackedFieldValue(trackedField));
    if (trackedField.id === 'adminBaseUrl') {
      generationForm.sync();
      updateModelChanges();
    }
    const order = ORDERED_FIELDS.find(pair => pair.min === trackedField.id || pair.max === trackedField.id);
    const related = order ? [order.min, order.max] : [trackedField.id];
    for (const id of related) validateTrackedField(document.getElementById(id), order);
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

  function currentProfileId() {
    return String(state.configSnapshot?.saved?.upstream?.profileId || state.configSnapshot?.applied?.upstream?.profileId || 'default');
  }

  function syncConfigForm({ keepEditModel = false } = {}) {
    const cfg = currentConfig();
    if (!cfg.upstream) return;
    const editModel = keepEditModel ? contextModelId() : '';
    clearAdminConnectionDraft();
    contextWindowDrafts.clear();
    generationForm.clear();
    const apiPaths = adminApiPaths(cfg);

    selectModel('adminModelSelect', cfg.upstream.model);
    selectModel('adminEditModel', editModel || cfg.upstream.model);
    setValue('adminBaseUrl', cfg.upstream?.baseUrl || '');
    setChecked('adminFileWriteChunkingEnabled', cfg.upstream?.fileWriteChunkingEnabled === true);
    setValue('adminFileWriteChunkMaxChars', cfg.upstream?.fileWriteChunkMaxChars ?? 4000);
    const fileWriteLimit = document.getElementById('adminFileWriteChunkMaxChars');
    if (fileWriteLimit) fileWriteLimit.disabled = cfg.upstream?.fileWriteChunkingEnabled !== true;
    setValue('adminUpstreamModelCatalogPath', apiPaths.upstreamModelCatalogPath);
    setValue('adminUpstreamChatCompletionsPath', apiPaths.upstreamChatCompletionsPath);
    setValue('adminUpstreamResponsesPath', apiPaths.upstreamResponsesPath);
    setValue('adminAgenticApiMode', cfg.agentic?.apiMode || 'responses');
    setValue('adminUpstreamTimeoutMs', cfg.upstream?.timeoutMs || 900000);

    setValue('adminPersonalSystemPrompt', cfg.chat?.personalSystemPrompt ?? '');
    setChecked('adminRagEnabledDefault', cfg.rag?.enabledDefault ?? true);
    setChecked('adminRagMcpSearchEnabled', cfg.rag?.mcpSearchEnabled ?? false);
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
    setValue('adminAgenticExecutionApproval', cfg.agentic?.approvals?.executionMode === 'manual' ? 'manual' : 'always');
    setValue('adminAgenticApprovalTimeoutMs', cfg.agentic?.approvals?.timeoutMs || 300000);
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
    clearAdminConnectionDraft();
    state.adminAgenticMcpJsonDraft = '';
    state.adminMcpJsonDirty = false;
    setValue('adminAgenticMcpJson', adminAgenticMcpJson(currentConfig()?.agentic || {}));
    const baselineValues = draftState.resetToBaseline();
    contextWindowDrafts.clear();
    generationForm.clear();
    for (const baselineField of settingFields) {
      if (!Object.hasOwn(baselineValues, baselineField.id)) continue;
      writeTrackedFieldValue(baselineField, baselineValues[baselineField.id]);
      validateTrackedField(document.getElementById(baselineField.id));
    }
    const savedModel = savedUpstream().model;
    selectModel('adminModelSelect', savedModel);
    selectModel('adminEditModel', savedModel);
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
    cfg.chat = { ...cfg.chat, personalSystemPrompt: document.getElementById('adminPersonalSystemPrompt').value };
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
    cfg.apiPaths.upstreamModelCatalogPath = readAdminApiPath('adminUpstreamModelCatalogPath', 'upstreamModelCatalogPath');
    cfg.apiPaths.upstreamChatCompletionsPath = readAdminApiPath('adminUpstreamChatCompletionsPath', 'upstreamChatCompletionsPath');
    cfg.apiPaths.upstreamResponsesPath = readAdminApiPath('adminUpstreamResponsesPath', 'upstreamResponsesPath');
    cfg.upstream.profileId = String(cfg.upstream.profileId || 'default').trim() || 'default';
    cfg.upstream.model = document.getElementById('adminModelSelect').value.trim();
    if (cfg.upstream.model) {
      cfg.upstream.modelMeta = normalizeStoredModelMeta(generationModelRecord(cfg.upstream.model) || { id: cfg.upstream.model });
    }
    const modelError = draftState.errorEntries().find(([id]) => modelFields.includes(id));
    if (modelError) throw new Error(`${modelError[2]} · ${modelError[1]}`);
    generationForm.write(cfg);
    // Keep drafts for every model edited before saving, and preserve unrelated
    // per-model settings such as reasoning and tool compatibility overrides.
    const contexts = new Map(contextWindowDrafts);
    const edited = contextModelId();
    const contextInput = document.getElementById('adminContextWindowTokens');
    if (edited && contextInput) contexts.set(edited, contextWindowDraft(contextInput));
    for (const { modelId, after, error } of contextWindowChanges(contexts)) {
      if (error) throw new Error(`${modelId} · ${error}`);
      const tokens = Number(after);
      cfg.upstream.modelOverrides = cfg.upstream.modelOverrides || {};
      const override = { ...cfg.upstream.modelOverrides[modelId] };
      for (const key of contextWindowKeys) delete override[key];
      if (tokens > 0) override.contextWindow = tokens;
      if (Object.keys(override).length) cfg.upstream.modelOverrides = { ...cfg.upstream.modelOverrides, [modelId]: override };
      else delete cfg.upstream.modelOverrides[modelId];
    }

    cfg.upstream.timeoutMs = ensurePositiveInt(document.getElementById('adminUpstreamTimeoutMs').value, 'Upstream Timeout', 900000);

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
    cfg.wiki.embeddingModel = 'exp-models/dragonkue-KoEn-E5-Tiny-ONNX';
    cfg.wiki.embeddingDimensions = 384;
    cfg.wiki.embeddingDevice = 'cpu';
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
    if (document.getElementById('adminAgenticRagEnabled')) {
      cfg.agentic.apiMode = 'responses';
      cfg.agentic.rag.enabled = Boolean(document.getElementById('adminAgenticRagEnabled').checked);
      const executionApproval = document.getElementById('adminAgenticExecutionApproval');
      if (executionApproval) cfg.agentic.approvals.executionMode = executionApproval.value === 'manual' ? 'manual' : 'always';
      cfg.agentic.approvals.timeoutMs = ensurePositiveInt(document.getElementById('adminAgenticApprovalTimeoutMs').value, 'Approval timeout', 300000, 1000);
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
    const applied = state.configSnapshot?.applied || state.configSnapshot?.saved || {};
    return {
      baseUrl: String(applied.upstream?.baseUrl || '').trim(),
      profileId: String(applied.upstream?.profileId || 'default').trim() || 'default',
      apiPaths: { ...applied.apiPaths },
      strict: Boolean(options.strict)
    };
  }

  function getDraftConnectionRequest() {
    const baseUrl = document.getElementById('adminBaseUrl')?.value.trim();
    const address = upstreamAddressKey(baseUrl);
    const applied = state.configSnapshot?.applied || state.configSnapshot?.saved || {};
    if (!address || address === upstreamAddressKey(applied.upstream?.baseUrl)) return null;
    const apiPaths = { ...applied.apiPaths };
    for (const [id, key] of [
      ['adminUpstreamModelCatalogPath', 'upstreamModelCatalogPath'],
      ['adminUpstreamChatCompletionsPath', 'upstreamChatCompletionsPath'],
      ['adminUpstreamResponsesPath', 'upstreamResponsesPath']
    ]) apiPaths[key] = readAdminApiPath(id, key);
    return { address, baseUrl, apiPaths, pathsKey: JSON.stringify(apiPaths) };
  }

  function clearAdminConnectionDraft() {
    state.adminConnectionDraft = null;
    setValue('adminDraftUpstreamToken', '');
  }

  function adminConnectionSaveError() {
    const request = getDraftConnectionRequest();
    if (!request) return '';
    const draft = state.adminConnectionDraft;
    if (!draft || draft.address !== request.address || draft.pathsKey !== request.pathsKey || draft.loading) {
      return '모델 목록을 불러오는 중입니다.';
    }
    if (draft.error) return draft.error;
    if (!draft.models.some(row => row.id === draft.selectedModel)) return '새 서버에서 사용할 기본 모델을 선택하세요.';
    return '';
  }

  return {
    buildModelCatalogRequestFromForm,
    selectModel,
    getDraftConnectionRequest,
    clearAdminConnectionDraft,
    adminConnectionSaveError,
    resetModelGeneration: () => {
      const id = contextModelId();
      if (!id) return;
      generationForm.resetModel();
      contextWindowDrafts.set(id, { value: '0', badInput: '' });
      syncModelContextWindow();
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
    selectModelForField,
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
