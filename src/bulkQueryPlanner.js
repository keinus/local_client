const { buildSearchFingerprint, normalizeUnicodeText, unique } = require('./textNormalization');
const { resolveAgenticAnalysisRuntime } = require('./ragOptions');

const ARTICLE_QUERY_RE = /(조문|제\s*(?:\d+|n{1,4})\s*조|article\b|articles\b)/iu;
const HEADING_QUERY_RE = /(heading|header|목차|제목|heading)/iu;
const TABLE_QUERY_RE = /(표|table|tabular)/iu;
const JSON_QUERY_RE = /\bjson\b|json으로|json 형식/iu;
const LIST_QUERY_RE = /(목록|리스트|list|나열)/iu;
const ORDERED_QUERY_RE = /(전체|모든|전부|순서대로|차례대로|정리|목록|표|조문)/iu;

function detectOutputFormat(query, requested) {
  const preferred = String(requested || 'auto').trim();
  if (preferred && preferred !== 'auto') return preferred;
  const text = String(query || '');
  if (JSON_QUERY_RE.test(text)) return 'json';
  if (LIST_QUERY_RE.test(text) && !TABLE_QUERY_RE.test(text)) return 'markdown_list';
  return 'markdown_table';
}

function detectScanUnit(query, requested) {
  const preferred = String(requested || 'auto').trim();
  if (preferred && preferred !== 'auto') return preferred;
  const text = String(query || '');
  if (ARTICLE_QUERY_RE.test(text)) return 'article';
  if (HEADING_QUERY_RE.test(text)) return 'heading';
  return 'section';
}

function extractorKind(outputFormat, scanUnit) {
  if (scanUnit === 'article' && outputFormat === 'markdown_table') return 'article_table';
  if (outputFormat === 'markdown_list') return 'generic_list';
  if (outputFormat === 'json') return 'generic_json';
  return 'generic_table';
}

function isOrderedQuery(query, scanUnit) {
  if (scanUnit === 'article') return true;
  return ORDERED_QUERY_RE.test(String(query || ''));
}

function defaultThreshold(scanUnit, query) {
  if (scanUnit === 'article' && ORDERED_QUERY_RE.test(String(query || ''))) return 0;
  if (scanUnit === 'heading') return 0.34;
  return 0.4;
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
  const effectiveOutputFormat = detectOutputFormat(normalizedQuery, outputFormat);
  const effectiveScanUnit = detectScanUnit(normalizedQuery, scanUnit);
  const effectiveThreshold = Number.isFinite(Number(threshold))
    ? Math.max(0, Math.min(1, Number(threshold)))
    : defaultThreshold(effectiveScanUnit, normalizedQuery);
  const fingerprint = buildSearchFingerprint(normalizedQuery, { maxTokens: 32, dropStopwords: true });
  const ordered = isOrderedQuery(normalizedQuery, effectiveScanUnit);

  return {
    schema_version: Number(runtime.schemaVersion || 1),
    query: normalizedQuery,
    scope: String(scope || 'selected_sources'),
    output_format: effectiveOutputFormat,
    requested_scan_unit: String(scanUnit || 'auto'),
    scan_unit: effectiveScanUnit,
    strategy: ordered ? 'ordered_scan' : 'targeted_then_expand',
    extractor: {
      kind: extractorKind(effectiveOutputFormat, effectiveScanUnit)
    },
    read_all_units: ordered,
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
