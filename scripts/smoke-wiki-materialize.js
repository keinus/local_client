/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const {
  initWiki,
  createWikiDoc,
  addRawSource,
  materializeDraftForRaw,
  listDraftSets,
  approveDraft,
  updateWikiDoc,
  getWikiDoc,
  getWikiDraft,
  listWikiDocs
} = require('../src/wikiStore');
const { assert, tempDataRoot, sampleRawMarkdown } = require('./wiki-smoke-utils');

function readFixture(name) {
  const filePath = path.join(__dirname, 'fixtures', 'wiki', name);
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-materialize');
  initWiki(dataRoot);
  createWikiDoc(dataRoot, {
    title: 'Existing Immutable Context',
    path: 'wiki/concepts/existing-immutable-context.md',
    summary: 'Existing related wiki context about immutable raw sources.',
    bodyMarkdown: '# Existing Immutable Context\n\nImmutable raw sources are already tracked as a reusable wiki concept.\n'
  });
  const raw = addRawSource(dataRoot, {
    title: 'Materialize Source',
    path: 'raw/materialize-source.md',
    bodyMarkdown: sampleRawMarkdown('Materialize Source')
  });
  const fixtureResponse = readFixture('materialize-transformer-response.json');
  const invalidResponse = readFixture('invalid-materialize-response.json');

  const docsBeforeDraft = listWikiDocs(dataRoot, { limit: 1000 }).length;
  const draft = materializeDraftForRaw(dataRoot, { rawDocId: raw.path, fixtureResponse });
  assert(draft.status === 'draft', 'draft status mismatch');
  assert(draft.provider === 'fixture', 'materialize should use fixture provider in smoke');
  assert(draft.context && draft.context.indexRead === true, 'materialize should read index.md');
  assert(draft.context && draft.context.overviewRead === true, 'materialize should read wiki/overview.md');
  assert(
    Array.isArray(draft.context.relatedPaths) && draft.context.relatedPaths.includes('wiki/concepts/existing-immutable-context.md'),
    'materialize should include related wiki pages in context'
  );
  assert(listWikiDocs(dataRoot, { limit: 1000 }).length === docsBeforeDraft, 'materialize draft should not change wiki_docs');
  assert(Array.isArray(draft.changes) && draft.changes.length >= 3, 'materialize should draft multiple page changes');
  assert(draft.changes.some((change) => change.target_path.startsWith('wiki/concepts/')), 'materialize should include a concept candidate');
  assert(draft.changes.some((change) => change.target_path === 'wiki/overview.md'), 'materialize should include overview candidate');
  assert(draft.changes.every((change) => change.diff_markdown), 'draft changes should include diff');
  assert(draft.changes.every((change) => typeof change.base_content_hash === 'string'), 'draft changes should include base hash');
  assert(draft.changes.every((change) => typeof change.draft_claims_json === 'string'), 'draft changes should include claims json');
  assert(draft.changes.every((change) => typeof change.draft_evidence_json === 'string'), 'draft changes should include evidence json');

  const draftsBeforeInvalid = listDraftSets(dataRoot, { limit: 100 }).length;
  let invalidRejected = false;
  try {
    materializeDraftForRaw(dataRoot, { rawDocId: raw.path, fixtureResponse: invalidResponse });
  } catch (err) {
    invalidRejected = String(err.message || '').includes('invalid_materialize_response');
  }
  assert(invalidRejected, 'invalid materialize fixture should fail validation');
  assert(listDraftSets(dataRoot, { limit: 100 }).length === draftsBeforeInvalid, 'invalid fixture should not create draft');

  const sourceSummaryChange = draft.changes.find((change) => String(change.target_path || '').startsWith('wiki/sources/'));
  const selectedApproved = approveDraft(dataRoot, { id: draft.id, selectedChangeIds: [sourceSummaryChange.id] });
  assert(selectedApproved.ok, 'selected approve should succeed');
  assert(selectedApproved.committed.length === 1, 'selected approve should commit one change');
  assert(selectedApproved.committed[0].startsWith('wiki/sources/'), 'selected approve target mismatch');

  const secondDraft = materializeDraftForRaw(dataRoot, { rawDocId: raw.path, fixtureResponse });
  const approved = approveDraft(dataRoot, { id: secondDraft.id });
  assert(approved.ok, 'approve all should succeed');
  assert(approved.committed.includes('wiki/overview.md'), 'overview update should be committed');
  assert(approved.committed.includes('wiki/concepts/immutable-raw-sources.md'), 'concept page should be committed');

  const docs = listWikiDocs(dataRoot, { layer: 'wiki', limit: 100 });
  const summary = docs.find((row) => row.path.startsWith('wiki/sources/'));
  assert(summary, 'source summary page missing after approve');
  const loaded = getWikiDoc(dataRoot, summary.path);
  assert(loaded.claims.length >= 1, 'approved summary should have claims');
  assert(loaded.evidence.length >= 1, 'approved summary should have evidence');
  assert(loaded.evidence[0].source_path === raw.path, 'evidence source_path mismatch');
  assert(Number(loaded.evidence[0].quote_offset) === 0, 'evidence quote_offset missing');
  assert(Number(loaded.evidence[0].source_revision) === 1, 'evidence source_revision missing');

  const conflictDraft = materializeDraftForRaw(dataRoot, { rawDocId: raw.path, fixtureResponse });
  const overviewChange = conflictDraft.changes.find((change) => change.target_path === 'wiki/overview.md');
  updateWikiDoc(dataRoot, 'wiki/overview.md', {
    bodyMarkdown: `${getWikiDoc(dataRoot, 'wiki/overview.md').body_markdown}\n\nManual edit before approve.\n`
  });
  let conflictOk = false;
  try {
    approveDraft(dataRoot, { id: conflictDraft.id, selectedChangeIds: [overviewChange.id] });
  } catch (err) {
    conflictOk = String(err.message || '').includes('draft_conflict');
  }
  assert(conflictOk, 'approve should reject stale base_content_hash conflicts');
  const conflicted = getWikiDraft(dataRoot, conflictDraft.id);
  assert(conflicted.status === 'conflict', 'conflict draft status should persist after failed approve');

  console.log(JSON.stringify({ ok: true, draft: draft.id, summary: summary.path }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
