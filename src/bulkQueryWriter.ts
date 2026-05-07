const { readResult, writeResult } = require('./bulkQueryStore');
const { createWikiDoc, updateWikiDoc, listWikiDocs } = require('./wikiStore');

function compactPreview(text, maxChars = 420) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 3))}...`;
}

function titleFromQuery(query) {
  const text = String(query || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'KB Query Answer';
  return text.length <= 80 ? text : `${text.slice(0, 77)}...`;
}

function slugify(text, fallback = 'bulk-query') {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || fallback;
}

function findWikiDocByPath(dataRoot, targetPath) {
  return listWikiDocs(dataRoot, {
    layer: 'wiki',
    status: 'active',
    limit: 1000
  }).find((row) => String(row?.path || '') === String(targetPath || ''));
}

async function saveBulkQueryResult({ dataRoot, kbId = 'wiki', jobId, result }) {
  const row = result && typeof result === 'object' ? result : readResult(dataRoot, jobId);
  if (!row || typeof row !== 'object') {
    throw new Error(`bulk_query_result_not_found:${jobId}`);
  }

  const content = String(row?.formatted?.markdown || row?.answer_markdown || '').trim();
  if (!content) {
    throw new Error(`bulk_query_content_empty:${jobId}`);
  }

  const updatedAt = new Date().toISOString();
  const title = titleFromQuery(row.query);
  const targetPath = `wiki/queries/${slugify(row.query || jobId || row.job_id, 'query-answer')}.md`;
  const stats = row?.stats && typeof row.stats === 'object' ? row.stats : {};
  const bodyMarkdown = [
    `# ${title}`,
    '',
    `- Job: ${String(jobId || row.job_id || '')}`,
    `- Query: ${String(row.query || '')}`,
    `- Generated: ${updatedAt}`,
    `- Sources: ${Number(stats.source_count || 0)}`,
    `- Units read: ${Number(stats.read_units || 0)}`,
    `- Evidence: ${Number(stats.evidence_count || stats.accepted_rows || 0)}`,
    '',
    content
  ].join('\n');
  const existing = findWikiDocByPath(dataRoot, targetPath);
  if (existing) {
    updateWikiDoc(dataRoot, existing.id, {
      title,
      summary: compactPreview(row?.formatted?.summary || content),
      tags: ['query-answer', 'generated'],
      body_markdown: bodyMarkdown
    });
  } else {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'query',
      path: targetPath,
      title,
      summary: compactPreview(row?.formatted?.summary || content),
      tags: ['query-answer', 'generated'],
      body_markdown: bodyMarkdown
    });
  }

  return {
    wiki_docs: 1,
    source_uri: `wiki:${targetPath}`,
    path: targetPath,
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
    stored.saved_result_path = String(summary?.path || '');
    stored.saved_result_title = String(summary?.title || '');
    writeResult(dataRoot, jobId, stored);
  }
  return summary;
}

module.exports = {
  saveBulkQueryResult,
  saveStoredBulkQueryResult
};
