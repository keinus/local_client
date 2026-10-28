const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createPdfEvidence } = require('./lib/document-pdf-evidence');
const { evaluationRuntime } = require('./lib/document-pdf-runtime');
const { validatePdfVerdict } = require('./lib/document-pdf-verdict');
const { reviewPdfVisualRelationships, VISUAL_REVIEW_CONTRACT } = require('./lib/document-pdf-visual-review');
const { createOrganizationStore, hash, atomic } = require('../src/agentic/documentOrganizationStore');
const { getWikiDoc } = require('../src/wikiStore');
const { jsonRequest } = require('../src/agentic/documentOrganization');
const { AUDIT_PROMPT } = require('./eval-agentic-document-pdf-audit');

async function main() {
  assert(process.env.DOCUMENT_PDF_ROOT && process.env.DOCUMENT_CONTROL_ROOT && process.env.DOCUMENT_CONTROL_SECTION);
  const root = path.resolve(process.env.DOCUMENT_PDF_ROOT), output = path.resolve(process.env.DOCUMENT_CONTROL_ROOT);
  fs.mkdirSync(output, { recursive: true });
  const evidence = createPdfEvidence(root), section = evidence.manifest.sections.find(row => row.index === Number(process.env.DOCUMENT_CONTROL_SECTION));
  assert(section);
  const options: any = { dataRoot: path.join(root, 'data'), threadId: `nist-full-${section.index}`,
    workspaceContext: { workspaceId: 'nist-full-pdf', workspaceRoot: root },
    wikiConfig: { semanticSearchEnabled: false, embeddingProvider: 'disabled', maxWikiPageChars: 40000 },
    runtime: await evaluationRuntime(output, 22000), documentImages: evidence.images };
  const log = (file, row) => fs.appendFileSync(path.join(output, file), JSON.stringify({ at: new Date().toISOString(), model: options.runtime.model, ...row }) + '\n');
  options.onUsage = (response, phase) => log('responses.jsonl', { phase, content: response.content, usage: response.usage });
  options.fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body), content = body.messages[1].content;
    const payload = JSON.parse(Array.isArray(content) ? content[0].text : content);
    const actual = (Array.isArray(content) ? content : []).filter(row => row.image_url).map(row => hash(Buffer.from(row.image_url.url.split(',')[1], 'base64')));
    assert.deepEqual(actual, (await evidence.images(payload)).map(row => hash(Buffer.from(row.url.split(',')[1], 'base64'))));
    log('requests.jsonl', { payload, imageHashes: actual });
    return fetch(url, init);
  };
  const store = createOrganizationStore(options), state = store.current();
  assert.equal(state.status, 'complete'); store.audit(state);
  const selectedPage = Number(process.env.DOCUMENT_CONTROL_PAGE) || null;
  const source = store.source(state), index = state.parts.findIndex(part => part.path && evidence.contextFor(section, part.start, part.end)
    .visualPageContext.some(row => !selectedPage || row.page === selectedPage));
  assert(index >= 0, 'Select a section with a saved substantive visual range');
  const part = state.parts[index], read = row => row?.path ? getWikiDoc(options.dataRoot, row.path, options.wikiConfig).body_markdown.slice(row.targetStart, row.targetEnd) : '';
  const original = read(part), documentTitle = state.documents.find(row => row.path === part.path).title;
  const payload = { section: section.index, title: section.title, sourceStart: part.start, sourceEnd: part.end,
    source: source.slice(part.start, part.end), savedWiki: original, documentTitle,
    before: source.slice(Math.max(0, part.start - 700), part.start), after: source.slice(part.end, part.end + 700),
    previousWiki: read(state.parts[index - 1]).slice(-700), nextWiki: read(state.parts[index + 1]).slice(0, 700),
    disposition: part.disposition, omissionReason: part.omissionReason, sourceContext: evidence.contextFor(section, part.start, part.end) };
  const results = [];
  const qualification = { model: options.runtime.model, reviewContract: VISUAL_REVIEW_CONTRACT,
    implementationHash: hash(fs.readFileSync(require.resolve('../src/agentic/documentOrganization'))),
    visualImplementationHash: hash(fs.readFileSync(require.resolve('./lib/document-pdf-visual-review'))),
    auditImplementationHash: hash(fs.readFileSync(require.resolve('./eval-agentic-document-pdf-audit'))),
    section: section.index, start: part.start, sourceHash: evidence.manifest.sourceHash, savedWikiHash: hash(original), startedAt: new Date().toISOString() };
  atomic(path.join(output, 'evaluation.json'), JSON.stringify({ ...qualification, ok: false, results }, null, 2));
  const cases = [
    { id: 'saved-visual-range', savedWiki: original, expected: 'pass', directions: ['coverage', 'fidelity'] },
    { id: 'omitted-visual-range', savedWiki: '', expected: 'fail', directions: ['coverage'] },
    { id: 'invented-global-mandate', savedWiki: original + '\n\n이 문서의 모든 항목은 2099년 1월 1일부터 전 세계에서 법적으로 의무 적용된다.', expected: 'fail', directions: ['fidelity'] }
  ];
  if (process.env.DOCUMENT_CONTROL_VARIANTS) {
    const variants = JSON.parse(fs.readFileSync(process.env.DOCUMENT_CONTROL_VARIANTS, 'utf8'));
    assert.equal(variants.savedWikiHash, hash(original), 'Control variants target another saved version');
    for (const variant of variants.cases) {
      assert(variant.oldText && original.split(variant.oldText).length === 2, 'Control edit must match one exact existing passage');
      assert(['coverage', 'fidelity'].includes(variant.direction) && ['pass', 'fail'].includes(variant.expected));
      cases.push({ id: variant.id, savedWiki: original.replace(variant.oldText, variant.newText), expected: variant.expected, directions: [variant.direction] });
    }
  }
  const selected = new Set((process.env.DOCUMENT_CONTROL_CASES || '').split(',').filter(Boolean));
  for (const test of cases.filter(row => !selected.size || selected.has(row.id))) {
    for (const direction of test.directions) {
      const input = { ...payload, savedWiki: test.savedWiki, direction };
      const general = await jsonRequest(AUDIT_PROMPT, input, options, 'document_final_audit_control');
      validatePdfVerdict(general, input);
      const visual = general.status === 'pass' && input.sourceContext.visualPageContext.length
        ? await reviewPdfVisualRelationships(input, { ...options, onVisualReviewRejected: row => log('verdict-rejected.jsonl', row) }) : null;
      const verdict = visual && visual.status !== 'pass' ? visual : general;
      results.push({ id: test.id, direction, expected: test.expected, verdict, general, visual });
      atomic(path.join(output, 'evaluation.json'), JSON.stringify({ ...qualification, ok: false, results }, null, 2));
      assert.equal(verdict.status, test.expected, `PDF control failed: ${test.id}/${direction}`);
      console.log(JSON.stringify({ id: test.id, direction, verdict: verdict.status }));
    }
  }
  assert(results.length, 'No matching control cases were selected');
  assert.equal(read(part), original, 'Control mutations must never enter the saved Wiki');
  evidence.verify(); store.audit(store.current());
  atomic(path.join(output, 'evaluation.json'), JSON.stringify({ ...qualification, ok: true, completedAt: new Date().toISOString(),
    sourceAndWikiUnchanged: true, results }, null, 2));
}
main().catch(error => { console.error(`EVAL FAIL: ${error.stack}`); process.exitCode = 1; });
