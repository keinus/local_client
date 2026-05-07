const { listWikiKbSources, normalizeSourceLayer } = require('./wikiKbSources');
const { buildBulkQueryPlan } = require('./bulkQueryPlanner');
const { buildBulkQueryOutline } = require('./bulkQueryOutline');
const { retrieveBulkUnits } = require('./bulkQueryRetriever');
const { readBulkUnit } = require('./bulkQueryReader');
const { synthesizeBulkQueryAnswer } = require('./bulkQuerySynthesizer');
const { writePlan, appendTrace, appendUnit, writeResult } = require('./bulkQueryStore');
const { saveBulkQueryResult } = require('./bulkQueryWriter');
const { createAppError } = require('./errors');

function jobCanceled(reason = 'job_canceled') {
  return createAppError('job_canceled', String(reason || 'job_canceled'));
}

function shouldStop(shouldCancel) {
  return typeof shouldCancel === 'function' ? Boolean(shouldCancel()) : false;
}

function compareSourceRows(left, right) {
  return (
    String(left?.title || '').localeCompare(String(right?.title || ''), 'ko') ||
    String(left?.source_uri || '').localeCompare(String(right?.source_uri || ''), 'ko')
  );
}

function resolveSourceRows(allRows, scope, sourceUris) {
  const rows = Array.isArray(allRows) ? allRows : [];
  const orderedUris = [...new Set((Array.isArray(sourceUris) ? sourceUris : []).map((value) => String(value || '').trim()).filter(Boolean))];
  if (String(scope || '') === 'selected_sources') {
    const byUri = new Map(rows.map((row) => [String(row?.source_uri || ''), row]));
    return orderedUris.map((uri) => byUri.get(uri)).filter(Boolean);
  }
  return [...rows].sort(compareSourceRows);
}

function makeTrace(jobId, phase, event, extra: any = {}) {
  return {
    job_id: String(jobId || ''),
    at: new Date().toISOString(),
    phase: String(phase || ''),
    event: String(event || ''),
    ...extra
  };
}

