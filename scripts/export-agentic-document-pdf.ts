const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createPdfEvidence } = require('./lib/document-pdf-evidence');
const { VISUAL_REVIEW_CONTRACT } = require('./lib/document-pdf-visual-review');
const { createOrganizationStore, hash, atomic } = require('../src/agentic/documentOrganizationStore');
const { getWikiDoc } = require('../src/wikiStore');

function main() {
  const root = path.resolve(process.env.DOCUMENT_PDF_ROOT || 'output/nist-full-llm-20261027');
  const evidence = createPdfEvidence(root), { manifest } = evidence;
  const audit = JSON.parse(fs.readFileSync(path.join(root, 'final-audit.json'), 'utf8'));
  assert.equal(audit.status, 'pass', 'Do not export an incomplete run as verified.');
  assert.equal(audit.version, 'independent-pdf-audit-v7-visual-relationships', 'Final audit uses an obsolete evidence/review contract.');
  assert.equal(audit.visualReviewContract, VISUAL_REVIEW_CONTRACT, 'Final visual audit uses an obsolete comparison contract.');
  const detailedQualification = JSON.parse(fs.readFileSync(path.join(root, 'primary-visual-detail-controls', 'evaluation.json'), 'utf8'));
  assert.equal(detailedQualification.ok, true, 'The current primary visual reviewer has not passed its controls.');
  assert.equal(detailedQualification.reviewContract, VISUAL_REVIEW_CONTRACT, 'Visual qualification uses an obsolete comparison contract.');
  assert.equal(detailedQualification.sourceHash, manifest.sourceHash);
  assert.equal(detailedQualification.sourceAndWikiUnchanged, true);
  const currentImplementationHash = hash(fs.readFileSync(require.resolve('../src/agentic/documentOrganization')));
  assert.equal(audit.implementationHash, currentImplementationHash, 'Final audit used a different reviewer implementation.');
  assert.equal(audit.visualImplementationHash, hash(fs.readFileSync(require.resolve('./lib/document-pdf-visual-review'))));
  assert.equal(audit.auditImplementationHash, hash(fs.readFileSync(require.resolve('./eval-agentic-document-pdf-audit'))));
  assert.equal(detailedQualification.implementationHash, currentImplementationHash, 'Visual controls were run against a different reviewer implementation.');
  assert.equal(detailedQualification.visualImplementationHash, hash(fs.readFileSync(require.resolve('./lib/document-pdf-visual-review'))));
  assert.equal(detailedQualification.auditImplementationHash, audit.auditImplementationHash);
  const reviewFixes = JSON.parse(fs.readFileSync(path.join(root, 'review-fixes-verification.json'), 'utf8'));
  assert.equal(reviewFixes.reviewFixesVerified, true, 'Review regression controls have not all passed.');
  assert.equal(reviewFixes.compiledOrganizationHash, currentImplementationHash, 'Review regression controls are stale.');
  assert.equal(reviewFixes.originalFiles.unchanged, true);
  assert.equal(reviewFixes.controls.pageContinuity.length, 2);
  assert.equal(reviewFixes.controls.sourceUncertainty.length, 4);
  assert(Object.values(reviewFixes.controls).every((rows: any[]) => rows.every(row => row.actual === row.expected)), 'A review regression control failed.');
  const requiredControls = [['saved-visual-range', 'coverage', 'pass'], ['saved-visual-range', 'fidelity', 'pass'],
    ['omitted-visual-range', 'coverage', 'fail'], ['invented-global-mandate', 'fidelity', 'fail'],
    ['changed-visual-arrow-target', 'fidelity', 'fail'], ['omitted-visual-parameter-relations', 'coverage', 'fail']];
  for (const [id, direction, expected] of requiredControls) {
    const matching = detailedQualification.results.filter(row => row.id === id && row.direction === direction);
    assert.equal(matching.length, 1, `Missing or duplicated visual control: ${id}/${direction}`);
    assert.equal(matching[0].expected, expected); assert.equal(matching[0].verdict.status, expected);
  }
  const pageAudit = JSON.parse(fs.readFileSync(path.join(root, 'whole-page-audit.json'), 'utf8'));
  assert.equal(pageAudit.sourceHash, manifest.sourceHash);
  for (const page of [5, 36]) assert.equal(pageAudit.pages[page]?.status, 'pass', `Whole-page relations on page ${page} have not passed.`);
  const wikiConfig = { semanticSearchEnabled: false, embeddingProvider: 'disabled', maxWikiPageChars: 40000 };
  const dataRoot = path.join(root, 'data');
  const output = path.join(root, 'delivery'), wiki = path.join(output, 'Wiki'), archive = path.join(output, 'Source-and-verification');
  fs.mkdirSync(wiki, { recursive: true }); fs.mkdirSync(archive, { recursive: true });
  const documents = [], mappings = [], corpus = [], index = ['# NIST SP 800-53 Rev. 5 — 한국어 Wiki', '', '## 문서 목록', ''];
  let cursor = 0;
  const savedFragments = new Map();
  for (const section of manifest.sections) {
    assert.equal(section.start, cursor);
    assert.equal(audit.sections[section.index]?.status, 'pass');
    const store = createOrganizationStore({ dataRoot, wikiConfig, threadId: `nist-full-${section.index}`,
      workspaceContext: { workspaceId: 'nist-full-pdf', workspaceRoot: root } });
    const state = store.current(); assert.equal(state.status, 'complete'); store.audit(state);
    assert.equal(hash(store.source(state)), section.sourceHash);
    const paths = new Map();
    for (const doc of state.documents) {
      const saved = getWikiDoc(dataRoot, doc.path, wikiConfig);
      assert.equal(saved.status, 'active'); assert.equal(hash(saved.body_markdown), doc.publishedHash);
      assert.equal(audit.sections[section.index].documents.find(row => row.path === doc.path)?.hash, doc.publishedHash, 'Final audit is stale.');
      assert.equal(audit.sections[section.index].documents.find(row => row.path === doc.path)?.title, doc.title, 'Final title audit is stale.');
      const filename = `${String(section.index).padStart(4, '0')}-${String(doc.order).padStart(2, '0')}.md`;
      atomic(path.join(wiki, filename), saved.body_markdown);
      assert.equal(fs.readFileSync(path.join(wiki, filename), 'utf8'), saved.body_markdown);
      paths.set(doc.path, filename);
      documents.push({ section: section.index, title: doc.title, path: doc.path, filename, chars: saved.body_markdown.length, hash: doc.publishedHash });
      index.push(`- [${doc.title.replaceAll('[', '(').replaceAll(']', ')')}](${filename})`);
      corpus.push(saved.body_markdown);
    }
    for (const part of state.parts) {
      const final = audit.fragments[`${section.index}:${part.start}`]; assert.equal(final?.status, 'pass');
      const saved = part.path ? getWikiDoc(dataRoot, part.path, wikiConfig) : null;
      savedFragments.set(`${section.index}:${part.start}`, { hash: hash(saved ? saved.body_markdown.slice(part.targetStart, part.targetEnd) : ''), title: saved?.title || '' });
      mappings.push({ section: section.index, sourceStart: section.start + part.start, sourceEnd: section.start + part.end,
        sourceHash: part.sourceHash, pages: final.pages, wikiFile: part.path ? paths.get(part.path) : null,
        targetStart: part.targetStart, targetEnd: part.targetEnd, targetHash: part.translationHash, separator: part.separator,
        disposition: part.disposition, omissionReason: part.omissionReason, finalReview: final.directions });
    }
    cursor = section.end;
  }
  assert.equal(cursor, evidence.fullSource.length);
  const terminologyAuditFile = path.join(root, 'terminology-audit.json');
  if (fs.existsSync(path.join(root, 'translation-glossary.json'))) {
    const terminology = JSON.parse(fs.readFileSync(terminologyAuditFile, 'utf8'));
    assert.equal(terminology.status, 'pass', 'Focused terminology review has not passed.');
    assert.equal(savedFragments.get(`${terminology.section}:${terminology.start}`)?.hash, terminology.wikiHash, 'Terminology audit is stale after a fragment edit.');
  }
  for (const page of [5, 36]) {
    assert.equal(hash(fs.readFileSync(path.join(root, 'pages', `${String(page).padStart(4, '0')}.jpg`))), pageAudit.pages[page].imageHash);
    for (const row of pageAudit.pages[page].fragmentHashes) {
      assert.equal(savedFragments.get(row.id)?.hash, row.hash, 'Whole-page audit is stale after a fragment edit.');
      assert.equal(savedFragments.get(row.id)?.title, row.title, 'Whole-page audit is stale after a title edit.');
    }
  }
  assert.equal(savedFragments.get(`${detailedQualification.section}:${detailedQualification.start}`)?.hash, detailedQualification.savedWikiHash,
    'Visual qualification is stale after a saved fragment edit.');
  let accounted = 0;
  for (const row of mappings) { assert.equal(row.sourceStart, accounted); accounted = row.sourceEnd; }
  assert.equal(accounted, manifest.totalChars);
  const reviewedPages = [...new Set(mappings.flatMap(row => row.pages))].sort((a: number, b: number) => a - b);
  assert.deepEqual(reviewedPages, manifest.pages.map(row => row.page));
  evidence.verify();
  const originalText = 'C:/Users/keinu/Downloads/NIST.SP.800-53r5.txt';
  const originalTextHash = 'ba6d18fedd5e10616bc5425e36df11134752cd4fab42b07068d62969da674702';
  assert.equal(hash(fs.readFileSync(originalText)), originalTextHash, 'Original text file changed.');
  atomic(path.join(wiki, '목차.md'), index.join('\n') + '\n');
  atomic(path.join(output, 'NIST-SP-800-53r5-한국어-Wiki-전체.md'), corpus.join('\n\n'));
  fs.copyFileSync(path.join(root, 'source.original.pdf'), path.join(archive, 'NIST.SP.800-53r5.original.pdf'));
  fs.copyFileSync(path.join(root, 'source.extracted.txt'), path.join(archive, 'source.extracted.txt'));
  fs.copyFileSync(path.join(root, 'source-manifest.json'), path.join(archive, 'source-manifest.json'));
  const tableRanges = path.join(root, 'source-table-ranges.json');
  if (fs.existsSync(tableRanges)) fs.copyFileSync(tableRanges, path.join(archive, 'source-table-ranges.json'));
  for (const filename of ['source-font-evidence.json', 'translation-glossary.json', 'terminology-repair.json', 'terminology-audit.json',
    'model-runtime-observations.jsonl', 'secondary-model-disqualification.json',
    ...fs.readdirSync(root).filter(name => /^model-runtime-\d+\.json$/.test(name))]) {
    if (fs.existsSync(path.join(root, filename))) fs.copyFileSync(path.join(root, filename), path.join(archive, filename));
  }
  fs.copyFileSync(path.join(root, 'final-audit.json'), path.join(archive, 'final-audit.json'));
  fs.copyFileSync(path.join(root, 'whole-page-audit.json'), path.join(archive, 'whole-page-audit.json'));
  for (const control of ['primary-visual-controls', 'primary-visual-detail-controls']) {
    const qualification = path.join(root, control, 'evaluation.json');
    if (!fs.existsSync(qualification)) continue;
    assert.equal(JSON.parse(fs.readFileSync(qualification, 'utf8')).ok, true, `The primary visual reviewer failed ${control}.`);
    fs.copyFileSync(qualification, path.join(archive, `${control}.json`));
  }
  atomic(path.join(archive, 'source-to-wiki.json'), JSON.stringify(mappings, null, 2));
  atomic(path.join(archive, 'documents.json'), JSON.stringify(documents, null, 2));
  const report = { status: 'pass', finishedAt: new Date().toISOString(), sourcePdf: manifest.source, sourcePdfHash: manifest.sourceHash,
    finalAuditVersion: audit.version, visualReviewContract: VISUAL_REVIEW_CONTRACT, visualControlCases: detailedQualification.results.length,
    originalPdfUnchanged: true, originalTextUnchanged: true, originalTextHash, pages: manifest.pages.length,
    sections: manifest.sections.length, wikiDocuments: documents.length, sourceChars: accounted, wikiChars: documents.reduce((n, doc) => n + doc.chars, 0),
    reviewedFragments: mappings.length, reviewedPages, wholePageRelationshipReviews: [5, 36], savedBodyExact: true, sourcePartitionComplete: true,
    semanticReview: 'Every saved source/Wiki fragment independently reviewed in both coverage and fidelity directions with assigned PDF image evidence; source context and adjacent Wiki checked. This is LLM judgment, not a mathematical guarantee of semantic equivalence.',
    sourceArchive: archive, wikiIndex: path.join(wiki, '목차.md'), fullWiki: path.join(output, 'NIST-SP-800-53r5-한국어-Wiki-전체.md') };
  atomic(path.join(output, 'verification.json'), JSON.stringify(report, null, 2));
  atomic(path.join(output, '검증 결과.txt'), [
    'NIST SP 800-53 Rev. 5 전체 PDF → 한국어 Wiki 실제 LLM 검증', '',
    `PDF ${report.pages}쪽 / 책갈피 ${report.sections}개 구간 / Wiki ${report.wikiDocuments}개 문서`,
    `처리한 원문 ${report.sourceChars.toLocaleString()}자 / 저장된 Wiki ${report.wikiChars.toLocaleString()}자`,
    `최종 LLM 검토: ${report.reviewedFragments}개 구간의 누락 검사와 근거 검사 통과`,
    '원본 PDF와 기존 TXT의 SHA-256 변동 없음. 원문 구간 전체 대응 및 저장 본문 일치 확인.',
    'Wiki 본문에는 작성된 내용만 포함. 원본, 대응표, 검증 기록은 Source-and-verification에 별도 보관.',
    '의미 보존 판정은 전체 범위를 대상으로 한 LLM 검토 결과이며, 무오류의 수학적 보증은 아닙니다.', '',
    `원본 PDF SHA-256: ${report.sourcePdfHash}`, `원본 TXT SHA-256: ${originalTextHash}`
  ].join('\n'));
  console.log(JSON.stringify(report));
}
try { main(); } catch (error) { console.error(`EXPORT FAIL: ${error.stack}`); process.exitCode = 1; }
