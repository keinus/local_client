const assert = require('node:assert/strict');
const { reviewCompletion } = require('../src/agentic/runtime/completionReview');
const { completionReply } = require('./fixtures/completion-runtime');
const { digest } = require('../src/agentic/sourceEvidence');

async function main() {
  for (const contradictory of [false, true]) {
    const first = contradictory ? 'Observed required test failed with exit code 1.\n' : 'The requested fact is present and correct.\n';
    const source = first + 'A long supporting evidence page with ordinary background detail. '.repeat(2000);
    let pages = 0, checkpoints = 0;
    const result = await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'source', description: 'Explain the observed result.' }] },
      observations: [{ id: 'source', kind: 'source', sourceText: source }, { id: 'answer', kind: 'answer', text: 'The requested result is successful.' }] }, {
      runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture', contextWindowTokens: 8000 },
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        const refs = [];
        const visit = value => { if (!value || typeof value !== 'object') return; if (value.reviewEvidenceRef) refs.push(value); Object.values(value).forEach(visit); };
        visit(JSON.parse(body.messages[1].content));
        assert.equal(refs.length, 1);
        if (body.messages.at(-1).content.startsWith('REVIEW CHECKPOINT.')) {
          checkpoints++;
          if (checkpoints > 1) assert(body.messages.some(row => row.content?.includes(first.trim())), 'the earlier decisive finding must survive every checkpoint');
          return completionReply({ notes: first.trim(), citations: [{ id: refs[0].reviewEvidenceRef, start: 0, end: first.length, quote: first }] });
        }
        const ref = refs[0];
        let offset = 0;
        for (const row of body.messages) {
          if (row.role === 'tool') {
            const page = JSON.parse(row.content);
            if (page.id === ref.reviewEvidenceRef) offset = Math.max(offset, page.end || 0);
          }
          if (row.content?.startsWith('Read-only review checkpoint')) {
            const checkpoint = JSON.parse(row.content.slice(row.content.indexOf('{')));
            for (const reviewed of checkpoint.reviewedRanges) if (reviewed.id === ref.reviewEvidenceRef) {
              offset = Math.max(offset, ...reviewed.ranges.map(range => range.end));
            }
          }
        }
        if (offset < ref.chars) {
          pages++;
          return completionReply('', [{ id: `page-${pages}`, type: 'function', function: { name: 'read_review_evidence',
            arguments: JSON.stringify({ id: ref.reviewEvidenceRef, offset, limit: 4000 }) } }]);
        }
        assert(body.messages.some(row => row.content?.includes(first.trim())), 'the final decision must retain the early decisive finding');
        return completionReply({ requirements: [{ id: 'r', status: contradictory ? 'missing' : 'satisfied', reason: first.trim(), evidenceIds: ['source'] }], claims: [] });
      }
    });
    assert.equal(result.status, 'reviewed', JSON.stringify(result));
    assert.equal(result.requirements[0].status, contradictory ? 'missing' : 'satisfied');
    assert(checkpoints > 0 && pages > 8, 'the fixture must exercise multiple bounded input windows');
  }
  let requests = 0;
  const repaired = await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'answer' }] },
    observations: [{ id: 'answer', kind: 'answer', text: 'Answer.' }] }, {
    runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' },
    fetchImpl: async () => {
      if (++requests === 1) return new Response('temporary server failure', { status: 503 });
      if (requests === 2) return completionReply('invalid JSON');
      return completionReply({ requirements: [{ id: 'r', status: 'satisfied', reason: 'Answered.', evidenceIds: ['answer'] }], claims: [] });
    }
  });
  assert.equal(repaired.status, 'reviewed');
  assert.equal(requests, 3, 'retry transport and formatting separately without running task tools');
  const budgets = [];
  const truncated = await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'answer' }] },
    observations: [{ id: 'answer', kind: 'answer', text: 'Answer.' }] }, {
    runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture', contextWindowTokens: 32768 },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      budgets.push(body.max_tokens);
      if (body.max_tokens < 8192) return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'length' }] }),
        { headers: { 'Content-Type': 'application/json' } });
      return completionReply({ requirements: [{ id: 'r', status: 'satisfied', reason: 'Answered.', evidenceIds: ['answer'] }], claims: [] });
    }
  });
  assert.equal(truncated.status, 'reviewed', 'reasoning-only truncation needs output headroom, not the same exhausted budget');
  assert.deepEqual(budgets, [4096, 8192]);
  let boundedCalls = 0;
  const bounded = await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'answer' }] }, observations: [] }, {
    runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture', contextWindowTokens: 8000 },
    fetchImpl: async (_url, init) => {
      assert.equal(JSON.parse(init.body).max_tokens, 2000, 'repair must retain the context-based output cap');
      boundedCalls++;
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'length' }] }),
        { headers: { 'Content-Type': 'application/json' } });
    }
  });
  assert.equal(bounded.status, 'unavailable');
  assert.equal(boundedCalls, 2, 'exhausted output cannot cause unbounded repair');
  const source = 'The exact fact is retained. '.repeat(180);
  const input = { contract: { requirements: [{ id: 'r', kind: 'source' }] },
    observations: [{ id: 'source', kind: 'source', sourceText: { reviewEvidenceRef: 'snapshot', chars: source.length, preview: source.slice(0, 20) } }] };
  const checkpoint = { notes: 'The exact fact is retained.', citations: [{ id: 'snapshot', start: 0, end: 26, quote: source.slice(0, 26) }],
    reviewedRanges: [{ id: 'snapshot', hash: digest(source), ranges: [{ start: 0, end: source.length }] }] };
  const verdict = () => completionReply({ requirements: [{ id: 'r', status: 'satisfied', reason: 'The fact is retained.', evidenceIds: ['source'] }], claims: [] });
  const options = { runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' }, readEvidence: () => source,
    fetchImpl: async () => verdict() };
  assert.equal((await reviewCompletion(input, { ...options, reviewCheckpoint: checkpoint })).status, 'reviewed');
  for (const invalid of [
    { ...checkpoint, reviewedRanges: [{ ...checkpoint.reviewedRanges[0], hash: digest('a different version') }] },
    { ...checkpoint, citations: [{ ...checkpoint.citations[0], quote: 'invented evidence' }] }
  ]) {
    const result = await reviewCompletion(input, { ...options, reviewCheckpoint: invalid });
    assert.equal(result.status, 'unavailable', 'a stale or forged checkpoint cannot substitute for unread source');
    assert.equal(result.reason, 'review_evidence_not_read');
  }
  console.log('SMOKE PASS: long evidence checkpoints preserve early contradictions; bounded format and transport repair');
}
main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
