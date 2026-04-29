/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const appText = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  const preloadText = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  const tabs = ['raw', 'wiki', 'drafts', 'query', 'lint', 'schema', 'index', 'log'];
  for (const tab of tabs) {
    assert(appText.includes(`data-knowledge-tab="${tab}"`), `missing wiki tab ${tab}`);
  }
  for (const tab of ['overview', 'graph', 'health']) {
    assert(!appText.includes(`data-knowledge-tab="${tab}"`), `extra wiki tab must not be exposed: ${tab}`);
  }
  assert(!appText.includes('data-knowledge-tab="docs"'), 'legacy docs tab must not be exposed in Knowledge UI');
  assert(!appText.includes('data-knowledge-tab="code"'), 'legacy code tab must not be exposed in Knowledge UI');
  const actions = [
    'data-wiki-add-raw',
    'data-wiki-materialize',
    'data-wiki-approve-selected-draft',
    'data-wiki-approve-draft',
    'data-wiki-reject-draft',
    'data-wiki-run-query',
    'data-wiki-run-lint'
  ];
  for (const action of actions) {
    assert(appText.includes(action), `missing UI action ${action}`);
  }
  for (const extraAction of [
    'data-wiki-suggest-split',
    'data-wiki-save-split',
    'data-wiki-replace-raw',
    'data-wiki-create-doc',
    'data-wiki-delete-doc',
    'data-wiki-export',
    'data-wiki-retry-vector',
    'data-wiki-rebuild-vector'
  ]) {
    assert(!appText.includes(extraAction), `extra Knowledge UI action must not be exposed: ${extraAction}`);
  }
  const apiMethods = [
    'wikiInit',
    'wikiListDocs',
    'wikiGetDoc',
    'wikiAddRawSource',
    'wikiCreateMaterializeDraft',
    'wikiApproveDraft',
    'wikiRejectDraft',
    'wikiQuery',
    'wikiLint'
  ];
  for (const method of apiMethods) {
    assert(preloadText.includes(method), `missing preload method ${method}`);
    assert(appText.includes(`.${method}`), `renderer does not use ${method}`);
  }
  assert(appText.includes('renderWikiKnowledgeWorkbench'), 'wiki workbench renderer missing');
  assert(appText.includes('renderWikiDraftDetail'), 'draft diff renderer missing');
  assert(appText.includes('renderWikiQueryPanel'), 'query panel renderer missing');
  assert(appText.includes('renderWikiLintPanel'), 'lint panel renderer missing');
  assert(appText.includes("out?.status === 'split_required' ? '' : 'Raw Source를 추가했습니다.'"), 'split-required raw add must not show success copy');
  assert(!appText.includes('knowledgeDocSearch'), 'legacy document search state must not remain in Knowledge UI');
  assert(!appText.includes('knowledgeCodeSearch'), 'legacy code search state must not remain in Knowledge UI');
  assert(!appText.includes('selectedCodeKind'), 'legacy code selection state must not remain in Knowledge UI');
  assert(!appText.includes('reconcileKnowledgeSelection'), 'legacy Knowledge selection reconciler must not remain');
  assert(!appText.includes('knowledgeModalHost'), 'legacy Knowledge add modal host must not remain');
  assert(!appText.includes('data-knowledge-open-modal'), 'legacy Knowledge modal opener must not remain');
  assert(!appText.includes('ingestActivityPanel'), 'legacy doc/code ingest activity panel must not remain in Knowledge UI');
  assert(!appText.includes('startDocIngestJobFlow'), 'legacy doc ingest flow must not remain in renderer Knowledge UI');
  assert(!appText.includes('startCodeIndexJobFlow'), 'legacy code index flow must not remain in renderer Knowledge UI');
  assert(!appText.includes('DOC INGEST'), 'legacy doc ingest card must not remain in renderer Knowledge UI');
  assert(!appText.includes('CODE INDEX'), 'legacy code index card must not remain in renderer Knowledge UI');
  assert(!/function renderKnowledgeWorkbench\(\) \{[\s\S]*data-doc-source-uri[\s\S]*function renderKnowledgeModal/.test(appText), 'legacy doc workbench fallback still reachable');
  assert(!/function renderKnowledgeModal\(\) \{[\s\S]*(data-doc-create|data-code-create)[\s\S]*function renderOpsSummary/.test(appText), 'legacy add document/code modal still reachable');
  console.log(JSON.stringify({ ok: true, tabs: tabs.length, actions: actions.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
