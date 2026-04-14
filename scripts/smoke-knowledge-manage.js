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

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-knowledge-'));
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-knowledge-repo-'));

  await ingestText({
    dataRoot,
    kbId: 'default',
    sourceUri: 'paste://doc-1',
    title: 'Original Doc',
    text: '# Title\n\nalpha beta gamma',
    docStoreMode: 'json_only',
    tags: ['ops']
  });

  let docs = listDocSources(dataRoot, 'default');
  assert(docs.length === 1, `expected 1 doc source got ${docs.length}`);
  assert(docs[0].title === 'Original Doc', 'doc title mismatch');
  assert(docs[0].content_editable === true, 'paste doc should be editable');

  await updateDocSource({
    dataRoot,
    kbId: 'default',
    sourceUri: 'paste://doc-1',
    title: 'Updated Doc',
    text: 'delta epsilon zeta',
    tags: ['ops', 'guide'],
    docStoreConfig: { docStoreMode: 'json_only' }
  });

  docs = listDocSources(dataRoot, 'default');
  assert(docs[0].title === 'Updated Doc', 'updated doc title mismatch');
  assert(docs[0].content.includes('delta epsilon zeta'), 'updated doc content mismatch');
  assert((docs[0].tags || []).length === 2, 'updated doc tags mismatch');

  await deleteDocSourceEntry({
    dataRoot,
    kbId: 'default',
    sourceUri: 'paste://doc-1',
    docStoreMode: 'json_only'
  });
  docs = listDocSources(dataRoot, 'default');
  assert(docs.length === 0, 'doc delete should remove source');

  let manual = await upsertManualCodeEntry({
    dataRoot,
    codeKbId: 'default',
    path: 'src/manual.js',
    startLine: 1,
    endLine: 2,
    language: 'javascript',
    symbols: 'manual token',
    snippet: 'const manual = 1;\nmanual;\n'
  });
  assert(manual.entry_id, 'manual entry id missing');

  let manualList = listManualCodeEntries(dataRoot, 'default');
  assert(manualList.length === 1, `expected 1 manual entry got ${manualList.length}`);
  assert(manualList[0].path === 'src/manual.js', 'manual path mismatch');

  manual = await upsertManualCodeEntry({
    dataRoot,
    codeKbId: 'default',
    entryId: manual.entry_id,
    path: 'src/manual.js',
    startLine: 1,
    endLine: 3,
    language: 'javascript',
    symbols: 'manual updated',
    snippet: 'const manual = 2;\nmanual;\nmanual;\n'
  });
  manualList = listManualCodeEntries(dataRoot, 'default');
  assert(manualList[0].snippet.includes('manual = 2'), 'manual update mismatch');

  fs.writeFileSync(path.join(repoRoot, 'a.js'), 'const repo = 1;\nfunction read(){ return repo; }\n', 'utf8');
  const indexResult = await indexRepo({ dataRoot, codeKbId: 'default', repoRoot });
  assert(indexResult.files === 1, `repo index files mismatch ${indexResult.files}`);

  const repos = listIndexedRepos(dataRoot, 'default');
  assert(repos.length === 1, `expected 1 indexed repo got ${repos.length}`);
  assert(repos[0].repo_root === path.resolve(repoRoot), 'repo root mismatch');

  manualList = listManualCodeEntries(dataRoot, 'default');
  assert(manualList.length === 1, 'manual entry should survive repo indexing');
  assert(manualList[0].entry_id === manual.entry_id, 'manual entry id should persist after repo indexing');

  removeIndexedRepo({ dataRoot, codeKbId: 'default', repoRoot });
  assert(listIndexedRepos(dataRoot, 'default').length === 0, 'repo removal should clear indexed repo');
  assert(listManualCodeEntries(dataRoot, 'default').length === 1, 'manual entry should survive repo removal');

  deleteManualCodeEntry({ dataRoot, codeKbId: 'default', entryId: manual.entry_id });
  assert(listManualCodeEntries(dataRoot, 'default').length === 0, 'manual delete should clear entry');

  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
