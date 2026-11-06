/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { readRendererSources, rendererSourceText } = require('./renderer-source-index');
const {
  rendererDeclarationSources,
  rendererFunctionSource
} = require('./renderer-ast');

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
  const rendererSources = readRendererSources(rootDir);
  const app = rendererSourceText(rendererSources, 'renderer/app.ts');
  const stateSource = rendererSourceText(rendererSources, 'renderer/state.ts');
  const storageSource = rendererSourceText(rendererSources, 'renderer/shared/storage.ts');
  const conversationTextSource = rendererSourceText(rendererSources, 'renderer/shared/conversation-text.ts');
  const agenticEventsSource = rendererSourceText(rendererSources, 'renderer/shared/agentic-events.ts');
  const modelsSource = rendererSourceText(rendererSources, 'renderer/shared/models.ts');
  const transcriptSource = rendererSourceText(rendererSources, 'renderer/features/agentic/transcript.ts');
  const transcriptViewSource = rendererSourceText(rendererSources, 'renderer/features/agentic/transcript-view.ts');
  const agenticGitSource = rendererSourceText(rendererSources, 'renderer/features/agentic/git.ts');
  const agenticWorkspaceSource = rendererSourceText(rendererSources, 'renderer/features/agentic/workspace.ts');
  const runWorkspaceViewSource = rendererSourceText(rendererSources, 'renderer/features/agentic/run-workspace-view.ts');
  const agenticHistoryViewSource = rendererSourceText(rendererSources, 'renderer/features/agentic/history-view.ts');
  const agenticViewSource = rendererSourceText(rendererSources, 'renderer/features/agentic/view.ts');
  const agenticControllerSource = rendererSourceText(rendererSources, 'renderer/features/agentic/run-controller.ts');
  const agenticEventBindingsSource = rendererSourceText(rendererSources, 'renderer/features/agentic/events.ts');
  const agenticSmokeHookSource = rendererSourceText(rendererSources, 'renderer/features/agentic/smoke-hook.ts');
  const agenticAdminSource = rendererSourceText(rendererSources, 'renderer/features/admin/pages/agent-runtime.ts');
  const adminConfigFormSource = rendererSourceText(rendererSources, 'renderer/features/admin/config-form.ts');
  const css = read('renderer/styles.css');
  const agenticCss = read('renderer/styles-v3/50-agentic.css');
  const markdownCss = read('renderer/styles-v3/80-markdown.css');
  const markdownViewerSource = read('renderer/chat-markdown-viewer.tsx');
  const responsiveCss = read('renderer/styles-v3/90-responsive.css');
  const agenticLoop = read('src/agentic/agenticLoop.ts');
  const privateRuntime = read('src/agentic/runtime/privateAgentRuntime.ts');
  const sharedRuntimePolicy = read('src/agentic/runtime/sharedRuntimePolicy.ts');
  const imageArtifacts = read('src/agentic/imageArtifacts.ts');
  const todoTool = read('src/agentic/tools/todoTool.ts');
  const llmClient = read('src/llmClient.ts');
  const openAiToolClient = read('src/agentic/openAiToolClient.ts');
  const toolExecutor = read('src/agentic/runtime/toolExecutor.ts');
  const providerServer = read('src/chatService.ts');
  const ipc = read('src/ipc.ts');
  const preload = read('preload.ts');
  const workspaceHistory = read('src/agentic/workspaceHistory.ts');
  const answerViewerSource = rendererFunctionSource(rendererSources, 'renderAgenticAnswerViewer');
  const renderMessagesSource = rendererFunctionSource(rendererSources, 'renderAgenticMessages');
  const transcriptSegmentSource = rendererFunctionSource(rendererSources, 'renderAgenticTranscriptSegment');
  const liveMessagesSource = rendererFunctionSource(rendererSources, 'renderAgenticLiveMessages');
  const conversationRunSource = rendererFunctionSource(rendererSources, 'renderAgenticConversationRun');
  const runEventHandlerSource = rendererFunctionSource(rendererSources, 'handleAgenticRunEvent');
  const chatStreamHandlerSource = rendererFunctionSource(rendererSources, 'handleChatStream');
  const chatRenderSchedulerSource = rendererFunctionSource(
    rendererSources,
    'scheduleWorkspaceConversationRender'
  );
  const agenticPreludeEventLabelSource = rendererFunctionSource(
    rendererSources,
    'agenticPreludeEventLabel'
  );
  const agenticPreludeSource = rendererFunctionSource(rendererSources, 'agenticPrelude');
  const appendRunEventSource = rendererFunctionSource(rendererSources, 'appendAgenticRunEvent');
  const transcriptSegmentsSource = rendererFunctionSource(rendererSources, 'buildAgenticRunTranscriptSegments');
  const liveAppendSource = rendererDeclarationSources(rendererSources, [
    'prepareAgenticLivePlainHost',
    'agenticLiveTextNode',
    'agenticTrailingNewlineCount',
    'appendAgenticLiveAssistantText',
    'appendAgenticLiveReasoningText',
    'scheduleAgenticLivePostMutation',
    'appendAgenticLiveOutput',
    'appendAgenticLiveThinking'
  ]);
  const finalReplayBufferSource = rendererDeclarationSources(rendererSources, [
    'appendAgenticFinalReplayChunk',
    'takeAgenticFinalReplayText',
    'clearAgenticFinalReplay'
  ]);
  const agenticEventNeedsTranscriptRenderSource = rendererFunctionSource(
    rendererSources,
    'agenticEventNeedsTranscriptRender'
  );
  const agenticEventLabelSource = rendererFunctionSource(rendererSources, 'agenticEventLabel');
  const decideApprovalSource = rendererFunctionSource(rendererSources, 'decideAgenticApproval');
  const approvalRowsSource = rendererFunctionSource(rendererSources, 'agenticApprovalRowsForRun');
  const viewSource = agenticViewSource;
  const agenticRenderStart = agenticViewSource.indexOf('function render(options');
  const agenticRenderEnd = agenticViewSource.indexOf('\n  function mount()', agenticRenderStart);
  const agenticRenderSource = agenticRenderStart >= 0 && agenticRenderEnd > agenticRenderStart
    ? agenticViewSource.slice(agenticRenderStart, agenticRenderEnd)
    : '';
  const bindOutputScrollSource = rendererFunctionSource(rendererSources, 'bindAgenticOutputScroll');
  const runListSource = rendererFunctionSource(rendererSources, 'renderAgenticRunList');
  const startRunSource = rendererFunctionSource(rendererSources, 'startAgenticRun');
  const cancelRunSource = rendererFunctionSource(rendererSources, 'cancelAgenticRun');
  const refreshRunsSource = rendererFunctionSource(rendererSources, 'refreshAgenticRuns');
  const startNewConversationSource = rendererFunctionSource(
    rendererSources,
    'startNewAgenticConversation'
  );
  const conversationRunsSource = rendererFunctionSource(rendererSources, 'agenticConversationRuns');
  const bindEventsSource = rendererFunctionSource(rendererSources, 'bindAgenticEvents');
  const answerPosition = agenticRenderSource.indexOf('renderAgenticAnswerViewer({ hasWorkspace })');
  const composerPosition = agenticRenderSource.indexOf('renderAgenticComposer({ hasWorkspace');
  const legacyToolStepStart = agenticLoop.indexOf('if (isTextToolReplayMode(out.replayMode))');
  const legacyToolStepEnd = agenticLoop.indexOf("emit({ type: 'step_finish', step, finishReason: 'tool-calls' });", legacyToolStepStart);
  const legacyToolStepSource = legacyToolStepStart >= 0 && legacyToolStepEnd > legacyToolStepStart
    ? agenticLoop.slice(legacyToolStepStart, legacyToolStepEnd)
    : '';
  const privateToolStepStart = privateRuntime.indexOf('this.pushMessage(isTextToolReplayMode(out.replayMode)');
  const privateToolStepEnd = privateRuntime.indexOf("this.emit({ type: 'step_finish', step, finishReason: 'tool-calls' });", privateToolStepStart);
  const privateToolStepSource = privateToolStepStart >= 0 && privateToolStepEnd > privateToolStepStart
    ? privateRuntime.slice(privateToolStepStart, privateToolStepEnd)
    : '';

  assert(/id="view-agentic"/.test(read('renderer/index.html')), 'Agentic view host missing');
  assert(agenticCss.includes('#view-agentic {'), 'Agentic slate root scope missing');
  assert(agenticCss.includes('.agentic-run-canvas'), 'Agentic slate run canvas missing');
  assert(agenticCss.includes('.agentic-work-inspector'), 'Agentic slate inspector missing');
  assert(agenticCss.includes("[data-agentic-run-status='waiting_approval']"), 'Agentic approval status styling missing');
  assert(agenticCss.includes('.agentic-todo-row.warning'), 'Agentic warning todo styling missing');
  assert(agenticCss.includes('.agentic-error-group'), 'Agentic error group styling missing');
  assert(/function\s+render\(/.test(agenticViewSource), 'Agentic view render operation missing');
  assert(/agenticWorkspacePolicy:\s*null/.test(stateSource), 'agenticWorkspacePolicy state missing');
  assert(/LAST_AGENTIC_WORKSPACE_STORAGE_KEY/.test(storageSource), 'last agentic workspace storage key missing');
  assert(/function\s+saveStoredAgenticWorkspaceId/.test(storageSource), 'agentic workspace local persistence helper missing');
  assert(/async function\s+restoreAgenticWorkspaceSelection/.test(agenticWorkspaceSource), 'agentic workspace restore helper missing');
  assert(/writeStoragePreference\(LAST_AGENTIC_WORKSPACE_STORAGE_KEY,\s*LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY/.test(storageSource), 'selected agentic workspace should be saved to localStorage with legacy migration');
  assert(/listAgenticWorkspaces/.test(agenticWorkspaceSource), 'agentic workspace restore should read saved workspaces');
  assert(/agenticFeature\.restoreWorkspaceSelection\(\)/.test(app), 'bootstrap should restore the last agentic workspace');
  assert(/workspace\.policy/.test(agenticWorkspaceSource), 'workspace policy should be captured from IPC response');
  assert(/function\s+renderAgenticWorkspaceScopeSummary/.test(agenticViewSource), 'compact workspace scope summary renderer missing');
  assert(/agentic-workspace-meta/.test(agenticViewSource), 'workspace card should own the compact scope summary');
  assert(/function\s+renderAgenticWorkspaceActions/.test(agenticViewSource), 'workspace card should render the action button row');
  assert(/data-agentic-workspace-action="explorer"[^>]*>탐색기에서 열기</.test(agenticViewSource), 'workspace card should expose a labeled Explorer action');
  assert(/data-agentic-workspace-action="vscode"[^>]*>VS Code에서 열기</.test(agenticViewSource), 'workspace card should expose a labeled VS Code action');
  assert(/function\s+openSelectedAgenticWorkspace/.test(agenticWorkspaceSource), 'workspace open action handler missing');
  assert(/읽기 root/.test(agenticViewSource), 'workspace summary should show read roots');
  assert(/쓰기/.test(agenticViewSource), 'workspace summary should show write mode');
  assert(/실행/.test(agenticViewSource), 'workspace summary should show execute mode');
  assert(/agenticSelectedRunId:\s*''/.test(stateSource), 'selected run state missing');
  assert(/agenticThreadId:\s*initialAgenticThreadId/.test(stateSource), 'Agentic conversation thread state missing');
  assert(/initialAgenticThreadId:\s*loadStoredAgenticThreadId\(\)\s*\|\|\s*createAgenticThreadId\(\)/.test(app), 'Agentic conversation thread state injection missing');
  assert(/agenticModel:\s*'local-mvp-model'/.test(stateSource), 'independent Agentic model state missing');
  assert(/function\s+agenticCapableModelRecords/.test(modelsSource), 'Agentic-capable model catalog helper missing');
  assert(/function\s+defaultAgenticModelId/.test(modelsSource), 'Agentic default model resolver missing');
  assert(/function\s+agenticThreadModel/.test(agenticWorkspaceSource), 'Agentic thread model resolver missing');
  assert(/function\s+agenticRunWorkspaceId/.test(transcriptSource), 'Agentic run workspace resolver missing');
  assert(/function\s+agenticRunImageArtifacts/.test(transcriptSource), 'Agentic run image artifact collector missing');
  assert(/data-agentic-artifacts-run-id/.test(conversationRunSource), 'Agentic transcript image artifact host missing');
  assert(/renderArtifacts\(host/.test(transcriptViewSource), 'Agentic transcript should mount artifacts through the shared Markdown viewer');
  assert(/function\s+ArtifactGallery/.test(markdownViewerSource), 'shared Markdown image artifact gallery missing');
  assert(/function\s+ArtifactLightbox/.test(markdownViewerSource), 'shared Markdown image lightbox missing');
  assert(/resolveAgenticArtifact/.test(markdownViewerSource), 'shared Markdown image preview resolver missing');
  assert(markdownCss.includes('.markdown-artifact-preview'), 'shared Markdown image preview styling missing');
  assert(agenticCss.includes('.agentic-artifact-host'), 'Agentic artifact host width styling missing');
  assert(/extractImageArtifactCandidates/.test(privateRuntime) && /type:\s*'artifact_created'/.test(privateRuntime), 'private runtime image artifact emission missing');
  assert(/assertPathAllowed/.test(imageArtifacts) && /sniffImage/.test(imageArtifacts), 'image artifact workspace and magic-byte validation missing');
  assert(/agentic:resolve-artifact/.test(ipc) && /agentic:open-artifact/.test(ipc) && /agentic:reveal-artifact/.test(ipc), 'workspace-scoped image artifact IPC missing');
  assert(/resolveAgenticArtifact/.test(preload) && /openAgenticArtifact/.test(preload) && /revealAgenticArtifact/.test(preload), 'image artifact preload bridge missing');
  assert(/agenticRunWorkspaceId\(row\)\s*===\s*currentWorkspaceId/.test(agenticWorkspaceSource), 'Agentic thread model lock must include the current workspace');
  assert(/function\s+agenticModelLocked/.test(agenticWorkspaceSource), 'Agentic thread model lock helper missing');
  assert(/function\s+resolveAgenticModelSelection/.test(agenticWorkspaceSource), 'Agentic model selection resolver missing');
  assert(!/capable\[0\]\?\.id\s*\|\|\s*configured/.test(modelsSource), 'Agentic default must not fall back to an explicitly unsupported configured model');
  assert(/agenticCommandMenuOpen:\s*false/.test(stateSource), 'Agentic command menu state missing');
  assert(/AGENTIC_COMMAND_MENU_ITEMS/.test(agenticViewSource), 'Agentic command menu definition missing');
  assert(/function\s+agenticCommandFromPrompt/.test(transcriptSource), 'Agentic renderer command parser missing');
  assert(/function\s+renderAgenticCommandBadge/.test(transcriptSource), 'Agentic command badge renderer missing');
  assert(/function\s+renderAgenticCommandMenu/.test(agenticViewSource), 'Agentic plus command menu renderer missing');
  assert(/LAST_AGENTIC_THREAD_STORAGE_KEY/.test(storageSource), 'last agentic conversation storage key missing');
  assert(/function\s+saveStoredAgenticThreadId/.test(storageSource), 'agentic conversation local persistence helper missing');
  assert(/function\s+startNewAgenticConversation/.test(agenticWorkspaceSource), 'new Agentic conversation helper missing');
  assert(/id="newAgenticConversationBtn"/.test(agenticHistoryViewSource), 'new Agentic conversation button missing');
  assert(/actions\.startNewAgenticConversation\(\)/.test(agenticEventBindingsSource), 'new Agentic conversation click handler missing');
  assert(/agenticRunLastSequenceById:\s*\{\}/.test(stateSource), 'agentic run sequence watermark state missing');
  assert(!/agenticStreamRequestId/.test(stateSource), 'provider stream request ownership should be removed from Agentic state');
  assert(/function\s+selectedAgenticRun/.test(agenticWorkspaceSource), 'selected run helper missing');
  assert(/function\s+appendAgenticRunOutput/.test(agenticControllerSource), 'agentic live output appender missing');
  assert(/function\s+appendAgenticRunThinking/.test(agenticControllerSource), 'agentic thinking appender missing');
  assert(/function\s+appendReadableTextChunk/.test(conversationTextSource), 'readable text chunk join helper missing');
  assert(/liveThinking:\s*appendAgenticReasoningChunk\(previous,\s*chunk\)/.test(agenticControllerSource), 'Agentic thinking chunks should be joined with a readable boundary');
  assert(/function\s+appendAgenticLiveOutput/.test(transcriptViewSource), 'agentic DOM live output appender missing');
  assert(/function\s+appendAgenticLiveThinking/.test(transcriptViewSource), 'agentic DOM live thinking appender missing');
  assert(/function\s+agenticOutputScrollElement/.test(transcriptViewSource), 'Agentic output should resolve the actual inner scroll surface');
  assert(/function\s+scrollAgenticOutputToBottom/.test(transcriptViewSource), 'Agentic output should scroll its actual scroll surface to bottom');
  assert(/function\s+handleAgenticRunEvent/.test(agenticControllerSource), 'sequenced Agentic run event handler missing');
  assert(/sequence\s*<=\s*previousSequence/.test(runEventHandlerSource), 'Agentic run event handler should ignore duplicate or stale sequences');
  assert(/type\s*===\s*'run_terminal'/.test(runEventHandlerSource), 'Agentic run terminal event handling missing');
  assert(!/finally\s*\{[\s\S]*?state\.agenticRunning\s*=\s*false/.test(startRunSource), 'Agentic start finally must not terminate an accepted running task');
  assert(/function\s+scheduleWorkspaceConversationRender/.test(chatRenderSchedulerSource), 'workspace chat stream render scheduler missing');
  assert(/scheduleWorkspaceConversationRender\(\)/.test(chatStreamHandlerSource), 'Workspace chat stream handler should coalesce conversation renders');
  assert(/flushWorkspaceConversationRender\(\)/.test(chatStreamHandlerSource), 'Workspace chat stream completion should flush pending conversation renders');
  assert(/function\s+renderAgenticRunList/.test(agenticViewSource), 'run list renderer missing');
  assert(/function\s+renderAgenticAnswerViewer/.test(agenticViewSource), 'answer viewer renderer missing');
  assert(/function\s+renderAgenticModelControl/.test(agenticViewSource), 'Agentic model selector renderer missing');
  assert(/id="agenticModelSelect"/.test(agenticViewSource), 'Agentic model selector missing');
  assert(/이 대화에서는 모델이 고정됩니다/.test(agenticViewSource), 'Agentic model lock explanation missing');
  assert(/function\s+renderAgenticOutputApprovalPanel/.test(agenticViewSource), 'output approval pending renderer missing');
  assert(/function\s+agenticConversationMessages/.test(transcriptSource), 'agentic conversation message mapper missing');
  assert(/function\s+renderAgenticMessages/.test(transcriptViewSource), 'agentic markdown conversation renderer missing');
  assert(/function\s+unmountAgenticMessages/.test(transcriptViewSource), 'agentic conversation unmount helper missing');
  assert(/function\s+agenticConversationRuns/.test(transcriptSource), 'Agentic output should derive messages from the current conversation runs');
  assert(/function\s+agenticRunMessages/.test(transcriptSource), 'Agentic output should map each run into conversation messages');
  assert(/agenticConversationRuns\(\)\.flatMap\(agenticRunMessages\)/.test(transcriptSource), 'Agentic output should derive message rows from selected/current conversation runs');
  assert(/function\s+agenticRunThreadId/.test(transcriptSource), 'Agentic run thread helper missing');
  assert(/function\s+agenticRunMatchesCurrentThread/.test(agenticWorkspaceSource), 'Agentic current-thread run helper missing');
  assert(/state\.agenticSelectedRunId/.test(conversationRunsSource) && /agenticRunThreadId\(run\)\s*===\s*currentThreadId/.test(conversationRunsSource), 'Agentic transcript should not render the global execution history as one conversation');
  assert(/function\s+mergeAgenticRunPreservingLocal/.test(transcriptSource), 'Agentic refresh should preserve renderer-local partial run transcript data');
  assert(/mergeAgenticRunPreservingLocal\(run,\s*localRunById\.get\(agenticRunIdValue\(run\)\)\)/.test(refreshRunsSource), 'Agentic run refresh should merge stored rows with local partial transcript data');
  assert(/agenticThreadModel\(\)/.test(refreshRunsSource), 'Agentic run refresh should restore the current thread model');
  assert(/function\s+applyAgenticWorkspaceSelection[\s\S]*?state\.agenticRuns\s*=\s*\[\]/.test(agenticWorkspaceSource), 'Agentic workspace switch should clear stale runs before refresh');
  assert(/previousWorkspaceKind\s*===\s*'ssh'[\s\S]*?disconnectAgenticWorkspace/.test(agenticWorkspaceSource), 'Agentic workspace switch should close the previous SSH session');
  assert(!/state\.agenticRuns\s*=\s*\[\]/.test(startNewConversationSource), 'New Agentic conversation must keep global execution history in the sidebar');
  assert(/refreshAgenticRuns\(\{\s*autoSelect:\s*false\s*\}\)/.test(startNewConversationSource), 'New Agentic conversation should refresh global history without auto-selecting an old run');
  assert(/state\.agenticModel\s*=\s*defaultAgenticModelId\(\)/.test(startNewConversationSource), 'New Agentic conversation should reset to the configured Agentic-capable default');
  assert(/event\.target\?\.id\s*!==\s*'agenticModelSelect'/.test(bindEventsSource), 'Agentic model selector change handler missing');
  assert(/const\s+agenticModel\s*=\s*agenticThreadModel\(threadId\)/.test(startRunSource), 'Agentic start should resolve the locked thread model first');
  assert(/const\s+pendingRun\s*=\s*\{[\s\S]*?\bmodel:\s*agenticModel/.test(startRunSource), 'pending Agentic run should retain its model');
  assert(/appApi\.startAgenticRun\(\{[\s\S]*?\bmodel:\s*agenticModel/.test(startRunSource), 'Agentic start payload should include its selected model');
  assert(/const\s+targetModel\s*=/.test(decideApprovalSource) && /\bmodel:\s*targetModel/.test(decideApprovalSource), 'approval continuation should preserve the target run model');
  assert(/targetThreadId\s*\?\s*state\.agenticModel\s*:\s*''/.test(decideApprovalSource), 'approval without a loaded target thread must not borrow the current conversation model');
  assert(/previousModelOptions/.test(modelsSource) && /state\.modelOptions\s*=\s*previousModelOptions/.test(modelsSource), 'Agentic-capable model choices should survive catalog refresh failure');
  assert(/agentic_thread_model_mismatch/.test(startRunSource) && /await\s+refreshAgenticRuns/.test(startRunSource), 'Agentic model mismatch should discard the rejected pending lock and reload the canonical model');
  assert(/agentic-model-control/.test(agenticCss), 'Agentic model selector styling missing');
  assert(/function\s+agenticEventOutputText/.test(transcriptSource), 'Agentic progress events should be convertible to visible output text');
  assert(/function\s+agenticRecoveryOutputLine/.test(transcriptSource), 'Agentic recovery output should use reason-specific renderer text');
  assert(!/조정된 지시로 다시 시도합니다/.test(transcriptSource), 'Agentic recovery output should not use the ambiguous generic retry phrase');
  assert(/agenticEventOutputText\(agentic\)/.test(runEventHandlerSource), 'Agentic run event handler should surface user-visible progress in LLM output');
  assert(/function\s+agenticRunTranscriptSegments/.test(transcriptSource), 'Agentic output should build renderer-local transcript segments from events');
  assert(/function\s+appendAgenticRunEvent/.test(agenticControllerSource), 'Agentic stream handler should persist events on the active run for segmented rendering');
  assert(/appendAgenticRunEvent\(runId,\s*agentic\)/.test(runEventHandlerSource), 'Agentic run event handler should append each agentic event to the active run');
  assert(/function\s+appendAgenticReasoningChunk/.test(conversationTextSource), 'Agentic reasoning should use a dedicated readable chunk joiner');
  assert(/function\s+normalizeAgenticAssistantDisplayText/.test(conversationTextSource), 'Agentic assistant display text should trim excessive edge whitespace');
  assert(/function\s+mergeAgenticRunEventList/.test(agenticEventsSource), 'Agentic streaming deltas should be coalesced before event retention caps are applied');
  assert(/function\s+trimAgenticEventRows/.test(agenticEventsSource) && /function\s+agenticAlwaysRetainEvent/.test(agenticEventsSource), 'Agentic event retention should preserve important result/status events before trimming');
  assert(/mergeAgenticRunEventList\([\s\S]*event[\s\S]*\)/.test(appendRunEventSource), 'Agentic run event appender should merge streaming delta events');
  assert(/appendAgenticReasoningChunk/.test(transcriptSource) && /String\(segment\.kind\s*\|\|\s*''\)\s*===\s*'reasoning'/.test(transcriptSource), 'Agentic transcript builder should preserve readable reasoning boundaries');
  assert(/agenticAppendSegmentText\(segments,\s*runId,\s*step,\s*'reasoning'/.test(transcriptSource), 'Agentic transcript should create separate reasoning segments');
  assert(/kind:\s*'command'/.test(transcriptSource), 'Agentic transcript should create separate command segments from tool_start');
  assert(/kind:\s*'model_status'/.test(transcriptSource), 'Agentic transcript should create model status segments from model_step events');
  assert(/function\s+agenticUpsertSegment/.test(transcriptSource), 'Agentic transcript should merge streamed tool call previews with final tool_start rows');
  assert(/agenticEventRequiresApproval\(event\)\s*\?\s*'approval'\s*:\s*'tool_result'/.test(transcriptSource), 'Agentic transcript should create separate result segments from tool_result');
  assert(/data-agentic-segment-kind="\$\{escAttr\(segment\.kind\)\}"/.test(transcriptViewSource), 'Agentic transcript segments should expose their kind in the DOM');
  assert(/data-agentic-segment-live="true"/.test(transcriptViewSource), 'Agentic transcript should mark the currently live segment');
  assert(/data-agentic-segment-kind="reasoning"/.test(transcriptViewSource) || /agentic-segment-reasoning/.test(transcriptViewSource), 'Agentic reasoning segment DOM/style hook missing');
  assert(/data-agentic-segment-kind="command"/.test(transcriptViewSource) || /agentic-segment-command/.test(transcriptViewSource), 'Agentic command segment DOM/style hook missing');
  assert(/agentic-segment-model/.test(css), 'Agentic model status segment styling missing');
  assert(/agentic-segment-console/.test(css), 'Agentic console stream segment styling missing');
  assert(/function\s+renderAgenticStepActivityGroup/.test(transcriptViewSource), 'Agentic command/result rows should be grouped per step');
  assert(/agentic-step-activity-group/.test(transcriptViewSource) && /agentic-step-activity-details/.test(transcriptViewSource), 'Agentic step activity should render as one foldable details group');
  assert(/agentic-step-activity-list/.test(css), 'Agentic step activity grouped list styling missing');
  assert(/<summary class="agentic-segment-summary">/.test(transcriptViewSource), 'Agentic step activity group should expose a compact summary');
  assert(/<details class="message-think-details">/.test(transcriptViewSource), 'Agentic reasoning details should render collapsed by default');
  assert(!/<details class="message-think-details"[^>]*\bopen\b/.test(transcriptViewSource), 'Agentic reasoning details should not auto-open while streaming');
  assert(/<details class="agentic-segment-details agentic-step-activity-details">/.test(transcriptViewSource), 'Agentic step activity details should render collapsed by default');
  assert(/const\s+liveActivity\s*=\s*agenticIsStepActivitySegment\(lastSegment\)\s*\?\s*lastSegment\s*:\s*null/.test(transcriptViewSource), 'Agentic command/stream/result group should track the live activity segment');
  assert(
    /renderAgenticConversationRun\(run,\s*activeRunId\)/.test(liveMessagesSource)
      && /renderAgenticTranscriptSegmentsFromRows\(segments,\s*run,\s*isActive\)/.test(conversationRunSource),
    'Agentic live messages should render segmented transcripts through the per-run renderer'
  );
  assert(/const\s+lastSegment\s*=\s*\[\.\.\.segments\]\.reverse\(\)\.find\(\(segment\)\s*=>\s*String\(segment\.kind\s*\|\|\s*''\)\.trim\(\)\)/.test(transcriptViewSource), 'Agentic live output should identify the latest transcript segment');
  assert(/const\s+liveReasoning\s*=\s*String\(lastSegment\?\.kind\s*\|\|\s*''\)\s*===\s*'reasoning'\s*\?\s*lastSegment\s*:\s*null/.test(transcriptViewSource), 'Agentic reasoning should stay open only while it is the latest segment');
  assert(/liveThinking:\s*isActive\s*&&\s*liveReasoning\?\.id\s*===\s*segment\.id/.test(transcriptViewSource), 'Only the current reasoning segment should be marked as live');
  assert(/liveActivityId:\s*isActive\s*\?\s*liveActivity\?\.id\s*:\s*''/.test(transcriptViewSource), 'Only the current step activity segment should be marked as live');
  assert(/function\s+findAgenticLiveThinkingHost/.test(transcriptViewSource), 'Agentic live thinking append should target the latest step host');
  assert(/findAgenticLiveThinkingHost\(box,\s*run\)/.test(transcriptViewSource), 'Agentic live thinking append should rerender when the latest step host is missing');
  assert(/STORAGE_KEY_PREFIX\s*=\s*'personal-archive'/.test(storageSource), 'Agentic renderer should use the Personal Archive storage prefix');
  assert(/AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY/.test(agenticSmokeHookSource), 'Agentic renderer should expose a guarded smoke render hook');
  assert(/LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY/.test(agenticSmokeHookSource), 'Agentic renderer should keep the legacy smoke render hook fallback');
  assert(!/renderAgenticLiveThinkingHtml\(run,\s*isActive\)/.test(liveMessagesSource), 'Agentic live messages should not render one run-level thinking block');
  assert(!/thinking:\s*agenticRunThinkingText\(run\)/.test(transcriptSource), 'Agentic completed messages should not collapse all step reasoning into one thinking block');
  assert(/reasoning_delta/.test(transcriptSource) && /agenticAppendSegmentText/.test(transcriptSource), 'Agentic reasoning deltas should append to segment text, not answer text');
  assert(/type:\s*'step_text_delta'/.test(sharedRuntimePolicy), 'shared Agentic runtime policy should emit per-step LLM text before tool logs');
  assert(/emitUnstreamedStepTextDeltas/.test(agenticLoop) && /emitUnstreamedStepTextDeltas/.test(privateRuntime), 'both Agentic runtimes should use the shared step text policy');
  assert(/event\?\.type\s*===\s*'step_text_delta'/.test(privateRuntime), 'private Agentic runtime should not persist streaming step text fragments as durable tool events');
  assert(/function\s+emitStreamingModelDelta/.test(sharedRuntimePolicy), 'shared Agentic runtime policy should emit live model stream deltas');
  assert(/emitStreamingModelDelta/.test(agenticLoop) && /emitStreamingModelDelta/.test(privateRuntime), 'both Agentic runtimes should use the shared streaming policy');
  assert(/toolCallDelta/.test(llmClient), 'LLM stream parser should surface native tool call deltas');
  assert(/stream:\s*Boolean\(options\.stream\s*===\s*true\)/.test(openAiToolClient), 'native tool calls should no longer force upstream non-streaming');
  assert(/tool_call_delta/.test(sharedRuntimePolicy), 'shared Agentic runtime policy should stream native tool-call assembly events');
  assert(/tool_call_delta/.test(privateRuntime), 'private Agentic runtime should filter native tool-call assembly events from durable history');
  assert(/tool_delta/.test(toolExecutor), 'private tool executor should forward tool progress events');
  assert(/tool_call_delta/.test(transcriptSource) && /tool_delta/.test(transcriptSource), 'Agentic renderer should recognize streamed tool-use events');
  assert(/kind:\s*'tool_stream'/.test(transcriptSource), 'Agentic transcript should create stream segments from tool_delta');
  assert(/consoleStream[\s\S]*Console/.test(transcriptSource), 'Agentic renderer should label terminal stdout/stderr as console streams');
  assert(/model_step/.test(transcriptSource) && /agenticModelStepSummary/.test(transcriptSource), 'Agentic renderer should summarize model_step progress events');
  assert(/event\?\.type\s*===\s*'reasoning_delta'/.test(privateRuntime), 'private Agentic runtime should not persist streaming reasoning fragments as durable tool events');
  assert(/streamed_text_chars/.test(agenticLoop) && /streamed_text_chars/.test(privateRuntime), 'Agentic runtimes should report streamed text counts in model_step events');
  assert(/tool_calls/.test(agenticLoop) && /tool_calls/.test(privateRuntime), 'Agentic runtimes should report tool call counts in model_step events');
  assert(/input:\s*call\.arguments/.test(agenticLoop) && /input:\s*this\.toolEventInput\(call\)/.test(privateRuntime), 'Agentic tool_result events should retain original tool input');
  assert(/evidence:\s*\{\s*type:\s*'string'\s*\}/.test(todoTool), 'Agentic todo tool schema should accept structured completion evidence');
  assert(/completedAt/.test(todoTool) && /updatedAt/.test(todoTool), 'Agentic todo state should preserve timestamps for left-panel status display');
  assert(/type:\s*'todo_snapshot'/.test(agenticLoop) && /type:\s*'todo_snapshot'/.test(privateRuntime), 'Agentic runtimes should emit todo_snapshot events after todo updates');
  assert(/'todo_snapshot'/.test(agenticEventNeedsTranscriptRenderSource), 'Agentic renderer should remount the left TODO panel when todo_snapshot arrives');
  assert(/function\s+latestAgenticTodoOutput/.test(transcriptSource) && /type\s*!==\s*'todo_snapshot'/.test(transcriptSource), 'Agentic left TODO panel should prefer todo_snapshot before legacy tool_result fallback');
  assert(/agenticTodoEvidenceText/.test(transcriptSource) && /완료 근거 없음/.test(agenticViewSource), 'Agentic left TODO panel should show completion evidence and missing-evidence states');
  assert(/reasoning:\s*reasoningContent/.test(openAiToolClient), 'Agentic transport responses should preserve collected reasoning text');
  assert(/onDelta:\s*\(delta\)\s*=>\s*emitStreamingModelDelta\(emit,\s*step,\s*streamed,\s*delta\)/.test(agenticLoop), 'legacy Agentic loop should wire model stream deltas into Agentic events');
  assert(/onDelta:\s*\(delta\)\s*=>\s*emitStreamingModelDelta\(\(event\)\s*=>\s*this\.emit\(event\),\s*step,\s*streamed,\s*delta,\s*\{ deferText: true \}\)/.test(privateRuntime), 'private Agentic runtime should buffer candidate prose while streaming progress');
  assert(agenticLoop.indexOf("emit({ type: 'step_start', step });") >= 0 && agenticLoop.indexOf("emit({ type: 'step_start', step });") < agenticLoop.indexOf('const out = await requestToolChat({'), 'legacy Agentic step label should be emitted before the LLM call starts');
  assert(privateRuntime.indexOf("this.emit({ type: 'step_start', step });") >= 0 && privateRuntime.indexOf("this.emit({ type: 'step_start', step });") < privateRuntime.indexOf('const out = await this.requestToolChatWithFallback({'), 'private Agentic step label should be emitted before the LLM call starts');
  assert(/function\s+emitUnstreamedStepTextDeltas/.test(sharedRuntimePolicy), 'shared Agentic runtime policy should suppress duplicate streamed step text');
  assert(/emitUnstreamedStepTextDeltas\(emit,\s*step,\s*isTextToolReplayMode\(out\.replayMode\)\s*\?\s*''\s*:\s*out\.content,\s*streamed\.text\)/.test(legacyToolStepSource), 'legacy Agentic loop should append only unstreamed native step LLM text inside tool-call steps');
  assert(legacyToolStepSource.indexOf('emitUnstreamedStepTextDeltas') >= 0 && legacyToolStepSource.indexOf('emitUnstreamedStepTextDeltas') < legacyToolStepSource.indexOf("emit({ type: 'tool_start'"), 'legacy Agentic step LLM text should appear before the next tool log');
  assert(/emitUnstreamedStepTextDeltas\(\(event\)\s*=>\s*this\.emit\(event\),\s*step,\s*isTextToolReplayMode\(out\.replayMode\)\s*\?\s*''\s*:\s*out\.content,\s*''\)/.test(privateToolStepSource), 'private Agentic runtime should publish buffered commentary only after identifying a tool step');
  assert(privateToolStepSource.indexOf('emitUnstreamedStepTextDeltas') >= 0 && privateToolStepSource.indexOf('emitUnstreamedStepTextDeltas') < privateToolStepSource.indexOf("this.emit({ type: 'tool_start'"), 'private Agentic step LLM text should appear before the next tool log');
  assert(/type\s*===\s*'step_text_delta'/.test(transcriptSource), 'Agentic renderer should render per-step LLM text delta events');
  assert(/type\s*===\s*'step_start'\)\s*return '';/.test(transcriptSource), 'Agentic step start should not append generic progress to answer text');
  assert(/agenticStepHeaderSummary/.test(transcriptSegmentsSource), 'Agentic step headers should summarize actual actions');
  assert(!/LLM이 다음 행동을 결정 중입니다/.test(transcriptSegmentsSource), 'Agentic step headers should not repeat a generic decision message');
  assert(/type\s*===\s*'text_delta'/.test(agenticControllerSource), 'Agentic renderer should render final LLM text delta events before completion logs');
  assert(/function\s+appendAgenticFinalReplayChunk/.test(agenticControllerSource), 'Agentic renderer should buffer final replay chunks to avoid duplicate stream text');
  assert(/type\s*===\s*'text_delta'\s*\|\|\s*type\s*===\s*'step_text_delta'\s*\|\|\s*type\s*===\s*'section_delta'/.test(runEventHandlerSource), 'Agentic renderer should mirror all visible agentic text deltas');
  assert(/function\s+takeAgenticFinalReplayText/.test(agenticControllerSource), 'Agentic renderer should promote buffered final replay text on completion');
  assert(/finalText/.test(runEventHandlerSource) && /run_terminal/.test(runEventHandlerSource), 'Agentic terminal events should promote the coordinator final text');
  assert(/runtime_error/.test(transcriptSource), 'Agentic runtime errors should be recognized by the renderer');
  assert(/runtime_retry/.test(transcriptSource), 'Agentic retrying runtime errors should be recognized by the renderer');
  assert(/recovery_limit/.test(transcriptSource), 'Agentic repeated recovery limit should be recognized by the renderer');
  assert(/recovery_partial_final/.test(transcriptSource), 'Agentic partial recovery final should be recognized by the renderer');
  assert(/Agentic 오류/.test(transcriptSource), 'Agentic runtime errors should be rendered in the visible Agentic output');
  assert(/\[복구:/.test(transcriptSource), 'Agentic recovery output should show the recovery reason');
  assert(/agenticEventErrorMessage\(agentic\)/.test(runEventHandlerSource), 'Agentic event handler should mark runtime errors as failed runs');
  assert(/retrying[\s\S]*status:\s*'running'/.test(runEventHandlerSource), 'Agentic retrying errors should keep the active run in running state');
  assert(/agentic-approval-banner/.test(agenticViewSource), 'Agentic approval should render as a compact inline banner');
  assert(/agentic-approval-interrupt/.test(agenticViewSource), 'Agentic approval should render a structured interrupt card');
  assert(!/>APPROVAL</.test(viewSource), 'Agentic view should not show oversized APPROVAL eyebrow copy');
  assert(/data-agentic-task-inbox/.test(agenticHistoryViewSource), 'Agentic task history overlay missing');
  assert(/data-agentic-run-header/.test(runWorkspaceViewSource), 'Agentic run header missing');
  assert(/data-agentic-center-tabs/.test(runWorkspaceViewSource), 'Agentic center tabs missing');
  assert(/role="tab"/.test(runWorkspaceViewSource) && /aria-controls=/.test(runWorkspaceViewSource) && /aria-selected=/.test(runWorkspaceViewSource), 'Agentic center tabs need complete ARIA state');
  assert(/data-agentic-work-inspector/.test(agenticViewSource), 'Agentic work inspector missing');
  assert(/data-agentic-todo-inspector/.test(runWorkspaceViewSource), 'Agentic work plan inspector missing');
  assert(/agentic-focused-workspace/.test(agenticViewSource), 'focused Agentic workspace missing');
  assert(/agentic-run-canvas/.test(agenticViewSource), 'Agentic run canvas missing');
  assert((agenticViewSource.match(/role="tabpanel"/g) || []).length === 5, 'Agentic Live Workbench should keep five tabpanels mounted');
  assert(/aria-labelledby="agenticCenterTab-document"/.test(agenticViewSource), 'work document panel label binding missing');
  assert(/aria-labelledby="agenticCenterTab-conversation"/.test(agenticViewSource), 'conversation panel label binding missing');
  assert(/aria-labelledby="agenticCenterTab-changes"/.test(agenticViewSource), 'changes panel label binding missing');
  assert(/aria-labelledby="agenticCenterTab-verification"/.test(agenticViewSource), 'verification panel label binding missing');
  assert(/aria-labelledby="agenticCenterTab-logs"/.test(agenticViewSource), 'command log panel label binding missing');
  assert(/\['conversation', '대화'/.test(runWorkspaceViewSource), 'conversation tab label missing');
  assert(/실행 기록/.test(runWorkspaceViewSource), 'execution log tab label missing');
  assert(/data-agentic-command-log/.test(runWorkspaceViewSource), 'command and log tab view missing');
  assert(/data-agentic-run-message-role="outcome"/.test(conversationRunSource), 'terminal outcome should append to the conversation transcript');
  assert(/agentic-answer-viewer/.test(agenticViewSource), 'Agentic answer viewer missing');
  assert(answerPosition >= 0, 'Agentic output renderer should be placed in main column');
  assert(composerPosition >= 0, 'Agentic composer should be placed in main column');
  assert(answerPosition < composerPosition, 'Agentic output should render above the bottom chat composer');
  assert(/placeholder="이 프로젝트에서 할 작업을 입력하세요\. \/ 명령·스킬"/.test(viewSource) && /Enter 실행/.test(viewSource) && /Shift\+Enter 줄바꿈/.test(viewSource), 'Agentic composer should explain slash completion and keyboard submission');
  assert(/composer-shell agentic-composer-panel/.test(viewSource), 'Agentic composer should reuse workspace composer shell structure');
  assert(/resizePrompt\(\)/.test(viewSource), 'Agentic composer should auto-size after each view render');
  assert(/#chatPrompt,\s*#agenticTaskPrompt\s*\{[\s\S]*max-height:\s*var\(--workspace-prompt-max-height,\s*400px\)/.test(css), 'Chat and Agentic composers should share the same auto-grow cap');
  assert(/\.agentic-composer-panel textarea\s*\{[\s\S]*max-height:\s*var\(--workspace-prompt-max-height,\s*400px\)/.test(agenticCss), 'Agentic v3 composer should honor the shared auto-grow cap');
  assert(/renderAgenticCommandMenu\(!context\.hasWorkspace\s*\|\|\s*context\.inputBlocked\)/.test(viewSource), 'Agentic plus button should open the command menu instead of direct-only file attach');
  assert(/data-agentic-command-menu-action="attach"/.test(agenticViewSource), 'Agentic command menu should include file attachment action');
  assert(/data-agentic-command-menu-action="command"/.test(agenticViewSource), 'Agentic command menu should include command actions');
  assert(/data-agentic-command="\$\{escAttr\(item\.command\)\}"/.test(agenticViewSource), 'Agentic command menu items should carry command ids');
  assert(/플랜/.test(agenticViewSource) && /디자인/.test(agenticViewSource) && /MISRA/.test(agenticViewSource) && /리뷰/.test(agenticViewSource) && /디버그/.test(agenticViewSource) && /분담/.test(agenticViewSource), 'Agentic command menu labels missing');
  assert(/misra:\s*'\/misra'/.test(transcriptSource), 'Agentic MISRA command token missing');
  assert(/actions\.applyCommandDraft\(commandMenuItem\.getAttribute\('data-agentic-command'\)\)/.test(bindEventsSource), 'Agentic command menu selection should write the slash token into the draft');
  assert(/state\.agenticCommandMenuOpen\s*=\s*!state\.agenticCommandMenuOpen/.test(bindEventsSource), 'Agentic plus button should toggle the command menu');
  assert(/id="agenticMessages"/.test(answerViewerSource), 'Agentic output should have a dedicated message host');
  assert(/toolsHtml:\s*`\$\{renderAgenticCommandBadge\(run\)\}/.test(agenticViewSource), 'Agentic center tools should render the command badge');
  assert(/renderAgenticCommandBadge\(run,\s*\{\s*compact:\s*true\s*\}\)/.test(runListSource), 'Agentic run history should render compact command badges');
  assert(/data-agentic-output-approval-panel/.test(agenticViewSource), 'Agentic output should include approval pending panel');
  assert(!/renderAgenticOutputApprovalPanel\(run,\s*state\.agenticApprovals\)/.test(answerViewerSource), 'Agentic approval should not render outside the message scroll area');
  assert(/renderOutputApprovalPanel\(run,\s*state\.agenticApprovals\)/.test(conversationRunSource), 'Agentic approval controls should render inside the assistant message body');
  assert(/data-agentic-live-output/.test(transcriptSegmentSource), 'Agentic running output should expose a direct live text host');
  assert(/data-agentic-segment-markdown="assistant"/.test(transcriptViewSource), 'Agentic assistant output should expose a markdown render host');
  assert(/agenticSegmentRunId/.test(transcriptViewSource), 'Agentic markdown hosts should retain their source run id');
  assert(/data-agentic-live-thinking/.test(transcriptViewSource), 'Agentic running output should expose a direct live thinking host');
  assert(/message-think-details/.test(transcriptViewSource), 'Agentic live output should show thinking with the workspace thinking UI');
  assert(/message-think-markdown markdown-viewer/.test(transcriptViewSource), 'Agentic live thinking should use the markdown thinking body layout');
  assert(/function\s+renderAgenticThinkingMarkdownHost/.test(transcriptViewSource), 'Agentic live thinking markdown render helper missing');
  assert(/markdownViewer\(\)\.renderMarkdown/.test(transcriptViewSource), 'Agentic live markdown hosts should use the injected shared markdown renderer');
  assert(/renderAgenticLiveThinkingMarkdownHosts\(box\)/.test(liveMessagesSource), 'Agentic live thinking should render markdown after manual message HTML is mounted');
  assert(/host\.dataset\.agenticLivePlain\s*=\s*'true'/.test(transcriptViewSource), 'Agentic live assistant and reasoning hosts should stay in plain streaming mode');
  assert(/normalizeAgenticAssistantDisplayText\(rawContent\)/.test(transcriptViewSource), 'Agentic completed assistant markdown should render without excessive edge whitespace');
  assert(/function\s+appendAgenticLiveAssistantText/.test(liveAppendSource), 'Agentic live assistant output should have an incremental text append helper');
  assert(/textNode\.appendData\(chunk\)/.test(liveAppendSource), 'Agentic live assistant output should append only the incoming chunk');
  assert(!/normalizeAgenticAssistantDisplayText\(`\$\{output\.textContent/.test(liveAppendSource), 'Agentic live assistant output must not rebuild the whole accumulated transcript per delta');
  assert(/function\s+appendAgenticLiveReasoningText/.test(liveAppendSource), 'Agentic live reasoning should have an incremental text append helper');
  assert(!/agenticLatestReasoningSegment\(run\)/.test(liveAppendSource), 'Agentic live reasoning must not rebuild all transcript segments per delta');
  assert(/function\s+scheduleAgenticLivePostMutation/.test(liveAppendSource), 'Agentic live mutations should coalesce scroll and find updates');
  assert(/agenticLivePostMutationFrame\s*=\s*window\.requestAnimationFrame/.test(liveAppendSource), 'Agentic live post-mutation work should use one animation-frame scheduler');
  assert(/Array\.isArray\(buffers\[id\]\)/.test(finalReplayBufferSource) && /chunks\.push\(chunk\)/.test(finalReplayBufferSource) && /return chunks\.join\(''\)/.test(finalReplayBufferSource), 'Agentic final replay text should preserve FIFO chunk order');
  assert(!/slice\(-120000\)/.test(finalReplayBufferSource), 'Agentic final replay text must not discard long-stream prefixes');
  assert(/return `<article class="agentic-transcript-segment agentic-segment-text"/.test(transcriptViewSource), 'Agentic assistant text segment should not render whitespace text nodes around its content');
  assert(!/<pre\s+data-agentic-live-thinking/.test(transcriptViewSource), 'Agentic live thinking should not render as escaped preformatted text');
  assert(/agenticRunEventList\(run\)\.length\s*>\s*0/.test(transcriptSource), 'Agentic completed runs with events should use segmented rendering instead of shared run-level thinking');
  assert(/function\s+agenticApprovalRowsForRun/.test(agenticViewSource), 'Agentic approval UI should synthesize compact rows from approval_required events');
  assert(/approvalId/.test(agenticViewSource) && /agenticApprovalRowsForRun\(run,\s*approvals\)/.test(agenticViewSource), 'Agentic approval UI should show event-carried approval ids when refresh is late');
  assert(/rowRunId\s*\?\s*rowRunId\s*===\s*runId/.test(approvalRowsSource), 'Agentic approval rows should only render for their owning run');
  assert(/agenticApprovalsLoaded/.test(approvalRowsSource) && /agenticApprovalsRefreshing/.test(approvalRowsSource), 'persisted pending approvals should retire stale event-carried approval rows after refresh');
  assert(/agenticFinalizedApprovalIds/.test(approvalRowsSource), 'locally finalized approvals should not be synthesized again after a decision');
  assert(/function\s+agenticInputBlocked/.test(transcriptSource), 'Agentic run button should use explicit busy/waiting-approval state');
  assert(/agenticInputBlocked\(activeRun\)/.test(viewSource), 'Agentic run button should stay disabled while the active run is live or waiting for approval');
  assert(/updateAgenticRun\(runId,\s*\{\s*status:\s*'running'/.test(runEventHandlerSource), 'Agentic progress events should keep active run status running until terminal result arrives');
  assert(/messages chat-messages agentic-messages/.test(answerViewerSource), 'Agentic output should reuse workspace message classes');
  assert(/markdownViewer\(\)\.renderConversation/.test(renderMessagesSource), 'Agentic output should use the injected shared markdown renderer');
  const markdownUnmountPosition = renderMessagesSource.indexOf('markdownViewer().unmountConversation(box)');
  const transcriptRewriteCallPosition = renderMessagesSource.indexOf('renderAgenticLiveMessages(box, run)');
  const transcriptRewritePosition = liveMessagesSource.indexOf('box.innerHTML =');
  const markdownMountPosition = liveMessagesSource.indexOf('renderAgenticLiveThinkingMarkdownHosts(box)');
  assert(
    markdownUnmountPosition >= 0 && markdownUnmountPosition < transcriptRewriteCallPosition
      && transcriptRewritePosition >= 0 && transcriptRewritePosition < markdownMountPosition,
    'Agentic Markdown lifecycle must unmount before transcript replacement and mount after replacement'
  );
  assert(/function\s+scheduleAgenticMessagesRender/.test(transcriptViewSource), 'Agentic stream handler should have a coalesced render scheduler');
  assert(/scheduleAgenticMessagesRender\(\)/.test(runEventHandlerSource), 'Agentic event handler should schedule coalesced transcript renders');
  assert(/function\s+agenticEventCanPatchLiveTranscript/.test(agenticEventsSource), 'Agentic stream handler should distinguish patchable text deltas from structural events');
  assert(/appendAgenticLiveOutput\(runId,\s*chunk\)/.test(runEventHandlerSource), 'Agentic text deltas should append to the live output host without remounting the full transcript');
  assert(/agenticEventCanPatchLiveTranscript\(type\)/.test(runEventHandlerSource), 'Agentic patchable deltas should bypass structural transcript rerenders after a successful live patch');
  assert(/function\s+agenticEventNeedsTranscriptRender/.test(agenticEventsSource), 'Agentic structural stream events should trigger transcript remounts');
  assert(agenticEventLabelSource.includes('function agenticEventLabel'), 'Agentic renderer should have one transcript event label implementation');
  assert(
    /function\s+agenticPreludeEventLabel/.test(agenticPreludeEventLabelSource)
      && /map\(agenticPreludeEventLabel\)/.test(agenticPreludeSource),
    'Agentic message prelude should use its own filtered event label implementation'
  );
  assert(/'reasoning_delta'/.test(agenticEventNeedsTranscriptRenderSource), 'Agentic reasoning deltas should be classified for immediate transcript visibility');
  assert(/agenticEventNeedsTranscriptRender\(type\)[\s\S]*transcriptNeedsRender\s*=\s*true/.test(runEventHandlerSource), 'Agentic structural events should request segmented transcript rerenders');
  assert(!/renderAgenticView\(\)/.test(runEventHandlerSource), 'Agentic event handler should not rerender the whole view per delta');
  assert(/function\s+renderAgenticLazyCodeBlock/.test(transcriptViewSource), 'Agentic folded command/result details should use lazy code rendering');
  assert(/data-agentic-lazy-code-host/.test(transcriptViewSource), 'Agentic folded detail bodies should render lightweight lazy hosts');
  assert(/actions\.handleLazyDetailsToggle/.test(agenticEventBindingsSource), 'Agentic lazy detail bodies should hydrate when details are opened');
  assert(/resetAgenticLazyCodeRegistry\(\)/.test(liveMessagesSource), 'Agentic lazy detail registry should reset with each transcript render');
  assert(/shouldStickToBottom\s*=\s*Boolean\(state\.agenticPinnedToBottom\)/.test(liveAppendSource), 'Agentic live output should respect whether the reader is pinned to the bottom');
  assert(/restoreAgenticOutputAfterMutation\(scrollEl/.test(liveAppendSource), 'Agentic live output should preserve the current reading position when unpinned');
  assert(/restoreAgenticOutputAfterMutation\(scrollEl/.test(renderMessagesSource), 'Agentic transcript rerenders should use the conditional scroll restoration policy');
  assert(/function\s+markAgenticProgrammaticScroll/.test(transcriptViewSource) && /function\s+isAgenticProgrammaticScroll/.test(transcriptViewSource), 'Agentic scrolling should distinguish automatic bottom-following from explicit reader scrolling');
  assert(/agenticUserScrollToken/.test(transcriptViewSource) && /scheduledUserScrollToken/.test(transcriptViewSource), 'Agentic bottom restoration should stop when the reader scrolls after a render is scheduled');
  assert(/new\s+MutationObserver/.test(bindOutputScrollSource) && /scheduleAgenticLivePostMutation\(\)/.test(bindOutputScrollSource), 'Agentic bottom following should react to transcript DOM growth after render');
  assert((bindOutputScrollSource.match(/new\s+MutationObserver/g) || []).length === 1, 'Agentic output binding should create exactly one mutation observer');
  assert((bindOutputScrollSource.match(/agenticOutputMutationObserver\.observe\(/g) || []).length === 1, 'Agentic output binding should attach exactly one mutation observer');
  assert(/toolsHtml:[\s\S]*id="agenticJumpToLatestBtn"/.test(agenticViewSource), 'Agentic center tools should expose a latest-output button when the reader is unpinned');
  assert(/function\s+bindAgenticOutputScroll/.test(transcriptViewSource), 'Agentic output should track reader scrolling');
  assert(!/<pre\s+class="agentic-answer-content"/.test(answerViewerSource), 'Agentic output should not render as a preformatted text block');
  assert(/data-agentic-run-id/.test(agenticViewSource), 'run history selection hook missing');
  assert(!/streamRequestId|stream:\s*true/.test(startRunSource), 'agentic start should use accepted-response IPC without provider stream fields');
  assert(/const\s+threadId\s*=\s*String\(state\.agenticThreadId/.test(startRunSource) && /\bthreadId,/.test(startRunSource), 'agentic start should snapshot the Agentic conversation thread id');
  assert(/threadId,/.test(startRunSource) && /thread_id:\s*threadId/.test(startRunSource), 'Agentic pending/final runs should retain their snapshotted conversation thread id for filtering');
  assert(/appendAgenticRunEvent\(runId,\s*cancelEvent\)/.test(cancelRunSource) && /status:\s*'cancelled'/.test(cancelRunSource), 'Agentic cancel should mark the current run cancelled without dropping its transcript events');
  assert(!/threadId:\s*state\.threadId/.test(viewSource), 'Agentic view should not use Workspace chat thread id');
  assert(/accepted/.test(startRunSource), 'agentic start should treat the invoke result as an accepted response');
  assert(/state\.agenticTaskDraft\s*=\s*''/.test(startRunSource), 'Agentic start should clear the task draft after accepting a command');
  assert(/const\s+promptCommand\s*=\s*agenticCommandFromPrompt\(prompt\)/.test(startRunSource), 'Agentic start should derive command metadata for the pending run');
  assert(/prompt:\s*displayPrompt/.test(startRunSource), 'Agentic pending/final runs should show slash-stripped prompts');
  assert(/rawPrompt:\s*prompt/.test(startRunSource), 'Agentic pending/final runs should retain the raw slash prompt');
  assert(/agenticCommand:\s*promptCommand/.test(startRunSource) || /agenticCommand:\s*completedCommand/.test(startRunSource), 'Agentic pending/final runs should retain command metadata for badges');
  assert(/promptEl\.value\s*=\s*''/.test(startRunSource), 'Agentic start should clear the visible task textarea after accepting a command');
  assert(/agenticTaskPrompt[\s\S]*schedulePromptResize\(\)/.test(bindEventsSource), 'Agentic composer input should schedule resizing with its content');
  assert(/function\s+schedulePromptResize\(\)[\s\S]*requestAnimationFrame[\s\S]*actions\.resizePrompt\(\)/.test(bindEventsSource), 'Agentic composer resize scheduling should flush through the shared resize action');
  assert(/agenticTaskPrompt[\s\S]*keydown/.test(bindEventsSource), 'Agentic composer should listen for keyboard submission');
  assert(/event\.key\s*===\s*'Enter'\s*&&\s*!event\.shiftKey/.test(bindEventsSource), 'Agentic Enter should submit without Shift');
  assert(/event\.preventDefault\(\)[\s\S]*actions\.startRun\(\)/.test(bindEventsSource), 'Agentic Enter submit should prevent newline and start the run');
  assert(/agenticRunLastSequenceById/.test(agenticControllerSource), 'agentic run sequence guard missing');
  assert(/liveOutput/.test(agenticControllerSource), 'agentic live output state missing');
  assert(!/agenticApprovalPanel/.test(viewSource), 'left Agentic approval panel should be removed from the sidebar');
  assert(!/<section class="agentic-approval-panel">/.test(viewSource), 'Agentic sidebar should not contain a separate approval section');
  assert(/agentic-output-approval-panel/.test(agenticViewSource), 'output approval panel host missing');
  assert(/data-agentic-approval/.test(agenticViewSource), 'approval buttons should carry approval id hook');
  assert(/data-agentic-approval-run-id/.test(agenticViewSource), 'approval buttons should carry their owning run id');
  assert(/data-agentic-decision/.test(agenticViewSource), 'approval buttons should carry decision hook');
  assert(/data-agentic-approval-purpose/.test(agenticViewSource), 'approval purpose is missing');
  assert(/data-agentic-approval-command/.test(agenticViewSource), 'approval command or input is missing');
  assert(/data-agentic-approval-scope/.test(agenticViewSource), 'approval scope is missing');
  assert(/data-agentic-approval-risk/.test(agenticViewSource), 'approval risk label is missing');
  assert(/data-agentic-approval-reason/.test(agenticViewSource), 'approval reason is missing');
  assert(/data-agentic-outcome/.test(agenticViewSource), 'terminal Agentic outcome surface is missing');
  assert(/status\.startsWith\('cancel'\)/.test(agenticViewSource), 'cancelled outcome branch is missing');
  assert(/data-agentic-outcome-status="\$\{outcomeStatus\}"/.test(agenticViewSource), 'presented outcome status hook is missing');
  assert(!/id="agenticMessages"[^>]*aria-live/.test(agenticViewSource), 'full Agentic transcript must not be a live region');
  assert(/function\s+handleAgenticApprovalClick/.test(agenticControllerSource), 'approval click handler helper missing');
  assert(/actions\.handleApprovalClick\(approvalButton\)/.test(agenticEventBindingsSource), 'approval click handler should be wired in Agentic view');
  assert(!/approvalStreamRequestId/.test(decideApprovalSource), 'approval resume should not allocate a provider stream request id');
  assert(/continue:\s*false/.test(decideApprovalSource), 'approval decision should not use legacy inline continuation by default');
  assert(/resumeAgenticRun/.test(decideApprovalSource), 'approval approval should call the resume IPC bridge');
  assert(!/streamRequestId|stream:\s*true/.test(decideApprovalSource), 'approval resume should use accepted-response IPC without provider stream fields');
  assert(/approvalRunId\s*\|\|\s*listedApproval\?\.runId/.test(decideApprovalSource), 'approval resume should prefer the approval-owned run id');
  assert(/targetThreadId\s*\?\s*\{\s*threadId:\s*targetThreadId\s*\}/.test(decideApprovalSource), 'approval resume should only send a thread id resolved from the owning run');
  assert(/approval_already_decided/.test(decideApprovalSource) && /approval_stale/.test(decideApprovalSource), 'stale approval clicks should retire without surfacing a fatal approval error');
  assert(/runId:\s*approval\.runId/.test(ipc) && /toolCallId:\s*approval\.toolCallId/.test(ipc), 'approval list IPC should preserve run and tool-call ownership metadata');
  assert(/state\.agenticRunning\s*=\s*true/.test(decideApprovalSource), 'approved Agentic run should return to running state while continuing');
  assert(/승인됨/.test(decideApprovalSource), 'approved continuation should mark output with a Korean continuation message');
  assert(/appendAgenticRunThinking\(runId,\s*agentic\.reasoning\)/.test(runEventHandlerSource), 'Agentic progress reasoning should be stored as thinking');
  assert(/agentic\.reasoning[\s\S]*transcriptNeedsRender\s*=\s*true/.test(runEventHandlerSource), 'Agentic progress reasoning should request a coalesced visible thinking update');
  assert(/reasoning_content\s*=\s*appendReadableTextChunk\(String\(pendingAssistant\.reasoning_content\s*\|\|\s*''\),\s*event\.reasoning\)/.test(chatStreamHandlerSource), 'Workspace thinking chunks should be joined with a readable boundary');
  assert(!/appendAgenticRunOutput\(runId,\s*agentic\.reasoning\)/.test(runEventHandlerSource), 'Agentic reasoning should not be appended as plain answer text');
  assert(/command:\s*commandText/.test(read('src/agentic/tools/terminalTool.ts')) && /cwd,/.test(read('src/agentic/tools/terminalTool.ts')), 'Terminal tool result should retain command and cwd context');
  assert(/function\s+eventTextField/.test(providerServer), 'Agentic provider stream should preserve text/reasoning whitespace in wire events');
  assert(/agenticRunIdFromClientRequest\(clientRequestId\)\s*\|\|\s*createAgenticRunId\(\)/.test(providerServer), 'Agentic provider should reuse renderer client request id as run id to avoid duplicate workspace history');
  assert(!/event\.reasoning\)\s*out\.reasoning\s*=\s*compactLogField\(event\.reasoning/.test(providerServer), 'Agentic provider stream must not trim reasoning deltas before renderer receives them');
  assert(!/event\.text\)\s*out\.text\s*=\s*compactLogField\(event\.text/.test(providerServer), 'Agentic provider stream must not trim text deltas before renderer receives them');
  assert(!/agentic-conversation-meta/.test(viewSource), 'Agentic sidebar should not render the raw thread id');
  assert(!/const\s+conversationId/.test(viewSource), 'Agentic view should not compute a raw thread id for display');
  assert(!/esc\(runId\s*\|\|\s*'pending'\)/.test(runListSource), 'Agentic run list should not render raw run ids');
  assert(!/esc\(run\.runId\s*\|\|\s*'pending'\)/.test(answerViewerSource), 'Agentic answer meta should not render raw run ids');
  assert(/adminAgenticAlwaysAllow/.test(agenticAdminSource), 'Admin always allow approval option missing');
  assert(/cfg\.agentic\.approvals\.alwaysAllow/.test(adminConfigFormSource), 'Admin always allow option should be saved');
  assert(/waiting_approval/.test(agenticControllerSource), 'Agentic approval waiting status missing');
  assert(/approval_required/.test(transcriptSource), 'Agentic approval required event handling missing');
  assert(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s+252px/.test(agenticCss), 'desktop conversation and right inspector grid missing');
  assert(/agentic-task-inbox\s*\{[\s\S]*position:\s*absolute;[\s\S]*width:\s*320px;[\s\S]*transform:\s*translateX/.test(agenticCss), '320px non-resizing history overlay missing');
  assert(/@media\s*\(max-width:\s*1319px\)[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+232px/.test(responsiveCss), 'intermediate right inspector grid missing');
  assert(/@media\s*\(max-width:\s*1023px\)[\s\S]*agentic-work-inspector[\s\S]*position:\s*fixed/.test(responsiveCss), 'work inspector drawer breakpoint missing');
  assert(/@media\s*\(max-width:\s*759px\)[\s\S]*min-height:\s*44px/.test(responsiveCss), 'narrow target size missing');
  assert(/@media\s*\(max-width:\s*759px\)[\s\S]*width:\s*min\(88vw,\s*340px\)/.test(responsiveCss), 'mobile Agentic overlay width missing');
  assert(/agentic-workspace-quick-actions\s*\{[\s\S]*display:\s*flex;/.test(agenticCss), 'direct workspace action group missing');
  assert(!/>더보기</.test(agenticHistoryViewSource), 'workspace actions should not remain behind a more menu');
  assert(/agentic-git-diff[\s\S]*overflow-x:\s*auto/.test(agenticCss), 'Git diff horizontal scrolling missing');
  assert(/agentic-messages\s*>\s*\.message\.assistant[\s\S]*background:\s*transparent/.test(markdownCss), 'Agentic assistant document surface missing');
  assert(/data-agentic-task-inbox-toggle/.test(runWorkspaceViewSource), 'task inbox drawer trigger missing');
  assert(/data-agentic-inspector-toggle/.test(runWorkspaceViewSource), 'work inspector drawer trigger missing');
  assert(/data-agentic-drawer-scrim/.test(agenticViewSource), 'Agentic drawer scrim missing');
  assert(/Escape/.test(agenticEventBindingsSource) && /focusAgenticDrawer/.test(agenticEventBindingsSource), 'drawer keyboard handling missing');
  assert(/#view-agentic \.agentic-answer-viewer\s*\{[\s\S]*height:\s*100%;/.test(css), 'Agentic LLM output should fill the available main area above the composer');
  assert(/#view-agentic \.agentic-message-stage\s*\{[\s\S]*height:\s*100%;[\s\S]*overflow:\s*hidden;/.test(css), 'Agentic LLM output stage should not create a nested scroll surface');
  assert(/#view-agentic \.agentic-messages\s*\{[\s\S]*min-height:\s*100%;[\s\S]*height:\s*100%;[\s\S]*max-height:\s*none;[\s\S]*overflow-y:\s*auto;[\s\S]*display:\s*flex;[\s\S]*flex-direction:\s*column;/.test(css), 'Agentic LLM output should use the message stack as the single full-height scroll surface');
  assert(/#view-agentic \.agentic-messages\s*\{[\s\S]*gap:\s*8px;[\s\S]*padding:\s*12px\s+18px\s+18px;/.test(agenticCss), 'Agentic messages should retain their outer transcript spacing');
  assert(!/--chat-(?:block-gap|prose-line-height):[^;]+!important/.test(`${css}\n${agenticCss}`), 'Agentic must not override the shared responsive Markdown metrics');
  assert(/#view-agentic \.agentic-messages \.message-meta\s*\{[\s\S]*margin-bottom:\s*3px;/.test(css), 'Agentic message metadata should use compact spacing');
  assert(/#view-agentic \.message-think-details:not\(\[open\]\)\s*>\s*\.message-think-body\s*\{[\s\S]*display:\s*none;/.test(css), 'Collapsed Agentic reasoning should not reserve body space');
  assert(/#view-agentic \.agentic-live-output\s*\{[\s\S]*line-height:\s*var\(--chat-prose-line-height,\s*1\.68\);/.test(agenticCss), 'Agentic assistant text output should inherit the shared responsive line height');
  assert(/\.agentic-transcript\s*\{[\s\S]*align-content:\s*start;[\s\S]*grid-auto-rows:\s*max-content;/.test(css), 'Agentic transcript rows should fit their content instead of stretching');
  assert(/\.agentic-transcript-segment\s*\{[\s\S]*align-self:\s*start;/.test(css), 'Agentic transcript items should not stretch inside grid rows');
  assert(/#view-agentic \.agentic-transcript-segment\s*\{[\s\S]*content-visibility:\s*auto;/.test(css), 'Agentic offscreen transcript segments should use native render skipping');
  assert(/#view-agentic \.agentic-messages > \.message\s*\{[\s\S]*content-visibility:\s*auto;/.test(css), 'Agentic offscreen messages should use native render skipping');
  assert(/#view-agentic \.agentic-messages\s*>\s*:[\s\S]*first-child\s*\{[\s\S]*margin-top:\s*auto;/.test(css), 'Agentic LLM output should stay sticky at the bottom when content is short');
  assert(/renderAgenticGitView\(hasWorkspace\)/.test(viewSource), 'central Agentic Git view missing');
  assert(!/renderAgenticGitModal/.test(agenticViewSource), 'Agentic Git modal should be removed');
  assert(!/계획\s*→\s*실행\s*→\s*검증\s*→\s*검토/.test(agenticViewSource), 'fixed Agentic stepper returned');
  assert(/data-agentic-git-action/.test(agenticGitSource) && /data-agentic-git-refresh/.test(agenticGitSource), 'Agentic Git panel action hooks missing');
  assert(/getAgenticGitStatus/.test(preload) && /runAgenticGitAction/.test(preload), 'preload should expose Agentic Git APIs');
  assert(/agentic:git-status/.test(ipc) && /agentic:git-action/.test(ipc), 'IPC should expose Agentic Git status and action handlers');
  assert(/#view-agentic \.agentic-run-canvas\s*\{[\s\S]*grid-template-rows:\s*auto\s+minmax\(0,\s*1fr\)\s+auto;/.test(agenticCss), 'Agentic canvas should reserve tabs, output, and composer rows below the project header');
  assert(/#view-agentic \.agentic-inbox-runs\s*\{[\s\S]*min-height:\s*0;[\s\S]*overflow:\s*hidden;/.test(agenticCss), 'task inbox history area should remain bounded');
  assert(/\.agentic-section-head/.test(css), 'Agentic section headers should have stable spacing');
  assert(/agentic-message-stage/.test(css), 'Agentic message stage style missing');
  assert(/agentic-output-approval-panel/.test(css), 'Agentic output approval panel style missing');
  assert(/agentic-approval-banner/.test(css), 'Agentic compact approval banner style missing');
  assert(/agentic-approval-interrupt/.test(agenticCss), 'Agentic structured approval style missing');
  assert(/agentic-command-badge/.test(css), 'Agentic command badge style missing');
  assert(/agentic-command-menu/.test(css), 'Agentic plus command menu style missing');
  assert(/\.nav-scrim\s*\{[\s\S]*background:\s*transparent;[\s\S]*box-shadow:\s*none;[\s\S]*transform:\s*none;/.test(css), 'mobile nav scrim should not paint the viewport');
  assert(/\.nav-scrim:hover,\s*\.nav-scrim:focus-visible,\s*\.nav-scrim:active\s*\{[\s\S]*background:\s*transparent;[\s\S]*transform:\s*none;/.test(css), 'mobile nav scrim hover/focus states should not inherit button styling');
  assert(/#view-agentic \.agentic-output-approval-list\s*\{[\s\S]*grid-column:\s*1\s*\/\s*-1;[\s\S]*max-height:\s*160px;[\s\S]*overflow-y:\s*auto;/.test(css), 'Agentic output approval list should be compact and scroll internally');
  assert(/agentic-messages/.test(css), 'Agentic message list style missing');
  assert(/agentic-run-list/.test(css), 'Agentic run list style missing');
  assert(/#view-agentic \.agentic-run-list\s*\{[\s\S]*align-content:\s*start;[\s\S]*grid-auto-rows:\s*max-content;[\s\S]*min-height:\s*0;[\s\S]*overflow-y:\s*auto;/.test(css), 'Agentic run list should keep item rows compact and scroll internally as history grows');
  assert(/#view-agentic \.agentic-run-item\s*\{[\s\S]*width:\s*100%;[\s\S]*min-width:\s*0;[\s\S]*min-height:\s*0;/.test(css), 'Agentic run items should stay compact when many runs accumulate');
  assert(/agentic-workspace-meta/.test(css), 'Agentic compact workspace meta style missing');
  assert(/agentic-workspace-actions/.test(css), 'Agentic workspace action row style missing');
  assert(/agentic-workspace-open-btn/.test(css), 'Agentic workspace icon button style missing');
  assert(/openAgenticWorkspaceInExplorer/.test(preload), 'preload should expose Explorer workspace open API');
  assert(/openAgenticWorkspaceInVSCode/.test(preload), 'preload should expose VS Code workspace open API');
  assert(/agentic:open-workspace-in-explorer/.test(ipc), 'IPC should open selected Agentic workspace in Explorer');
  assert(/agentic:open-workspace-in-vscode/.test(ipc), 'IPC should open selected Agentic workspace in VS Code');
  assert(/skill_names:\s*agenticSkillNames/.test(ipc), 'Agentic IPC metadata should expose command skill names');
  assert(/rawPrompt/.test(ipc) && /agentic_command/.test(ipc), 'Agentic IPC should persist raw prompt and command metadata');
  assert(/function\s+normalizeAgenticCommandRecord/.test(workspaceHistory), 'workspace history should normalize agentic command metadata');
  assert(/record\.agenticCommand\s*=\s*agenticCommand/.test(workspaceHistory), 'workspace history should retain agentic command metadata for refresh badges');
  console.log(JSON.stringify({ ok: true, checks: 236 }));
}

main();
