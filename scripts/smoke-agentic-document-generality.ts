const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runDocumentOrganization, jsonRequest, reviewWikiContent, reviewWikiBoundaries } = require('../src/agentic/documentOrganization');
const { createOrganizationStore, sourceWindow, hash } = require('../src/agentic/documentOrganizationStore');
const { auditTextEvaluation } = require('./lib/document-text-audit');
const reply = value => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(value) }, finish_reason: 'stop' }] }),
  { headers: { 'content-type': 'application/json' } });

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'document-generality-'));
  const fixtures = [
    { language: 'Korean', source: '제1절 재배\n수확 뒤 37일 동안 보관한다. 냉동 재료는 제외한다.\n제2절 인용\n예시 문자열 AC-2(1)은 제목이 아니다. 잘못된 표기 “됬다”도 예시로 보존한다. 🌱\n', heading: /^제\d+절/ },
    { language: 'English', source: 'I. Maintenance\nKeep the sensor dry unless it is disconnected.\nII. Examples\nThe literal string "제1장" is an example, not a chapter boundary.\n', heading: /^(?:I|II)\. / },
    { language: 'Japanese', source: '第一部 栽培\n収穫物を37日間保存する。ただし冷凍したものを除く。\n第二部 記録\n温度と日時を記録する。𠮷田という固有名詞を保持する。\n', heading: /^第[一二]部/ }
  ];
  let calls = 0, repaired = 0, sourceRereads = 0;
  for (let f = 0; f < fixtures.length; f += 1) {
    const fixture = fixtures[f], sourcePath = path.join(root, `source-${f}.txt`);
    fs.writeFileSync(sourcePath, fixture.source);
    const originalHash = hash(fs.readFileSync(sourcePath));
    let finalAudit = false;
    const options: any = { dataRoot: path.join(root, 'data'), threadId: `fixture-${f}`, sessionId: `fixture-${f}`,
      runtime: { baseUrl: 'http://fixture.invalid', model: 'neutral-fixture', contextWindowTokens: 20000 },
      workspaceContext: { workspaceId: 'fixtures', workspaceRoot: root, policy: { readRoots: [root] } },
      wikiConfig: { semanticSearchEnabled: false, embeddingProvider: 'disabled' }, documentBatchChars: 5000,
      request: `"${sourcePath}"의 모든 내용을 ${fixture.language} Wiki로 작성하고 최상위 절별로 나누어라.` };
    options.documentSourceContext = async ({ reread }) => {
      if (reread) sourceRereads += 1;
      return { sourcePublicationIdentity: `Publication ${f}`, ...(reread ? { reread: true, exactSource: fs.readFileSync(sourcePath, 'utf8') } : {}) };
    };
    options.fetchImpl = async (_url, init) => {
      calls += 1;
      const body = JSON.parse(init.body), payload = JSON.parse(body.messages[1].content), prompt = body.messages[0].content;
      assert(!/Under Secretary|Deputy Secretary|Assistant Secretary|AC-1|LC-1|Qwen3\.8/.test(prompt), 'unrelated fixture facts must not enter common document prompts');
      assert(!prompt.includes('Attached page images and supplied coordinates'), 'publication identity alone must not imply PDF image evidence');
      if (prompt.startsWith('Select the parameters')) return reply({ action: 'new', sourcePath,
        title: fixture.language, targetLanguage: fixture.language, splitInstruction: '최상위 절별' });
      if (prompt.startsWith('Repair the existing candidate')) {
        repaired += 1;
        return reply({ edits: [{ first: 'unit_0001', last: 'unit_0001', oldText: '38일', newText: '37일' }] });
      }
      if (payload.units) {
        assert.equal(payload.units.map(unit => unit.text).join(''), fixture.source.slice(payload.sourceStart,
          payload.sourceStart + payload.units.reduce((n, unit) => n + unit.text.length, 0)));
        const parts = [];
        for (const unit of payload.units) {
          if (fixture.heading.test(unit.text) || !parts.length) parts.push({ first: unit.id, last: unit.id,
            newDocument: true, title: unit.text.trim(), section: '', markdown: '' });
          const part = parts.at(-1); part.last = unit.id;
          part.markdown += f === 0 ? unit.text.replace('37일', '38일') : unit.text;
        }
        return reply({ parts });
      }
      const pairs = payload.pairs || payload.parts;
      assert(pairs?.length);
      for (const pair of pairs) {
        if (payload.reviewScope === 'authored-language-only') {
          assert.equal(payload.reviewDirection, 'language'); assert.equal(pair.source, undefined);
          assert.equal(payload.specification.targetLanguage, fixture.language);
        } else assert.equal(pair.source, fixture.source.slice(pair.sourceStart, pair.sourceEnd));
      }
      if (finalAudit && payload.reviewScope !== 'authored-language-only') {
        assert.equal(payload.sourceContext?.sourcePublicationIdentity, `Publication ${f}`);
        if (f === 2 && !payload.sourceContext.reread) return reply({ needsSourceContext: true, reason: 'Re-read original evidence.' });
        if (f === 2) assert.equal(payload.sourceContext.exactSource, fixture.source);
      }
      return reply({ checks: pairs.map(pair => {
        const fail = finalAudit && payload.reviewScope !== 'authored-language-only' && pair.translation?.includes('38일') && pair.source.includes('37일');
        return { first: pair.first, last: pair.last, status: fail ? 'fail' : 'pass', issues: fail ? ['37일을 38일로 바꿨다.'] : [] };
      }) });
    };
    const result = await runDocumentOrganization(options);
    assert.equal(result.status, 'complete'); assert.equal(result.documents.length, 2);
    const store = createOrganizationStore(options), state = store.current(), evalRoot = path.join(root, `evaluation-${f}`);
    fs.mkdirSync(evalRoot);
    finalAudit = true;
    const audited = await auditTextEvaluation({ root: evalRoot, store, state, source: fixture.source, options,
      log: () => {}, progress: () => {}, verifyArtifacts: () => assert.equal(hash(fs.readFileSync(sourcePath)), originalHash) });
    assert.equal(audited.status, 'pass');
    assert.equal(state.parts.map(row => store.fragment(state, row).markdown).join(''), fixture.source, 'final audit repair must save exactly the model-requested edit');
    assert.equal(store.audit(state).coveredChars, fixture.source.length);
  }
  assert.equal(repaired, 1, 'saved-content audit must independently find and repair the injected error');
  assert.equal(sourceRereads, 2, 'both final-audit fragments must recover requested original evidence and continue');
  const boundarySource = Array.from({ length: 6 }, (_, i) => `Section ${i + 1}\n` + `Record ${i + 1}: preserve this value and its exception.\n`.repeat(3)).join('');
  const boundaryPath = path.join(root, 'boundary-recovery.txt'); fs.writeFileSync(boundaryPath, boundarySource);
  const boundaryProgress = [];
  const boundaryOptions: any = { dataRoot: path.join(root, 'data'), threadId: 'boundary-recovery',
    runtime: { baseUrl: 'http://fixture.invalid', model: 'neutral-fixture', contextWindowTokens: 20000 },
    workspaceContext: { workspaceId: 'fixtures', workspaceRoot: root, policy: { readRoots: [root] } },
    wikiConfig: { semanticSearchEnabled: false, embeddingProvider: 'disabled' }, documentBatchChars: 1500,
    request: `"${boundaryPath}" 전체를 Section별 Wiki로 작성해.`, onProgress: row => boundaryProgress.push(row),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body), payload = JSON.parse(body.messages[1].content), prompt = body.messages[0].content;
      if (prompt.startsWith('Select the parameters')) return reply({ action: 'new', sourcePath: boundaryPath, title: 'Records', targetLanguage: 'English', splitInstruction: 'Section별' });
      if (payload.units) {
        const text = payload.units.map(row => row.text).join('');
        if (text.length > 400) return reply({ parts: [{ first: payload.requiredFirst, last: payload.requiredLast,
          newDocument: !payload.currentDocument, title: 'Records', section: '', markdown: text }] });
        const parts = [];
        for (const unit of payload.units) {
          const heading = /^Section \d+/.test(unit.text);
          if (heading || !parts.length) parts.push({ first: unit.id, last: unit.id, newDocument: heading || !payload.currentDocument,
            title: heading ? unit.text.trim() : payload.currentDocument?.title || 'Records', section: '', markdown: '' });
          parts.at(-1).last = unit.id; parts.at(-1).markdown += unit.text;
        }
        return reply({ parts });
      }
      const pairs = payload.pairs || payload.parts;
      return reply({ checks: pairs.map(pair => {
        const fail = payload.parts && (pair.source.match(/^Section \d+/gm) || []).length > 1;
        return { first: pair.first, last: pair.last, status: fail ? 'fail' : 'pass', issues: fail ? ['Distinct requested sections were merged.'] : [] };
      }) });
    } };
  assert.equal((await runDocumentOrganization(boundaryOptions)).status, 'complete');
  const boundaryStore = createOrganizationStore(boundaryOptions), boundaryState = boundaryStore.current();
  assert.equal(boundaryState.documents.length, 6);
  assert(boundaryProgress.some(row => row.phase === 'smaller_batch' && row.reason === 'boundary_review_retry'));
  assert.equal(boundaryStore.audit(boundaryState).coveredChars, boundarySource.length);
  assert.equal(boundaryState.parts.map(row => boundaryStore.fragment(boundaryState, row).markdown).join(''), boundarySource);
  assert.equal(fs.readFileSync(boundaryPath, 'utf8'), boundarySource);
  let formatCalls = 0;
  await jsonRequest('Return JSON {"ok":true}.', { source: '원문 37일' }, {
    runtime: { baseUrl: 'http://fixture.invalid', model: 'neutral-fixture' },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body); formatCalls += 1;
      assert.deepEqual(JSON.parse(body.messages[1].content), { source: '원문 37일' });
      if (formatCalls === 1) return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '{"ok":true}\n{"final":"extra"}' }, finish_reason: 'stop' }] }),
        { headers: { 'content-type': 'application/json' } });
      assert(body.messages[0].content.includes('FORMAT CORRECTION'));
      assert.equal(body.messages.length, 2, 'invalid verdicts must not become semantic evidence');
      return reply({ ok: true });
    }
  }, 'document_review');
  assert.equal(formatCalls, 2, 'multiple JSON objects require one explicit format retry');
  let reviewFormatCalls = 0;
  const malformedReview = await reviewWikiContent({ runtime: { baseUrl: 'http://fixture.invalid', model: 'neutral-fixture' },
    fetchImpl: async (_url, init) => {
      reviewFormatCalls += 1;
      const body = JSON.parse(init.body), payload = JSON.parse(body.messages[1].content);
      assert.equal(body.response_format.type, 'json_schema');
      assert.equal(body.response_format.json_schema.schema.anyOf[0].properties.checks.items.additionalProperties, false);
      assert.deepEqual(body.response_format.json_schema.schema.anyOf[1].required, ['needsSourceContext', 'reason', 'sourceQuote']);
      assert.equal(payload.pairs[0].translation, 'A descriptive heading');
      assert(!payload.proposedFindings, 'format repair must not present a prior verdict as evidence');
      if (payload.reviewDirection !== 'language') return reply({ checks: [{ first: 'u1', last: 'u1', status: 'pass', issues: [] }] });
      return reply({ checks: [{ first: 'u1', last: 'u1', status: 'fail', issues: payload.formatFeedback ? ['Untranslated heading'] : 'Untranslated heading' }] });
    }
  }, { specification: { targetLanguage: 'Korean' }, pairs: [{ first: 'u1', last: 'u1', source: 'A descriptive heading', translation: 'A descriptive heading' }] });
  assert.equal(reviewFormatCalls, 4);
  assert.equal(malformedReview.checks[0].status, 'fail', 'schema repair must preserve a negative semantic verdict');
  for (const schemaMode of ['unsupported', 'grammar_error', 'disabled']) {
    const supportsSchema = schemaMode !== 'disabled';
    let fallbackCalls = 0;
    const formatOptions = { runtime: { baseUrl: 'http://fixture.invalid', model: 'neutral-fixture', modelMeta: { supportsJsonMode: supportsSchema } },
      fetchImpl: async (_url, init) => {
        fallbackCalls += 1;
        const body = JSON.parse(init.body);
        assert.equal(JSON.parse(body.messages[1].content).pairs[0].source, '원문');
        if (supportsSchema && fallbackCalls === 1) {
          assert.equal(body.response_format.type, 'json_schema');
          return new Response(JSON.stringify({ error: { message: schemaMode === 'grammar_error'
            ? 'Unexpected empty grammar stack after accepting piece: <unused32>' : 'response_format json_schema is unsupported' } }),
          { status: schemaMode === 'grammar_error' ? 500 : 400 });
        }
        assert.equal(body.response_format, undefined);
        return reply({ checks: [{ first: 'u1', last: 'u1', status: 'pass', issues: [] }] });
      }
    };
    await jsonRequest('Review evidence.', { reviewDirection: 'coverage', pairs: [{ first: 'u1', last: 'u1', source: '원문', translation: '원문' }] }, formatOptions, 'document_review');
    assert.equal(fallbackCalls, supportsSchema ? 2 : 1, 'unsupported schema fallback must preserve the same source and response validation');
  }
  for (const validCitation of [true, false]) {
    let boundaryCalls = 0;
    const boundary = reviewWikiBoundaries({ runtime: { baseUrl: 'http://fixture.invalid', model: 'neutral-fixture' },
      fetchImpl: async () => {
        boundaryCalls += 1;
        if (boundaryCalls === 1) return reply({ checks: [{ first: 'u1', last: 'u1', status: 'fail', issues: ['An internal heading must stay in the chapter.'] }] });
        return reply({ checks: [{ first: 'u1', last: 'u1', status: 'pass', issues: [] }], assessments: [{ first: 'u1', last: 'u1',
          reason: 'newDocument is already false; the internal heading continues this chapter.', splitRuleQuote: '장별 문서',
          sourceQuotes: [validCitation ? '제2절 재배' : 'invented source'], headingQuotes: ['제2절 재배'] }] });
      }
    }, { userRequest: '장별 문서, 절은 장 안에 보관', currentDocument: { title: '제1장 농업' },
      parts: [{ first: 'u1', last: 'u1', newDocument: false, source: '제2절 재배\n씨앗을 심는다.', proposedHeadingLines: ['## 제2절 재배'] }] });
    if (validCitation) { assert.equal((await boundary).checks[0].status, 'pass'); assert.equal(boundaryCalls, 2); }
    else { await assert.rejects(boundary, /overturned boundary/); assert.equal(boundaryCalls, 3); }
  }
  const imageUrl = 'data:image/png;base64,c291cmNlLWV2aWRlbmNl';
  await jsonRequest('Return JSON {"ok":true}.', { source: '열과 표의 원문 37일' }, {
    runtime: { baseUrl: 'http://fixture.invalid', model: 'gemma-fixture' },
    documentImages: async () => [{ page: 1, url: imageUrl }],
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.messages.length, 2, 'tool emulation instructions must not contaminate structured document requests');
      const parts = body.messages[1].content;
      assert(Array.isArray(parts), 'model tool fallback must not flatten original page images');
      assert.deepEqual(JSON.parse(parts[0].text), { source: '열과 표의 원문 37일' });
      assert.equal(parts.find(item => item.image_url)?.image_url.url, imageUrl);
      return reply({ ok: true });
    }
  }, 'document_translation');
  const overflowOptions = { dataRoot: path.join(root, 'data'), threadId: 'english-overflow',
    wikiConfig: { semanticSearchEnabled: false, embeddingProvider: 'disabled' } };
  const overflowStore = createOrganizationStore(overflowOptions), overflowSource = 'A'.repeat(80) + 'B'.repeat(80);
  const overflowPath = path.join(root, 'overflow.txt'); fs.writeFileSync(overflowPath, overflowSource);
  const overflowState = overflowStore.create(overflowPath, Buffer.from(overflowSource), 'English Wiki',
    { title: 'Maintenance', targetLanguage: 'English', splitInstruction: 'one document', qualityContract: 'complete-meaning-v2', reviewLanguage: true });
  const overflowParts = [0, 1].map(i => ({ first: `u${i}`, last: `u${i}`, start: i * 80, end: (i + 1) * 80,
    newDocument: i === 0, title: 'Maintenance', section: '', disposition: 'content', markdown: overflowSource.slice(i * 80, (i + 1) * 80) }));
  overflowStore.commit(overflowState, overflowSource, overflowParts, { checks: overflowParts.map(part => ({ first: part.first, last: part.last,
    status: 'pass', coverage: { status: 'pass' }, fidelity: { status: 'pass' }, language: { status: 'pass' }, boundary: { status: 'pass' } })) }, 100);
  overflowStore.publish(overflowState, true);
  assert.equal(overflowState.documents[1].title, 'Maintenance (2)', 'storage must not inject Korean prose into another target language');
  assert.equal(overflowStore.audit(overflowState).coveredChars, overflowSource.length);
  // Actual Korean source transport, when supplied, without pretending a mock
  // verdict measures real model semantic quality.
  let koreanChars = 0;
  if (process.env.DOCUMENT_GENERALITY_SOURCE) {
    const text = fs.readFileSync(process.env.DOCUMENT_GENERALITY_SOURCE, 'utf8');
    let cursor = 0, chunks = [];
    while (cursor < text.length) {
      const units = sourceWindow(text, cursor, 3000, 1000);
      const wire = JSON.parse(JSON.stringify({ units }));
      chunks.push(...wire.units.map(row => row.text)); cursor = units.at(-1).end;
    }
    assert.equal(chunks.join(''), text); koreanChars = text.length;
  }
  for (const mandatory of [false, true]) await jsonRequest('Return JSON.', {}, {
    runtime: { baseUrl: 'http://fixture.invalid', model: 'provider-neutral-model',
      modelMeta: { thinkingMandatory: mandatory, reasoningEfforts: mandatory ? ['low'] : ['none', 'low'] } },
    fetchImpl: async (_url, init) => { assert.equal(JSON.parse(init.body).reasoning_effort, mandatory ? 'low' : 'none'); return reply({ ok: true }); }
  }, 'document_translation');
  console.log(JSON.stringify({ ok: true, fixtureLanguages: fixtures.map(row => row.language), calls, repaired, koreanChars,
    boundaryRecovery: { documents: boundaryState.documents.length, sourceChars: boundarySource.length,
      scopeReductions: boundaryProgress.filter(row => row.phase === 'smaller_batch' && row.reason === 'boundary_review_retry').length },
    scope: 'Mock protocol/transport/repair checks, not real-LLM semantic acceptance' }));
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack}`); process.exitCode = 1; });
