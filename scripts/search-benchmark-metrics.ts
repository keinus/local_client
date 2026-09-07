const fs = require('node:fs');
const path = require('node:path');

function summarize(values) {
  if (values.some((value) => typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
    throw new Error('invalid_latency_sample');
  }
  const ordered = [...values].sort((a, b) => a - b);
  const percentile = (fraction) => ordered.length ? ordered[Math.ceil(ordered.length * fraction) - 1] : null;
  return {
    count: ordered.length,
    mean_ms: ordered.length ? ordered.reduce((a, b) => a + b, 0) / ordered.length : null,
    p50_ms: percentile(.5), p95_ms: percentile(.95), p99_ms: percentile(.99),
    max_ms: ordered.length ? ordered[ordered.length - 1] : null,
    over_1000ms: ordered.filter((value) => value > 1000).length,
    over_2000ms: ordered.filter((value) => value > 2000).length,
    p99_sample_warning: ordered.length < 100
  };
}

function loadCases(filename) {
  if (!filename) throw new Error('cases_file_required: provide queries with expected paths AND content_patterns');
  const raw = fs.readFileSync(filename, 'utf8');
  const document = JSON.parse(raw);
  if (!Array.isArray(document.cases) || !document.cases.length || document.cases.length > 200) throw new Error('invalid_case_count');
  const ids = new Set();
  for (const row of document.cases) {
    for (const field of ['id', 'query', 'language', 'area']) {
      if (typeof row[field] !== 'string' || !row[field].trim()) throw new Error(`case_missing_${field}`);
    }
    if (ids.has(row.id)) throw new Error('duplicate_case_id');
    ids.add(row.id);
    if (!Array.isArray(row.expected) || !row.expected.length) throw new Error('case_missing_expected_evidence');
    for (const expected of row.expected) {
      if (typeof expected.path !== 'string' || !expected.path || path.isAbsolute(expected.path)
        || expected.path.includes(':') || expected.path.replaceAll('\\', '/').split('/').includes('..')) throw new Error('invalid_expected_path');
      if (!Array.isArray(expected.content_patterns) || !expected.content_patterns.length) throw new Error('expected_content_patterns_required');
      for (const pattern of expected.content_patterns) {
        if (typeof pattern !== 'string' || !pattern || pattern.length > 300) throw new Error('invalid_content_pattern');
        new RegExp(pattern, 'i');
      }
    }
  }
  return { ...document, sha256: require('node:crypto').createHash('sha256').update(raw).digest('hex') };
}

function normalizeEvidence(hit) {
  let source = String(hit.path || '');
  const childId = String(hit.matched_child_id || '');
  if (!source && childId.includes(':sources/')) source = childId.slice(childId.indexOf(':sources/') + 1).replace(/#\d+$/, '');
  if (!source && hit.source_uri) {
    const uri = String(hit.source_uri);
    if (uri.startsWith('wiki/')) source = uri;
    else if (uri.startsWith('wiki://')) source = uri.slice(7);
    else if (uri.startsWith('wiki:')) source = uri.slice(5);
  }
  // Keep each matched chunk separate: words from separate chunks must not satisfy one gold unit.
  const text = String(hit.content ?? hit.text ?? hit.retrieval_text ?? hit.body ?? '');
  return { path: source.replaceAll('\\', '/'), content: text, title: String(hit.title || '') };
}

function evaluateEvidence(testCase, hits) {
  const covered = new Set();
  let rank = 0;
  hits.slice(0, 5).forEach((hit, offset) => {
    const contents = (hit.chunks || [String(hit.content || '')]).map((text) => text.replaceAll('`', '').replace(/\s+/g, ' ').trim());
    testCase.expected.forEach((expected, index) => {
      if (hit.path === expected.path && contents.some((content) => expected.content_patterns.every((pattern) => new RegExp(pattern, 'i').test(content)))) {
        covered.add(index);
        if (!rank) rank = offset + 1;
      }
    });
  });
  return {
    hit_at_1: rank === 1, hit_at_5: rank > 0, mrr_at_5: rank ? 1 / rank : 0,
    evidence_recall_at_5: covered.size / testCase.expected.length,
    missing_expected: testCase.expected.map((_row, i) => i).filter((i) => !covered.has(i))
  };
}

function aggregate(rows, latencyBudgetMs = 1000): any {
  const rate = (key) => rows.length ? rows.reduce((sum, row) => sum + Number(row[key] || 0), 0) / rows.length : null;
  const useful = (row) => !row.error && !row.timed_out && row.evidence_recall_at_5 === 1 && row.elapsed_ms <= latencyBudgetMs;
  return {
    latency: summarize(rows.map((row) => row.elapsed_ms)),
    service_level: { budget_ms: latencyBudgetMs, over_budget: rows.filter((row) => row.elapsed_ms > latencyBudgetMs).length,
      useful_rate: rows.length ? rows.filter(useful).length / rows.length : null,
      complete_useful_rate: rows.length ? rows.filter((row) => useful(row) && !row.partial).length / rows.length : null },
    ...Object.fromEntries(['hit_at_1', 'hit_at_5', 'mrr_at_5', 'evidence_recall_at_5', 'error', 'empty', 'partial', 'timed_out',
      'useful_within_1s', 'complete_useful_within_1s'].map((key) => [key, rate(key)]))
  };
}

function gatesFor(rows, expectedCount, latencyBudgetMs = 1000) {
  const summary = aggregate(rows, latencyBudgetMs);
  return {
    all_samples_recorded: rows.length === expectedCount && expectedCount > 0,
    ['every_request_within_' + latencyBudgetMs + 'ms']: rows.length > 0 && rows.every((row) => row.elapsed_ms <= latencyBudgetMs),
    no_errors_or_timeouts: rows.length > 0 && rows.every((row) => !row.error && !row.timed_out),
    hit_at_5_at_least_90pct: summary.hit_at_5 >= .90,
    evidence_recall_at_least_90pct: summary.evidence_recall_at_5 >= .90,
    mrr_at_5_at_least_75pct: summary.mrr_at_5 >= .75,
    partial_rate_at_most_10pct: summary.partial != null && summary.partial <= .10,
    ['complete_useful_within_' + latencyBudgetMs / 1000 + 's_at_least_90pct']: summary.service_level.complete_useful_rate >= .90
  };
}

function shuffled(rows, seed) {
  let state = seed >>> 0;
  const result = [...rows];
  for (let i = result.length - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

module.exports = { summarize, loadCases, normalizeEvidence, evaluateEvidence, aggregate, gatesFor, shuffled };
