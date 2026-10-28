const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { runDocumentOrganization } = require('../src/agentic/documentOrganization');
const { createOrganizationStore, hash, atomic } = require('../src/agentic/documentOrganizationStore');

// Negative real-model regression: the selected fixture deliberately contains
// PDF columns flattened without reliable cell boundaries. Do not use ordinary
// source files here: this evaluator expects an explicit reread requirement.
async function main() {
  const root = process.env.DOCUMENT_EVAL_ROOT;
  const sourcePath = process.env.DOCUMENT_EVAL_SOURCE;
  const baseUrl = process.env.REAL_LLM_BASE_URL;
  const model = process.env.REAL_LLM_MODEL;
  const expectReread = process.env.DOCUMENT_EXPECT_SOURCE_CONTEXT !== '0';
  assert(root && sourcePath && baseUrl && model);
  fs.mkdirSync(root, { recursive: true });
  const sourceHash = hash(fs.readFileSync(sourcePath));
  const options = { dataRoot: path.join(root, 'data'), threadId: 'source-layout', sessionId: 'source-layout',
    workspaceContext: { workspaceId: 'source-layout', workspaceRoot: root, policy: { readRoots: [root] } },
    runtime: { baseUrl, model, contextWindowProvider: 'lmstudio', contextWindowTokens: 32768, timeoutMs: 300000 },
    wikiConfig: { semanticSearchEnabled: false, embeddingProvider: 'disabled' },
    request: `"${sourcePath}" 전체를 한국어로 충실히 번역해 하나의 Wiki 문서로 작성해. 원문의 내용을 생략하거나 추정해서 추가하지 마. 원문과 대응표는 따로 보관해.`,
    onUsage: (row, phase) => fs.appendFileSync(path.join(root, 'responses.jsonl'), JSON.stringify({ phase, content: row.content, usage: row.usage }) + '\n'),
    onProgress: row => console.log(JSON.stringify({ phase: row.phase, cursor: row.completedChars, total: row.totalChars })) };
  let errorMessage = '';
  try { await runDocumentOrganization(options); } catch (error) { errorMessage = error.message; }
  const store = createOrganizationStore(options);
  const state = store.current();
  const result = { sourceHash, originalUnchanged: hash(fs.readFileSync(sourcePath)) === sourceHash,
    status: state?.status, cursor: state?.cursor, documents: state?.documents.length,
    error: errorMessage, archivePath: state ? store.directory(state.id) : null };
  atomic(path.join(root, 'evaluation.json'), JSON.stringify(result, null, 2));
  if (expectReread) {
    assert.match(errorMessage, /document_source_context_required/);
    assert.equal(state.status, 'pending');
    assert.equal(state.cursor, 0);
    assert.equal(state.documents.length, 0, 'Ambiguous source must not produce a purportedly verified Wiki');
  } else {
    assert.equal(errorMessage, '');
    assert.equal(state.status, 'complete');
    assert.equal(store.audit(state).complete, true);
  }
  assert(result.originalUnchanged);
  assert.equal(hash(fs.readFileSync(path.join(store.directory(state.id), 'source.original'))), sourceHash);
  console.log(JSON.stringify({ ok: true, ...result }));
}
main().catch(error => { console.error(`EVAL FAIL: ${error.stack}`); process.exitCode = 1; });
