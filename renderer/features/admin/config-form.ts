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
  renderAdminOverview
}) {
  const {
    normalizeStoredModelMeta,
    findAdminModelRecord
  } = modelService;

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
    setChecked('adminWikiSemanticSearchEnabled', cfg.wiki?.semanticSearchEnabled !== false);
    setChecked('adminWikiIncludeNeedsRefreshInRag', cfg.wiki?.includeNeedsRefreshInRag === true);
    setValue('adminWikiSemanticScoreThreshold', cfg.wiki?.semanticScoreThreshold ?? 0.7);
    setValue('adminWikiEmbeddingTimeoutMs', cfg.wiki?.embeddingTimeoutMs || 60000);
    setValue('adminWikiRerankCandidateLimit', cfg.wiki?.rerankCandidateLimit || 24);
    setValue('adminWikiRerankBatchSize', cfg.wiki?.rerankBatchSize || 8);
    setValue('adminWikiRerankMaxLength', cfg.wiki?.rerankMaxLength || 512);
    setValue('adminWikiRerankTimeoutMs', cfg.wiki?.rerankTimeoutMs || 20000);
    setValue('adminWikiRerankScoreWeight', cfg.wiki?.rerankScoreWeight ?? 0.8);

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
    cfg.wiki.semanticSearchEnabled = true;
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
    cfg.wiki.rerankProvider = 'local_transformers';
    cfg.wiki.rerankModel = 'onnx-community/gte-multilingual-reranker-base';
    cfg.wiki.rerankCandidateLimit = ensurePositiveInt(document.getElementById('adminWikiRerankCandidateLimit').value, 'Rerank Candidates', 24);
    cfg.wiki.rerankBatchSize = ensurePositiveInt(document.getElementById('adminWikiRerankBatchSize').value, 'Rerank Batch', 8);
    cfg.wiki.rerankMaxLength = ensurePositiveInt(document.getElementById('adminWikiRerankMaxLength').value, 'Rerank Max Tokens', 512, 64);
    cfg.wiki.rerankTimeoutMs = ensurePositiveInt(document.getElementById('adminWikiRerankTimeoutMs').value, 'Rerank Timeout', 20000, 1000);
    cfg.wiki.rerankScoreWeight = Number(document.getElementById('adminWikiRerankScoreWeight').value || 0.8);
    cfg.wiki.rerankAllowRemoteModels = false;
    cfg.wiki.rerankDtype = 'q8';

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
    syncConfigForm,
    readConfigForm,
    buildModelCatalogRequestFromForm,
    currentProfileId
  };
}

module.exports = {
  createAdminConfigForm,
  previewMegabytesToBytes,
  previewPositiveInt,
  previewUnitNumber,
  syncAdminRangePair
};
