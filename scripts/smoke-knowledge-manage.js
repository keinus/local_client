/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ingestText } = require('../src/docIngest');
const { indexRepo } = require('../src/codeIndexer');
const {
  listDocSources,
  updateDocSource,
  deleteDocSourceEntry,
  listManualCodeEntries,
  upsertManualCodeEntry,
  deleteManualCodeEntry,
  listIndexedRepos,
  removeIndexedRepo
} = require('../src/knowledgeManager');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  const ragConfig = offlineRagConfig();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-knowledge-'));
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-knowledge-repo-'));

  await ingestText({
    dataRoot,
    kbId: 'default',
    sourceUri: 'paste://doc-1',
    title: 'Original Doc',
    text: '# Title\n\nalpha beta gamma',
    docStoreMode: 'json_only',
    tags: ['ops'],
    ragConfig
  });

  let docs = listDocSources(dataRoot, 'default', { ragConfig });
  assert(docs.length === 1, `expected 1 doc source got ${docs.length}`);
  assert(docs[0].title === 'Original Doc', 'doc title mismatch');
  assert(docs[0].content_editable === true, 'paste doc should be editable');
  assert(docs[0].content.includes('# Title'), 'doc content should preserve markdown headings after ingest');
  assert(docs[0].reindex_required === false, 'matching doc rag config should not require reindex');

  await updateDocSource({
    dataRoot,
    kbId: 'default',
    sourceUri: 'paste://doc-1',
    title: 'Updated Doc',
    text: '## Updated\n\ndelta epsilon zeta',
    tags: ['ops', 'guide'],
    docStoreConfig: { docStoreMode: 'json_only', ragConfig }
  });

  docs = listDocSources(dataRoot, 'default', { ragConfig });
  assert(docs[0].title === 'Updated Doc', 'updated doc title mismatch');
  assert(docs[0].content.includes('## Updated'), 'updated doc heading should be preserved');
  assert(docs[0].content.includes('delta epsilon zeta'), 'updated doc content mismatch');
  assert((docs[0].tags || []).length === 2, 'updated doc tags mismatch');

  await deleteDocSourceEntry({
    dataRoot,
    kbId: 'default',
    sourceUri: 'paste://doc-1',
    docStoreMode: 'json_only'
  });
  docs = listDocSources(dataRoot, 'default', { ragConfig });
  assert(docs.length === 0, 'doc delete should remove source');

  let manual = await upsertManualCodeEntry({
    dataRoot,
    codeKbId: 'default',
    path: 'src/manual.js',
    startLine: 1,
    endLine: 2,
    language: 'javascript',
    symbols: 'manual token',
    snippet: 'const manual = 1;\nmanual;\n',
    ragConfig
  });
  assert(manual.entry_id, 'manual entry id missing');

  let manualList = listManualCodeEntries(dataRoot, 'default', { ragConfig });
  assert(manualList.length === 1, `expected 1 manual entry got ${manualList.length}`);
  assert(manualList[0].path === 'src/manual.js', 'manual path mismatch');
  assert(manualList[0].reindex_required === false, 'matching manual rag config should not require reindex');

  manual = await upsertManualCodeEntry({
    dataRoot,
    codeKbId: 'default',
    entryId: manual.entry_id,
    path: 'src/manual.js',
    startLine: 1,
    endLine: 3,
    language: 'javascript',
    symbols: 'manual updated',
    snippet: 'const manual = 2;\nmanual;\nmanual;\n',
    ragConfig
  });
  manualList = listManualCodeEntries(dataRoot, 'default', { ragConfig });
  assert(manualList[0].snippet.includes('manual = 2'), 'manual update mismatch');

  fs.writeFileSync(path.join(repoRoot, 'a.js'), 'const repo = 1;\nfunction read(){ return repo; }\n', 'utf8');
  const indexResult = await indexRepo({ dataRoot, codeKbId: 'default', repoRoot, ragConfig });
  assert(indexResult.files === 1, `repo index files mismatch ${indexResult.files}`);

  const repos = listIndexedRepos(dataRoot, 'default', { ragConfig });
  assert(repos.length === 1, `expected 1 indexed repo got ${repos.length}`);
  assert(repos[0].repo_root === path.resolve(repoRoot), 'repo root mismatch');
  assert(repos[0].reindex_required === false, 'matching repo rag config should not require reindex');

  const staleRagConfig = {
    ...ragConfig,
    embeddingProvider: 'openai_compatible',
    embeddingModel: 'text-embedding-3-small',
    embeddingVersion: '1'
  };
  const staleManualList = listManualCodeEntries(dataRoot, 'default', { ragConfig: staleRagConfig });
  const staleRepos = listIndexedRepos(dataRoot, 'default', { ragConfig: staleRagConfig });
  assert(staleManualList[0].reindex_required === true, 'changed embedding config should require manual code reindex');
  assert(staleRepos[0].reindex_required === true, 'changed embedding config should require repo reindex');

  manualList = listManualCodeEntries(dataRoot, 'default', { ragConfig });
  assert(manualList.length === 1, 'manual entry should survive repo indexing');
  assert(manualList[0].entry_id === manual.entry_id, 'manual entry id should persist after repo indexing');

  removeIndexedRepo({ dataRoot, codeKbId: 'default', repoRoot });
  assert(listIndexedRepos(dataRoot, 'default', { ragConfig }).length === 0, 'repo removal should clear indexed repo');
  assert(listManualCodeEntries(dataRoot, 'default', { ragConfig }).length === 1, 'manual entry should survive repo removal');

  deleteManualCodeEntry({ dataRoot, codeKbId: 'default', entryId: manual.entry_id });
  assert(listManualCodeEntries(dataRoot, 'default', { ragConfig }).length === 0, 'manual delete should clear entry');

  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
