const { writeResult, readResult } = require('./analysisStore');
const { mergeDocAnalysisEntries, upsertDerivedAnalysisDocs } = require('./docAnalysisStore');

function compactPreview(text, maxChars = 420) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 3))}...`;
}

function buildDuplicateReportText(result) {
  const rows = Array.isArray(result?.duplicates) ? result.duplicates : [];
  if (!rows.length) return '중복 또는 매우 유사한 문서는 발견되지 않았습니다.';
  return rows
    .map(
      (row, index) =>
        `# Cluster ${index + 1}\nconfidence=${row.confidence}\nreason=${row.reason}\nmembers:\n${(row.members || [])
          .map((member) => `- ${member}`)
          .join('\n')}`
    )
    .join('\n\n');
}

async function writeAnalysisOutputs({
  dataRoot,
  kbId,
  jobId,
  result,
  writebackMode = 'both'
}) {
  const mode = String(writebackMode || 'both');
  if (!new Set(['metadata', 'derived_doc', 'both']).has(mode)) {
    throw new Error(`invalid_writeback_mode:${mode}`);
  }

  if (String(jobId || '').trim()) {
    writeResult(dataRoot, jobId, result);
  }
  const written = {
    metadata_entries: 0,
    derived_docs: 0
  };

  if (mode === 'metadata' || mode === 'both') {
    const metadataRows = (Array.isArray(result?.sources) ? result.sources : []).map((row) => ({
      source_uri: String(row?.source_uri || ''),
      analysis_job_id: String(jobId || ''),
      analysis_updated_at: String(result?.completed_at || new Date().toISOString()),
      analysis_summary: String(row?.analysis_summary || ''),
      analysis_tags: Array.isArray(row?.analysis_tags) ? row.analysis_tags : [],
      analysis_topics: Array.isArray(row?.analysis_topics) ? row.analysis_topics : [],
      analysis_entities: Array.isArray(row?.analysis_entities) ? row.analysis_entities : [],
      duplicate_cluster_id: String(row?.duplicate_cluster_id || ''),
      duplicate_cluster_size: Number(row?.duplicate_cluster_size || 0),
      confidence: Number(row?.confidence || 0)
    }));
    mergeDocAnalysisEntries(dataRoot, kbId, metadataRows);
    written.metadata_entries = metadataRows.length;
  }

  if (mode === 'derived_doc' || mode === 'both') {
    const updatedAt = String(result?.completed_at || new Date().toISOString());
    const rows = [
      {
        source_uri: `analysis://global-summary/${jobId}`,
        title: 'Knowledge Analysis Global Summary',
        source_type: 'analysis',
        job_id: String(jobId || ''),
        kind: 'global_summary',
        content: String(result?.summary?.global_summary || ''),
        preview_text: compactPreview(result?.summary?.global_summary || ''),
        updated_at: updatedAt
      },
      {
        source_uri: `analysis://duplicates/${jobId}`,
        title: 'Knowledge Analysis Duplicate Report',
        source_type: 'analysis',
        job_id: String(jobId || ''),
        kind: 'duplicate_report',
        content: buildDuplicateReportText(result),
        preview_text: compactPreview(buildDuplicateReportText(result)),
        updated_at: updatedAt
      }
    ];
    upsertDerivedAnalysisDocs(dataRoot, kbId, rows);
    written.derived_docs = rows.length;
  }

  return written;
}

async function applyStoredAnalysisWriteback({
  dataRoot,
  kbId,
  jobId,
  writebackMode = 'both'
}) {
  const result = readResult(dataRoot, jobId);
  if (!result || typeof result !== 'object') {
    throw new Error(`analysis_result_not_found:${jobId}`);
  }
  return writeAnalysisOutputs({
    dataRoot,
    kbId: String(kbId || result.kb_id || 'default'),
    jobId,
    result,
    writebackMode
  });
}

module.exports = {
  writeAnalysisOutputs,
  applyStoredAnalysisWriteback
};
