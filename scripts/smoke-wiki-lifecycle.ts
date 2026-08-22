/* eslint-disable no-console */
const {
  initWiki,
  wikiDbPath,
  addRawSource,
  replaceRawSource,
  createWikiDoc,
  updateWikiDoc,
  moveWikiDoc,
  moveAndUpdateWikiDoc,
  reorderWikiDocs,
  deleteWikiDoc,
  deleteWikiFolder,
  getWikiDoc,
  searchWikiDocs,
  queryWiki,
  materializeRawSourceWithLlm,
  draftWikiEditWithLlm,
  createWikiChangeSet,
  getWikiChangeSet,
  applyWikiChangeSet,
  rejectWikiChangeSet,
  runWikiLint,
  rebuildWikiSearchIndex,
  retrySearchIndexQueue
} = require('../src/wikiStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function lifecycleClaim(source, suffix, text) {
  return {
    claimId: `claim-lifecycle-${suffix}`,
    text,
    type: 'assertion',
    confidence: 0.95,
    status: 'active'
  };
}

function lifecycleEvidence(source, suffix, claimId, quote) {
  return {
    claimId,
    evidenceId: `evidence-lifecycle-${suffix}`,
    sourcePath: source.path,
    sourceRevision: source.source_revision,
    sourceHash: source.content_hash,
    locator: `revision-${source.source_revision}`,
    quoteOffset: 0,
    quoteLength: quote.length,
    quote,
    confidence: 0.95
  };
}

