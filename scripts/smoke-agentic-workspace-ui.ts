/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..', '..');

function read(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function main() {
  const app = read('renderer/app.ts');
  const css = read('renderer/styles.css');
  const answerViewerStart = app.indexOf('function renderAgenticAnswerViewer');
  const answerViewerEnd = app.indexOf('function renderAgenticView', answerViewerStart);
  const answerViewerSource = answerViewerStart >= 0 && answerViewerEnd > answerViewerStart
    ? app.slice(answerViewerStart, answerViewerEnd)
    : '';
  const renderMessagesStart = app.indexOf('function renderAgenticMessages');
  const renderMessagesEnd = app.indexOf('function renderViews', renderMessagesStart);
  const renderMessagesSource = renderMessagesStart >= 0 && renderMessagesEnd > renderMessagesStart
    ? app.slice(renderMessagesStart, renderMessagesEnd)
    : '';
  const streamHandlerStart = app.indexOf('function handleAgenticStream');
  const streamHandlerEnd = app.indexOf('function queueWikiMaterializeStreamRender', streamHandlerStart);
  const streamHandlerSource = streamHandlerStart >= 0 && streamHandlerEnd > streamHandlerStart
    ? app.slice(streamHandlerStart, streamHandlerEnd)
    : '';
  const liveAppendStart = app.indexOf('function appendAgenticLiveOutput');
  const liveAppendEnd = app.indexOf('function renderAgenticAnswerViewer', liveAppendStart);
  const liveAppendSource = liveAppendStart >= 0 && liveAppendEnd > liveAppendStart
    ? app.slice(liveAppendStart, liveAppendEnd)
    : '';
  const decideApprovalStart = app.indexOf('async function decideAgenticApproval');
  const decideApprovalEnd = app.indexOf('function handleAgenticApprovalClick', decideApprovalStart);
  const decideApprovalSource = decideApprovalStart >= 0 && decideApprovalEnd > decideApprovalStart
    ? app.slice(decideApprovalStart, decideApprovalEnd)
    : '';
  const viewStart = app.indexOf('function renderAgenticView');
  const viewEnd = app.indexOf('function renderViews', viewStart);
  const viewSource = viewStart >= 0 && viewEnd > viewStart
    ? app.slice(viewStart, viewEnd)
    : '';
  const startRunStart = app.indexOf('async function startAgenticRun');
  const startRunEnd = app.indexOf('async function cancelAgenticRun', startRunStart);
  const startRunSource = startRunStart >= 0 && startRunEnd > startRunStart
    ? app.slice(startRunStart, startRunEnd)
    : '';
  const bindEventsStart = app.indexOf('function bindEvents');
  const bindEventsEnd = app.indexOf('function boot', bindEventsStart);
  const bindEventsSource = bindEventsStart >= 0 && bindEventsEnd > bindEventsStart
    ? app.slice(bindEventsStart, bindEventsEnd)
    : '';
  const answerPosition = viewSource.indexOf('${renderAgenticAnswerViewer()}');
  const composerPosition = viewSource.indexOf('agentic-composer-panel');
  const sidebarStyleStart = css.indexOf('.agentic-sidebar {');
  const sidebarStyleEnd = css.indexOf('}', sidebarStyleStart);
  const sidebarStyleSource = sidebarStyleStart >= 0 && sidebarStyleEnd > sidebarStyleStart
    ? css.slice(sidebarStyleStart, sidebarStyleEnd)
    : '';

  assert(/id="view-agentic"/.test(read('renderer/index.html')), 'Agentic view host missing');
  assert(/function\s+renderAgenticView/.test(app), 'renderAgenticView missing');
  assert(/agenticWorkspacePolicy:\s*null/.test(app), 'agenticWorkspacePolicy state missing');
  assert(/LAST_AGENTIC_WORKSPACE_STORAGE_KEY/.test(app), 'last agentic workspace storage key missing');
  assert(/function\s+saveStoredAgenticWorkspaceId/.test(app), 'agentic workspace local persistence helper missing');
  assert(/async function\s+restoreAgenticWorkspaceSelection/.test(app), 'agentic workspace restore helper missing');
  assert(/window\.localStorage\.setItem\(LAST_AGENTIC_WORKSPACE_STORAGE_KEY/.test(app), 'selected agentic workspace should be saved to localStorage');
  assert(/window\.appApi\.listAgenticWorkspaces/.test(app), 'agentic workspace restore should read saved workspaces');
  assert(/restoreAgenticWorkspaceSelection\(\)/.test(app), 'bootstrap should restore the last agentic workspace');
  assert(/workspace\.policy/.test(app), 'workspace policy should be captured from IPC response');
  assert(/function\s+renderAgenticWorkspaceScopeSummary/.test(app), 'compact workspace scope summary renderer missing');
  assert(/agentic-workspace-meta/.test(app), 'workspace card should own the compact scope summary');
  assert(/읽기 root/.test(app), 'workspace summary should show read roots');
  assert(/쓰기/.test(app), 'workspace summary should show write mode');
  assert(/실행/.test(app), 'workspace summary should show execute mode');
  assert(/agenticSelectedRunId:\s*''/.test(app), 'selected run state missing');
  assert(/agenticThreadId:\s*loadStoredAgenticThreadId\(\)\s*\|\|\s*createNewAgenticThreadId\(\)/.test(app), 'Agentic conversation thread state missing');
  assert(/LAST_AGENTIC_THREAD_STORAGE_KEY/.test(app), 'last agentic conversation storage key missing');
  assert(/function\s+saveStoredAgenticThreadId/.test(app), 'agentic conversation local persistence helper missing');
  assert(/function\s+startNewAgenticConversation/.test(app), 'new Agentic conversation helper missing');
  assert(/id="newAgenticConversationBtn"/.test(app), 'new Agentic conversation button missing');
  assert(/startNewAgenticConversation\(\)/.test(app), 'new Agentic conversation click handler missing');
  assert(/agenticStreamRequestId:\s*''/.test(app), 'agentic stream state missing');
  assert(/function\s+selectedAgenticRun/.test(app), 'selected run helper missing');
  assert(/function\s+appendAgenticRunOutput/.test(app), 'agentic live output appender missing');
  assert(/function\s+appendAgenticLiveOutput/.test(app), 'agentic DOM live output appender missing');
  assert(/function\s+handleAgenticStream/.test(app), 'agentic stream handler missing');
  assert(/function\s+renderAgenticRunList/.test(app), 'run list renderer missing');
  assert(/function\s+renderAgenticAnswerViewer/.test(app), 'answer viewer renderer missing');
  assert(/function\s+renderAgenticOutputApprovalPanel/.test(app), 'output approval pending renderer missing');
  assert(/function\s+agenticConversationMessages/.test(app), 'agentic conversation message mapper missing');
  assert(/function\s+renderAgenticMessages/.test(app), 'agentic markdown conversation renderer missing');
  assert(/function\s+unmountAgenticMessages/.test(app), 'agentic conversation unmount helper missing');
  assert(/function\s+agenticConversationRuns/.test(app), 'Agentic output should derive messages from the current conversation runs');
  assert(/function\s+agenticRunMessages/.test(app), 'Agentic output should map each run into conversation messages');
  assert(/agenticConversationRuns\(\)\.flatMap\(agenticRunMessages\)/.test(app), 'Agentic output should show every run in the current conversation until New chat');
  assert(/function\s+agenticEventOutputText/.test(app), 'Agentic progress events should be convertible to visible output text');
  assert(/agenticEventOutputText\(agentic\)/.test(streamHandlerSource), 'Agentic stream handler should surface user-visible progress in LLM output');
  assert(/runtime_error/.test(app), 'Agentic runtime errors should be recognized by the renderer');
  assert(/recovery_limit/.test(app), 'Agentic repeated recovery limit should be recognized by the renderer');
  assert(/Agentic 오류/.test(app), 'Agentic runtime errors should be rendered in the visible Agentic output');
  assert(/\[복구:/.test(app), 'Agentic recovery output should show the recovery reason');
  assert(/agenticEventErrorMessage\(agentic\)/.test(streamHandlerSource), 'Agentic stream handler should mark runtime errors as failed runs');
  assert(/agentic-approval-banner/.test(app), 'Agentic approval should render as a compact inline banner');
  assert(/agentic-approval-content/.test(app), 'Agentic approval rows should use compact content layout');
  assert(!/>APPROVAL</.test(viewSource), 'Agentic view should not show oversized APPROVAL eyebrow copy');
  assert(/agentic-layout/.test(app), 'Codex-style Agentic layout missing');
  assert(/agentic-sidebar/.test(app), 'Agentic sidebar missing');
  assert(/agentic-main/.test(app), 'Agentic main column missing');
  assert(/agentic-answer-viewer/.test(app), 'Agentic answer viewer missing');
  assert(answerPosition >= 0, 'Agentic output renderer should be placed in main column');
  assert(composerPosition >= 0, 'Agentic composer should be placed in main column');
  assert(answerPosition < composerPosition, 'Agentic output should render above the bottom chat composer');
  assert(/placeholder="작업 내용을 입력하세요\. Enter 전송, Shift\+Enter 줄바꿈"/.test(viewSource), 'Agentic composer should explain Enter versus Shift+Enter behavior');
  assert(/composer-shell agentic-composer-panel/.test(viewSource), 'Agentic composer should reuse workspace composer shell structure');
  assert(/id="agenticMessages"/.test(answerViewerSource), 'Agentic output should have a dedicated message host');
  assert(/data-agentic-output-approval-panel/.test(app), 'Agentic output should include approval pending panel');
  assert(/renderAgenticOutputApprovalPanel\(run,\s*state\.agenticApprovals\)/.test(answerViewerSource), 'Agentic output should render pending approvals for the selected run');
  assert(/data-agentic-live-output/.test(renderMessagesSource), 'Agentic running output should expose a direct live text host');
  assert(/messages chat-messages agentic-messages/.test(answerViewerSource), 'Agentic output should reuse workspace message classes');
  assert(/window\.ChatMarkdownViewer\.renderConversation/.test(renderMessagesSource), 'Agentic output should use shared ChatMarkdownViewer conversation renderer');
  assert(/appendAgenticLiveOutput\(runId/.test(streamHandlerSource), 'Agentic stream handler should update live output text directly');
  assert(!/renderAgenticView\(\)/.test(streamHandlerSource), 'Agentic stream handler should not rerender the whole view per delta');
  assert(/scrollScrollableToBottom/.test(liveAppendSource), 'Agentic live output should auto-scroll to the bottom');
  assert(/afterConversationRender\(\(\)\s*=>\s*scrollScrollableToBottom\(scrollEl\)/.test(renderMessagesSource), 'Agentic LLM output should force bottom scroll after each render');
  assert(!/<pre\s+class="agentic-answer-content"/.test(answerViewerSource), 'Agentic output should not render as a preformatted text block');
  assert(!/agentic-inspector/.test(app), 'permanent right inspector should be removed from Agentic view');
  assert(/data-agentic-run-id/.test(app), 'run history selection hook missing');
  assert(/streamRequestId:\s*state\.agenticStreamRequestId/.test(app), 'agentic start should request streaming events');
  assert(/threadId:\s*state\.agenticThreadId/.test(app), 'agentic start should use Agentic conversation thread id');
  assert(!/threadId:\s*state\.threadId/.test(viewSource), 'Agentic view should not use Workspace chat thread id');
  assert(/stream:\s*true/.test(app), 'agentic start should use provider stream mode');
  assert(/state\.agenticTaskDraft\s*=\s*''/.test(startRunSource), 'Agentic start should clear the task draft after accepting a command');
  assert(/promptEl\.value\s*=\s*''/.test(startRunSource), 'Agentic start should clear the visible task textarea after accepting a command');
  assert(/agenticTaskPrompt[\s\S]*keydown/.test(bindEventsSource), 'Agentic composer should listen for keyboard submission');
  assert(/event\.key\s*===\s*'Enter'\s*&&\s*!event\.shiftKey/.test(bindEventsSource), 'Agentic Enter should submit without Shift');
  assert(/event\.preventDefault\(\)[\s\S]*startAgenticRun\(\)/.test(bindEventsSource), 'Agentic Enter submit should prevent newline and start the run');
  assert(/event\.streamRequestId\s*!==\s*state\.agenticStreamRequestId/.test(app), 'agentic stream id guard missing');
  assert(/liveOutput/.test(app), 'agentic live output state missing');
  assert(/agenticApprovalPanel/.test(app), 'approval panel host missing');
  assert(/agentic-output-approval-panel/.test(app), 'output approval panel host missing');
  assert(/data-agentic-approval/.test(app), 'approval buttons should carry approval id hook');
  assert(/data-agentic-decision/.test(app), 'approval buttons should carry decision hook');
  assert(/function\s+handleAgenticApprovalClick/.test(app), 'approval click handler helper missing');
  assert(/handleAgenticApprovalClick\(approvalButton\)/.test(app), 'approval click handler should be wired in Agentic view');
  assert(/approvalStreamRequestId/.test(decideApprovalSource), 'approval resume should allocate a stream request id');
  assert(/continue:\s*false/.test(decideApprovalSource), 'approval decision should not use legacy inline continuation by default');
  assert(/resumeAgenticRun/.test(decideApprovalSource), 'approval approval should call the resume IPC bridge');
  assert(/stream:\s*true/.test(decideApprovalSource), 'approval resume should request streaming when approved');
  assert(/streamRequestId:\s*approvalStreamRequestId/.test(decideApprovalSource), 'approval resume should pass stream request id to IPC');
  assert(/state\.agenticRunning\s*=\s*true/.test(decideApprovalSource), 'approved Agentic run should return to running state while continuing');
  assert(/승인됨/.test(decideApprovalSource), 'approved continuation should mark output with a Korean continuation message');
  assert(/adminAgenticAlwaysAllow/.test(app), 'Admin always allow approval option missing');
  assert(/cfg\.agentic\.approvals\.alwaysAllow/.test(app), 'Admin always allow option should be saved');
  assert(/waiting_approval/.test(app), 'Agentic approval waiting status missing');
  assert(/approval_required/.test(app), 'Agentic approval required event handling missing');
  assert(/agentic-layout/.test(css), 'Agentic layout style missing');
  assert(/\.agentic-main\s*\{[\s\S]*grid-template-rows:\s*minmax\(0,\s*1fr\)\s+auto;/.test(css), 'Agentic main should reserve the bottom row for the chat composer');
  assert(/#view-agentic \.agentic-answer-viewer\s*\{[\s\S]*height:\s*100%;/.test(css), 'Agentic LLM output should fill the available main area above the composer');
  assert(/#view-agentic \.agentic-message-stage\s*\{[\s\S]*height:\s*100%;/.test(css), 'Agentic LLM output scroll stage should keep a stable full-height viewport');
  assert(/#view-agentic \.agentic-messages\s*\{[\s\S]*min-height:\s*100%;[\s\S]*display:\s*flex;[\s\S]*flex-direction:\s*column;/.test(css), 'Agentic LLM output should use a full-height vertical message stack');
  assert(/#view-agentic \.agentic-messages\s*>\s*:[\s\S]*first-child\s*\{[\s\S]*margin-top:\s*auto;/.test(css), 'Agentic LLM output should stay sticky at the bottom when content is short');
  assert(/overflow:\s*auto;/.test(sidebarStyleSource), 'Agentic sidebar should scroll instead of clipping lower panels');
  assert(/\.agentic-section-head/.test(css), 'Agentic section headers should have stable spacing');
  assert(/agentic-message-stage/.test(css), 'Agentic message stage style missing');
  assert(/agentic-output-approval-panel/.test(css), 'Agentic output approval panel style missing');
  assert(/agentic-approval-banner/.test(css), 'Agentic compact approval banner style missing');
  assert(/agentic-approval-content/.test(css), 'Agentic compact approval row style missing');
  assert(/agentic-messages/.test(css), 'Agentic message list style missing');
  assert(/agentic-run-list/.test(css), 'Agentic run list style missing');
  assert(/agentic-workspace-meta/.test(css), 'Agentic compact workspace meta style missing');
  assert(!/\.agentic-inspector/.test(css), 'Agentic inspector styles should be removed');
  console.log(JSON.stringify({ ok: true, checks: 90 }));
}

main();
