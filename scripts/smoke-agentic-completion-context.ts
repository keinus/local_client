const assert = require('node:assert/strict');
const { reviewCompletion } = require('../src/agentic/runtime/completionReview');
const { completionReply } = require('./fixtures/completion-runtime');
const { digest } = require('../src/agentic/sourceEvidence');

async function checkpointRecoveryRegressions() {
  const finding = 'The requested exception is missing from the result.';
  const source = finding + '\n' + 'Supporting evidence from the original document. '.repeat(400);
  for (const mode of ['truncated-once', 'truncated-always', 'invalid-always', 'output-capped']) {
    const budgets = [];
    const result = await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'source' }] },
      observations: [{ id: 'source', kind: 'source', sourceText: { reviewEvidenceRef: 'original', chars: source.length } }] }, {
      runtime: { baseUrl: 'http://fixture.invalid/v1', model: 'fixture', contextWindowTokens: 8000 },
      readEvidence: () => source,
      ...(mode === 'output-capped' ? { profile: { ...require('../src/openAiModelProfile').resolveOpenAiModelProfile('fixture'),
        generationCapabilities: { maxOutputTokens: 2000 } } } : {}),
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        assert(require('../src/agentic/runtime/contextBudget').estimateBudgetInputTokens(body) + body.max_tokens + 256 <= 8000,
          'checkpoint recovery must fit the actual context window');
        if (body.messages.at(-1).content.startsWith('REVIEW CHECKPOINT.')) {
          budgets.push(body.max_tokens);
          assert(body.messages.some(row => row.content?.includes(finding)), 'checkpoint retries must retain the early missing outcome');
          if (mode === 'invalid-always') return completionReply({ notes: finding, citations: [{ id: 'original', start: 0, end: 8, quote: 'invented' }] });
          if (mode === 'truncated-always' || budgets.length === 1) {
            return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '{"notes":"' }, finish_reason: 'length' }] }),
              { headers: { 'Content-Type': 'application/json' } });
          }
          const instruction = body.messages.find(row => row.content.includes('Runtime-verified citation: '));
          return completionReply({ notes: finding, citations: [JSON.parse(instruction.content.split('Runtime-verified citation: ')[1])] });
        }
        // The runtime must deliver every unread page before accepting this verdict.
        return completionReply({ requirements: [{ id: 'r', status: 'missing', reason: finding, evidenceIds: ['source'] }], claims: [] });
      }
    });
    if (mode === 'truncated-once') {
      assert.equal(result.status, 'reviewed', JSON.stringify(result));
      assert.equal(result.requirements[0].status, 'missing', 'recovery must not turn an early discrepancy into a PASS');
      assert.equal(result.evidenceCheckpoint.notes, finding);
      assert(budgets.length > 2, 'the recovered review must continue through later checkpoints');
      assert(budgets[1] > budgets[0], 'a truncated checkpoint needs more output headroom');
      assert.equal(budgets[2], budgets[0], 'extra output budget is local to the failed checkpoint');
    } else {
      assert.equal(result.status, 'unavailable');
      assert.equal(result.reason, 'review_checkpoint_unavailable');
      assert.equal(budgets.length, mode === 'output-capped' ? 1 : 2,
        'stop at the model output limit or after one unsuccessful checkpoint retry');
    }
  }
}

