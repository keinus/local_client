const assert = require('node:assert/strict');

function validatePdfVerdict(verdict, payload) {
  const contains = (text, quote) => String(text || '').replace(/\s+/g, ' ').includes(quote.replace(/\s+/g, ' '));
  assert(['pass', 'fail', 'needs_source_context'].includes(verdict?.status) && Array.isArray(verdict.issues), 'final_audit_invalid_response');
  assert.equal(verdict.status === 'pass', verdict.issues.length === 0, 'final_audit_inconsistent_response');
  const sources = [String(payload.before || '') + payload.source + String(payload.after || ''), payload.sourceContext?.sourcePublicationIdentity,
    ...(payload.sourceContext?.readingRegions || []).map(row => row.text),
    ...(payload.sourceContext?.visualPageContext || []).flatMap(page => page.regions.map(row => row.text))];
  for (const issue of verdict.issues) {
    assert(typeof issue.detail === 'string' && typeof issue.repair === 'string', 'final_audit_invalid_issue');
    assert(typeof issue.sourceQuote === 'string' && (!issue.sourceQuote || sources.some(text => contains(text, issue.sourceQuote))), 'final_audit_unobserved_source_quote');
    assert(typeof issue.wikiQuote === 'string' && (!issue.wikiQuote || contains(payload.savedWiki + payload.documentTitle, issue.wikiQuote)), 'final_audit_unobserved_wiki_quote');
  }
  return verdict;
}

module.exports = { validatePdfVerdict };
