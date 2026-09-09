/* eslint-disable no-console */
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const root = path.resolve(__dirname, '..', '..');
const { createAgenticComposerState } = loadRendererModule(root, 'renderer/features/agentic/composer-state.ts');
const { createAgenticWorkspace } = loadRendererModule(root, 'renderer/features/agentic/workspace.ts');

async function main() {
  const state: any = { agenticWorkspaceId: 'project-a', agenticThreadId: 'task-a', agenticTaskDraft: '', agenticAttachments: [], agenticDraftsByContext: {}, agenticRuns: [] };
  const composer = createAgenticComposerState({ state });
  composer.setText('작업 A 초안');
  const operation = composer.beginAttachment();
  composer.activate('task-b');
  assert.equal(state.agenticTaskDraft, '');
  composer.setText('작업 B 초안');
  assert.equal(composer.addAttachment(operation, { clientId: 'one', kind: 'text', name: 'a.txt', text: 'A' }), true);
  assert.equal(state.agenticAttachments.length, 0, 'late attachment crossed task boundary');
  composer.activate('task-a');
  assert.equal(state.agenticTaskDraft, '작업 A 초안');
  assert.equal(state.agenticAttachments.length, 1);
  const original = composer.snapshot();
  composer.setText('수정된 A');
  assert.equal(composer.clearSubmitted(original), false, 'old send cleared newer draft');
  const submitted = composer.snapshot();
  composer.activate('task-b');
  assert.equal(composer.clearSubmitted(submitted), true);
  assert.equal(state.agenticTaskDraft, '작업 B 초안');
  assert.equal(composer.addAttachment(operation, { clientId: 'late', name: 'late.txt', kind: 'text' }), false, 'cleared draft accepted stale attachment');
  assert.equal(composer.restoreSubmitted(submitted), true, 'failed submission was not restored');
  composer.activate('task-a');
  assert.equal(state.agenticTaskDraft, '수정된 A');
  const failedAgain = composer.snapshot();
  composer.clearSubmitted(failedAgain);
  composer.setText('다음 실행을 위한 새 초안');
  assert.equal(composer.restoreSubmitted(failedAgain), false, 'failed send overwrote next draft');
  composer.setText('');
  composer.removeAttachment('one');
  composer.activate('task-b', 'project-b');
  assert.equal(state.agenticTaskDraft, '', 'workspace drafts leaked');
  composer.activate('task-b', 'project-a');
  assert.equal(state.agenticTaskDraft, '작업 B 초안');

  state.agenticRuns = [{ runId: 'run-a', threadId: 'task-a', status: 'completed' }, { runId: 'run-b', threadId: 'task-b', status: 'completed' }];
  state.agenticRunId = 'run-b';
  state.agenticSelectedRunId = 'run-b';
  const workspace = createAgenticWorkspace({
    state, composerState: composer,
    transcript: { agenticRunIdValue: (run) => run?.runId || '', agenticRunThreadId: (run) => run?.threadId || '', agenticRunWorkspaceId: () => 'project-a', agenticInputBlocked: () => state.agenticRunning },
    modelService: { defaultAgenticModelId: () => 'test-model', agenticCapableModelRecords: () => [{ id: 'test-model' }] },
    storage: { saveStoredAgenticThreadId() {} }, getAppApi: () => ({}), render() {}, resetOutputScrollState() {}
  });
  workspace.selectRun('run-a');
  assert.equal(state.agenticThreadId, 'task-a', 'idle history did not switch execution target');
  assert.equal(state.agenticTaskDraft, '');
  workspace.selectRun('run-b');
  assert.equal(state.agenticTaskDraft, '작업 B 초안');
  state.agenticRunning = true;
  workspace.selectRun('run-a');
  assert.equal(state.agenticSelectedRunId, 'run-a');
  assert.equal(state.agenticRunId, 'run-b');
  assert.equal(state.agenticThreadId, 'task-b', 'preview moved the running task target');
  assert.equal(state.agenticTaskDraft, '작업 B 초안');
  state.agenticRunning = false;
  workspace.startNewAgenticConversation();
  const newId = state.agenticThreadId;
  assert.equal(state.agenticTaskDraft, '');
  assert(composer.listDrafts().some((row) => row.threadId === 'task-b'));
  composer.setText('아직 실행하지 않은 작업');
  workspace.startNewAgenticConversation();
  assert(workspace.selectDraft(newId));
  assert.equal(state.agenticTaskDraft, '아직 실행하지 않은 작업');
  assert.equal(state.agenticRunId, '');
  console.log(JSON.stringify({ ok: true, checks: ['task/workspace isolation', 'late attachment ownership', 'submission revision', 'history execution target', 'running preview', 'draft-only history'] }));
}
main().catch((error) => { console.error('SMOKE FAIL: ' + error.stack); process.exitCode = 1; });
