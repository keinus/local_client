function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function clampBool(value, fallback) {
  if (value === true || value === false) return value;
  return fallback;
}

function clampString(value, fallback) {
  const text = String(value == null ? '' : value).trim();
  return text || fallback;
}

function normalizeBaseUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function defaultRagSettings() {
  return {
    enabledDefault: true,
    contextMaxCharsTotal: 64000,
    contextDocsMaxChars: 52000,
    docTopKDefault: 20,
    finalContextChunkCount: 20,
    reversePacking: true,
    sourceDiversityCap: 2,
    contextCompactionEnabled: true,
    contextCompactionUseLlm: false,
    contextCompactionTargetChars: 1800,
    contextCompactionMaxDocs: 12,
    contextCompactionTimeoutMs: 20000,
    longContextSynthesisEnabled: true,
    longContextSynthesisMinDocs: 24,
    longContextSynthesisGroupSize: 10,
    longContextSynthesisGroupMaxTokens: 4096,
    longContextSynthesisFinalMaxTokens: 8192,
    agenticAnalysisEnabled: true,
    agenticAnalysisMode: 'manual_only',
    agenticAnalysisModel: '',
    agenticAnalysisMaxSteps: 6,
    agenticAnalysisMaxSources: 40,
    agenticAnalysisParallelReads: 4,
    agenticAnalysisMaxFollowups: 2,
    agenticAnalysisWritebackMode: 'both',
    agenticAnalysisEnableGlobalSummary: true,
    agenticAnalysisEnableDedup: true,
    agenticAnalysisEnableEntities: true,
    agenticAnalysisEnableTopics: true,
    agenticAnalysisSchemaVersion: 1
  };
}

const MAX_CONTEXT_BUDGET_CHARS = 1000000;