async function main() {
  for (const changed of [false, true]) for (const resumed of [false, true]) {
    const first = 'Exact shared document text. '.repeat(100);
    const texts = { original: first, artifact: changed ? first + 'Changed document version.' : first };
    const seen = new Set(resumed ? ['original'] : []);
    let reads = 0;
    const shared = await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'source' }] },
      observations: Object.entries(texts).map(([id, text]) => ({ id, kind: 'source', path: `${id}.md`,
        sourceText: { reviewEvidenceRef: id, chars: text.length } })) }, {
      runtime: { baseUrl: 'http://fixture.invalid/v1', model: 'fixture', contextWindowTokens: 8000 },
      readEvidence: id => texts[id],
      ...(resumed ? { reviewCheckpoint: { notes: 'Original text inspected.',
        citations: [{ id: 'original', start: 0, end: 25, quote: first.slice(0, 25) }],
        reviewedRanges: [{ id: 'original', hash: digest(first), ranges: [{ start: 0, end: first.length }] }] } } : {}),
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        for (const message of body.messages.filter(row => row.role === 'tool')) {
          const page = JSON.parse(message.content);
          assert(page.origins.some(origin => origin.observationId === page.id && origin.path === `${page.id}.md`
            && origin.field === 'sourceText'), 'exact pages retain adjacent provenance instead of opaque IDs alone');
        }
        if (body.messages.at(-1).content.startsWith('REVIEW CHECKPOINT.')) {
          const instruction = body.messages.find(row => row.content.includes('Runtime-verified citation: '));
          return completionReply({ notes: 'The supplied original text has been inspected; compare the unread version next.',
            citations: [JSON.parse(instruction.content.split('Runtime-verified citation: ')[1])] });
        }
        if (body.tool_choice === 'required') {
          const id = Object.keys(texts).find(key => !seen.has(key));
          assert(id, 'each snapshot should need at most one complete read');
          seen.add(id); reads++;
          return completionReply('', [{ id: `shared-${reads}`, type: 'function', function: { name: 'read_review_evidence',
            arguments: JSON.stringify({ id, offset: 0, limit: 8000 }) } }]);
        }
        return completionReply({ requirements: [{ id: 'r', status: 'satisfied', reason: 'Compared exact text.', evidenceIds: ['original', 'artifact'] }], claims: [] });
      }
    });
    assert.equal(shared.status, 'reviewed', JSON.stringify(shared));
    assert.equal(reads, (changed ? 2 : 1) - (resumed ? 1 : 0),
      'identical snapshot bodies share coverage, including after resume; a changed version requires its own read');
  }
  await checkpointRecoveryRegressions();
  let indexed = false;
  await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'source' }] },
    observations: Array.from({ length: 40 }, (_, index) => ({ id: `observed-${index}`, kind: 'source', sourceText: 'Observed source detail. '.repeat(60) })) }, {
    runtime: { baseUrl: 'http://fixture.invalid/v1', model: 'fixture', contextWindowTokens: 8000 },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body), payload = JSON.parse(body.messages[1].content);
      assert(payload.observations.reviewEvidenceRef, 'the fixture must page the whole observations collection');
      assert.deepEqual(payload.observationIndex.map(row => row.id), Array.from({ length: 40 }, (_, index) => `observed-${index}`));
      assert(payload.observationIndex.every(row => row.kind === 'source'));
      assert.equal(body.tool_choice, 'required', 'unread evidence requires a read before a final verdict');
      indexed = true;
      throw new Error('inspection_complete');
    }
  });
  assert(indexed, 'the compact identity index must fit alongside the actual request');
  for (const repeatInvalid of [false, true]) {
    let calls = 0;
    const corrected = await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'answer' }] },
      observations: [{ id: 'answer', kind: 'answer', text: 'Answer.' }] }, {
      runtime: { baseUrl: 'http://fixture.invalid/v1', model: 'fixture' },
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        if (calls++) assert(body.messages.at(-1).content.startsWith('EVIDENCE ID CORRECTION:'));
        return completionReply({ requirements: [{ id: 'r', status: 'satisfied', reason: 'Answered.',
          evidenceIds: [calls === 1 || repeatInvalid ? 'evidence-1' : 'answer'] }], claims: [] });
      }
    });
    assert.equal(corrected.status, repeatInvalid ? 'unavailable' : 'reviewed');
    assert.equal(calls, 2, 'bad page IDs are repaired once, not passed on as missing user work');
    if (repeatInvalid) assert.equal(corrected.reason, 'invalid_review_evidence_ids');
  }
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
          const instruction = body.messages.find(row => row.content.includes('Runtime-verified citation: '));
          assert(instruction, 'provide a validated quote before the first checkpoint attempt');
          const citation = JSON.parse(instruction.content.split('Runtime-verified citation: ')[1]);
          assert.equal(citation.quote, source.slice(citation.start, citation.end));
          return completionReply({ notes: first.trim(), citations: [citation] });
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
  for (const mode of ['advertised-off', 'off-still-truncated', 'unsupported', 'mandatory', 'other-loaded-model']) {
    const efforts = [];
    const fallback = await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'answer' }] },
      observations: [{ id: 'answer', kind: 'answer', text: 'Answer.' }] }, {
      runtime: { baseUrl: 'http://fixture.invalid/v1', model: 'fixture', contextWindowTokens: 32768,
        contextWindowProvider: 'lmstudio', loadedContextModel: mode === 'other-loaded-model' ? 'other' : 'fixture',
        loadedReasoningOptions: mode === 'unsupported' ? ['low'] : ['off', 'low'] },
      profile: { ...require('../src/openAiModelProfile').resolveOpenAiModelProfile('fixture'),
        generationCapabilities: { efforts: ['low'], thinkingMandatory: mode === 'mandatory', maxOutputTokens: 16384 } },
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body); efforts.push(body.reasoning_effort);
        if (body.reasoning_effort === 'none' && mode !== 'off-still-truncated') return completionReply({ requirements: [{ id: 'r', status: 'satisfied', reason: 'Answered.', evidenceIds: ['answer'] }], claims: [] });
        return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', reasoning_content: 'Repeated reasoning without a verdict.' }, finish_reason: 'length' }] }),
          { headers: { 'Content-Type': 'application/json' } });
      }
    });
    assert.equal(fallback.status, mode === 'advertised-off' ? 'reviewed' : 'unavailable');
    assert.deepEqual(efforts, ['advertised-off', 'off-still-truncated'].includes(mode) ? ['low', 'low', 'none'] : ['low', 'low']);
  }
  const planBudgets = [];
  const plan = await require('../src/agentic/runtime/completionReview').createCompletionContract({ actualUserRequest: 'Enrich all sections and preserve each exception.' }, {
    runtime: { baseUrl: 'http://fixture.invalid/v1', model: 'fixture', contextWindowTokens: 32768 },
    profile: { ...require('../src/openAiModelProfile').resolveOpenAiModelProfile('fixture'),
      generationCapabilities: { efforts: ['low'], maxOutputTokens: 16384 } },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body); planBudgets.push(body.max_tokens);
      if (body.max_tokens < 16384) return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'length' }] }),
        { headers: { 'Content-Type': 'application/json' } });
      return completionReply({ requirements: [{ id: 'r', kind: 'artifact', description: 'Enrich all sections.', sourceField: 'actualUserRequest' }],
        documentReview: { mode: 'enrich', sourcePaths: ['source.md'], baselinePaths: ['existing.md'], resultPaths: ['existing.md'] },
        tasks: [{ id: 'section', content: 'Inspect and enrich the next section.', requirementIds: ['r'], acceptanceCriteria: ['All source exceptions integrated.'] }] });
    }
  });
  assert.equal(plan.status, 'reviewed', 'a truncated long plan can use remaining context beyond the initial quarter-window reserve');
  assert.deepEqual(planBudgets, [8192, 16384]);
  let boundedCalls = 0;
  const bounded = await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'answer' }] }, observations: [] }, {
    runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture', contextWindowTokens: 8000 },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      assert(require('../src/agentic/runtime/contextBudget').estimateBudgetInputTokens(body) + body.max_tokens + 256 <= 8000,
        'larger output must still fit alongside the actual input and safety margin');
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
  for (const repeat of [false, true]) {
    let reads = 0;
    const reread = await reviewCompletion(input, { ...options, reviewCheckpoint: checkpoint, fetchImpl: async () => {
      if (!repeat && reads === 3) return verdict();
      const offset = repeat ? 0 : reads * 100;
      reads++;
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{
        id: `reread-${reads}`, type: 'function', function: { name: 'read_review_evidence',
          arguments: JSON.stringify({ id: 'snapshot', offset, limit: 100 }) }
      }] }, finish_reason: 'tool_calls' }] }), { headers: { 'Content-Type': 'application/json' } });
    } });
    assert.equal(reread.status, repeat ? 'unavailable' : 'reviewed',
      'newly reacquired pages after resume are progress; repeated identical pages remain bounded');
    if (repeat) { assert.equal(reread.reason, 'review_read_no_progress'); assert.equal(reads, 4); }
  }
  for (const invalid of [
    { ...checkpoint, reviewedRanges: [{ ...checkpoint.reviewedRanges[0], hash: digest('a different version') }] },
    { ...checkpoint, citations: [{ ...checkpoint.citations[0], quote: 'invented evidence' }] }
  ]) {
    const pages = [];
    const result = await reviewCompletion(input, { ...options, reviewCheckpoint: invalid, fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      assert(!body.messages.some(row => row.content.startsWith('Read-only review checkpoint')), 'a stale or forged checkpoint cannot substitute for unread source');
      const page = JSON.parse(body.messages.at(-1).content).reviewEvidencePage;
      if (page) pages.push(page);
      return verdict();
    } });
    assert.equal(result.status, 'reviewed');
    assert.equal(pages.map(page => page.text).join(''), source, 'invalid checkpoints require fresh delivery of every original character');
  }
  const repeatedText = 'Repeated comparison page. '.repeat(500);
  let repeatedReads = 0, repeatedCheckpoints = 0;
  const repeating = await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'source' }] },
    observations: [{ id: 'source', kind: 'source', sourceText: { reviewEvidenceRef: 'repeated', chars: repeatedText.length } }] }, {
    runtime: { baseUrl: 'http://fixture.invalid/v1', model: 'fixture', contextWindowTokens: 8000 },
    readEvidence: () => repeatedText,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body), instruction = body.messages.at(-1).content;
      if (instruction.startsWith('REVIEW CHECKPOINT.')) {
        repeatedCheckpoints++;
        return completionReply({ notes: 'Only the first page has been inspected; the remainder is still unread.',
          citations: [JSON.parse(instruction.split('Runtime-verified citation: ')[1])] });
      }
      if (++repeatedReads > 12) throw new Error('test_detected_unbounded_repeated_read_cycle');
      return completionReply('', [{ id: `repeat-${repeatedReads}`, type: 'function', function: { name: 'read_review_evidence',
        arguments: JSON.stringify({ id: 'repeated', offset: 0, limit: 8000 }) } }]);
    }
  });
  assert(repeatedCheckpoints > 0, 'the loop must cross a context checkpoint');
  assert.equal(repeating.reason, 'review_read_no_progress', 'compacting history must not reset credit for previously reread pages');
  assert.equal(repeatedReads, 4, 'one fresh read and three repeats are bounded across checkpoints');
  console.log('SMOKE PASS: long evidence checkpoints preserve early contradictions; bounded checkpoint truncation, format and transport repair');
}
main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
