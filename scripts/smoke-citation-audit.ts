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
        search_semantic_ms: 34,
        search_rerank_ms: 56
      }
    }
  });

  assert(audit.enabled === true, 'citation audit should be enabled when trace citations exist');
  assert(audit.ragSearchTimings?.bm25Ms === 12, 'citation audit should expose BM25 timing');
  assert(audit.ragSearchTimings?.semanticMs === 34, 'citation audit should expose semantic search timing');
  assert(audit.ragSearchTimings?.rerankMs === 56, 'citation audit should expose rerank timing');

  const fallback = auditCitations('Grounded answer [D1].', {
    ragTrace: {
      included_hits: [{ citation_id: 'D1' }],
      timings: {
        bm25_total_ms: 7,
        semantic_ms: 8,
        rerank_ms: 9
      }
    }
  });

  assert(fallback.ragSearchTimings?.bm25Ms === 7, 'citation audit should normalize BM25 debug timing');
  assert(fallback.ragSearchTimings?.semanticMs === 8, 'citation audit should normalize semantic debug timing');
  assert(fallback.ragSearchTimings?.rerankMs === 9, 'citation audit should normalize rerank debug timing');

  console.log(JSON.stringify({ ok: true, ragSearchTimings: audit.ragSearchTimings }));
}

main();