function normalizeRagSettings(raw: any = {}) {
  const defaults = defaultRagSettings();
  const merged = { ...defaults, ...((raw && typeof raw === 'object') ? raw : {}) };

  return {
    enabledDefault: clampBool(merged.enabledDefault, defaults.enabledDefault),
    contextMaxCharsTotal: clampInt(merged.contextMaxCharsTotal, defaults.contextMaxCharsTotal, 1000, MAX_CONTEXT_BUDGET_CHARS),
    contextDocsMaxChars: clampInt(merged.contextDocsMaxChars, defaults.contextDocsMaxChars, 1000, MAX_CONTEXT_BUDGET_CHARS),
    docTopKDefault: clampInt(merged.docTopKDefault, defaults.docTopKDefault, 1, 100),
    finalContextChunkCount: clampInt(merged.finalContextChunkCount, defaults.finalContextChunkCount, 1, 100),
    reversePacking: clampBool(merged.reversePacking, defaults.reversePacking),
    sourceDiversityCap: clampInt(merged.sourceDiversityCap, defaults.sourceDiversityCap, 1, 20),
    contextCompactionEnabled: clampBool(merged.contextCompactionEnabled, defaults.contextCompactionEnabled),
    contextCompactionUseLlm: clampBool(merged.contextCompactionUseLlm, defaults.contextCompactionUseLlm),
    contextCompactionTargetChars: clampInt(
      merged.contextCompactionTargetChars,
      defaults.contextCompactionTargetChars,
      600,
      8000
    ),
    contextCompactionMaxDocs: clampInt(merged.contextCompactionMaxDocs, defaults.contextCompactionMaxDocs, 1, 20),
    contextCompactionTimeoutMs: clampInt(
      merged.contextCompactionTimeoutMs,
      defaults.contextCompactionTimeoutMs,
      1000,
      120000
    ),
    longContextSynthesisEnabled: clampBool(
      merged.longContextSynthesisEnabled,
      defaults.longContextSynthesisEnabled
    ),
    longContextSynthesisMinDocs: clampInt(
      merged.longContextSynthesisMinDocs,
      defaults.longContextSynthesisMinDocs,
      2,
      100
    ),
    longContextSynthesisGroupSize: clampInt(
      merged.longContextSynthesisGroupSize,
      defaults.longContextSynthesisGroupSize,
      2,
      25
    ),
    longContextSynthesisGroupMaxTokens: clampInt(
      merged.longContextSynthesisGroupMaxTokens,
      defaults.longContextSynthesisGroupMaxTokens,
      256,
      32768
    ),
    longContextSynthesisFinalMaxTokens: clampInt(
      merged.longContextSynthesisFinalMaxTokens,
      defaults.longContextSynthesisFinalMaxTokens,
      256,
      65536
    ),
    agenticAnalysisEnabled: clampBool(merged.agenticAnalysisEnabled, defaults.agenticAnalysisEnabled),
    agenticAnalysisMode: clampString(merged.agenticAnalysisMode, defaults.agenticAnalysisMode),
    agenticAnalysisModel: clampString(merged.agenticAnalysisModel, defaults.agenticAnalysisModel),
    agenticAnalysisMaxSteps: clampInt(merged.agenticAnalysisMaxSteps, defaults.agenticAnalysisMaxSteps, 1, 50),
    agenticAnalysisMaxSources: clampInt(merged.agenticAnalysisMaxSources, defaults.agenticAnalysisMaxSources, 1, 500),
    agenticAnalysisParallelReads: clampInt(
      merged.agenticAnalysisParallelReads,
      defaults.agenticAnalysisParallelReads,
      1,
      20
    ),
    agenticAnalysisMaxFollowups: clampInt(
      merged.agenticAnalysisMaxFollowups,
      defaults.agenticAnalysisMaxFollowups,
      0,
      20
    ),
    agenticAnalysisWritebackMode: clampString(
      merged.agenticAnalysisWritebackMode,
      defaults.agenticAnalysisWritebackMode
    ),
    agenticAnalysisEnableGlobalSummary: clampBool(
      merged.agenticAnalysisEnableGlobalSummary,
      defaults.agenticAnalysisEnableGlobalSummary
    ),
    agenticAnalysisEnableDedup: clampBool(merged.agenticAnalysisEnableDedup, defaults.agenticAnalysisEnableDedup),
    agenticAnalysisEnableEntities: clampBool(
      merged.agenticAnalysisEnableEntities,
      defaults.agenticAnalysisEnableEntities
    ),
    agenticAnalysisEnableTopics: clampBool(merged.agenticAnalysisEnableTopics, defaults.agenticAnalysisEnableTopics),
    agenticAnalysisSchemaVersion: clampInt(
      merged.agenticAnalysisSchemaVersion,
      defaults.agenticAnalysisSchemaVersion,
      1,
      100
    )
  };
}

function resolveAgenticAnalysisRuntime(ragConfig: any = {}, upstreamConfig: any = {}) {
  const cfg = normalizeRagSettings(ragConfig);
  return {
    enabled: cfg.agenticAnalysisEnabled,
    mode: cfg.agenticAnalysisMode,
    model: String(cfg.agenticAnalysisModel || upstreamConfig.model || '').trim(),
    maxSteps: cfg.agenticAnalysisMaxSteps,
    maxSources: cfg.agenticAnalysisMaxSources,
    parallelReads: cfg.agenticAnalysisParallelReads,
    maxFollowups: cfg.agenticAnalysisMaxFollowups,
    writebackMode: cfg.agenticAnalysisWritebackMode,
    enableGlobalSummary: cfg.agenticAnalysisEnableGlobalSummary,
    enableDedup: cfg.agenticAnalysisEnableDedup,
    enableEntities: cfg.agenticAnalysisEnableEntities,
    enableTopics: cfg.agenticAnalysisEnableTopics,
    schemaVersion: cfg.agenticAnalysisSchemaVersion,
    baseUrl: normalizeBaseUrl(upstreamConfig.baseUrl),
    token: String(upstreamConfig.token || process.env.RAG_AGENTIC_ANALYSIS_TOKEN || '').trim(),
    timeoutMs: clampInt(upstreamConfig.timeoutMs, 60000, 1000, 300000)
  };
}

module.exports = {
  MAX_CONTEXT_BUDGET_CHARS,
  defaultRagSettings,
  normalizeRagSettings,
  resolveAgenticAnalysisRuntime
};
