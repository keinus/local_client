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

function deliveredBody(row) {
  if (row?.retrieval_text != null) return String(row.retrieval_text);
  const chunks = asArray(row?.matched_chunks).map((chunk) => String(chunk?.text || chunk?.chunk_text || '')).filter(Boolean);
  return chunks.length ? chunks.join('\n\n') : String(row?.body_markdown || row?.bodyMarkdown || row?.body_text || '');
}

function docText(row) {
  return [
    row?.path,
    row?.title,
    row?.summary,
    deliveredBody(row)
  ].map((value) => String(value || '')).join('\n').toLowerCase();
}

function dcgAtK(relevances, k) {
  return (Array.isArray(relevances) ? relevances : [])
    .slice(0, Math.max(0, Number(k || 0)))
    .reduce(
      (sum, relevance, index) => sum + ((2 ** Number(relevance || 0)) - 1) / Math.log2(index + 2),
      0
    );
}

function relevanceByPathFor(testCase: any = {}) {
  if (testCase.relevanceByPath && typeof testCase.relevanceByPath === 'object') {
    return Object.fromEntries(
      Object.entries(testCase.relevanceByPath).map(([pathValue, relevance]) => [String(pathValue), Number(relevance || 0)])
    );
  }
  return Object.fromEntries(asArray(testCase.expectedPaths).map((pathValue) => [String(pathValue), 2]));
}

function evaluateRankedHits(hits, testCase: any = {}, topK = 5) {
  const relevanceByPath = relevanceByPathFor(testCase);
  const paths = asArray(hits).map((hit) => String(hit?.path || ''));
  const relevances = paths.map((pathValue) => Number(relevanceByPath[pathValue] || 0));
  const ideal = Object.values(relevanceByPath).map(Number).sort((a, b) => b - a);
  const firstRelevant = relevances.findIndex((value) => value > 0);
  const directRank = relevances.findIndex((value) => value >= 2);
  const hardNegativeRanks = asArray(testCase.hardNegativePaths)
    .map((pathValue) => paths.indexOf(String(pathValue)));
  const pairWins = hardNegativeRanks
    .filter((rank) => directRank >= 0 && (rank < 0 || directRank < rank))
    .length;
  const ndcgDepth = Math.max(1, Math.min(5, Number(topK || 5)));
  const idealDcg = dcgAtK(ideal, ndcgDepth);
  return {
    mrrAt10: firstRelevant >= 0 && firstRelevant < 10 ? 1 / (firstRelevant + 1) : 0,
    ndcgAt5: idealDcg > 0 ? dcgAtK(relevances, ndcgDepth) / idealDcg : 1,
    hardNegativePairAccuracy: hardNegativeRanks.length ? pairWins / hardNegativeRanks.length : 1,
    hardNegativeOutrank: hardNegativeRanks.some((rank) => rank >= 0 && (directRank < 0 || rank < directRank)),
    hardNegativeAt5: hardNegativeRanks.some((rank) => rank >= 0 && rank < Math.min(5, Number(topK || 5)))
  };
}

async function evaluateRagSearchCase(dataRoot, testCase: any = {}, config = {}, options: any = {}) {
  const query = String(testCase.query || '').trim();
  if (!query) throw new Error('rag_eval_query_required');
  const topK = clampInt(testCase.topK || options.topK, 8, 1, 100);
  const evaluationDepth = Math.max(topK, 10);
  const startedAt = Date.now();
  const search = await searchWikiDocs(dataRoot, {
    query,
    limit: evaluationDepth,
    debug: true,
    ...(testCase.graph === true || options.graph === true ? { graph: true } : {}),
    includeRaw: testCase.includeRaw === true
  }, config);
  const elapsedMs = Date.now() - startedAt;
  const hits = Array.isArray(search?.hits) ? search.hits : search;
  const topHits = hits.slice(0, topK);
  const expectedPaths = asArray(testCase.expectedPaths).map(String);
  const hitPaths = topHits.map((row) => String(row?.path || ''));
  const foundExpectedPaths = expectedPaths.filter((expectedPath) => hitPaths.includes(expectedPath));
  const requiredIdentifiers = asArray(testCase.requiredIdentifiers).map((value) => String(value || '').toLowerCase()).filter(Boolean);
  const topText = topHits.map(docText).join('\n\n');
  const foundRequiredIdentifiers = requiredIdentifiers.filter((needle) => topText.includes(needle));
  const ranking = evaluateRankedHits(hits, testCase, topK);

  return {
    id: String(testCase.id || query).trim(),
    slice: String(testCase.slice || 'unspecified'),
    partition: String(testCase.partition || ''),
    query,
    topK,
    evaluationDepth,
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
    contextChars: topHits.reduce((sum, row) => sum + deliveredBody(row).length, 0),
    candidateCounts: search?.debug?.candidateCounts || {},
    timings: search?.debug?.timings || {},
    ...ranking
  };
}

