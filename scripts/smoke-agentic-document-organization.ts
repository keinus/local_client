const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runDocumentOrganization, validateParts, resolveSourcePath, jsonRequest, adjudicateWikiReview, applyCandidateEdits } = require('../src/agentic/documentOrganization');
const { createOrganizationStore, sourceWindow, decodeSource, hash, markdownSeparator } = require('../src/agentic/documentOrganizationStore');
const { getWikiDoc, updateWikiDoc } = require('../src/wikiStore');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { resolveAgenticCommand } = require('../src/agentic/slashCommand');

const reply = (value, finish = 'stop') => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(value) }, finish_reason: finish }] }), { headers: { 'content-type': 'application/json' } });

async function main() {
  const tableHead = '| Name | Value |\n|---|---|\n| A | 42 |', tableTail = '| B | 99 |';
  assert.equal(tableHead + markdownSeparator(tableHead, tableTail) + tableTail,
    '| Name | Value |\n|---|---|\n| A | 42 |\n| B | 99 |', 'a continued table must retain both data rows inside the same Markdown table');
  assert.equal(markdownSeparator(tableHead + '\n', tableTail), '', 'preserve the model-provided line ending');
  assert.equal(markdownSeparator(tableHead + '\n\n', tableTail), '\n\n', 'never remove model-provided whitespace');
  assert.equal(markdownSeparator('```md\n' + tableHead, tableTail), '\n\n', 'table-like code is not a rendered table');
  assert.equal(markdownSeparator(tableHead, '| Other | Value |\n|---|---|\n| C | 7 |'), '\n\n', 'a new table header starts its own table');
  assert.equal(markdownSeparator(tableHead, '| C | 7 | extra |'), '\n\n', 'mismatched table columns must not be joined');
  const repairCandidate = { parts: [{ first: 'u1', last: 'u3', markdown: 'value 42\ncondition A\n', title: 'Title', newDocument: true }] };
  const repairEdit = { first: 'u1', last: 'u3', field: 'markdown', oldText: 'condition A', newText: 'condition A except B' };
  const repairedCandidate = applyCandidateEdits(repairCandidate, [repairEdit]);
  assert.equal(repairedCandidate.parts[0].markdown, 'value 42\ncondition A except B\n');
  assert.equal(repairCandidate.parts[0].markdown, 'value 42\ncondition A\n', 'patching must preserve the original candidate');
  assert.throws(() => applyCandidateEdits(repairCandidate, [{ ...repairEdit, oldText: 'invented text' }]), /document_patch_invalid/);
  assert.throws(() => applyCandidateEdits({ parts: [{ ...repairCandidate.parts[0], markdown: 'same same' }] }, [{ ...repairEdit, oldText: 'same' }]), /document_patch_invalid/);
  assert.throws(() => applyCandidateEdits(repairCandidate, [{ ...repairEdit, field: 'first' }]), /document_patch_invalid/);
  const rowSource = 'Heading\nA value\nA detail\nB value\nB detail\nTail\n';
  const protectedRows = [{ start: rowSource.indexOf('A value'), end: rowSource.indexOf('B value') },
    { start: rowSource.indexOf('B value'), end: rowSource.indexOf('Tail') }];
  assert.equal(sourceWindow(rowSource, 0, 18, 18, protectedRows).map(row => row.text).join(''), 'Heading\n');
  let rowCursor = 0;
  const recoveredRows = [];
  while (rowCursor < rowSource.length) {
    const window = sourceWindow(rowSource, rowCursor, 18, 18, protectedRows);
    assert(window.length && window.at(-1).end > rowCursor);
    recoveredRows.push(...window.map(row => row.text));
    rowCursor = window.at(-1).end;
  }
  assert.equal(recoveredRows.join(''), rowSource, 'row-aware batching must neither lose nor duplicate source');
  assert(sourceWindow(rowSource, protectedRows[0].start, 5, 5, protectedRows).length, 'an oversized row must still make bounded progress');
  const sentenceRow = 'This is a long first sentence.\ncontinued value\nTail\n';
  const sentenceRowEnd = sentenceRow.indexOf('Tail');
  assert.equal(sourceWindow(sentenceRow, 0, sentenceRowEnd + 1, sentenceRowEnd + 1,
    [{ start: 0, end: sentenceRowEnd }]).at(-1).end, sentenceRowEnd, 'a sentence inside a complete table row must not force a partial row');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'document-organization-'));
  const workspaceRoot = path.join(root, 'workspace'); fs.mkdirSync(workspaceRoot);
  const sourcePath = path.join(root, 'source outside workspace.txt');
  const original = '\uFEFFAC-1 Policy\r\nKeep value 42; exception X.\r\n___ § copied mark\r\n' + 'Detail 7 remains.\r\n'.repeat(400)
    + 'AC-2 Management\r\nKeep value 99; exception Y.\r\n' + 'Footnote 3 remains.\r\n'.repeat(200);
  fs.writeFileSync(sourcePath, original);
  const sourceHash = hash(fs.readFileSync(sourcePath));
  const options: any = { dataRoot: path.join(root, 'data'), threadId: 'organize', sessionId: 'organize',
    runtime: { baseUrl: 'http://fixture.invalid/v1', model: 'document-organization-fixture' },
    workspaceContext: { workspaceId: 'organize', workspaceRoot, policy: { readRoots: [workspaceRoot], writeMode: 'allow' } },
    wikiConfig: { semanticSearchEnabled: false, embeddingProvider: 'disabled', maxWikiPageChars: 40000 },
    request: `"${sourcePath}"를 AC-1 같은 최상위 통제 식별자별로 나누고 한국어로 번역해. 원문은 별도 보관해.` };
  let calls = 0, repairCalls = 0, rejectOnce = true, truncateOnce = true, malformedReviewOnce = true, malformedBoundaryOnce = true, rejectBoundaryOnce = true;
  const translatedBatches = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body); calls += 1;
    const prompt = body.messages[0].content;
    const input = JSON.parse(body.messages[1].content);
    if (input.adjudication) return reply({ checks: input.proposedFindings });
    assert(!body.tools?.length, 'translation model must have no mutation tools');
    if (prompt.startsWith('Select the parameters')) return reply({ action: input.existingJob ? 'resume' : 'new', sourcePath,
      title: 'NIST fixture', targetLanguage: 'Korean', splitInstruction: '최상위 통제 식별자별' });
    assert(input.userRequest === options.request, 'the unchanged user request must reach both models');
    if (prompt.startsWith('Review ONLY')) {
      if (malformedBoundaryOnce) { malformedBoundaryOnce = false; return reply({ checks: [] }); }
      const checks = input.parts.map(part => ({ first: part.first, last: part.last,
        status: rejectBoundaryOnce ? 'fail' : 'pass', issues: rejectBoundaryOnce ? ['Do not split a child heading.'] : [] }));
      rejectBoundaryOnce = false;
      return reply({ checks });
    }
    if (prompt.startsWith('Repair the existing candidate')) {
      repairCalls += 1;
      const part = input.candidate.parts.find(row => row.markdown.includes('값 유지 42;')) || input.candidate.parts.find(row => row.markdown);
      assert(part && ['coverage', 'fidelity', 'language', 'terminology'].includes(input.feedback.reviewDirection));
      const oldText = part.markdown.includes('값 유지 42;') ? '값 유지 42;' : part.markdown;
      return reply({ edits: [{ first: part.first, last: part.last, field: 'markdown', oldText, newText: oldText === '값 유지 42;' ? '값 42 유지;' : oldText }] });
    }
    if (input.currentDocument) assert(input.previousTranslationTail, 'both models need the saved translation tail to continue across batches');
    if (prompt.startsWith('Author complete Markdown Wiki')) {
      assert(input.units.length);
      translatedBatches.push(input.sourceStart);
      assert.equal(input.requiredFirst, input.units[0].id);
      assert.equal(input.requiredLast, input.units.at(-1).id);
      assert(input.units.every(unit => Object.keys(unit).sort().join(',') === 'id,text'));
      if (truncateOnce) { truncateOnce = false; return reply({}, 'length'); }
      const parts = [];
      for (const unit of input.units) {
        const translated = unit.text.replaceAll('Keep value', '값 유지').replaceAll('exception', '예외').replaceAll('Detail', '상세').replaceAll('remains.', '유지.').replaceAll('Footnote', '각주');
        const heading = unit.text.replace(/^\uFEFF/, '').match(/^(AC-\d+) /);
        const last = parts.at(-1);
        if (heading || !last || last.markdown.length + translated.length > input.pageLimit) parts.push({ first: unit.id, last: unit.id,
          newDocument: Boolean(heading) || !input.currentDocument && !last,
          title: heading?.[1] || '서문', section: heading?.[1] || '', markdown: translated });
        else { last.last = unit.id; last.markdown += translated; }
      }
      return reply({ parts });
    }
    if (prompt.startsWith('Independently compare')) {
      assert(!Object.hasOwn(input.specification, 'title'), 'a planner collection label must not be judged as saved Wiki content');
      assert(['coverage', 'fidelity', 'language'].includes(input.reviewDirection));
      assert(!Object.hasOwn(input, 'checks'), 'independent directions must not inherit each other\'s verdict');
      assert(!Object.hasOwn(input, 'feedback'), 'independent review must not inherit stale semantic verdicts about earlier candidates');
      assert.equal(input.after, original.slice(input.pairs.at(-1).sourceEnd, input.pairs.at(-1).sourceEnd + 600),
        'review must receive the unchanged next-source context separately from the assigned pair');
      for (const pair of input.pairs) {
        const start = pair.sourceStart;
        assert.equal(pair.source, original.slice(start, start + pair.source.length), 'review must receive the exact paired source, without reconstructing IDs');
        assert.equal(typeof pair.translation, 'string');
      }
      if (malformedReviewOnce) { malformedReviewOnce = false; return reply({ checks: [] }); }
      const checks = input.pairs.map(part => ({ first: part.first, last: part.last, status: rejectOnce ? 'fail' : 'pass', issues: rejectOnce ? ['Fixture: recheck exception X.'] : [] }));
      rejectOnce = false;
      return reply({ checks });
    }
    throw new Error('Unexpected model request');
  };
  const controller = new AbortController();
  await assert.rejects(runDocumentOrganization({ ...options, fetchImpl, signal: controller.signal,
    onProgress: row => { if (row.phase === 'saved') controller.abort(new Error('pause fixture')); } }), /pause fixture/);
  const store = createOrganizationStore(options);
  const paused = store.current();
  assert(paused.cursor > 0 && paused.cursor < original.length);
  assert.equal(paused.status, 'paused');
  assert.equal(translatedBatches.length, 3, 'malformed reviews reuse candidates; content errors patch them; only boundary failures regenerate');
  assert.equal(repairCalls, 1);
  assert.equal(getWikiDoc(options.dataRoot, paused.documents[0].path, options.wikiConfig).status, 'draft');
  const pausedMapping = JSON.parse(fs.readFileSync(path.join(store.directory(paused.id), 'mapping.json'), 'utf8'));
  assert.equal(pausedMapping.coveredChars, paused.cursor, 'partial mappings must be exported before a pause');
  assert.equal(pausedMapping.complete, false);
  const cursor = paused.cursor;
  const batchIndex = translatedBatches.length;
  const out = await runDocumentOrganization({ ...options, fetchImpl, request: options.request });
  assert.equal(out.status, 'complete');
  assert.equal(translatedBatches[batchIndex], cursor, 'resume must not retranslate committed ranges');
  assert.equal(hash(fs.readFileSync(sourcePath)), sourceHash, 'original file must remain byte identical');
  assert.equal(out.documents.length, 2, 'arbitrary semantic boundaries must span processing batches');
  const state = store.current();
  assert(state.parts.every(part => part.review.coverage?.status === 'pass' && part.review.fidelity?.status === 'pass'));
  const mapping = JSON.parse(fs.readFileSync(path.join(out.coverage.archivePath, 'mapping.json'), 'utf8'));
  assert(mapping.complete && mapping.coveredChars === original.length);
  assert.equal(fs.readFileSync(path.join(out.coverage.archivePath, 'source.original'), 'utf8'), original);
  assert.equal(mapping.parts.map(row => original.slice(row.start, row.end)).join(''), original, 'every source character must have one ordered mapping');
  for (const document of out.documents) {
    const wiki = getWikiDoc(options.dataRoot, document.path, options.wikiConfig);
    assert.equal(wiki.status, 'active');
    assert(!wiki.body_markdown.includes('<details') && !wiki.body_markdown.includes('source.original'), 'Wiki body contains only translation');
    for (const part of mapping.parts.filter(row => row.path === document.path)) assert.equal(hash(wiki.body_markdown.slice(part.targetStart, part.targetEnd)), part.translationHash);
  }
  const firstWiki = getWikiDoc(options.dataRoot, out.documents[0].path, options.wikiConfig);
  assert(firstWiki.body_markdown.includes('42') && firstWiki.body_markdown.includes('예외 X') && firstWiki.body_markdown.includes('§ copied mark'));
  const completedCalls = translatedBatches.length;
  await runDocumentOrganization({ ...options, fetchImpl });
  assert.equal(translatedBatches.length, completedCalls, 'completed job resume is idempotent');
  updateWikiDoc(options.dataRoot, firstWiki.id, { bodyMarkdown: 'Human edit' }, options.wikiConfig);
  await assert.rejects(runDocumentOrganization({ ...options, fetchImpl }), /document_wiki_conflict|document_wiki_save_mismatch/);
  assert.equal(getWikiDoc(options.dataRoot, firstWiki.id, options.wikiConfig).body_markdown, 'Human edit', 'resume must not overwrite user edits');
  const units = sourceWindow('first\nsecond\n', 0, 1000);
  const wrapped = 'A complete paragraph ends here.\r\n\r\nThe next clause continues\r\non another physical line.\r\n';
  const natural = sourceWindow(wrapped, 0, 68);
  assert.equal(natural.map(unit => unit.text).join(''), 'A complete paragraph ends here.\r\n\r\n');
  let naturalRecovered = '', naturalCursor = 0;
  while (naturalCursor < wrapped.length) {
    const window = sourceWindow(wrapped, naturalCursor, 68);
    naturalRecovered += window.map(unit => unit.text).join(''); naturalCursor = window.at(-1).end;
  }
  assert.equal(naturalRecovered, wrapped, 'Natural-boundary batching must preserve every source character');
  const longLine = 'x'.repeat(2500) + '\n';
  const smallUnits = sourceWindow(longLine, 0, 3000, 200);
  assert.equal(smallUnits.map(unit => unit.text).join(''), longLine, 'Small output pages must not shrink the source reading context');
  assert(smallUnits.every(unit => unit.text.length <= 200));
  assert.equal(validateParts({ parts: [{ first: units[0].id, last: units[1].id, newDocument: true,
    title: '서문', section: null, markdown: '첫째\n둘째\n' }] }, units, null, 1000)[0].section, '');
  assert.throws(() => validateParts({ parts: [{ first: units[1].id, last: units[1].id, newDocument: true, title: 'x', section: '', markdown: 'x' }] }, units, null, 1000), /gap_or_overlap/);
  assert.throws(() => resolveSourcePath(sourcePath, 'Read another file.', options), /not_explicit/);
  assert.throws(() => resolveSourcePath(sourcePath, `"${sourcePath}.backup"`, options), /not_explicit/);
  assert.throws(() => resolveSourcePath('invented.txt', '문서를 번역해', options), /not_explicit/);
  await jsonRequest('Return JSON.', {}, { runtime: options.runtime,
    modelProfile: require('../src/openAiModelProfile').resolveOpenAiModelProfile(options.runtime.model, { maxOutputTokens: 1024 }),
    fetchImpl: async (_url, init) => {
      assert.equal(JSON.parse(init.body).max_tokens, 1024, 'requests must respect the provider output capacity');
      return reply({ ok: true });
    } }, 'document_translation');
  const efforts = [];
  const hybridOptions: any = { runtime: { ...options.runtime, model: 'Qwen/Qwen3.8-27B',
    modelMeta: { reasoningEfforts: ['none', 'low'], thinkingMandatory: false } }, fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body); efforts.push(body.reasoning_effort);
    if (body.reasoning_effort === 'none') return new Response(JSON.stringify({ error: { message: 'reasoning_effort must be low, medium or xhigh' } }),
      { status: 400, headers: { 'content-type': 'application/json' } });
    return reply({ ok: true });
  } };
  await jsonRequest('Return JSON.', {}, hybridOptions, 'document_translation');
  await jsonRequest('Return JSON.', {}, hybridOptions, 'document_review');
  assert.deepEqual(efforts, ['none', 'low', 'low'], 'rejecting routes must recover and retain their supported effort for this job');
  await jsonRequest('Return JSON.', {}, { runtime: { ...options.runtime, model: 'Qwen/Qwen3.8-2.4T-A95B' },
    fetchImpl: async (_url, init) => { assert.equal(JSON.parse(init.body).reasoning_effort, 'low'); return reply({ ok: true }); } }, 'document_review');
  const alleged = { checks: [{ first: 'u1', last: 'u1', status: 'fail', issues: ['One person cannot have both roles.'] }] };
  const disputed = { reviewDirection: 'fidelity', pairs: [{ first: 'u1', last: 'u1', source: 'Kim: Role A.\nKim: Role B.', translation: 'Kim: 역할 A 및 역할 B.' }] };
  const overturn = { checks: [{ first: 'u1', last: 'u1', status: 'pass', issues: [] }], assessments: [{ first: 'u1', last: 'u1',
    reason: 'Both roles are actually present.', sourceQuotes: ['Kim: Role A.', 'Kim: Role B.'], wikiQuotes: ['역할 A 및 역할 B.'] }] };
  const adjudicated = await adjudicateWikiReview({ runtime: options.runtime, fetchImpl: async () => reply(overturn) }, disputed, alleged);
  assert.equal(adjudicated.checks[0].adjudication.proposed.status, 'fail', 'preserve the rejected allegation and its evidence');
  const futureFootnote = { ...disputed, after: '20 Definition assigned to the next batch.' };
  const withFutureEvidence = { ...overturn, assessments: [{ ...overturn.assessments[0],
    reason: 'The definition belongs to the next batch.', sourceQuotes: [futureFootnote.after] }] };
  const futureAdjudicated = await adjudicateWikiReview({ runtime: options.runtime, fetchImpl: async (_url, init) => {
    assert.equal(JSON.parse(JSON.parse(init.body).messages[1].content).after, futureFootnote.after);
    return reply(withFutureEvidence);
  } }, futureFootnote, alleged);
  assert.equal(futureAdjudicated.checks[0].status, 'pass', 'next-source evidence can refute an outside-scope omission allegation');
  await assert.rejects(adjudicateWikiReview({ runtime: options.runtime, fetchImpl: async () => reply({ ...overturn,
    assessments: [{ ...overturn.assessments[0], sourceQuotes: ['invented source evidence'] }] }) }, disputed, alleged), /document_review_invalid/);
  const adjudicationEfforts = [];
  const limitedAdjudicator: any = { runtime: { ...options.runtime, model: 'Qwen/Qwen3.8-27B',
    modelMeta: { reasoningEfforts: ['none', 'low'], thinkingMandatory: false } }, fetchImpl: async (_url, init) => {
    adjudicationEfforts.push(JSON.parse(init.body).reasoning_effort);
    return adjudicationEfforts.length === 1 ? reply({}, 'length') : reply({ ok: true });
  } };
  await jsonRequest('Return JSON.', {}, limitedAdjudicator, 'document_review_adjudication');
  await jsonRequest('Return JSON.', {}, limitedAdjudicator, 'document_review_adjudication');
  assert.deepEqual(adjudicationEfforts, ['low', 'none', 'none'], 'reasoning-only truncation must retry unchanged evidence without shrinking source');
  assert.throws(() => decodeSource(Buffer.from([0xc3, 0x28])), /encoding/);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('원문😀\r\n', 'utf16le')]);
  assert.equal(decodeSource(utf16).text, '\uFEFF원문😀\r\n');
  const locked = store.lock();
  assert.throws(() => store.lock(), /already_running/); locked();
  const writeBeforeRace = fs.writeFileSync;
  try {
    fs.writeFileSync = (file, value, config) => {
      if (String(file).endsWith('run.lock') && config?.flag === 'wx') throw Object.assign(new Error('another writer won'), { code: 'EEXIST' });
      return writeBeforeRace(file, value, config);
    };
    assert.throws(() => store.lock(), /document_organization_already_running/, 'exclusive-create races must have the same recoverable lock result');
  } finally { fs.writeFileSync = writeBeforeRace; }
  // Entry-point check: /문서정리 must bypass the ordinary editing loop and
  // present clarification instead of pretending an unspecified task is done.
  const agent = new PrivateAgentRuntime({ ...options, threadId: 'clarify', sessionId: 'clarify', toolsets: ['conversation'],
    messages: [{ role: 'user', content: '문서 나눠줘' }], agenticCommand: resolveAgenticCommand('/문서정리 문서 나눠줘'),
    fetchImpl: async (_url, init) => { assert(JSON.parse(init.body).messages[0].content.startsWith('Select the parameters')); return reply({ action: 'clarify', question: '원문 경로와 분할 기준을 알려주세요.' }); } });
  const clarification = await agent.runConversation();
  assert.equal(clarification.finishReason, 'clarification_required');
  assert.equal(clarification.completionEvidence.taskStatus, 'pending');
  assert(clarification.events.some(event => event.type === 'text_delta' && event.text.includes('원문 경로')));
  // Exercise the real command entry to completion, including page overflow and
  // source coverage across pages smaller than the normal processing window.
  const commandOptions = { ...options, threadId: 'command-complete', sessionId: 'command-complete',
    wikiConfig: { wiki: { ...options.wikiConfig, maxWikiPageChars: 800 } } };
  const completeAgent = new PrivateAgentRuntime({ ...commandOptions, toolsets: ['conversation'],
    messages: [{ role: 'user', content: options.request }], agenticCommand: resolveAgenticCommand(`/문서정리 ${options.request}`), fetchImpl });
  const completed = await completeAgent.runConversation();
  assert.equal(completed.completionEvidence.status, 'document_organized');
  const commandResult = completed.completionEvidence.documentOrganization;
  assert(commandResult.documents.length > 2, 'oversized semantic sections continue on ordered Wiki pages');
  for (const doc of commandResult.documents) assert(getWikiDoc(options.dataRoot, doc.path, commandOptions.wikiConfig).body_markdown.length <= 800);
  assert.equal(commandResult.coverage.coveredChars, original.length);
  assert(completed.events.some(event => event.type === 'text_delta' && event.text.includes('문서정리를 완료')));
  assert.equal(completed.events.filter(event => event.type === 'step_start').length, completed.events.filter(event => event.type === 'step_finish').length);
  // Repeated semantic failures preserve the source and never publish the
  // unapproved candidate or claim complete source coverage.
  const rejectedOptions = { ...options, threadId: 'review-fail', sessionId: 'review-fail' };
  await assert.rejects(runDocumentOrganization({ ...rejectedOptions, fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    if (!body.messages[0].content.startsWith('Independently compare')) return fetchImpl(url, init);
    const input = JSON.parse(body.messages[1].content);
    return reply({ checks: input.pairs.map(part => ({ first: part.first, last: part.last, status: 'fail', issues: ['Missing exception.'] })) });
  } }), /document_translation_review_failed/);
  const rejectedStore = createOrganizationStore(rejectedOptions);
  const rejectedState = rejectedStore.current();
  assert.equal(rejectedState.status, 'pending');
  assert.equal(rejectedState.cursor, 0);
  assert.equal(rejectedState.documents.length, 0);
  assert.equal(hash(fs.readFileSync(path.join(rejectedStore.directory(rejectedState.id), 'source.original'))), sourceHash);
  const layoutOptions = { ...options, threadId: 'source-layout-missing', sessionId: 'source-layout-missing' };
  await assert.rejects(runDocumentOrganization({ ...layoutOptions, fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    if (!body.messages[0].content.startsWith('Author complete Markdown Wiki')) return fetchImpl(url, init);
    const payload = JSON.parse(body.messages[1].content);
    return reply({ needsSourceContext: true, reason: 'Column boundaries were lost.', sourceQuote: payload.units[0].text });
  } }), /document_source_context_required.*구조를 다시 읽어야/s);
  const layoutStore = createOrganizationStore(layoutOptions);
  const layoutState = layoutStore.current();
  assert.equal(layoutState.status, 'pending');
  assert.equal(layoutState.cursor, 0);
  assert.equal(layoutState.documents.length, 0, 'ambiguous source structure must not be guessed and published');
  assert.equal(hash(fs.readFileSync(path.join(layoutStore.directory(layoutState.id), 'source.original'))), sourceHash);
  const rereads = [];
  let injectedRequests = 0, requestedReread = false;
  const isolatedClient = require('../src/upstreamLlmClient').createUpstreamLlmClient();
  const imageUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
  const rereadResult = await runDocumentOrganization({ ...options, threadId: 'layout-reread', sessionId: 'layout-reread',
    upstreamClient: { request: input => { injectedRequests += 1; return isolatedClient.request(input); } },
    documentSourceContext: ({ units, reread }) => { rereads.push(reread); return { reread, pages: [1], start: units[0].start }; },
    documentImages: payload => payload.sourceContext ? [{ page: 1, url: imageUrl }] : [],
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body), content = body.messages[1].content;
      const payload = JSON.parse(Array.isArray(content) ? content[0].text : content);
      if (payload.sourceContext) {
        assert.equal(content.at(-1).image_url.url, imageUrl, 'source evidence must reach the actual provider body unchanged');
        if (payload.units) assert.equal(payload.units.map(unit => unit.text).join(''), original.slice(payload.sourceStart, payload.sourceStart + payload.units.reduce((n, unit) => n + unit.text.length, 0)));
      }
      if (body.messages[0].content.startsWith('Author complete Markdown Wiki') && !requestedReread) {
        requestedReread = true;
        return reply({ needsSourceContext: true, reason: 'The column labels need a higher-resolution reread.', sourceQuote: payload.units[0].text });
      }
      body.messages[1].content = JSON.stringify(payload);
      return fetchImpl(url, { ...init, body: JSON.stringify(body) });
    } });
  assert.equal(rereadResult.status, 'complete');
  assert(rereads.includes(true), 'ambiguous evidence must trigger the supplied source rereader and resume');
  assert(injectedRequests > 0, 'isolated client injection must reach the HTTP transport');
  let partitionFailures = 2;
  const partitionWindows = [];
  const partitionOptions = { ...options, threadId: 'partition-fallback', sessionId: 'partition-fallback' };
  const partitionResult = await runDocumentOrganization({ ...partitionOptions, fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.messages[0].content.startsWith('Author complete Markdown Wiki')) {
      const input = JSON.parse(body.messages[1].content);
      partitionWindows.push(input.units.reduce((sum, unit) => sum + unit.text.length, 0));
      if (partitionFailures-- > 0) return reply({ parts: [{ first: input.units[1].id, last: input.units.at(-1).id,
        newDocument: true, title: 'Invalid gap', section: '', markdown: 'invalid' }] });
    }
    return fetchImpl(url, init);
  } });
  assert(partitionWindows[2] < partitionWindows[0], 'repeated invalid partitions must reduce the primary range');
  assert.equal(partitionResult.coverage.coveredChars, original.length, 'partition recovery must still cover the complete source');
  // Source accounting must allow nonliteral Wiki authoring and source-only
  // furniture records. The fixture verdict is for protocol testing; real-model
  // acceptance/rejection is exercised by eval:agentic-document-controls.
  const semanticSource = 'Page 7\nKeep records for 37 days.\nExcept records under hold.\nPage 8\n';
  const semanticPath = path.join(root, 'semantic.txt'); fs.writeFileSync(semanticPath, semanticSource);
  const semanticWiki = '## 보관 조건\n보존 조치가 적용된 기록은 예외이며, 일반 기록의 보관 기간은 37일이다.';
  const semanticOptions = { ...options, threadId: 'semantic-authoring', sessionId: 'semantic-authoring', documentBoundaryPolicy: 'single_source_document',
    request: `"${semanticPath}"를 전체 내용을 담은 한국어 Wiki로 작성해.` };
  let authors = 0, semanticRepairs = 0;
  const judgedDirections = [];
  const semanticResult = await runDocumentOrganization({ ...semanticOptions, fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body), input = JSON.parse(body.messages[1].content), prompt = body.messages[0].content;
    assert(!prompt.startsWith('Review ONLY'), 'explicit single-document boundaries are native structural checks');
    if (prompt.startsWith('Select the parameters')) return reply({ action: 'new', sourcePath: semanticPath,
      title: '보관 정책', targetLanguage: 'Korean', splitInstruction: '하나의 Wiki' });
    if (prompt.startsWith('Author complete Markdown Wiki')) {
      authors += 1;
      const units = input.units;
      return reply({ parts: [
        { first: units[0].id, last: units[0].id, newDocument: false, disposition: 'layout_only', omissionReason: 'Pagination only.', markdown: '' },
        { first: units[1].id, last: units[2].id, newDocument: true, title: '보관 조건', section: '', markdown: semanticWiki.replace('37일', '38일') },
        { first: units[3].id, last: units[3].id, newDocument: false, disposition: 'layout_only', omissionReason: 'Pagination only.', markdown: '' }
      ] });
    }
    if (prompt.startsWith('Repair the existing candidate')) {
      semanticRepairs += 1;
      const part = input.candidate.parts.find(row => row.markdown.includes('38일'));
      assert(part && input.feedback.reviewDirection === 'fidelity');
      return reply({ edits: [{ first: part.first, last: part.last, oldText: '38일', newText: '37일' }] });
    }
    const pairs = input.parts || input.pairs;
    if (input.reviewDirection) {
      assert.equal(pairs.length, 1, 'each semantic verdict must own one source/Wiki pair');
      if (pairs[0].disposition !== 'layout_only') judgedDirections.push(input.reviewDirection);
    }
    // A failed second direction must force revision, even if coverage passed.
    return reply({ checks: pairs.map(part => ({ first: part.first, last: part.last,
      status: input.reviewDirection === 'fidelity' && part.translation.includes('38일') ? 'fail' : 'pass',
      issues: input.reviewDirection === 'fidelity' && part.translation.includes('38일') ? ['Fixture: recheck value 37.'] : [] })) });
  } });
  assert.equal(authors, 1);
  assert.equal(semanticRepairs, 1);
  assert.deepEqual(judgedDirections, ['coverage', 'fidelity', 'fidelity', 'coverage', 'fidelity', 'language']);
  assert.equal(semanticResult.documents.length, 1, 'furniture-only ranges must not create empty Wiki pages');
  assert.equal(getWikiDoc(options.dataRoot, semanticResult.documents[0].path, options.wikiConfig).body_markdown, semanticWiki);
  const semanticStore = createOrganizationStore(semanticOptions), semanticState = semanticStore.current();
  assert.equal(semanticStore.audit(semanticState).coveredChars, semanticSource.length);
  assert.equal(semanticState.parts.filter(part => part.path === null).length, 2);
  assert.equal(semanticState.parts.map(part => semanticSource.slice(part.start, part.end)).join(''), semanticSource);
  const invalidDisposition = { ...semanticState, parts: semanticState.parts.map((part, i) => i === 0 ? { ...part, omissionReason: '' } : part) };
  assert.throws(() => semanticStore.audit(invalidDisposition), /document_layout_review_incomplete/);
  const unreviewedLayout = { ...semanticState, parts: semanticState.parts.map((part, i) => i === 0 ? { ...part, review: { status: 'pass' } } : part) };
  assert.throws(() => semanticStore.audit(unreviewedLayout), /document_semantic_review_incomplete/);
  const semanticPart = semanticState.parts.find(part => part.path);
  const originalFragment = fs.readFileSync(path.join(semanticStore.directory(semanticState.id), 'fragments', `${semanticPart.start}.json`), 'utf8');
  assert.throws(() => semanticStore.reviseFragment(semanticState, semanticPart.start, 'invalid', { status: 'pass' }), /revision_review_incomplete/);
  const revised = semanticWiki + '\n';
  semanticStore.reviseFragment(semanticState, semanticPart.start, revised, semanticPart.review);
  semanticStore.reviseTitle(semanticState, semanticPart.path, '검토한 문서 제목', { status: 'pass', issues: [] });
  assert.equal(getWikiDoc(options.dataRoot, semanticPart.path, options.wikiConfig).title, '검토한 문서 제목');
  assert.equal(getWikiDoc(options.dataRoot, semanticPart.path, options.wikiConfig).body_markdown, revised);
  assert.equal(getWikiDoc(options.dataRoot, semanticResult.documents[0].path, options.wikiConfig).body_markdown, revised);
  assert.equal(fs.readFileSync(path.join(semanticStore.directory(semanticState.id), 'fragments', `${semanticPart.start}.json`), 'utf8'), originalFragment);
  assert.equal(semanticStore.audit(semanticState).coveredChars, semanticSource.length);
  assert.equal(fs.readFileSync(semanticPath, 'utf8'), semanticSource);
  // Table continuation must survive publication and immutable fragment repair,
  // including the source/Wiki offsets used by the final auditor.
  const tableOptions = { ...options, threadId: 'table-continuation', sessionId: 'table-continuation' };
  const tableStore = createOrganizationStore(tableOptions), tableSource = 'A 42\nB 99\n';
  const tableState = tableStore.create(sourcePath, Buffer.from(tableSource), '두 행을 표로 작성', { title: '표', targetLanguage: 'Korean' });
  const tableReview = { status: 'pass', issues: [], coverage: { status: 'pass' }, fidelity: { status: 'pass' } };
  tableStore.commit(tableState, tableSource, [{ start: 0, end: 5, first: 'a', last: 'a', newDocument: true, title: '표', section: '', markdown: tableHead }],
    { checks: [tableReview] }, 40000);
  tableStore.commit(tableState, tableSource, [{ start: 5, end: tableSource.length, first: 'b', last: 'b', newDocument: false, markdown: tableTail }],
    { checks: [tableReview] }, 40000);
  tableState.status = 'complete'; tableStore.save(tableState); tableStore.publish(tableState, true);
  assert.equal(getWikiDoc(options.dataRoot, tableState.documents[0].path, options.wikiConfig).body_markdown, tableHead + '\n' + tableTail);
  const tableOriginalFragment = fs.readFileSync(path.join(tableStore.directory(tableState.id), 'fragments', '0.json'), 'utf8');
  tableStore.reviseFragment(tableState, 0, '# 표\n\n' + tableHead, tableReview);
  const publishedTable = getWikiDoc(options.dataRoot, tableState.documents[0].path, options.wikiConfig).body_markdown;
  assert.equal(publishedTable, '# 표\n\n' + tableHead + '\n' + tableTail);
  for (const part of tableState.parts) assert.equal(publishedTable.slice(part.targetStart, part.targetEnd), tableStore.fragment(tableState, part).markdown);
  assert.equal(fs.readFileSync(path.join(tableStore.directory(tableState.id), 'fragments', '0.json'), 'utf8'), tableOriginalFragment);
  assert.equal(tableStore.audit(tableState, false).coveredChars, tableSource.length);
  // A process can stop after committing an accepted translation but before
  // publishing it to Wiki. Replay that journal before requesting more source.
  const interruptedOptions = { ...options, threadId: 'publish-interrupted', sessionId: 'publish-interrupted' };
  const interruptedStore = createOrganizationStore(interruptedOptions);
  const interruptedState = interruptedStore.create(sourcePath, fs.readFileSync(sourcePath), options.request,
    { title: 'Interrupted publication', targetLanguage: 'Korean', splitInstruction: '최상위 통제 식별자별' });
  const firstUnit = sourceWindow(original, 0, 1000)[0];
  interruptedStore.commit(interruptedState, original, [{ ...firstUnit, first: firstUnit.id, last: firstUnit.id,
    newDocument: true, title: 'AC-1', section: 'AC-1', markdown: '# AC-1 정책\n' }],
  { checks: [{ first: firstUnit.id, last: firstUnit.id, status: 'pass', issues: [] }] }, 40000);
  assert.equal(getWikiDoc(options.dataRoot, interruptedState.documents[0].path, options.wikiConfig), null);
  const interruptedBatchIndex = translatedBatches.length;
  const recovered = await runDocumentOrganization({ ...interruptedOptions, fetchImpl });
  assert.equal(recovered.status, 'complete');
  assert.equal(translatedBatches[interruptedBatchIndex], firstUnit.end);
  assert(getWikiDoc(options.dataRoot, recovered.documents[0].path, options.wikiConfig).body_markdown.startsWith('# AC-1 정책\n'));
  const reviewingOptions = { ...options, threadId: 'review-interrupted', sessionId: 'review-interrupted' };
  const reviewAbort = new AbortController();
  await assert.rejects(runDocumentOrganization({ ...reviewingOptions, fetchImpl, signal: reviewAbort.signal,
    onProgress: row => { if (row.phase === 'reviewing') reviewAbort.abort(new Error('review interrupted')); } }), /review interrupted/);
  const reviewingState = createOrganizationStore(reviewingOptions).current();
  assert.equal(reviewingState.cursor, 0);
  assert.equal(reviewingState.documents.length, 0, 'unreviewed candidates must stay outside Wiki');
  const reviewBatchIndex = translatedBatches.length;
  await runDocumentOrganization({ ...reviewingOptions, fetchImpl });
  assert.equal(translatedBatches[reviewBatchIndex], reviewingState.candidate.end, 'resume must review the cached candidate before translating later source');
  // Real referenced file: deterministic partition/encoding audit only. Never
  // publish fixtures or modify the user's actual Wiki or original document.
  const nist = process.env.DOCUMENT_EVAL_SOURCE;
  let nistAudit = null;
  if (nist && fs.existsSync(nist)) {
    const bytes = fs.readFileSync(nist); const text = decodeSource(bytes).text;
    let at = 0, fragments = 0; const recovered = [];
    while (at < text.length) { const rows = sourceWindow(text, at, 3000); recovered.push(...rows.map(row => row.text)); at = rows.at(-1).end; fragments += 1; }
    assert.equal(recovered.join(''), text);
    nistAudit = { bytes: bytes.length, chars: text.length, lines: text.split('\n').length, batches: fragments, hash: hash(bytes) };
  }
  console.log(JSON.stringify({ ok: true, calls, documents: out.documents.length, mappedParts: state.parts.length, nistAudit, archivePath: out.coverage.archivePath }));
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack}`); process.exitCode = 1; });
