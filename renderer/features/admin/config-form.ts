const { BYTES_PER_MB } = require('../../shared/attachments');
const { setValue, setChecked } = require('../../shared/dom');
const { deepClone } = require('../../shared/format');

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

  const min = Number.isFinite(Number(options.min)) ? Number(options.min) : Number(rangeEl.min || 1) || 1;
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

  function trackedFieldById(id) {
    const key = String(id || '');
    return settingFields.find((field) => field.id === key) || null;
  }

  function readTrackedFieldValue(field) {
    const element = document.getElementById(field.id);
    if (!element) return '';
    return element.type === 'checkbox' ? Boolean(element.checked) : String(element.value || '');
  }

  function writeTrackedFieldValue(field, value) {
    const element = document.getElementById(field.id);
    if (!element) return;
    if (element.type === 'checkbox') element.checked = Boolean(value);
    else element.value = String(value ?? '');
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
    if (!message && validationField.id === 'adminContextDocsMaxChars') {
      const docsValue = Number(element.value || 0);
      const totalValue = Number(document.getElementById('adminContextMaxCharsTotal')?.value || 0);
      if (Number.isFinite(docsValue) && Number.isFinite(totalValue) && docsValue > totalValue) {
        message = '근거 context는 전체 context보다 클 수 없습니다.';
      }
    }
    draftState.setError(validationField.id, message);
    setTrackedFieldError(element, message);
    return !message;
  }

  function trackConfigField(target) {
    const trackedField = trackedFieldById(target?.id);
    if (!trackedField) return false;
    draftState.update(trackedField.id, readTrackedFieldValue(trackedField));
    validateTrackedField(target);
    if (trackedField.id === 'adminContextMaxCharsTotal') {
      validateTrackedField(document.getElementById('adminContextDocsMaxChars'));
    }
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
    const apiPaths = adminApiPaths(cfg);

    setValue('adminBaseUrl', cfg.upstream?.baseUrl || '');
    setValue('adminProviderModelsPath', apiPaths.providerModelsPath);
    setValue('adminProviderChatCompletionsPath', apiPaths.providerChatCompletionsPath);
    setValue('adminProviderWikiDocsPath', apiPaths.providerWikiDocsPath);
    setValue('adminProviderWikiQueryPath', apiPaths.providerWikiQueryPath);
    setValue('adminUpstreamModelCatalogPath', apiPaths.upstreamModelCatalogPath);
    setValue('adminUpstreamChatCompletionsPath', apiPaths.upstreamChatCompletionsPath);
    setValue('adminUpstreamTimeoutMs', cfg.provider?.upstreamTimeoutMs || 900000);

    setChecked('adminRagEnabledDefault', cfg.rag?.enabledDefault ?? true);
    setChecked('adminRagMcpSearchEnabled', cfg.rag?.mcpSearchEnabled ?? true);
    setValue('adminDocTopKDefault', cfg.rag?.docTopKDefault || 20);
    setValue('adminContextMaxCharsTotal', cfg.rag?.contextMaxCharsTotal || 64000);
    setValue('adminContextDocsMaxChars', cfg.rag?.contextDocsMaxChars || 52000);
    setValue('adminUpstreamMaxBytes', cfg.rag?.upstreamMaxBytes || DEFAULT_UPSTREAM_MAX_BYTES);
    setChecked('adminReversePacking', cfg.rag?.reversePacking ?? true);
    setChecked('adminWikiSemanticSearchEnabled', cfg.wiki?.annEnabled !== false && cfg.wiki?.semanticSearchEnabled !== false);
    setValue('adminWikiAnnLimit', cfg.wiki?.annLimit || cfg.wiki?.semanticLimit || 60);
    setValue('adminWikiBm25Limit', cfg.wiki?.bm25Limit || 40);
    setValue('adminWikiNgramLimit', cfg.wiki?.ngramLimit || 40);
    setChecked('adminWikiGraphEnabled', cfg.wiki?.graphEnabled !== false);
    setValue('adminWikiGraphTotalLimit', cfg.wiki?.graphTotalLimit || 60);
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
    renderAdminOverview();
    captureTrackedBaseline();
    renderDraftState();
  }

  function resetConfigDraft() {
    const baselineValues = draftState.resetToBaseline();
    for (const baselineField of settingFields) {
      writeTrackedFieldValue(baselineField, baselineValues[baselineField.id]);
      validateTrackedField(document.getElementById(baselineField.id));
    }
    [
      ['adminDocTopKDefault', 'adminDocTopKDefaultRange'],
      ['adminContextMaxCharsTotal', 'adminContextMaxCharsTotalRange'],
      ['adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange'],
      ['adminUpstreamMaxBytes', 'adminUpstreamMaxBytesRange']
    ].forEach(([numberId, rangeId]) => syncAdminRangePair(numberId, rangeId));
    renderAdminUi();
    renderAdminModelCatalog();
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
    cfg.agentic.toolOutput = cfg.agentic.toolOutput || {};
    cfg.agentic.approvals = cfg.agentic.approvals || {};
    cfg.agentic.terminal = cfg.agentic.terminal || {};
    cfg.agentic.codeExecution = cfg.agentic.codeExecution || {};
    cfg.agentic.skills = cfg.agentic.skills || {};

    cfg.upstream.baseUrl = document.getElementById('adminBaseUrl').value.trim();
    cfg.apiPaths.providerModelsPath = readAdminApiPath('adminProviderModelsPath', 'providerModelsPath');
    cfg.apiPaths.providerChatCompletionsPath = readAdminApiPath('adminProviderChatCompletionsPath', 'providerChatCompletionsPath');
    cfg.apiPaths.providerWikiDocsPath = readAdminApiPath('adminProviderWikiDocsPath', 'providerWikiDocsPath');
    cfg.apiPaths.providerWikiQueryPath = readAdminApiPath('adminProviderWikiQueryPath', 'providerWikiQueryPath');
    cfg.apiPaths.upstreamModelCatalogPath = readAdminApiPath('adminUpstreamModelCatalogPath', 'upstreamModelCatalogPath');
    cfg.apiPaths.upstreamChatCompletionsPath = readAdminApiPath('adminUpstreamChatCompletionsPath', 'upstreamChatCompletionsPath');
    cfg.upstream.profileId = String(cfg.upstream.profileId || 'default').trim() || 'default';
    cfg.upstream.model = document.getElementById('adminModelSelect').value.trim();
    cfg.upstream.modelMeta = normalizeStoredModelMeta(findAdminModelRecord(cfg.upstream.model));

    cfg.provider.upstreamTimeoutMs = ensurePositiveInt(document.getElementById('adminUpstreamTimeoutMs').value, 'Upstream Timeout', 900000);

    cfg.rag.enabledDefault = Boolean(document.getElementById('adminRagEnabledDefault').checked);
    cfg.rag.mcpSearchEnabled = Boolean(document.getElementById('adminRagMcpSearchEnabled')?.checked);
    cfg.rag.docTopKDefault = ensurePositiveInt(document.getElementById('adminDocTopKDefault').value, '통합 근거 Top-K', 20);
    cfg.rag.contextMaxCharsTotal = ensurePositiveInt(document.getElementById('adminContextMaxCharsTotal').value, '총 컨텍스트 예산', 64000);
    cfg.rag.contextDocsMaxChars = ensurePositiveInt(document.getElementById('adminContextDocsMaxChars').value, '문서 컨텍스트 예산', 52000);
    if (cfg.rag.contextDocsMaxChars > cfg.rag.contextMaxCharsTotal) {
      cfg.rag.contextDocsMaxChars = cfg.rag.contextMaxCharsTotal;
    }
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
    cfg.wiki.ngramLimit = ensurePositiveInt(document.getElementById('adminWikiNgramLimit')?.value, 'n-gram candidate limit', 40);
    cfg.wiki.graphEnabled = Boolean(document.getElementById('adminWikiGraphEnabled')?.checked);
    cfg.wiki.graphTotalLimit = ensurePositiveInt(document.getElementById('adminWikiGraphTotalLimit')?.value, 'Graph candidate limit', 60);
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
          cfg.agentic.mcp = JSON.parse(String(mcpEditor.value || '{}'));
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
    captureTrackedBaseline,
    currentProfileId,
    readConfigForm,
    readTrackedFieldValues,
    resetConfigDraft,
    syncConfigForm,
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
