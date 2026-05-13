const fs = require('node:fs');
const path = require('node:path');
const { searchWikiDocs } = require('./wikiStore');

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function docText(row) {
  return [
    row?.path,
    row?.title,
    row?.summary,
    row?.body_markdown,
    row?.bodyMarkdown,
    row?.body_text
  ].map((value) => String(value || '')).join('\n').toLowerCase();
}

async function evaluateRagSearchCase(dataRoot, testCase: any = {}, config = {}, options: any = {}) {
  const query = String(testCase.query || '').trim();
  if (!query) throw new Error('rag_eval_query_required');
  const topK = clampInt(testCase.topK || options.topK, 8, 1, 100);
  const startedAt = Date.now();
  const search = await searchWikiDocs(dataRoot, {
    query,
    limit: topK,
    debug: true,
    includeRaw: testCase.includeRaw === true
  }, config);
  const elapsedMs = Date.now() - startedAt;
  const hits = Array.isArray(search?.hits) ? search.hits : search;
  const expectedPaths = asArray(testCase.expectedPaths).map(String);
  const hitPaths = hits.map((row) => String(row?.path || ''));
  const foundExpectedPaths = expectedPaths.filter((expectedPath) => hitPaths.includes(expectedPath));
  const requiredIdentifiers = asArray(testCase.requiredIdentifiers).map((value) => String(value || '').toLowerCase()).filter(Boolean);
  const topText = hits.map(docText).join('\n\n');
  const foundRequiredIdentifiers = requiredIdentifiers.filter((needle) => topText.includes(needle));

  return {
    id: String(testCase.id || query).trim(),
    query,
    topK,
    elapsedMs,
    expectedPaths,
    hitPaths,
    foundExpectedPaths,
    missingExpectedPaths: expectedPaths.filter((expectedPath) => !foundExpectedPaths.includes(expectedPath)),
    expectedSourceRecall: expectedPaths.length ? foundExpectedPaths.length / expectedPaths.length : 1,
    hitAtK: expectedPaths.length ? foundExpectedPaths.length > 0 : hits.length > 0,
    requiredIdentifiers,
    foundRequiredIdentifiers,
    missingRequiredIdentifiers: requiredIdentifiers.filter((needle) => !foundRequiredIdentifiers.includes(needle)),
    requiredIdentifierRecall: requiredIdentifiers.length ? foundRequiredIdentifiers.length / requiredIdentifiers.length : 1,
    contextChars: hits.reduce((sum, row) => sum + String(row?.body_markdown || row?.bodyMarkdown || row?.body_text || '').length, 0),
    candidateCounts: search?.debug?.candidateCounts || {},
    timings: search?.debug?.timings || {}
  };
}

async function evaluateRagSearchCases(dataRoot, cases, config = {}, options: any = {}) {
  const rows = [];
  for (const testCase of asArray(cases)) {
    rows.push(await evaluateRagSearchCase(dataRoot, testCase, config, options));
  }
  const count = rows.length;
  const average = (key) => count ? rows.reduce((sum, row) => sum + Number(row[key] || 0), 0) / count : 0;
  return {
    generatedAt: new Date().toISOString(),
    count,
    rows,
    summary: {
      hitAtKRate: count ? rows.filter((row) => row.hitAtK).length / count : 0,
      expectedSourceRecall: average('expectedSourceRecall'),
      requiredIdentifierRecall: average('requiredIdentifierRecall'),
      averageLatencyMs: average('elapsedMs'),
      averageContextChars: average('contextChars'),
      failures: rows.filter((row) => row.missingExpectedPaths.length || row.missingRequiredIdentifiers.length).length
    }
  };
}

function pct(value) {
  return `${Math.round(Number(value || 0) * 100)}%`;
}

function renderRagEvalMarkdown(report: any = {}) {
  const summary = report.summary || {};
  const lines = [
    '# RAG Evaluation Report',
    '',
    `Generated: ${String(report.generatedAt || '')}`,
    '',
    '## Summary',
    '',
    `- Cases: ${Number(report.count || 0)}`,
    `- Hit@K: ${pct(summary.hitAtKRate)}`,
    `- Expected source recall: ${pct(summary.expectedSourceRecall)}`,
    `- Required identifier recall: ${pct(summary.requiredIdentifierRecall)}`,
    `- Average latency: ${Math.round(Number(summary.averageLatencyMs || 0))} ms`,
    `- Average context chars: ${Math.round(Number(summary.averageContextChars || 0))}`,
    `- Failures: ${Number(summary.failures || 0)}`,
    '',
    '## Cases',
    '',
    '| id | Hit@K | Source recall | Identifier recall | Latency | Missing |',
    '| --- | --- | --- | --- | ---: | --- |'
  ];
  for (const row of asArray(report.rows)) {
    lines.push([
      `| ${String(row.id || '').replace(/\|/g, '\\|')}`,
      row.hitAtK ? 'yes' : 'no',
      pct(row.expectedSourceRecall),
      pct(row.requiredIdentifierRecall),
      `${Math.round(Number(row.elapsedMs || 0))} ms`,
      [...asArray(row.missingExpectedPaths), ...asArray(row.missingRequiredIdentifiers)]
        .map((value) => String(value || '').replace(/\|/g, '\\|'))
        .join(', ') || '-'
    ].join(' | ') + ' |');
  }
  return `${lines.join('\n')}\n`;
}

function writeRagEvalReport(report, outputDir) {
  const dir = String(outputDir || '').trim();
  if (!dir) throw new Error('rag_eval_output_dir_required');
  fs.mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, 'report.json');
  const markdownPath = path.join(dir, 'report.md');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(markdownPath, renderRagEvalMarkdown(report), 'utf8');
  return { jsonPath, markdownPath };
}

module.exports = {
  evaluateRagSearchCase,
  evaluateRagSearchCases,
  renderRagEvalMarkdown,
  writeRagEvalReport
};
