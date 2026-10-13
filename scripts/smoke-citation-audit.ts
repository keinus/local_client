/* eslint-disable no-console */
const { auditCitations } = require('../src/citationAudit');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const audit = auditCitations('Grounded answer [D1].', {
    ragTrace: {
      included_hits: [{ citation_id: 'D1' }],
      timings: {
        search_bm25_ms: 12,
        search_ann_ms: 34,
        search_ngram_ms: 45,
        search_graph_ms: 46,
        search_final_rrf_ms: 56,
        search_fetch_ms: 78
      }
    }
  });

  assert(audit.enabled === true, 'citation audit should be enabled when trace citations exist');
  assert(audit.ragSearchTimings?.bm25Ms === 12, 'citation audit should expose BM25 timing');
  assert(audit.ragSearchTimings?.annMs === 34, 'citation audit should expose ANN timing');
  assert(audit.ragSearchTimings?.ngramMs === 45, 'citation audit should expose n-gram timing');
  assert(audit.ragSearchTimings?.graphMs === 46, 'citation audit should expose graph timing');
  assert(audit.ragSearchTimings?.rrfMs === 56, 'citation audit should expose RRF timing');
  assert(audit.ragSearchTimings?.fetchMs === 78, 'citation audit should expose Lance fetch timing');
  assert(!Object.prototype.hasOwnProperty.call(audit.ragSearchTimings, 'hydrateMs'), 'citation audit should not expose hydration timing');
  assert(!Object.prototype.hasOwnProperty.call(audit.ragSearchTimings, 'rerankMs'), 'citation audit rerank timing remains');

  const fallback = auditCitations('Grounded answer [D1].', {
    ragTrace: {
      included_hits: [{ citation_id: 'D1' }],
      timings: {
        bm25_total_ms: 7,
        semantic_ms: 8,
        ranking_ms: 9,
        hydrate_ms: 10
      }
    }
  });

  assert(fallback.ragSearchTimings?.bm25Ms === 7, 'citation audit should normalize BM25 debug timing');
  assert(fallback.ragSearchTimings?.annMs === 8, 'citation audit should normalize legacy semantic input as ANN timing');
  assert(fallback.ragSearchTimings?.rrfMs === 9, 'citation audit should normalize legacy ranking input as RRF timing');
  assert(!Object.prototype.hasOwnProperty.call(fallback.ragSearchTimings, 'hydrateMs'), 'legacy hydration input should not appear in output');

  const uncited = Array.from({ length: 40 }, (_, index) =>
    `The operational service number ${index + 1} retains all processed records for exactly 30 calendar days.`);
  const longAudit = auditCitations(uncited.join('\n'), { citations: [{ citationId: 'D1' }] });
  assert(longAudit.missingCitationCount === 40, 'all uncited sentences must be counted');
  assert(longAudit.citedFactualSentenceCount === 0 && longAudit.citationCoverage === 0, 'uncited long answer must have zero citation coverage');
  assert(longAudit.uncitedFactualSentences.length === 20, 'displayed examples should remain bounded');
  const mixed = auditCitations(uncited.map((text, index) => index < 10 ? text.replace(/\.$/, ' [D1].') : text).join('\n'), {
    citations: [{ citationId: 'D1' }]
  });
  assert(mixed.missingCitationCount === 30 && mixed.citationCoverage === .25, 'partial citations must use full counts');
  console.log(JSON.stringify({ ok: true, ragSearchTimings: audit.ragSearchTimings }));
}

try { main(); } catch (error) { console.error(`SMOKE FAIL: ${error.message}`); process.exitCode = 1; }