function lintFindings(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.findings)) return result.findings;
  if (Array.isArray(result?.items)) return result.items;
  return [];
}

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-lifecycle');
  const config = {
    semanticSearchEnabled: false,
    annEnabled: false,
    embeddingProvider: 'disabled',
    searchSyncMode: 'manual',
    queryRawFallback: false
  };
  initWiki(dataRoot, config);

  const schemaV1 = getWikiDoc(dataRoot, 'schema.md', config);
  const schemaV2 = updateWikiDoc(dataRoot, schemaV1.id, {
    bodyMarkdown: `${schemaV1.body_markdown}\n- Lifecycle smoke schema rule.\n`,
    changeSummary: 'schema lifecycle rule'
  }, config);
  assert(schemaV2.body_markdown.includes('Lifecycle smoke schema rule'), 'schema.md should support direct reviewed edits');
  let protectedIndexError = '';
  try {
    moveWikiDoc(dataRoot, 'index.md', { newPath: 'wiki/index-moved.md' }, config);
  } catch (err) {
    protectedIndexError = String(err?.message || err || '');
  }
  assert(protectedIndexError.includes('wiki_system_page_move_blocked:index.md'), 'deterministic index must not be movable');
  let protectedLogError = '';
  try {
    deleteWikiDoc(dataRoot, 'log.md', config);
  } catch (err) {
    protectedLogError = String(err?.message || err || '');
  }
  assert(protectedLogError.includes('wiki_system_page_delete_blocked:log.md'), 'maintenance log must not be deletable');

  const rawV1 = addRawSource(dataRoot, {
    title: 'Lifecycle Source',
    path: 'raw/lifecycle-source.md',
    bodyMarkdown: '# Lifecycle Source\n\nVersion one says the lifecycle value is alpha.\n',
    tags: ['lifecycle']
  }, config);
  const v1Claim = lifecycleClaim(rawV1, 'v1', 'The lifecycle value is alpha.');
  const v1Evidence = lifecycleEvidence(rawV1, 'v1', v1Claim.claimId, 'Version one says the lifecycle value is alpha.');
  const wikiV1 = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'source_summary',
    category: 'sources',
    path: 'wiki/sources/lifecycle-source.md',
    title: 'Lifecycle Source Wiki',
    summary: 'The lifecycle value is alpha.',
    bodyMarkdown: '# Human Notes\n\nThis old manual section must be replaced.\n',
    tags: ['lifecycle'],
    managementMode: 'hybrid',
    sourcePath: rawV1.path,
    sourceRevision: rawV1.source_revision,
    sourceHash: rawV1.content_hash,
    claims: [v1Claim],
    evidence: [v1Evidence]
  }, config);
  const linkedV1 = getWikiDoc(dataRoot, wikiV1.path, config);
  assert(linkedV1.source_link_count === 1, 'initial Wiki should have one stable source link');
  assert(linkedV1.freshness_status === 'current', 'initial Wiki/source revision should be current');
  assert(linkedV1.management_mode === 'hybrid', 'Wiki should default to hybrid management');
  const initialProjection = await rebuildWikiSearchIndex(dataRoot, { reason: 'smoke_wiki_lifecycle' }, config);
  assert(initialProjection.ok, `initial LanceDB projection failed: ${JSON.stringify(initialProjection.warnings || [])}`);

  const rawV2 = replaceRawSource(dataRoot, {
    path: rawV1.path,
    title: rawV1.title,
    bodyMarkdown: '# Lifecycle Source\n\nVersion two says the lifecycle value is beta and adds a related concept.\n',
    expectedSourceRevision: rawV1.source_revision,
    baseContentHash: rawV1.content_hash,
    changeSummary: 'source v2'
  }, config);
  assert(rawV2.id === rawV1.id, 'source replace must preserve raw identity');
  assert(Number(rawV2.source_revision) === 2, 'source replace must increment source revision');
  const rawAfterReplace = getWikiDoc(dataRoot, rawV1.path, config);
  const staleWiki = getWikiDoc(dataRoot, wikiV1.path, config);
  assert(rawAfterReplace.wiki_link_count === 1, 'source replace must preserve Wiki links');
  assert(staleWiki.source_links[0].raw_revision === rawV1.source_revision, 'link should retain the last applied source revision before review');
  assert(staleWiki.freshness_status === 'needs_refresh', 'source replace must mark linked Wiki as needing refresh');
  const staleProjection = await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
  assert(staleProjection.ok, `stale LanceDB projection failed: ${JSON.stringify(staleProjection.errors || [])}`);
  const staleSearch = await searchWikiDocs(dataRoot, { query: 'lifecycle value alpha', semantic: false, limit: 10 }, config);
  assert(!staleSearch.some((row) => row.path === wikiV1.path), 'needs_refresh Wiki must be excluded from default search candidates');
  const staleQuery = await queryWiki(dataRoot, {
    question: 'What is the lifecycle value alpha?'
  }, config);
  assert(!staleQuery.citations.some((row) => row.path === wikiV1.path), 'needs_refresh Wiki must be excluded from query context');
  const optedInSearch = await searchWikiDocs(dataRoot, {
    query: 'lifecycle value alpha',
    semantic: false,
    limit: 10,
    includeNeedsRefreshInRag: true
  }, config);
  assert(optedInSearch.some((row) => row.path === wikiV1.path), 'explicit opt-in should include needs_refresh Wiki in search');
  const optedInQuery = await queryWiki(dataRoot, {
    question: 'What is the lifecycle value alpha?',
    includeNeedsRefreshInRag: true
  }, config);
  assert(optedInQuery.citations.some((row) => row.path === wikiV1.path), 'explicit opt-in should include needs_refresh Wiki in query context');
  assert(rawAfterReplace.body_markdown.includes('Version two says the lifecycle value is beta'), 'source replace should retain only the current Source body');

  const v2Claim = lifecycleClaim(rawV2, 'v2', 'The lifecycle value is beta.');
  const v2Evidence = lifecycleEvidence(rawV2, 'v2', v2Claim.claimId, 'Version two says the lifecycle value is beta and adds a related concept.');
  const materialized = await materializeRawSourceWithLlm(dataRoot, {
    path: rawV2.path,
    fixtureResponse: {
      summary: 'Update the stable source summary page.',
      changes: [{
        path: wikiV1.path,
        changeType: 'update',
        title: 'Lifecycle Source Wiki',
        type: 'source_summary',
        category: 'sources',
        summary: 'The lifecycle value is beta.',
        tags: ['lifecycle', 'beta'],
        bodyMarkdown: '# Lifecycle Source Wiki\n\nThe lifecycle value is beta.\n',
        claims: [v2Claim],
        evidence: [v2Evidence]
      }]
    }
  }, config);
  assert(materialized.documents.length === 1, 'materialize must keep one stable primary document');
  assert(materialized.changeSet.status === 'draft', 'materialize must wait for explicit review');
  const draft = getWikiChangeSet(dataRoot, { changeSetId: materialized.changeSet.id }, config);
  assert(draft.documents.length === 1, 'persisted change set should retain one stable primary document');
  const draftUpdate = draft.document;
  assert(draftUpdate.base?.bodyMarkdown.includes('This old manual section must be replaced.'), 'change-set review must retain the exact base snapshot');
  assert(draftUpdate.current?.bodyMarkdown.includes('This old manual section must be replaced.'), 'change-set review must expose the current snapshot');
  assert(draftUpdate.proposed?.bodyMarkdown.includes('value is beta'), 'change-set review must expose the proposed snapshot');
  assert(Number(draftUpdate.baseRevision || 0) > 0, 'change-set review must persist the base revision');

  const beforeEditedApply = getWikiDoc(dataRoot, wikiV1.path, config);
  const applied = applyWikiChangeSet(dataRoot, {
    changeSetId: draft.id,
    document: {
      itemId: draft.document.itemId,
      title: 'Reviewed Lifecycle Wiki',
      summary: 'User-reviewed summary.',
      tags: ['reviewed', 'lifecycle'],
      bodyMarkdown: '# Reviewed Lifecycle Wiki\n\nUser repaired the missing lifecycle detail.\n'
    },
    reviewNote: 'reviewed in draft editor'
  }, config);
  assert(applied.ok && applied.status === 'applied', 'reviewed change set should apply atomically');
  const syncedWiki = getWikiDoc(dataRoot, wikiV1.path, config);
  assert(syncedWiki.title === 'Reviewed Lifecycle Wiki', 'edited apply should replace the Wiki title');
  assert(syncedWiki.summary === 'User-reviewed summary.', 'edited apply should replace the Wiki summary');
  assert(JSON.stringify(syncedWiki.tags) === JSON.stringify(['reviewed', 'lifecycle']), 'edited apply should replace Wiki tags');
  assert(syncedWiki.body_markdown === '# Reviewed Lifecycle Wiki\n\nUser repaired the missing lifecycle detail.\n', 'edited apply should fully replace the Wiki body');
  assert(!syncedWiki.body_markdown.includes('This old manual section must be replaced.'), 'edited apply must remove prior manual Wiki content');
  assert(Number(syncedWiki.revision) === Number(beforeEditedApply.revision) + 1, 'edited apply should increment the Wiki revision exactly once');
  assert(syncedWiki.claims.some((claim) => claim.claim_id === v2Claim.claimId), 'applied update should retain the proposed lifecycle claim');
  assert(syncedWiki.evidence.some((evidence) => evidence.claim_id === v2Claim.claimId), 'applied update should retain evidence for the proposed lifecycle claim');
  assert(Number(syncedWiki.evidence[0].source_revision) === Number(rawV2.source_revision), 'evidence should sync to the applied source revision');
  assert(syncedWiki.evidence[0].source_hash === rawV2.content_hash, 'evidence should sync to the applied source hash');
  assert(Number(syncedWiki.source_links[0].raw_revision) === Number(rawV2.source_revision), 'source link should sync to the applied revision');
  assert(syncedWiki.source_links[0].raw_hash === rawV2.content_hash, 'source link should sync to the applied hash');
  assert(syncedWiki.freshness_status === 'current', 'applied Wiki should return to current freshness');
  assert(getWikiChangeSet(dataRoot, draft.id, config).reviewNote === 'reviewed in draft editor', 'apply should persist the reviewer note');
  assert(getWikiChangeSet(dataRoot, draft.id, config).coverage.status !== 'complete', 'edited apply should preserve advisory incomplete coverage');
  assert(getWikiDoc(dataRoot, rawV2.path, config).body_markdown.includes('Version two says the lifecycle value is beta'), 'edited apply must not modify Raw Source content');
  const appliedProjection = await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
  assert(appliedProjection.ok, `applied LanceDB projection failed: ${JSON.stringify(appliedProjection.errors || [])}`);
  const currentSearch = await searchWikiDocs(dataRoot, { query: 'reviewed lifecycle', semantic: false, limit: 10 }, config);
  assert(currentSearch.some((row) => row.path === syncedWiki.path), 'current Wiki should return to default search after apply');
  const currentQuery = await queryWiki(dataRoot, {
    question: 'What was reviewed in the lifecycle Wiki?'
  }, config);
  assert(currentQuery.citations.some((row) => row.path === syncedWiki.path), 'current Wiki should return to query context after apply');
  const indexAfterApply = getWikiDoc(dataRoot, 'index.md', config);
  const logAfterApply = getWikiDoc(dataRoot, 'log.md', config);
  assert(indexAfterApply.body_markdown.includes(`[[${syncedWiki.path}|`), 'deterministic index should link the applied source-summary page');
  assert(logAfterApply.body_markdown.includes(`change set ${draft.id}`), 'Wiki log should retain the change-set apply entry');

  let missingPrimaryError = '';
  try {
    await materializeRawSourceWithLlm(dataRoot, {
      path: rawV2.path,
      fixtureResponse: {
        changes: [{
          path: 'wiki/concepts/unrelated-retarget.md',
          changeType: 'create',
          title: 'Unrelated Retarget',
          type: 'concept',
          category: 'concepts',
          summary: 'Must not be retargeted onto the linked primary page.',
          bodyMarkdown: '# Unrelated Retarget\n'
        }]
      }
    }, config);
  } catch (err) {
    missingPrimaryError = String(err?.message || err || '');
  }
  assert(missingPrimaryError.includes('primary_target_required'), 'source materialize must reject a response that omits the stable primary target');
  let aiRetargetError = '';
  try {
    await draftWikiEditWithLlm(dataRoot, {
      path: syncedWiki.path,
      instruction: 'Update the existing page only.',
      fixtureResponse: {
        changes: [{
          path: 'wiki/concepts/ai-retarget.md',
          changeType: 'create',
          title: 'AI Retarget',
          type: 'concept',
          category: 'concepts',
          summary: 'Wrong target.',
          bodyMarkdown: '# AI Retarget\n'
        }]
      }
    }, config);
  } catch (err) {
    aiRetargetError = String(err?.message || err || '');
  }
  assert(aiRetargetError.includes('primary_target_required'), 'AI Wiki edit must not retarget another page body onto the selected page');

  const directCompatibilitySet = createWikiChangeSet(dataRoot, {
    title: 'Direct Source promotion compatibility',
    provider: 'manual',
    sourceRawDocId: rawV2.id,
    sourcePath: rawV2.path,
    sourceRevision: rawV2.source_revision,
    sourceHash: rawV2.content_hash,
    documents: [{
      targetPath: 'wiki/sources/direct-compatibility.md',
      changeType: 'create',
      title: 'Direct Compatibility',
      type: 'source_summary',
      category: 'sources',
      summary: 'Direct promotion retains legacy review apply.',
      tags: ['direct', 'compatibility'],
      bodyMarkdown: '# Direct Compatibility\n\nDirect Source promotion applies without a document override.\n',
      sourceLinks: [{
        sourcePath: rawV2.path,
        sourceRevision: rawV2.source_revision,
        sourceHash: rawV2.content_hash,
        linkType: 'source'
      }]
    }]
  }, config);
  const directCompatibilityApply = applyWikiChangeSet(dataRoot, {
    changeSetId: directCompatibilitySet.id,
    includedItemIds: [directCompatibilitySet.items[0].itemId]
  }, config);
  assert(directCompatibilityApply.status === 'applied', 'direct Source promotion should retain legacy selected-item apply');
  assert(
    getWikiDoc(dataRoot, 'wiki/sources/direct-compatibility.md', config)?.body_markdown.includes('without a document override'),
    'direct Source promotion should persist its reviewed proposal unchanged'
  );

  const aiCompatibilityClaim = lifecycleClaim(rawV2, 'ai-compatibility', 'Version two says the lifecycle value is beta and adds a related concept.');
  const aiCompatibilityDraft = await draftWikiEditWithLlm(dataRoot, {
    path: 'wiki/sources/direct-compatibility.md',
    instruction: 'Add the reviewed AI compatibility detail.',
    fixtureResponse: {
      path: 'wiki/sources/direct-compatibility.md',
      changeType: 'update',
      title: 'Direct and AI Compatibility',
      type: 'source_summary',
      category: 'sources',
      summary: 'AI edit retains legacy review apply.',
      tags: ['ai', 'compatibility'],
      bodyMarkdown: '# Direct and AI Compatibility\n\nAI edit applies the persisted proposal without a document override.\n\nVersion two says the lifecycle value is beta and adds a related concept.\n',
      claims: [aiCompatibilityClaim],
      evidence: [lifecycleEvidence(
        rawV2,
        'ai-compatibility',
        aiCompatibilityClaim.claimId,
        'Version two says the lifecycle value is beta and adds a related concept.'
      )]
    }
  }, config);
  assert(Number(aiCompatibilityDraft.changeSet.coverage?.version || 0) === 0, 'AI edit drafts should remain outside the materialize-only editable review');
  const aiCompatibilityApply = applyWikiChangeSet(dataRoot, {
    changeSetId: aiCompatibilityDraft.changeSet.id,
    includedItemIds: [aiCompatibilityDraft.changeSet.items[0].itemId]
  }, config);
  assert(aiCompatibilityApply.status === 'applied', 'AI edit should retain legacy selected-item apply');
  assert(
    getWikiDoc(dataRoot, 'wiki/sources/direct-compatibility.md', config)?.title === 'Direct and AI Compatibility',
    'AI edit should apply the persisted title through the legacy path'
  );

  const multiCompatibilitySet = createWikiChangeSet(dataRoot, {
    title: 'Persisted multi-item compatibility',
    documents: [{
      targetPath: 'wiki/concepts/multi-compatibility-a.md',
      changeType: 'create',
      title: 'Multi Compatibility A',
      type: 'concept',
      category: 'concepts',
      bodyMarkdown: '# Multi Compatibility A\n'
    }, {
      targetPath: 'wiki/concepts/multi-compatibility-b.md',
      changeType: 'create',
      title: 'Multi Compatibility B',
      type: 'concept',
      category: 'concepts',
      bodyMarkdown: '# Multi Compatibility B\n'
    }]
  }, config);
  const multiCompatibilityApply = applyWikiChangeSet(dataRoot, {
    changeSetId: multiCompatibilitySet.id,
    includedItemIds: multiCompatibilitySet.items.map((item) => item.itemId)
  }, config);
  assert(multiCompatibilityApply.appliedDocs.length === 2, 'persisted multi-item set should apply every selected legacy item');
  assert(getWikiDoc(dataRoot, 'wiki/concepts/multi-compatibility-a.md', config), 'multi-item apply should create the first reviewed Wiki');
  assert(getWikiDoc(dataRoot, 'wiki/concepts/multi-compatibility-b.md', config), 'multi-item apply should create the second reviewed Wiki');

  const manualBody = `${syncedWiki.body_markdown}\nHuman-curated wording must survive later review.\n`;
  const manuallyEdited = updateWikiDoc(dataRoot, syncedWiki.id, {
    bodyMarkdown: manualBody,
    changeSummary: 'human wording'
  }, config);
  const afterManual = getWikiDoc(dataRoot, syncedWiki.id, config);
  assert(afterManual.body_markdown.includes('Human-curated wording'), 'manual Wiki edit should be stored');
  assert(afterManual.claims[0].claim_id === v2Claim.claimId, 'manual body edit should preserve structured claims');
  assert(afterManual.evidence[0].source_hash === rawV2.content_hash, 'manual body edit should preserve evidence provenance');
  assert(Number(afterManual.revision) > Number(syncedWiki.revision), 'manual Wiki edit should still increment lightweight revision metadata');
  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(dataRoot, config));
  const historyTable = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'wiki_revisions'"
  ).get();
  db.close();
  assert(!historyTable, 'wiki_revisions must not exist after current-only migration');

  const orphan = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/lifecycle-orphan.md',
    title: 'Lifecycle Orphan',
    bodyMarkdown: '# Lifecycle Orphan\n\nThis page intentionally has no source link.\n'
  }, config);
  const lint = runWikiLint(dataRoot, { path: orphan.path }, config);
  const findings = lintFindings(lint);
  assert(findings.length > 0, 'Wiki lint should return persisted findings');
  assert(findings.some((finding) => finding.path === orphan.path), 'Wiki lint should identify the orphan test page');
  assert(findings.every((finding) => finding.code && finding.severity && finding.message), 'lint findings should be actionable records');
  assert(getWikiDoc(dataRoot, 'log.md', config).body_markdown.includes('lint | Wiki maintenance'), 'Wiki log should retain lint runs');

  const schemaBad = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'not_allowed',
    category: 'not_allowed',
    path: 'wiki/concepts/schema-bad.md',
    title: 'Schema Bad',
    summary: '',
    bodyMarkdown: '# Schema Bad\n'
  }, config);
  const scopedLint = runWikiLint(dataRoot, { paths: [schemaBad.path], layer: 'wiki' }, config);
  assert(scopedLint.scope.paths.length === 1 && scopedLint.scope.paths[0] === schemaBad.path, 'lint should report the applied path scope');
  assert(scopedLint.findings.every((finding) => finding.path === schemaBad.path), 'path-scoped lint must not leak findings from other pages');
  assert(scopedLint.findings.some((finding) => finding.code === 'schema_violation' && finding.meta?.field === 'type'), 'schema lint should enforce allowed types');
  assert(scopedLint.findings.some((finding) => finding.code === 'schema_violation' && finding.meta?.field === 'summary'), 'schema lint should enforce required summary');

  let invalidManagementError = '';
  try {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      category: 'concepts',
      path: 'wiki/concepts/invalid-management.md',
      title: 'Invalid Management',
      summary: 'Invalid mode.',
      managementMode: 'source',
      bodyMarkdown: '# Invalid Management\n'
    }, config);
  } catch (err) {
    invalidManagementError = String(err?.message || err || '');
  }
  assert(invalidManagementError.includes('invalid_wiki_management_mode'), 'Wiki management mode must be validated');
  let fixedRawManagementError = '';
  try {
    createWikiDoc(dataRoot, {
      layer: 'raw',
      type: 'source',
      path: 'raw/invalid-management.md',
      title: 'Invalid Raw Management',
      managementMode: 'hybrid',
      bodyMarkdown: '# Invalid Raw Management\n'
    }, config);
  } catch (err) {
    fixedRawManagementError = String(err?.message || err || '');
  }
  assert(fixedRawManagementError.includes('wiki_management_mode_fixed:raw:source'), 'Raw management mode must remain fixed to source');

  const conflictFreshnessPage = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    category: 'concepts',
    path: 'wiki/concepts/conflict-freshness.md',
    title: 'Conflict Freshness Marker',
    summary: 'Conflict freshness pages must not enter RAG.',
    freshnessStatus: 'conflict',
    bodyMarkdown: '# Conflict Freshness Marker\n\nUnique conflict-only retrieval token zephyrcollision.\n'
  }, config);
  const conflictProjection = await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
  assert(conflictProjection.ok, `conflict LanceDB projection failed: ${JSON.stringify(conflictProjection.errors || [])}`);
  const conflictSearch = await searchWikiDocs(dataRoot, {
    query: 'zephyrcollision',
    semantic: false,
    includeNeedsRefreshInRag: true
  }, config);
  assert(!conflictSearch.some((row) => row.path === conflictFreshnessPage.path), 'conflict freshness must remain excluded even when stale opt-in is enabled');
  runWikiLint(dataRoot, { path: conflictFreshnessPage.path }, config);
  assert(getWikiDoc(dataRoot, conflictFreshnessPage.path, config).freshness_status === 'conflict', 'lint must not reset conflict freshness to current');

  const beforeConflict = getWikiDoc(dataRoot, syncedWiki.path, config);
  const conflictSet = createWikiChangeSet(dataRoot, {
    title: 'Atomic conflict smoke',
    documents: [{
      targetPath: 'wiki/concepts/should-not-apply.md',
      changeType: 'create',
      title: 'Should Not Apply',
      type: 'concept',
      bodyMarkdown: '# Should Not Apply\n\nAtomic conflict validation must prevent this create.\n'
    }, {
      targetPath: syncedWiki.path,
      targetDocId: syncedWiki.id,
      changeType: 'update',
      title: syncedWiki.title,
      type: syncedWiki.type,
      category: syncedWiki.category,
      summary: syncedWiki.summary,
      tags: syncedWiki.tags,
      bodyMarkdown: '# Conflicting LLM Body\n',
      claims: syncedWiki.claims,
      evidence: syncedWiki.evidence,
      sourceLinks: syncedWiki.source_links
    }]
  }, config);
  updateWikiDoc(dataRoot, syncedWiki.id, {
    bodyMarkdown: `${beforeConflict.body_markdown}\nConcurrent manual edit.\n`,
    changeSummary: 'concurrent manual edit'
  }, config);
  let conflictError = null;
  try {
    applyWikiChangeSet(dataRoot, { changeSetId: conflictSet.id }, config);
  } catch (err) {
    conflictError = err;
  }
  assert(String(conflictError?.message || '').includes('wiki_change_set_conflict'), 'stale base revision should reject the whole change set');
  assert(getWikiDoc(dataRoot, 'wiki/concepts/should-not-apply.md', config) == null, 'conflicted change set must not partially apply earlier items');
  const persistedConflict = getWikiChangeSet(dataRoot, conflictSet.id, config);
  assert(persistedConflict.status === 'conflict', 'conflicted change set should persist an explicit conflict state');
  assert(persistedConflict.items.some((item) => item.status === 'conflict' && item.error), 'conflict details should persist on affected change-set items');
  const conflictedUpdate = persistedConflict.items.find((item) => item.targetPath === syncedWiki.path);
  assert(conflictedUpdate.base?.bodyMarkdown !== conflictedUpdate.current?.bodyMarkdown, 'hydrated conflict review should expose base versus current');
  assert(conflictedUpdate.proposed?.bodyMarkdown.includes('Conflicting LLM Body'), 'hydrated conflict review should retain the proposed body');
  assert(getWikiDoc(dataRoot, syncedWiki.path, config).body_markdown.includes('Concurrent manual edit'), 'conflict handling must preserve the concurrent manual edit');

  const rejectBase = getWikiDoc(dataRoot, syncedWiki.path, config);
  const rejectedSet = createWikiChangeSet(dataRoot, {
    title: 'Reject smoke',
    documents: [{
      targetPath: rejectBase.path,
      targetDocId: rejectBase.id,
      changeType: 'update',
      title: rejectBase.title,
      type: rejectBase.type,
      category: rejectBase.category,
      summary: rejectBase.summary,
      tags: rejectBase.tags,
      bodyMarkdown: '# Rejected Body\n'
    }]
  }, config);
  const rejected = rejectWikiChangeSet(dataRoot, { changeSetId: rejectedSet.id, reason: 'reviewer rejected content' }, config);
  assert(rejected.status === 'rejected', 'reviewer should be able to reject a change set');
  assert(rejected.rejectionReason === 'reviewer rejected content', 'rejection reason should persist');
  assert(rejected.items.every((item) => item.status === 'rejected'), 'reject should retain per-item review status');
  assert(getWikiDoc(dataRoot, rejectBase.path, config).content_hash === rejectBase.content_hash, 'rejected change set must not modify Wiki content');

  const preconditionRawV1 = addRawSource(dataRoot, {
    title: 'Apply Precondition Source',
    path: 'raw/apply-precondition.md',
    bodyMarkdown: '# Apply Precondition Source\n\nRevision one contains apply guard evidence.\n'
  }, config);
  const preconditionDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: preconditionRawV1.path,
    fixtureResponse: {
      path: 'wiki/sources/apply-precondition.md',
      title: 'Apply Precondition Wiki',
      type: 'source_summary',
      category: 'sources',
      summary: 'Revision one apply guard.',
      bodyMarkdown: '# Apply Precondition Wiki\n\nRevision one apply guard.\n'
    }
  }, config);
  const preconditionRawV2 = replaceRawSource(dataRoot, {
    path: preconditionRawV1.path,
    bodyMarkdown: '# Apply Precondition Source\n\nRevision two changed before draft approval.\n',
    expectedSourceRevision: preconditionRawV1.source_revision,
    baseContentHash: preconditionRawV1.content_hash
  }, config);
  let sourceConflictError = null;
  try {
    applyWikiChangeSet(dataRoot, { changeSetId: preconditionDraft.changeSet.id }, config);
  } catch (err) {
    sourceConflictError = err;
  }
  assert(sourceConflictError?.conflicts?.some((item) => item.kind === 'source'), 'apply must revalidate source identity/revision/hash');
  assert(getWikiDoc(dataRoot, 'wiki/sources/apply-precondition.md', config) == null, 'source conflict must prevent all draft writes');
  assert(getWikiChangeSet(dataRoot, preconditionDraft.changeSet.id, config).status === 'conflict', 'source conflict must persist on the change set');
  assert(Number(preconditionRawV2.source_revision) === 2, 'source precondition smoke should advance to revision two');

  const invalidEvidenceSet = createWikiChangeSet(dataRoot, {
    title: 'Invalid provenance smoke',
    sourceRawDocId: preconditionRawV2.id,
    sourcePath: preconditionRawV2.path,
    sourceRevision: preconditionRawV2.source_revision,
    sourceHash: preconditionRawV2.content_hash,
    documents: [{
      targetPath: 'wiki/concepts/fabricated-evidence.md',
      changeType: 'create',
      title: 'Fabricated Evidence',
      type: 'concept',
      category: 'concepts',
      summary: 'Must not apply fabricated evidence.',
      bodyMarkdown: '# Fabricated Evidence\n',
      claims: [{ claimId: 'claim-fabricated', text: 'Fabricated claim.' }],
      evidence: [{
        claimId: 'claim-fabricated',
        evidenceId: 'ev-fabricated',
        sourcePath: preconditionRawV2.path,
        sourceRevision: preconditionRawV2.source_revision,
        sourceHash: preconditionRawV2.content_hash,
        locator: 'body',
        quote: 'This quote does not exist in the source.'
      }],
      sourceLinks: [{
        sourcePath: preconditionRawV2.path,
        sourceRevision: preconditionRawV2.source_revision,
        sourceHash: preconditionRawV2.content_hash
      }]
    }]
  }, config);
  let provenanceError = null;
  try {
    applyWikiChangeSet(dataRoot, { changeSetId: invalidEvidenceSet.id }, config);
  } catch (err) {
    provenanceError = err;
  }
  assert(provenanceError?.conflicts?.some((item) => item.kind === 'evidence' && item.reason.includes('quote_not_in_source')), 'apply must reject fabricated evidence quotes');
  assert(getWikiDoc(dataRoot, 'wiki/concepts/fabricated-evidence.md', config) == null, 'invalid provenance must not create a Wiki page');

  const atomicTarget = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    category: 'concepts',
    path: 'wiki/concepts/atomic-target.md',
    title: 'Atomic Target',
    summary: 'Original atomic body.',
    bodyMarkdown: '# Atomic Target\n\nOriginal atomic body.\n'
  }, config);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    category: 'concepts',
    path: 'wiki/concepts/atomic-duplicate.md',
    title: 'Atomic Duplicate',
    summary: 'Duplicate target.',
    bodyMarkdown: '# Atomic Duplicate\n'
  }, config);
  let atomicMoveError = '';
  try {
    moveAndUpdateWikiDoc(dataRoot, atomicTarget.id, {
      newPath: 'wiki/concepts/atomic-duplicate.md',
      bodyMarkdown: '# Atomic Target\n\nThis must roll back.\n',
      summary: 'This must roll back.',
      expectedRevision: atomicTarget.revision,
      baseContentHash: atomicTarget.content_hash,
      expectedPath: atomicTarget.path
    }, config);
  } catch (err) {
    atomicMoveError = String(err?.message || err || '');
  }
  assert(atomicMoveError.includes('wiki_path_exists'), 'atomic move/update should report duplicate target');
  const atomicAfterFailure = getWikiDoc(dataRoot, atomicTarget.path, config);
  assert(atomicAfterFailure.content_hash === atomicTarget.content_hash && atomicAfterFailure.revision === atomicTarget.revision, 'failed move must roll back body and revision');
  const atomicMoved = moveAndUpdateWikiDoc(dataRoot, atomicTarget.id, {
    newPath: 'wiki/concepts/atomic-moved.md',
    bodyMarkdown: '# Atomic Target\n\nUpdated and moved atomically.\n',
    summary: 'Updated and moved atomically.',
    expectedRevision: atomicTarget.revision,
    baseContentHash: atomicTarget.content_hash,
    expectedPath: atomicTarget.path,
    editOrigin: 'manual',
    changeSummary: 'atomic move smoke'
  }, config);
  assert(atomicMoved.atomic && atomicMoved.moved && atomicMoved.path === 'wiki/concepts/atomic-moved.md', 'atomic move/update should return its final path');
  assert(atomicMoved.revision === atomicTarget.revision + 1, 'atomic move/update should create exactly one target revision');
  assert(getWikiDoc(dataRoot, atomicTarget.path, config) == null, 'successful atomic move should remove the old path');
  const partialBefore = getWikiDoc(dataRoot, atomicMoved.id, config);
  const partialAfter = updateWikiDoc(dataRoot, atomicMoved.id, { summary: 'Only the summary changed.' }, config);
  assert(partialAfter.body_markdown === partialBefore.body_markdown, 'partial update must preserve omitted body markdown');
  assert(
    partialAfter.tags_json === partialBefore.tags_json,
    `partial update must preserve omitted tags: ${JSON.stringify({ before: partialBefore.tags_json, after: partialAfter.tags_json })}`
  );
  assert(partialAfter.status === partialBefore.status, 'partial update must preserve omitted status');

  const reorderA = createWikiDoc(dataRoot, {
    layer: 'wiki', type: 'concept', category: 'concepts', path: 'wiki/concepts/reorder-a.md',
    title: 'Reorder A', summary: 'Reorder A.', bodyMarkdown: '# Reorder A\n'
  }, config);
  const reorderB = createWikiDoc(dataRoot, {
    layer: 'wiki', type: 'concept', category: 'concepts', path: 'wiki/concepts/reorder-b.md',
    title: 'Reorder B', summary: 'Reorder B.', bodyMarkdown: '# Reorder B\n'
  }, config);
  reorderWikiDocs(dataRoot, { items: [
    { id: reorderA.id, category: 'concepts', sortOrder: 20 },
    { id: reorderB.id, category: 'concepts', sortOrder: 10 }
  ] }, config);
  const reorderedA = getWikiDoc(dataRoot, reorderA.id, config);
  const reorderedIndex = getWikiDoc(dataRoot, 'index.md', config).body_markdown;
  assert(reorderedA.revision === reorderA.revision + 1, 'reorder should record a document revision');
  assert(reorderedIndex.indexOf('[[wiki/concepts/reorder-b.md|') < reorderedIndex.indexOf('[[wiki/concepts/reorder-a.md|'), 'reorder should rebuild deterministic index ordering');

  const deletedRaw = addRawSource(dataRoot, {
    title: 'Deleted Dependency',
    path: 'raw/deletion/dependency.md',
    bodyMarkdown: '# Deleted Dependency\n\nDependency tombstone quote.\n'
  }, config);
  const deletedClaim = lifecycleClaim(deletedRaw, 'deleted', 'Dependency tombstone quote.');
  const deletedWiki = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'source_summary',
    category: 'sources',
    path: 'wiki/sources/deleted-dependency.md',
    title: 'Deleted Dependency Wiki',
    summary: 'Dependency tombstone quote.',
    bodyMarkdown: '# Deleted Dependency Wiki\n\nDependency tombstone quote.\n',
    sourcePath: deletedRaw.path,
    sourceRevision: deletedRaw.source_revision,
    sourceHash: deletedRaw.content_hash,
    claims: [deletedClaim],
    evidence: [lifecycleEvidence(deletedRaw, 'deleted', deletedClaim.claimId, 'Dependency tombstone quote.')]
  }, config);
  deleteWikiFolder(dataRoot, { path: 'raw/deletion', layer: 'raw' }, config);
  assert(getWikiDoc(dataRoot, deletedRaw.path, config) == null, 'raw folder delete should remove the raw document');
  const tombstonedWiki = getWikiDoc(dataRoot, deletedWiki.path, config);
  assert(tombstonedWiki.source_link_count === 1 && tombstonedWiki.source_links[0].raw_exists === 0, 'raw deletion must preserve a source-link tombstone');
  assert(tombstonedWiki.freshness_status === 'needs_refresh', 'raw deletion must mark linked Wiki stale');
  const deletionProjection = await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
  assert(deletionProjection.ok, `deletion LanceDB projection failed: ${JSON.stringify(deletionProjection.errors || [])}`);
  const deletedSearch = await searchWikiDocs(dataRoot, { query: 'Dependency tombstone quote', semantic: false }, config);
  assert(!deletedSearch.some((row) => row.path === deletedWiki.path), 'missing raw dependency must exclude Wiki from default RAG');
  const deletedLint = runWikiLint(dataRoot, { path: deletedWiki.path }, config);
  assert(deletedLint.findings.some((finding) => finding.code === 'stale_dependency' && finding.meta?.sourceExists === false), 'lint must report missing raw evidence/source links');

  console.log(JSON.stringify({
    ok: true,
    rawId: rawV2.id,
    sourceRevision: rawV2.source_revision,
    appliedDocuments: applied.appliedDocs.length,
    currentRevision: afterManual.revision,
    lintFindings: findings.length
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