async function runBulkQueryResult({
  dataRoot,
  kbId = 'default',
  sourceLayer = 'raw',
  query = '',
  scope = 'selected_sources',
  sourceUris = [],
  outputFormat = 'markdown',
  scanUnit = 'auto',
  saveMode = 'derived_doc',
  threshold,
  ragConfig = {},
  upstreamConfig = {},
  jobId = '',
  onStatus = () => {},
  onTrace = () => {},
  shouldCancel = () => false
}: any) {
  const createdAt = new Date().toISOString();
  const normalizedKbId = String(kbId || 'wiki').trim() || 'wiki';
  const normalizedScope = String(scope || 'selected_sources').trim() || 'selected_sources';
  const normalizedSourceLayer = normalizeSourceLayer(sourceLayer, 'raw');

  if (shouldStop(shouldCancel)) throw jobCanceled();
  onStatus({
    status: 'running',
    phase: 'planning',
    progress: { current: 0, total: 0, unit: 'sources' },
    stats: { source_count: 0, unit_count: 0, read_units: 0, evidence_count: 0, accepted_rows: 0 }
  });

  const allSourceRows = listWikiKbSources(dataRoot, {
    layer: normalizedSourceLayer,
    limit: 2000
  }, { wiki: ragConfig?.wiki || {} });
  const sourceRows = resolveSourceRows(allSourceRows, normalizedScope, sourceUris);

  if (!sourceRows.length) {
    throw createAppError('bulk_query_sources_empty', `no_wiki_sources:${normalizedSourceLayer}`);
  }

  const plan = await buildBulkQueryPlan({
    query,
    outputFormat,
    scanUnit,
    scope: normalizedScope,
    sourceUris: sourceRows.map((row) => row.source_uri),
    sourceRows,
    threshold,
    ragConfig,
    upstreamConfig
  });
  const fullPlan = {
    ...plan,
    kb_id: normalizedKbId,
    source_layer: normalizedSourceLayer,
    job_id: String(jobId || ''),
    created_at: createdAt
  };
  if (jobId) writePlan(dataRoot, jobId, fullPlan);
  const planTrace = makeTrace(jobId, 'planning', 'plan_created', {
    source_count: sourceRows.length,
    intent: fullPlan.intent,
    scan_unit: fullPlan.scan_unit
  });
  if (jobId) appendTrace(dataRoot, jobId, planTrace);
  onTrace(planTrace);

  if (shouldStop(shouldCancel)) throw jobCanceled();
  onStatus({
    status: 'running',
    phase: 'building_outline',
    progress: { current: 0, total: sourceRows.length, unit: 'sources' },
    stats: { source_count: sourceRows.length, unit_count: 0, read_units: 0, evidence_count: 0, accepted_rows: 0 }
  });

  const outline = buildBulkQueryOutline({
    dataRoot,
    kbId: normalizedKbId,
    sourceRows,
    scanUnit: fullPlan.scan_unit
  });
  const outlineTrace = makeTrace(jobId, 'building_outline', 'outline_built', {
    source_count: outline.source_count,
    unit_count: outline.unit_count
  });
  if (jobId) appendTrace(dataRoot, jobId, outlineTrace);
  onTrace(outlineTrace);

  if (shouldStop(shouldCancel)) throw jobCanceled();
  onStatus({
    status: 'running',
    phase: 'retrieving',
    progress: { current: 0, total: outline.unit_count, unit: 'units' },
    stats: { source_count: sourceRows.length, unit_count: outline.unit_count, read_units: 0, evidence_count: 0, accepted_rows: 0 }
  });

  const candidateUnits = retrieveBulkUnits({
    plan: fullPlan,
    outline
  });
  const retrievalTrace = makeTrace(jobId, 'retrieving', 'candidates_selected', {
    candidate_count: candidateUnits.length,
    unit_count: outline.unit_count
  });
  if (jobId) appendTrace(dataRoot, jobId, retrievalTrace);
  onTrace(retrievalTrace);

  const evidenceRows = [];
  let acceptedUnits = 0;
  for (let index = 0; index < candidateUnits.length; index += 1) {
    if (shouldStop(shouldCancel)) throw jobCanceled();
    const unit = candidateUnits[index];
    onStatus({
      status: 'running',
      phase: 'reading',
      progress: { current: index + 1, total: candidateUnits.length, unit: 'units' },
      stats: {
        source_count: sourceRows.length,
        unit_count: candidateUnits.length,
        read_units: index,
        evidence_count: evidenceRows.length,
        accepted_rows: evidenceRows.length
      },
      meta: {
        current_source_uri: String(unit?.source_uri || ''),
        current_label: String(unit?.label || '')
      }
    });

    const extracted = await readBulkUnit({
      unit,
      plan: fullPlan,
      ragConfig,
      upstreamConfig
    });
    if (jobId) appendUnit(dataRoot, jobId, extracted);

    const readTrace = makeTrace(jobId, 'extracting', 'unit_read', {
      unit_id: extracted.unit_id,
      source_uri: extracted.source_uri,
      accepted: Boolean(extracted.accepted),
      evidence_count: Array.isArray(extracted.evidence_rows || extracted.structured_rows)
        ? (extracted.evidence_rows || extracted.structured_rows).length
        : 0
    });
    if (jobId) appendTrace(dataRoot, jobId, readTrace);
    onTrace(readTrace);

    if (extracted.accepted) {
      acceptedUnits += 1;
      for (const row of extracted.evidence_rows || extracted.structured_rows || []) {
        evidenceRows.push({
          unit_id: extracted.unit_id,
          source_uri: extracted.source_uri,
          source_title: candidateUnits[index]?.source_title || '',
          label: extracted.label,
          section_path: extracted.section_path,
          article_key: extracted.article_key,
          start_line: extracted.start_line,
          end_line: extracted.end_line,
          confidence: Number(row?.confidence || extracted.confidence || 0),
          row
        });
      }
    }
  }

  if (shouldStop(shouldCancel)) throw jobCanceled();
  onStatus({
    status: 'running',
    phase: 'synthesizing',
    progress: { current: evidenceRows.length, total: evidenceRows.length, unit: 'evidence' },
    stats: {
      source_count: sourceRows.length,
      unit_count: candidateUnits.length,
      read_units: candidateUnits.length,
      accepted_units: acceptedUnits,
      evidence_count: evidenceRows.length,
      accepted_rows: evidenceRows.length
    }
  });

  const formatted = await synthesizeBulkQueryAnswer({
    plan: fullPlan,
    evidenceRows,
    sourceRows,
    ragConfig,
    upstreamConfig
  });
  const completedAt = new Date().toISOString();

  let saveSummary = null;
  if (saveMode === 'derived_doc') {
    onStatus({
      status: 'running',
      phase: 'writing',
      progress: { current: 1, total: 1, unit: 'writeback' },
      stats: {
        source_count: sourceRows.length,
        unit_count: candidateUnits.length,
        read_units: candidateUnits.length,
        accepted_units: acceptedUnits,
        evidence_count: evidenceRows.length,
        accepted_rows: evidenceRows.length
      }
    });
  }

  const result = {
    schema_version: Number(fullPlan.schema_version || 1),
    intent: String(fullPlan.intent || 'query_answer_doc'),
    job_id: String(jobId || ''),
    kb_id: normalizedKbId,
    source_layer: normalizedSourceLayer,
    query: String(fullPlan.query || ''),
    output_format: 'markdown',
    scan_unit: String(fullPlan.scan_unit || ''),
    scope: normalizedScope,
    source_uris: sourceRows.map((row) => String(row.source_uri || '')),
    created_at: createdAt,
    completed_at: completedAt,
    plan: fullPlan,
    stats: {
      source_count: sourceRows.length,
      unit_count: candidateUnits.length,
      read_units: candidateUnits.length,
      accepted_units: acceptedUnits,
      evidence_count: evidenceRows.length,
      accepted_rows: evidenceRows.length,
      output_chars: String(formatted.markdown || '').length,
      coverage_sources: Number(formatted.coverage?.used || 0),
      continuation_count: Number(formatted.continuation_count || 0)
    },
    rows: evidenceRows,
    evidence_rows: evidenceRows,
    answer_markdown: String(formatted.markdown || ''),
    formatted,
    saved_result_uri: '',
    saved_result_title: ''
  };

  if (saveMode === 'derived_doc') {
    saveSummary = await saveBulkQueryResult({
      dataRoot,
      kbId: normalizedKbId,
      jobId: String(jobId || ''),
      result
    });
    result.saved_result_uri = String(saveSummary?.source_uri || '');
    result.saved_result_title = String(saveSummary?.title || '');
  }

  if (jobId) {
    writeResult(dataRoot, jobId, result);
    appendTrace(
      dataRoot,
      jobId,
      makeTrace(jobId, saveMode === 'derived_doc' ? 'writing' : 'formatting', 'result_written', {
        evidence_count: evidenceRows.length,
        accepted_rows: evidenceRows.length,
        continuation_count: Number(formatted.continuation_count || 0),
        saved_result_uri: result.saved_result_uri
      })
    );
  }

  onStatus({
    status: 'completed',
    phase: 'completed',
    progress: { current: candidateUnits.length, total: candidateUnits.length, unit: 'units' },
    stats: result.stats
  });

  return result;
}

module.exports = {
  runBulkQueryResult,
  jobCanceled
};
