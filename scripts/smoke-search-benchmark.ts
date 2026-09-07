/* eslint-disable no-console */
const assert = require('node:assert/strict');
const { summarize, aggregate, evaluateEvidence, gatesFor, normalizeEvidence, shuffled } = require('./search-benchmark-metrics');
const { validateDataRoot, evidenceRows, measure } = require('./benchmark-wiki-search-runtime');

async function main() {
  const testCase = {
    id: 'misra-en', query: 'MISRA C:2023 Rule 10.3', area: 'misra', language: 'en',
    expected: [{ path: 'sources/misra/rules-2023.md', content_patterns: ['\\bRULE-10-3\\b', 'narrower essential type'] }]
  };
  const good = { path: testCase.expected[0].path, content: 'RULE-10-3 narrower essential type' };
  assert.throws(() => validateDataRoot(''), /data_root_required/);
  assert.equal(summarize([]).p95_ms, null);
  for (const value of [NaN, Infinity, -1]) assert.throws(() => summarize([value]), /invalid_latency_sample/);
  assert.equal(summarize([1, 2, 3, 1001]).over_1000ms, 1);
  assert.equal(gatesFor([], 0).every_request_within_1000ms, false);
  assert.equal(evaluateEvidence(testCase, [{ ...good, content: '', title: good.content }]).hit_at_5, false);
  assert.equal(evaluateEvidence(testCase, [{ ...good, path: 'sources/misra/rules-2012.md' }]).hit_at_5, false);
  assert.equal(evaluateEvidence(testCase, [{ ...good, content: 'RULE-110-3 narrower essential type' }]).hit_at_5, false);
  assert.equal(evaluateEvidence(testCase, [{ ...good, content: 'RULE-10-3' }, { ...good, content: 'narrower essential type' }]).hit_at_5, false);
  assert.equal(evaluateEvidence(testCase, [{ ...good, chunks: ['RULE-10-3', 'narrower essential type'] }]).hit_at_5, false);
  assert.equal(evaluateEvidence(testCase, [{ path: 'wrong', content: '' }, good]).mrr_at_5, .5);
  assert.equal(evaluateEvidence(testCase, [{}, {}, {}, {}, {}, good]).hit_at_5, false);
  const multiple = { ...testCase, expected: [...testCase.expected, { path: 'other', content_patterns: ['another'] }] };
  assert.equal(evaluateEvidence(multiple, [good, good]).evidence_recall_at_5, .5);
  assert.equal(normalizeEvidence({ matched_child_id: '/standards/misra:sources/misra/rules-2023.md#4', text: good.content }).path, good.path);
  assert.equal(normalizeEvidence({ source_uri: 'wiki:wiki/concepts/rule.md', text: 'rule' }).path, 'wiki/concepts/rule.md');
  const stale = evidenceRows([{ path: good.path, text: 'RULE-10-3', matched_chunks: [{ text: good.content }] }]);
  assert.equal(evaluateEvidence(testCase, stale).hit_at_5, false, 'stale metadata cannot restore truncated content');
  const success = await measure(testCase, 'warm', 1, async () => ({ hits: [good] }));
  assert.equal(success.complete_useful_within_1s, true);
  const slow = { ...success, elapsed_ms: 1500, useful_within_1s: false, complete_useful_within_1s: false };
  assert.equal(gatesFor([slow], 1, 1000).every_request_within_1000ms, false);
  assert.equal(gatesFor([slow], 1, 2000).every_request_within_2000ms, true);
  assert.equal(aggregate([slow], 2000).service_level.complete_useful_rate, 1);
  assert.equal(aggregate([slow], 2000).complete_useful_within_1s, 0);
  for (const change of [{ partial: true }, { error: true }, { timed_out: true }, { evidence_recall_at_5: .5 }, { elapsed_ms: 2001 }]) {
    assert.equal(aggregate([{ ...slow, ...change }], 2000).service_level.complete_useful_rate, 0);
  }
  const partial = await measure(testCase, 'warm', 1, async () => ({ hits: [good], partial: true }));
  assert.equal(partial.useful_within_1s, true);
  assert.equal(partial.complete_useful_within_1s, false);
  assert.equal(gatesFor([partial], 1).partial_rate_at_most_10pct, false);
  const error = await measure(testCase, 'warm', 1, async () => ({ hits: [good], error: 'failed' }));
  assert.equal(error.hit_at_5, false);
  assert.equal(gatesFor([success, error], 2).no_errors_or_timeouts, false);
  assert.equal(gatesFor([success], 2).all_samples_recorded, false);
  let aborted = false;
  const timeout = await measure(testCase, 'warm', 1, async (_query, signal) => new Promise((resolve) => {
    signal.addEventListener('abort', () => { aborted = true; resolve({ hits: [] }); }, { once: true });
  }), 20);
  assert.equal(aborted, true);
  assert.equal(timeout.timed_out, true);
  assert.equal(timeout.complete_useful_within_1s, false);
  assert.deepEqual(shuffled([1, 2, 3, 4], 123), shuffled([1, 2, 3, 4], 123));
  console.log(JSON.stringify({ ok: true, checked: 'latency, gold evidence, editions, truncation, partial/errors, watchdog, sample coverage' }));
}

main().catch((err) => {
  console.error('SMOKE FAIL: ' + (err?.stack || err));
  process.exitCode = 1;
});
