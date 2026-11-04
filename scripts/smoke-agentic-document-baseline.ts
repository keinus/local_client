const assert = require('node:assert/strict');
const path = require('node:path');
const { completionFixture } = require('./fixtures/completion-runtime');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');

async function main() {
  const failures = [];
  const check = async (name, run) => {
    try { await run(); console.log(`PASS: ${name}`); }
    catch (error) { failures.push(name); console.error(`SMOKE FAIL: ${name}: ${error.message}`); }
  };
  const source = '# Policy\nKeep logs 30 days; legal holds postpone deletion.\n';
  const output = '# Guide\n- Keep logs 30 days.\n- Legal holds postpone deletion.\n';
  const originalTexts = runtime => runtime.documentOriginalIds.map(id => runtime.sourceEvidence.get(id));
  const fixture = (files = {}, baselinePaths = []) => completionFixture([{ kind: 'artifact', path: 'guide.md' }], {
    files: { 'source.md': source, ...files }, documentReview: { mode: 'reorganize', sourcePaths: ['source.md'], resultPaths: ['guide.md'], baselinePaths },
    documentReviewer: input => ({ status: 'pass', summary: 'Compare fixture sources and result.', issues: [],
      evidence: input.manifest.map(row => ({ sourceId: row.sourceId, start: 0, end: row.totalChars })) })
  });
  for (const absolute of [false, true]) await check(`new output rereads and rewrites never become originals (absolute=${absolute})`, async () => {
    const f = await fixture();
    const target = absolute ? path.join(f.root, 'guide.md') : 'guide.md';
    await f.run('write_file', { path: target, content: output });
    await f.run('read_file', { path: 'guide.md' });
    const written = f.runtime.sourceEvidence.manifest().find(row => row.path === 'guide.md' && row.contentHash);
    await f.run('read_source', { sourceId: written.sourceId });
    await f.run('write_file', { path: target, content: output + '\n' });
    assert.deepEqual(originalTexts(f.runtime).map(row => row.path), ['source.md']);
    const review = await f.runtime.reviewDocumentCompletion(4, ['guide.md']);
    assert.equal(review.status, 'pass');
    assert.equal(review.checkedUnits, 3, 'one reference, one result and one global check');
    assert(review.resultIds.every(id => !review.sourceIds.includes(id)));
    const requests = f.requests.filter(row => row.messages[0].content.startsWith('Review document edits'));
    assert.equal(requests.length, 3);
    for (const request of requests) {
      const manifest = JSON.parse(request.messages[1].content).manifest;
      assert.deepEqual(manifest.map(row => row.side), ['source', 'result']);
      assert(!manifest.some(row => row.baseline));
    }
  });
  await check('an existing output keeps its genuine pre-edit baseline across multiple writes', async () => {
    const before = '# Existing guide\nOwner: Min.\n';
    const f = await fixture({ 'guide.md': before }, ['guide.md']);
    await f.run('write_file', { path: 'guide.md', content: output });
    await f.run('read_file', { path: 'guide.md' });
    await f.run('write_file', { path: 'guide.md', content: output + '\n' });
    assert.equal(originalTexts(f.runtime).find(row => row.path === 'guide.md').text, before);
    assert.equal(originalTexts(f.runtime).length, 2);
  });
  await check('a before-write receipt captures an existing file even without a prior read', async () => {
    const f = await fixture({ 'notes.md': 'Original note.\n' });
    await f.run('write_file', { path: 'notes.md', content: 'Updated note.\n' });
    await f.run('read_file', { path: 'notes.md' });
    assert.equal(originalTexts(f.runtime).find(row => row.path === 'notes.md').text, 'Original note.\n');
  });
  await check('an absolute first-write receipt supplies the baseline for a relative result path', async () => {
    const before = '# Existing guide\nOwner: Min.\n';
    const f = await fixture({ 'guide.md': before });
    await f.run('write_file', { path: path.join(f.root, 'guide.md'), content: output });
    await f.run('read_file', { path: 'guide.md' });
    assert(originalTexts(f.runtime).some(row => row.text === before));
    const review = await f.runtime.reviewDocumentCompletion(3, ['guide.md']);
    assert.equal(review.status, 'pass');
    assert.equal(review.checkedUnits, 4, 'existing content must not disappear from the comparison because of path spelling');
  });
  await check('restoring a session does not promote a created output on its first reread', async () => {
    const f = await fixture();
    await f.run('write_file', { path: 'guide.md', content: output });
    const restored = new PrivateAgentRuntime(f.runtime.options);
    restored.buildRegistry(f.runtime.options);
    restored.restoreContinuationState(f.runtime.continuationStateSnapshot());
    await restored.executeToolCalls([{ id: 'resume-read', name: 'read_file', arguments: { path: 'guide.md' } }], 2, 'native');
    assert.deepEqual(originalTexts(restored).map(row => row.path), ['source.md']);
  });
  await check('legacy original registrations cannot override a known absent artifact baseline', async () => {
    const f = await fixture();
    await f.run('write_file', { path: 'guide.md', content: output });
    const legacy = f.runtime.sourceEvidence.capture('guide.md', output);
    f.runtime.documentOriginalIds.push(legacy.sourceId);
    const restored = new PrivateAgentRuntime(f.runtime.options);
    restored.buildRegistry(f.runtime.options);
    restored.restoreContinuationState(f.runtime.continuationStateSnapshot());
    const review = await restored.reviewDocumentCompletion(2, ['guide.md']);
    assert.equal(review.status, 'pass');
    assert.equal(review.checkedUnits, 3);
    assert(!review.sourceIds.includes(legacy.sourceId));
  });
  if (failures.length) throw new Error(`${failures.length} document baseline regressions`);
  console.log('SMOKE PASS: document baselines distinguish originals from created outputs');
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
