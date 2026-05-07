const { buildSearchFingerprint, normalizeUnicodeText, unique } = require('./textNormalization');
const { resolveAgenticAnalysisRuntime } = require('./ragOptions');

const ARTICLE_QUERY_RE = /(조문|제\s*(?:\d+|n{1,4})\s*조|article\b|articles\b)/iu;
const HEADING_QUERY_RE = /(heading|header|목차|제목|heading)/iu;

function detectScanUnit(query, requested) {
  const preferred = String(requested || 'auto').trim();
  if (preferred && preferred !== 'auto') return preferred;
  const text = String(query || '');
  if (ARTICLE_QUERY_RE.test(text)) return 'article';
  if (HEADING_QUERY_RE.test(text)) return 'heading';
  return 'section';
}

async function buildBulkQueryPlan({
  query,
  outputFormat = 'auto',
  scanUnit = 'auto',
  scope = 'selected_sources',
  sourceUris = [],
  sourceRows = [],
  threshold,
  ragConfig,
  upstreamConfig
}) {
  const runtime = resolveAgenticAnalysisRuntime(ragConfig, upstreamConfig);
  const normalizedQuery = String(query || '').trim();
  void outputFormat;
  const effectiveScanUnit = detectScanUnit(normalizedQuery, scanUnit);
  const effectiveThreshold = Number.isFinite(Number(threshold))
    ? Math.max(0, Math.min(1, Number(threshold)))
    : 0;
  const fingerprint = buildSearchFingerprint(normalizedQuery, { maxTokens: 32, dropStopwords: true });

  return {
    schema_version: Number(runtime.schemaVersion || 1),
    intent: 'query_answer_doc',
    query: normalizedQuery,
    scope: String(scope || 'selected_sources'),
    output_format: 'markdown',
    requested_scan_unit: String(scanUnit || 'auto'),
    scan_unit: effectiveScanUnit,
    strategy: 'exhaustive_synthesis',
    extractor: {
      kind: 'evidence'
    },
    read_all_units: true,
    threshold: effectiveThreshold,
    source_uris: unique((Array.isArray(sourceUris) ? sourceUris : []).map((value) => String(value || '').trim()).filter(Boolean)),
    source_count: Array.isArray(sourceRows) ? sourceRows.length : 0,
    keywords: unique(fingerprint.tokens).slice(0, 12),
    query_normalized: normalizeUnicodeText(normalizedQuery, { lowercase: true, collapseWhitespace: true })
  };
}

module.exports = {
  buildBulkQueryPlan
};
