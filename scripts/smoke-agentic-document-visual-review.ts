const assert = require('node:assert/strict');
const { validateVisualInventory, validateVisualReview, reviewPdfVisualRelationships } = require('./lib/document-pdf-visual-review');

async function main() {
  const payload = { savedWiki: '위쪽 상자는 A를 가리키고, 아래쪽 상자는 B를 가리킨다.', sourceContext: { visualPageContext: [{ page: 2 }] } };
  const comparison = { wikiQuote: '위쪽 상자는 A를', observedRelation: 'The upper box points to C.', wikiRelation: 'The upper box points to A.', status: 'fail', reason: 'Wrong target' };
  const inconsistent = { status: 'pass', sourceChecks: [], comparisons: [comparison], omissions: [] };
  assert.throws(() => validateVisualReview(inconsistent, payload), /visual_review_inconsistent_response/);
  assert.throws(() => validateVisualReview({ ...inconsistent, status: 'fail', comparisons: [{ ...comparison, wikiQuote: '위쪽...A를' }] }, payload), /visual_review_unobserved_wiki_quote/);
  let calls = 0, rejected = 0;
  const result = await reviewPdfVisualRelationships(payload, { onVisualReviewRejected: () => rejected++ }, async (prompt, input, options, phase) => {
    if (phase === 'document_final_visual_inventory') {
      assert.equal(input.savedWiki, undefined, 'source inventory must not see the target Wiki');
      return { status: 'complete', reason: '', relationships: [] };
    }
    assert.equal(input.savedWiki, payload.savedWiki);
    assert.deepEqual(input.sourceContext, payload.sourceContext);
    calls++;
    if (calls === 1) return inconsistent;
    assert.deepEqual(input.previousInvalidVerdict, inconsistent);
    return { ...inconsistent, status: 'fail' };
  });
  assert.equal(calls, 2); assert.equal(rejected, 1); assert.equal(result.status, 'fail');
  assert.equal(result.issues[0].wikiQuote, comparison.wikiQuote);
  await assert.rejects(reviewPdfVisualRelationships(payload, {}, async (p, i, o, phase) => phase === 'document_final_visual_inventory'
    ? { status: 'complete', reason: '', relationships: [] } : inconsistent), /visual_review_inconsistent_response/);
  assert.equal(validateVisualReview({ status: 'pass', sourceChecks: [], comparisons: [], omissions: [] }, payload).status, 'pass');
  assert.equal(validateVisualReview({ ...inconsistent, status: 'needs_source_context', comparisons: [{ ...comparison, status: 'needs_source_context' }] }, payload).status, 'needs_source_context');
  assert.throws(() => validateVisualReview({ ...inconsistent, comparisons: [], omissions: [{ sourceRelation: 'A to C', reason: 'Absent' }] }, payload), /visual_review_inconsistent_response/);
  const relation = { id: 'r1', page: 2, relation: 'Upper box points to C', evidenceDescription: 'Upper arrow endpoint' };
  validateVisualInventory({ status: 'complete', reason: '', relationships: [relation] }, payload);
  assert.throws(() => validateVisualInventory({ status: 'complete', reason: '', relationships: [relation, relation] }, payload), /visual_review_invalid_inventory_identity/);
  assert.throws(() => validateVisualReview({ ...inconsistent, comparisons: [] }, { ...payload, sourceRelationships: [relation] }), /visual_review_unchecked_source_relationship/);
  const missing = await reviewPdfVisualRelationships(payload, {}, async (p, input, o, phase) => phase === 'document_final_visual_inventory'
    ? { status: 'complete', reason: '', relationships: [relation] }
    : { status: 'fail', sourceChecks: [{ id: 'r1', wikiQuote: '', status: 'fail', disposition: 'missing', reason: 'Relation omitted' }], comparisons: [], omissions: [] });
  assert.equal(missing.status, 'fail'); assert.equal(missing.issues[0].repair, relation.relation);
  validateVisualReview({ status: 'pass', sourceChecks: [{ id: 'r1', wikiQuote: '', status: 'pass', disposition: 'nonsemantic', reason: 'Only decorative frame' }], comparisons: [], omissions: [] }, { ...payload, sourceRelationships: [relation] });
  console.log(JSON.stringify({ ok: true, checks: 'independent image inventory, complete id coverage, aggregate consistency, exact quotes, same-evidence retry, unresolved rejection, plain-page and reread contracts' }));
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack}`); process.exitCode = 1; });
