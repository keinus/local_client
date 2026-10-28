const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { hash, atomic } = require('../../src/agentic/documentOrganizationStore');
const { reviewWikiContent, validateReview, repairWikiCandidate } = require('../../src/agentic/documentOrganization');
const { getWikiDoc } = require('../../src/wikiStore');

// Independent calls inspect the saved Wiki, not a candidate or prior verdict.
// Each fingerprint includes adjacent saved content so a later repair invalidates
// earlier continuity judgments. Transport checks never decide semantic truth.
async function auditTextEvaluation({ root, store, state, source, options, log, progress, verifyArtifacts }) {
  const file = path.join(root, 'final-audit.json'), version = 'saved-text-bidirectional-v2-source-context';
  let ledger = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  if (ledger && ledger.version !== version) {
    assert.equal(ledger.sourceHash, hash(source));
    atomic(path.join(root, `final-audit-previous-${hash(JSON.stringify(ledger)).slice(0, 16)}.json`), JSON.stringify(ledger, null, 2));
    ledger = null;
  }
  ledger ||= { version, sourceHash: hash(source), parts: {} };
  assert.equal(ledger.version, version); assert.equal(ledger.sourceHash, hash(source));
  const save = () => atomic(file, JSON.stringify(ledger, null, 2));
  const payloadFor = async (index, reread = false) => {
    const row = state.parts[index], fragment = store.fragment(state, row);
    const doc = state.documents.find(item => item.path === row.path);
    if (doc) {
      const saved = getWikiDoc(options.dataRoot, doc.path, options.wikiConfig);
      assert.equal(saved.body_markdown.slice(row.targetStart, row.targetEnd), fragment.markdown);
    }
    const sourceContext = await options.documentSourceContext?.({ state,
      units: [{ id: 'unit_0001', start: row.start, end: row.end, text: source.slice(row.start, row.end) }], reread });
    return { userRequest: state.request, specification: state.specification, ...(sourceContext ? { sourceContext } : {}),
      before: source.slice(Math.max(0, row.start - 600), row.start), after: source.slice(row.end, row.end + 600),
      previousTranslationTail: index ? store.fragment(state, state.parts[index - 1]).markdown.slice(-600) : '',
      followingTranslationHead: index + 1 < state.parts.length ? store.fragment(state, state.parts[index + 1]).markdown.slice(0, 600) : '',
      pairs: [{ first: 'unit_0001', last: 'unit_0001', sourceStart: row.start, sourceEnd: row.end,
        source: source.slice(row.start, row.end), translation: fragment.markdown,
        title: doc?.title || '', disposition: row.disposition, omissionReason: row.omissionReason }] };
  };
  const fingerprint = payload => hash(JSON.stringify([version, payload]));
  ledger.status = 'running'; save();
  const release = store.lock();
  try {
    store.audit(state);
    for (let round = 0; round < 6; round += 1) {
      let repaired = false;
      for (let index = 0; index < state.parts.length; index += 1) {
        verifyArtifacts();
        const row = state.parts[index];
        let payload = await payloadFor(index);
        const key = fingerprint(payload);
        if (ledger.parts[row.start]?.status === 'pass' && ledger.parts[row.start].fingerprint === key) continue;
        let review = await reviewWikiContent(options, payload);
        log('final-reviews.jsonl', { start: row.start, end: row.end, fingerprint: key, review });
        if (review.needsSourceContext && options.documentSourceContext) {
          progress({ phase: 'final_audit_rereading_source', start: row.start, end: row.end, reason: review.reason });
          verifyArtifacts();
          payload = await payloadFor(index, true);
          review = await reviewWikiContent(options, payload);
          log('final-reviews.jsonl', { start: row.start, end: row.end, fingerprint: key, reread: true, sourceContext: payload.sourceContext, review });
        }
        if (review.needsSourceContext) throw new Error(`final_audit_source_reread_required:${row.start}:${review.reason}`);
        if (validateReview(review, payload.pairs)) {
          ledger.parts[row.start] = { status: 'pass', end: row.end, fingerprint: key, review, at: new Date().toISOString() }; save();
          progress({ phase: 'saved_content_audited', start: row.start, end: row.end, totalChars: source.length });
          continue;
        }
        ledger.parts[row.start] = { status: 'needs_repair', end: row.end, fingerprint: key, review }; save();
        if (!row.path) throw new Error(`final_audit_layout_content_needs_regeneration:${row.start}`);
        const pair = payload.pairs[0], candidate = { parts: [{ first: pair.first, last: pair.last,
          title: pair.title, newDocument: false, disposition: 'content', markdown: pair.translation }] };
        const result = await repairWikiCandidate(options, { ...payload, feedback: review,
          sourceStart: row.start, requiredFirst: pair.first, requiredLast: pair.last,
          units: [{ id: pair.first, text: pair.source }] }, candidate);
        const part = result.candidate.parts[0];
        const corrected = { ...payload, pairs: [{ ...pair, translation: part.markdown, title: part.title }] };
        const repairedReview = await reviewWikiContent(options, corrected);
        log('final-repairs.jsonl', { start: row.start, edits: result.edits, review: repairedReview });
        if (repairedReview.needsSourceContext || !validateReview(repairedReview, corrected.pairs)) continue;
        store.reviseFragment(state, row.start, part.markdown, repairedReview.checks[0]);
        if (part.title !== pair.title) store.reviseTitle(state, row.path, part.title, { status: 'pass', review: repairedReview });
        repaired = true;
        // The next round independently reviews the actual newly saved content.
      }
      const currentPayloads = await Promise.all(state.parts.map((_row, index) => payloadFor(index)));
      const allCurrent = state.parts.every((row, index) => ledger.parts[row.start]?.status === 'pass'
        && ledger.parts[row.start].fingerprint === fingerprint(currentPayloads[index]));
      if (allCurrent) {
        verifyArtifacts(); store.audit(state);
        ledger.status = 'pass'; ledger.completedAt = new Date().toISOString(); save(); return ledger;
      }
      if (!repaired && round === 5) break;
    }
    throw new Error('final_saved_content_audit_needs_repair');
  } catch (error) {
    ledger.status = 'needs_repair'; ledger.error = error.message; save(); throw error;
  } finally { release(); }
}

module.exports = { auditTextEvaluation };