function summarizeRows(rows) {
  const values = asArray(rows);
  const count = values.length;
  const average = (key) => count ? values.reduce((sum, row) => sum + Number(row[key] || 0), 0) / count : 0;
  return {
    count,
    hitAtKRate: count ? values.filter((row) => row.hitAtK).length / count : 0,
    expectedSourceRecall: average('expectedSourceRecall'),
    requiredIdentifierRecall: average('requiredIdentifierRecall'),
    mrrAt10: average('mrrAt10'),
    ndcgAt5: average('ndcgAt5'),
    hardNegativePairAccuracy: average('hardNegativePairAccuracy'),
    hardNegativeOutrankRate: count ? values.filter((row) => row.hardNegativeOutrank).length / count : 0,
    hardNegativeAt5Rate: count ? values.filter((row) => row.hardNegativeAt5).length / count : 0,
    averageLatencyMs: average('elapsedMs'),
    averageContextChars: average('contextChars'),
    failures: values.filter((row) => row.missingExpectedPaths.length || row.missingRequiredIdentifiers.length).length
  };
}

function evaluateRagQualityFloor(actual: any = {}, floor: any = {}) {
  const epsilon = 1e-12;
  const thresholds = {
    hitAtKRate: Number(floor.hitAtKRate || 0),
    ndcgAt5: Number(floor.ndcgAt5 || 0),
    hardNegativePairAccuracy: Number(floor.hardNegativePairAccuracy || 0),
    hardNegativeOutrankRate: Number(floor.hardNegativeOutrankRate ?? 1)
  };
  const checks = {
    hitAt5: Number(actual.hitAtKRate || 0) + epsilon >= thresholds.hitAtKRate,
    ndcgAt5: Number(actual.ndcgAt5 || 0) + epsilon >= thresholds.ndcgAt5,
    hardNegativePairAccuracy: Number(actual.hardNegativePairAccuracy || 0) + epsilon >= thresholds.hardNegativePairAccuracy,
    hardNegativeOutrankRate: Number(actual.hardNegativeOutrankRate || 0) <= thresholds.hardNegativeOutrankRate + epsilon
  };
  return { passed: Object.values(checks).every(Boolean), checks, thresholds };
}

function evaluateRagSliceFloor(actual: any = {}, floor: any = {}) {
  const epsilon = 1e-12;
  const thresholds = {
    hitAtKRate: Number(floor.hitAtKRate || 0),
    ndcgAt5: Number(floor.ndcgAt5 || 0)
  };
  const checks = {
    hitAt5: Number(actual.hitAtKRate || 0) + epsilon >= thresholds.hitAtKRate,
    ndcgAt5: Number(actual.ndcgAt5 || 0) + epsilon >= thresholds.ndcgAt5
  };
  return { passed: Object.values(checks).every(Boolean), checks, thresholds };
}

async function evaluateRagSearchCases(dataRoot, cases, config = {}, options: any = {}) {
  const rows = [];
  for (const testCase of asArray(cases)) {
    rows.push(await evaluateRagSearchCase(dataRoot, testCase, config, options));
  }
  const summary = summarizeRows(rows);
  const slices = {};
  for (const slice of [...new Set(rows.map((row) => String(row.slice || 'unspecified')))]) {
    slices[slice] = summarizeRows(rows.filter((row) => row.slice === slice));
  }
  return {
    generatedAt: new Date().toISOString(),
    count: rows.length,
    rows,
    summary,
    slices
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
    `- MRR@10: ${pct(summary.mrrAt10)}`,
    `- nDCG@5: ${pct(summary.ndcgAt5)}`,
    `- Hard-negative pair accuracy: ${pct(summary.hardNegativePairAccuracy)}`,
    `- Hard-negative outrank rate: ${pct(summary.hardNegativeOutrankRate)}`,
    `- Hard-negative@5 rate: ${pct(summary.hardNegativeAt5Rate)}`,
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
  evaluateRankedHits,
  evaluateRagQualityFloor,
  evaluateRagSliceFloor,
  evaluateRagSearchCase,
  evaluateRagSearchCases,
  renderRagEvalMarkdown,
  writeRagEvalReport
};
