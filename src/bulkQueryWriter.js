const { upsertDerivedAnalysisDocs } = require('./docAnalysisStore');
const { readResult, writeResult } = require('./bulkQueryStore');

function compactPreview(text, maxChars = 420) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 3))}...`;
}

function titleFromQuery(query) {
  const text = String(query || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'Bulk Query Result';
  return text.length <= 80 ? text : `${text.slice(0, 77)}...`;
}

async function saveBulkQueryResult({ dataRoot, kbId = 'default', jobId, result }) {
  const row = result && typeof result === 'object' ? result : readResult(dataRoot, jobId);
  if (!row || typeof row !== 'object') {
    throw new Error(`bulk_query_result_not_found:${jobId}`);
  }

  const content = String(row?.formatted?.markdown || row?.formatted?.json || '').trim();
  if (!content) {
    throw new Error(`bulk_query_content_empty:${jobId}`);
  }

  const updatedAt = new Date().toISOString();
  const sourceUri = `bulk://result/${jobId}`;
  const title = `Bulk Query · ${titleFromQuery(row.query)}`;
  upsertDerivedAnalysisDocs(dataRoot, kbId, [
    {
      source_uri: sourceUri,
      title,
      source_type: 'bulk_query',
      job_id: String(jobId || row.job_id || ''),
      kind: 'bulk_query_result',
      content,
      preview_text: compactPreview(content),
      updated_at: updatedAt
    }
  ]);

  return {
    derived_docs: 1,
    source_uri: sourceUri,
    title
  };
}

async function saveStoredBulkQueryResult({ dataRoot, kbId = 'default', jobId }) {
  const summary = await saveBulkQueryResult({
    dataRoot,
    kbId,
    jobId,
    result: readResult(dataRoot, jobId)
  });
  const stored = readResult(dataRoot, jobId);
  if (stored && typeof stored === 'object') {
    stored.saved_result_uri = String(summary?.source_uri || '');
    stored.saved_result_title = String(summary?.title || '');
    writeResult(dataRoot, jobId, stored);
  }
  return summary;
}

module.exports = {
  saveBulkQueryResult,
  saveStoredBulkQueryResult
};
