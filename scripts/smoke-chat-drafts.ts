/* eslint-disable no-console */
const path = require('node:path');
const assert = require('node:assert/strict');
const { loadRendererModule } = require('./renderer-module-runtime');

async function checkHistoryRaces(root, createRendererState, createChatComposerState) {
  const noop = () => undefined;
  const globals = { window: { localStorage: { setItem: noop } }, document: { getElementById: () => null } };
  const { createChatHistory } = loadRendererModule(root, 'renderer/features/chat/history.ts', globals);
  const { createChatController } = loadRendererModule(root, 'renderer/features/chat/controller.ts', globals);
  const state = createRendererState();
  state.threadId = 'startup';
  state.chatAttachmentPendingCount = 1;
  const drafts = createChatComposerState({ state });
  const history = createChatHistory({state,renderWorkspaceConversation:noop,restoreWorkspacePromptFocusAfterRequest:noop,syncChatComposerState:noop,flushWorkspaceConversationRender:noop,messageThinkingContent:()=>''});
  const pendingMetadata = [];
  const api = {
    listHistory:async()=>[],listHistoryThreads:async()=>[{thread_id:'thread-existing',updated_at:100}],
    historyMeta:()=>new Promise(resolve=>pendingMetadata.push(resolve)),setActiveHistoryThread:async()=>({ok:true})
  };
  const controller = createChatController({state,composerState:drafts,getAppApi:()=>api,history,
    modelService:{fallbackModelId:()=> 'smoke'},rag:{applyRagTraceToDebug:noop,resetCompactionNotice:noop},
    view:{syncChatControls:noop,renderStatusSummary:noop,renderWorkspaceSidebar:noop,renderWorkspaceConversation:noop,shouldHonorAsyncWorkspaceForceScroll:()=>false,flushWorkspaceConversationRender:noop,workspacePromptElement:()=>null,syncChatComposerState:noop,showChatNotice:noop,renderModelSelect:noop,resizeWorkspacePrompt:noop,renderChatAttachmentPreview:noop,scheduleWorkspaceConversationRender:noop},
    adminPorts:{selectHistoryReviewThread:()=> 'thread-existing',renderOpsSummary:noop,onHistoryChanged:noop},agenticPorts:{eventLabel:()=>''},shellPorts:{nextPaintFrame:async()=>{}}
  });
  const startup = controller.refreshHistory();
  pendingMetadata.shift()({lastActiveThreadId:'thread-existing'});
  await startup;
  assert.equal(state.threadId,'startup','bootstrap must preserve a pending attachment before its first file resolves');
  assert.equal(controller.activateThread({threadId:'thread-existing'}),false,'thread navigation must be blocked during attachment preparation');
  state.chatAttachmentPendingCount = 0;
  drafts.updateText('startup','복원할 초안');
  const older = controller.refreshHistory();
  const newer = controller.refreshHistory();
  pendingMetadata[1]({lastActiveThreadId:'newer-history'});
  assert.equal(await newer,true);
  pendingMetadata[0]({lastActiveThreadId:'stale-history'});
  assert.equal(await older,false,'stale history response must be ignored');
  assert.equal(state.threadId,'startup');
  assert.equal(drafts.threadRows(state.threads).filter(row=>row.threadId==='startup').length,1,'refreshed history must retain one draft-only row');
}

async function main() {
  const root = path.resolve(__dirname, '..', '..');
  const { createRendererState } = loadRendererModule(root, 'renderer/state.ts');
  const { createChatComposerState } = loadRendererModule(root, 'renderer/features/chat/composer-state.ts');
  const state = createRendererState();
  const drafts = createChatComposerState({ state, now: () => 100 });
  state.threadId = 'A';
  drafts.updateText('A', '첫 번째 질문', { selectionStart: 2, selectionEnd: 4, selectionDirection: 'backward' });
  drafts.updateSelection('A', { selectionStart: 2, selectionEnd: 4, selectionDirection: 'backward' }, 35);
  const operation = drafts.beginAttachmentOperation('A');
  drafts.updateText('A', '첫 번째 질문을 계속 작성', { selectionStart: 3, selectionEnd: 5 });
  assert(drafts.addPreparedAttachment('A', { clientId: 'one', kind: 'text', name: 'one.txt', text: '원문', size: 6 }, operation), 'typing must not invalidate a prepared attachment');
  drafts.finishAttachmentOperation(operation);
  state.threadId = 'B';
  drafts.updateText('B', '별도 초안');
  assert.equal(drafts.getDraft().attachments.length, 0, 'attachments must not leak into another thread');
  assert.equal(drafts.getDraft('A').attachments[0].text, '원문');
  assert.equal(drafts.getDraft('A').inputScrollTop, 35);
  assert.equal(drafts.getDraft('A').selectionStart, 3);
  const rows = drafts.threadRows([{ threadId: 'B', messages: [{ role: 'user', content: 'history' }] }]);
  assert.equal(rows.length, 2, 'draft-only thread must be accessible without duplicate history');
  assert.equal(rows.find((row) => row.threadId === 'B').messages.length, 1);
  const submission = drafts.captureSubmission('A');
  drafts.updateSelection('A', { selectionStart: 1, selectionEnd: 1 }, 0);
  assert(drafts.clearSubmittedDraft('A', submission.draftRevision), 'selection changes must not invalidate submission');
  drafts.updateText('A', '생성 중 작성한 다음 질문');
  assert(!drafts.clearSubmittedDraft('A', submission.draftRevision), 'late completion must not clear a newer draft');
  assert.equal(submission.attachments.length, 1);
  assert.equal(submission.attachments[0].text, '원문');
  assert(Object.isFrozen(submission.attachments[0]), 'request attachment metadata must be immutable');
  const stale = drafts.beginAttachmentOperation('A');
  drafts.discardDraft('A');
  assert(!drafts.addPreparedAttachment('A', { clientId: 'stale' }, stale), 'discard invalidates outstanding attachment work');
  drafts.pruneEmptyThread('A', []);
  assert(!Object.hasOwn(state.chatDraftsByThreadId, 'A'));
  drafts.updateText('__proto__', 'safe key');
  assert.equal(drafts.getDraft('__proto__').text, 'safe key');
  const other = createChatComposerState({ state: createRendererState() });
  assert.equal(other.getDraft('B').text, '', 'state instances must be independent');
  state.threadId = 'B';
  for (let index = 0; index < 4; index += 1) assert(drafts.addPreparedAttachment('B', { clientId: 'file-' + index, name: 'file-' + index, size: index + 1 }));
  assert(!drafts.addPreparedAttachment('B', { clientId: 'overflow' }), 'attachment limit must remain four');
  assert.equal(state.ragEnabled, true, 'attachments must not mutate the RAG preference');
  await checkHistoryRaces(root,createRendererState,createChatComposerState);
  console.log('SMOKE PASS: per-thread drafts, selection, attachment epochs, immutable submission, history projection, startup and reversed history responses');
}

main().catch(err=>{console.error('SMOKE FAIL:',err);process.exitCode=1;});
