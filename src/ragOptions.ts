function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function clampBool(value, fallback) {
  if (value === true || value === false) return value;
  return fallback;
}

function defaultRagSettings() {
  return {
    enabledDefault: true,
    contextMaxCharsTotal: 64000,
    contextDocsMaxChars: 52000,
    upstreamMaxBytes: 100000,
    docTopKDefault: 25,
    finalContextChunkCount: 25,
    graphContextMaxTokens: 1200,
    mcpSearchEnabled: false,
    mcpSearchMaxServers: 4,
    mcpSearchMaxHits: 8,
    mcpSearchMaxLibrariesPerServer: 3,
    mcpSearchTimeoutMs: 900,
    mcpSearchMaxCharsPerHit: 6000,
    reversePacking: true,
    contextCompactionEnabled: false,
    contextCompactionTimeoutMs: 20000,
    longContextSynthesisEnabled: false,
    longContextSynthesisMinDocs: 24,
    longContextSynthesisGroupSize: 10,
    longContextSynthesisGroupMaxTokens: 4096,
    longContextSynthesisFinalMaxTokens: 8192
  };
}

const MAX_CONTEXT_BUDGET_CHARS = 1000000;
const MIN_UPSTREAM_MAX_BYTES = 32768;
const MAX_UPSTREAM_MAX_BYTES = 8 * 1024 * 1024;
const MAX_PAGINATED_RAG_DOCS = 1000;

function normalizeRagSettings(raw: any = {}) {
  const defaults = defaultRagSettings();
  const rawObj = (raw && typeof raw === 'object') ? raw : {};
  const merged = { ...defaults, ...rawObj };
  const contextMaxCharsTotal = clampInt(
    merged.contextMaxCharsTotal,
    defaults.contextMaxCharsTotal,
    1000,
    MAX_CONTEXT_BUDGET_CHARS
  );
  // The legacy total-character cap is no longer an editable model limit.
  // Token-based request fitting reserves output space independently.
  const contextDocsMaxChars = clampInt(merged.contextDocsMaxChars, defaults.contextDocsMaxChars, 1000, MAX_CONTEXT_BUDGET_CHARS);

  return {
    enabledDefault: clampBool(merged.enabledDefault, defaults.enabledDefault),
    contextMaxCharsTotal,
    contextDocsMaxChars,
    upstreamMaxBytes: clampInt(
      merged.upstreamMaxBytes,
      defaults.upstreamMaxBytes,
      MIN_UPSTREAM_MAX_BYTES,
      MAX_UPSTREAM_MAX_BYTES
    ),
    docTopKDefault: clampInt(merged.docTopKDefault, defaults.docTopKDefault, 1, 100),
    finalContextChunkCount: clampInt(merged.finalContextChunkCount, defaults.finalContextChunkCount, 1, 100),
    graphContextMaxTokens: clampInt(merged.graphContextMaxTokens, defaults.graphContextMaxTokens, 0, 32000),
    mcpSearchEnabled: clampBool(merged.mcpSearchEnabled, defaults.mcpSearchEnabled),
    mcpSearchMaxServers: clampInt(merged.mcpSearchMaxServers, defaults.mcpSearchMaxServers, 1, 10),
    mcpSearchMaxHits: clampInt(merged.mcpSearchMaxHits, defaults.mcpSearchMaxHits, 1, 30),
    mcpSearchMaxLibrariesPerServer: clampInt(
      merged.mcpSearchMaxLibrariesPerServer,
      defaults.mcpSearchMaxLibrariesPerServer,
      1,
      8
    ),
    mcpSearchTimeoutMs: clampInt(merged.mcpSearchTimeoutMs, defaults.mcpSearchTimeoutMs, 100, 900),
    mcpSearchMaxCharsPerHit: clampInt(
      merged.mcpSearchMaxCharsPerHit,
      defaults.mcpSearchMaxCharsPerHit,
      500,
      20000
    ),
    reversePacking: clampBool(merged.reversePacking, defaults.reversePacking),
    contextCompactionEnabled: clampBool(merged.contextCompactionEnabled, defaults.contextCompactionEnabled),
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
    )
  };
}

function resolveRagDocTopK(value, settings: any = {}) {
  const raw = Number(value);
  return clampInt(Number.isFinite(raw) && raw > 0 ? raw : settings.docTopKDefault || 25, 25, 1, 100);
}

module.exports = {
  resolveRagDocTopK,
  MAX_PAGINATED_RAG_DOCS,
  MAX_CONTEXT_BUDGET_CHARS,
  MIN_UPSTREAM_MAX_BYTES,
  MAX_UPSTREAM_MAX_BYTES,
  defaultRagSettings,
  normalizeRagSettings
};
