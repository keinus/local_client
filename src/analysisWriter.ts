const { writeResult, readResult } = require('./analysisStore');
const { createWikiDoc, updateWikiDoc, listWikiDocs } = require('./wikiStore');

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

function slugify(text, fallback = 'analysis') {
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

function upsertWikiAnalysisDoc(dataRoot, input: any = {}) {
  const targetPath = String(input.path || '').trim();
  if (!targetPath) throw new Error('analysis_wiki_path_required');
  const payload = {
    title: String(input.title || ''),
    summary: compactPreview(input.bodyMarkdown || ''),
    tags: ['analysis'],
    body_markdown: String(input.bodyMarkdown || '')
  };
  const existing = findWikiDocByPath(dataRoot, targetPath);
  if (existing) {
    updateWikiDoc(dataRoot, existing.id, payload);
  } else {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'analysis',
      path: targetPath,
      ...payload
    });
  }
  return targetPath;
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
    wiki_docs: 0
  };

  if (mode === 'metadata' || mode === 'both') {
    written.metadata_entries = Array.isArray(result?.sources) ? result.sources.length : 0;
  }

  if (mode === 'derived_doc' || mode === 'both') {
    const updatedAt = String(result?.completed_at || new Date().toISOString());
    const globalBody = [
      '# Knowledge Analysis Global Summary',
      '',
      `- Job: ${String(jobId || '')}`,
      `- Completed: ${updatedAt}`,
      '',
      String(result?.summary?.global_summary || '')
    ].join('\n');
    const duplicateBody = [
      '# Knowledge Analysis Duplicate Report',
      '',
      `- Job: ${String(jobId || '')}`,
      `- Completed: ${updatedAt}`,
      '',
      buildDuplicateReportText(result)
    ].join('\n');
    upsertWikiAnalysisDoc(dataRoot, {
      path: `wiki/analysis/${slugify(jobId, 'global-summary')}-summary.md`,
      title: 'Knowledge Analysis Global Summary',
      bodyMarkdown: globalBody
    });
    upsertWikiAnalysisDoc(dataRoot, {
      path: `wiki/analysis/${slugify(jobId, 'duplicates')}-duplicates.md`,
      title: 'Knowledge Analysis Duplicate Report',
      bodyMarkdown: duplicateBody
    });
    written.wiki_docs = 2;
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
