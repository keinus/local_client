const { createAgenticTranscript } = require('./transcript');
const { createAgenticComposerState } = require('./composer-state');
const { createAgenticSlashPicker } = require('./slash-picker');
const { createAgenticWorkspace, createAgenticThreadId } = require('./workspace');
const { createAgenticGit } = require('./git');
const { createAgenticTranscriptView } = require('./transcript-view');
const { createAgenticRunWorkspaceView } = require('./run-workspace-view');
const { createAgenticExecutionLogView } = require('./execution-log-view');
const { createAgenticHistoryView } = require('./history-view');
const { createAgenticView } = require('./view');
const { createAgenticRunController } = require('./run-controller');
const { chooseComputerWindow } = require('./computer-use');
const { bindAgenticToggleEvent, bindAgenticEvents } = require('./events');
const { createAgenticSmokeHook } = require('./smoke-hook');
const { createAgenticSshConnectionSheet } = require('./ssh-connection-sheet');
const { createGitWorkspaceAdapter } = require('../../shared/git-workspaces');

function createAgenticFeature(dependencies: any = {}) {
  const {
    state,
    modelService,
    getAppApi,
    withUiBusy,
    nextPaintFrame,
    getMarkdownViewer,
    showNotice,
    setView,
    updateView,
    resizePromptElement,
    conversationFindState,
    syncConversationFindHighlights,
    conversationFindToolbarHtml,
    esc,
    escAttr,
    formatTime,
    formatNumber,
    formatCharsCompact,
    formatBytesCompact,
    appendAgenticReasoningChunk,
    normalizeAgenticAssistantDisplayText,
    clipConversationText,
    afterConversationRender,
    elementHasVerticalScroll,
    restoreScrollablePosition,
    scrollMaxTop,
    scrollScrollableToBottom,
    shouldKeepScrollAtBottom,
    scrollDistanceFromBottom,
    focusElementWithoutScroll,
    saveStoredAgenticWorkspaceId,
    loadStoredAgenticWorkspaceId,
    getTheme,
    toggleTheme,
    AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
    LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
    readStoragePreference,
    agenticEventErrorMessage,
    agenticEventIpcSequence,
    agenticEventRequiresApproval,
    agenticEventNeedsTranscriptRender,
    agenticEventCanPatchLiveTranscript,
    mergeAgenticRunEventList,
    mergeAgenticFinalEventList,
    mergeAgenticEventListsPreservingLocal,
    CHAT_ATTACHMENT_ACCEPT,
    CHAT_ATTACHMENT_MAX_COUNT,
    CHAT_IMAGE_DEFAULT_PROMPT,
    CHAT_TEXT_DEFAULT_PROMPT,
    prepareChatImageAttachment,
    chatAttachmentMetadata,
    chatAttachmentMetadataList,
    chatAttachmentDuplicateKey,
    buildUserMessageContent,
    isChatImageFile,
    buildPromptWithTextAttachments,
    prepareChatTextAttachment,
    chatAttachmentFilesFromClipboard
  } = dependencies;
  let workspace;
  let git;
  let transcriptView;
  let view;
  let controller;
  let sshSheet;
  let gitWorkbench;
  let gitDiffSelection;
  let agenticApiEventsBound = false;
  const composerState = createAgenticComposerState({ state, getAppApi, onStorageStatusChange: () => view?.syncComposerStatus() });

  const transcript = createAgenticTranscript({
    state,
    activeAgenticRun: (...args) => workspace.activeAgenticRun(...args),
    esc,
    escAttr,
    formatBytesCompact,
    formatNumber,
    appendAgenticReasoningChunk,
    clipConversationText,
    agenticEventErrorMessage,
    agenticEventRequiresApproval,
    agenticEventNeedsTranscriptRender,
    agenticEventCanPatchLiveTranscript,
    mergeAgenticEventListsPreservingLocal
  });

  const executionLogView = createAgenticExecutionLogView({ state, getAppApi, esc, escAttr });
  const runWorkspaceView = createAgenticRunWorkspaceView({
    executionLogView,
    state,
    transcript,
    esc,
    escAttr,
    formatNumber
  });

  const slashPicker = createAgenticSlashPicker({
    state, getAppApi, commandOptions: transcript.agenticCommandOptions,
    capturePrompt: () => view.capturePrompt(), resizePrompt: () => view.resizePrompt(), esc, escAttr
  });

  const historyView = createAgenticHistoryView({
    state,
    composerState,
    defaultAgenticModelId: modelService.defaultAgenticModelId,
    esc,
    escAttr,
    runIdValue: transcript.agenticRunIdValue,
    runTitle: transcript.agenticRunTitle,
    runTimeLabel: transcript.agenticRunTimeLabel,
    runPresentation: runWorkspaceView.agenticRunPresentation
  });

  function addAgenticWorkspaceOpenEvent(type, message) {
    state.agenticRunEvents = [
      ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
      { type, message }
    ].slice(-120);
    view.render();
  }

  function selectCenterView(viewName, focus = false) {
    const requested = String(viewName || '');
    const normalized = ['document', 'changes', 'conversation', 'verification', 'logs'].includes(requested)
      ? requested
      : requested === 'activity'
        ? 'conversation'
      : 'conversation';
    state.agenticCenterView = normalized;
    view.render({ preserveMessages: true });
    if (focus) queueMicrotask(() => {
      const tab = document.getElementById(`agenticCenterTab-${normalized}`);
      const target = tab?.closest('[hidden]') ? document.querySelector<HTMLElement>('[data-agentic-run-header]') : tab;
      target?.focus();
    });
  }

  function openGitDiff(path, scope) {
    gitDiffSelection = { path, scope };
    selectCenterView('changes', false);
  }

  function syncGitWorkbench(panel) {
    if (!panel || panel.hidden || state.view !== 'agentic') {
      gitWorkbench?.close();
      return;
    }
    gitWorkbench ??= require('./git-workbench').createGitFeature({
      getModel: () => state.agenticModel,
      getAppApi,
      getTheme,
      toggleTheme,
      ...createGitWorkspaceAdapter({ state, getAppApi, loadStoredAgenticWorkspaceId }),
      onGitChanged(workspaceId) {
        if (state.agenticWorkspaceId !== workspaceId) return;
        if (state.agenticWorkspaceKind === 'ssh' && state.agenticWorkspaceConnectionState !== 'connected') return;
        void git.refreshAgenticGit({ background: true });
      }
    });
    gitWorkbench.open(panel, {
      projectId: state.agenticWorkspaceId || '',
      connectionState: state.agenticWorkspaceConnectionState,
      status: state.agenticGitStatus,
      diffSelection: gitDiffSelection
    });
    gitDiffSelection = undefined;
  }

  workspace = createAgenticWorkspace({
    state,
    composerState,
    capturePrompt: () => view?.capturePrompt?.(),
    transcript,
    modelService,
    storage: {
      loadStoredAgenticWorkspaceId,
      saveStoredAgenticWorkspaceId
    },
    getAppApi,
    captureThreadScroll: () => transcriptView.captureThreadScroll(),
    restoreThreadScroll: () => transcriptView.restoreThreadScroll(),
    refreshApprovals: (...args) => controller.refreshApprovals(...args),
    refreshGit: (...args) => git.refreshAgenticGit(...args),
    render: (options: any = {}) => view.render({ preserveMessages: true, ...options }),
    renderHistory: () => view?.renderHistoryListMount(),
    addWorkspaceOpenEvent: addAgenticWorkspaceOpenEvent,
    agenticEventIpcSequence,
    reconnectProject: (record) => sshSheet.chooseRecent(record),
    openWorkspacePicker: (invoker) => sshSheet?.open?.(invoker)
  });

  git = createAgenticGit({
    state,
    esc,
    escAttr,
    formatNumber,
    getAppApi,
    render: (...args) => view.render(...args),
    addWorkspaceOpenEvent: addAgenticWorkspaceOpenEvent
  });

  transcriptView = createAgenticTranscriptView({
    state,
    transcript,
    activeAgenticRun: (...args) => workspace.activeAgenticRun(...args),
    esc,
    escAttr,
    formatTime,
    afterConversationRender,
    elementHasVerticalScroll,
    restoreScrollablePosition,
    scrollMaxTop,
    scrollScrollableToBottom,
    shouldKeepScrollAtBottom,
    normalizeAgenticAssistantDisplayText,
    conversationFindState,
    syncConversationFindHighlights,
    getMarkdownViewer,
    renderOutputApprovalPanel: (...args) => view.renderOutputApprovalPanel(...args),
    renderOutcome: (...args) => view.renderOutcome(...args),
    renderTodoPanelMount: (...args) => view.renderTodoPanelMount(...args),
    renderTodoRows: (...args) => view.renderTodoPanelMount(...args)
  });

  view = createAgenticView({
    executionLogView,
    getMarkdownViewer,
    getAppApi,
    state,
    composerState,
    transcript,
    transcriptView,
    git,
    syncGitWorkbench,
    workspace,
    runWorkspaceView,
    historyView,
    modelService,
    esc,
    escAttr,
    formatBytesCompact,
    formatCharsCompact,
    formatNumber,
    focusElementWithoutScroll,
    resizePromptElement,
    conversationFindToolbarHtml,
    CHAT_ATTACHMENT_ACCEPT,
    CHAT_ATTACHMENT_MAX_COUNT,
    syncSshSheet: (host) => sshSheet?.sync(host),
    syncSlashPicker: () => slashPicker.sync(),
    followUpsAvailable: () => typeof getAppApi()?.updateAgenticFollowUps === 'function'
  });

  controller = createAgenticRunController({
    state,
    composerState,
    transcript,
    transcriptView,
    workspace,
    git,
    view,
    modelService,
    attachments: {
      CHAT_ATTACHMENT_MAX_COUNT,
      CHAT_IMAGE_DEFAULT_PROMPT,
      CHAT_TEXT_DEFAULT_PROMPT,
      prepareChatImageAttachment,
      chatAttachmentMetadata,
      chatAttachmentMetadataList,
      chatAttachmentDuplicateKey,
      buildUserMessageContent,
      isChatImageFile,
      buildPromptWithTextAttachments,
      prepareChatTextAttachment
    },
    events: {
      agenticEventErrorMessage,
      agenticEventIpcSequence,
      mergeAgenticRunEventList,
      mergeAgenticFinalEventList
    },
    getAppApi,
    withUiBusy,
    nextPaintFrame,
    appendAgenticReasoningChunk,
    showNotice,
    createThreadId: createAgenticThreadId
  });

  sshSheet = createAgenticSshConnectionSheet({
    state,
    getAppApi,
    workspace,
    refreshApprovals: (...args) => controller.refreshApprovals(...args),
    refreshRuns: (...args) => workspace.refreshAgenticRuns(...args),
    refreshGit: (...args) => git.refreshAgenticGit(...args),
    render: (...args) => view.render({ preserveMessages: true, ...args }),
    esc,
    escAttr
  });

  function bindAgenticApiEvents() {
    if (agenticApiEventsBound) return;
    agenticApiEventsBound = true;
    const appApi = getAppApi();
    appApi?.onAgenticDraftAccepted?.(event => {
      if (!composerState.acceptStoredDraft(event) || event.workspaceId !== state.agenticWorkspaceId) return;
      if (event.threadId === state.agenticThreadId) view.render({ preserveMessages: true });
      else view.renderHistoryListMount();
    });
    appApi?.onAgenticFollowUpState?.(controller.handleFollowUpState);
    appApi?.onAgenticSshConnectionState?.((event) => sshSheet.handleConnectionState(event));
    appApi?.onAgenticSshAuthPrompt?.((event) => sshSheet.handleAuthPrompt(event));
    appApi?.onAgenticSshHostVerificationRequired?.((event) => sshSheet.handleHostPrompt(event));
  }

  const smokeHook = createAgenticSmokeHook({
    state,
    transcript,
    transcriptView,
    view,
    controller,
    workspace,
    storage: {
      AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
      LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
      readStoragePreference
    },
    events: { mergeAgenticFinalEventList },
    updateView,
    scrollMaxTop,
    scrollDistanceFromBottom
  });

  const actions = {
    handleSlashKeydown: slashPicker.handleKeydown,
    capturePrompt: view.capturePrompt,
    finishComposition: view.finishComposition,
    selectRun: workspace.selectRun,
    projectAction: workspace.projectAction,
    searchHistory: workspace.searchHistory,
    showMoreHistory: workspace.showMoreHistory,
    retryHistory: workspace.retryHistory,
    selectDraft: workspace.selectDraft,
    setAttachmentPanelOpen: view.setAttachmentPanelOpen,
    handleLazyDetailsToggle: transcriptView.handleLazyDetailsToggle,
    handleApprovalClick: controller.handleApprovalClick,
    recoverRun: controller.recoverRun,
    openConnectionSettings() {
      view.capturePrompt();
      state.adminSection = 'settings';
      setView('admin');
      document.getElementById('admin-ai-connection-heading')?.focus();
    },
    selectCenterView,
    openGitDiff,
    resetOutputScrollState: transcriptView.resetOutputScrollState,
    jumpToResult: transcriptView.jumpToResult,
    render: view.render,
    openSelectedAgenticWorkspace: workspace.openSelectedAgenticWorkspace,
    refreshAgenticGit: git.refreshAgenticGit,
    initSelectedAgenticGitRepository: git.initSelectedAgenticGitRepository,
    runSelectedAgenticGitAction: git.runSelectedAgenticGitAction,
    selectAgenticWorkspace: workspace.selectAgenticWorkspace,
    handleAgenticSshAction: sshSheet.handleAction,
    handleAgenticSshWorkspaceAction: sshSheet.workspaceAction,
    closeAgenticSshSheet: sshSheet.close,
    startNewAgenticConversation: workspace.startNewAgenticConversation,
    applyCommandDraft: controller.applyCommandDraft,
    removeAttachment: controller.removeAttachment,
    startRun: controller.startRun,
    chooseComputerWindow: () => chooseComputerWindow(state, getAppApi(), view.render),
    cancelRun: controller.cancelRun,
    answerUserInput: controller.answerUserInput,
    submitFollowUp: controller.submitFollowUp,
    changeFollowUp: controller.changeFollowUp,
    resizePrompt: view.resizePrompt,
    addAttachmentFiles: controller.addAttachmentFiles,
    agenticModelLocked: workspace.agenticModelLocked,
    setAgenticModel: composerState.setModel,
    agenticCapableModelRecords: modelService.agenticCapableModelRecords
  };

  return {
    mount: view.mount,
    render: view.render,
    bindToggleEvent: () => bindAgenticToggleEvent({
      host: document.getElementById('view-agentic'),
      actions
    }),
    bindEvents: () => {
      bindAgenticApiEvents();
      bindAgenticEvents({
        host: document.getElementById('view-agentic'),
        state,
        actions,
        attachmentFilesFromClipboard: chatAttachmentFilesFromClipboard
      });
      slashPicker.bind(document.getElementById('view-agentic'));
    },
    resizePrompt: view.resizePrompt,
    revealFindMatches: transcriptView.revealFindMatches,
    onModelsChanged: view.onModelsChanged,
    eventLabel: transcript.agenticEventLabel,
    handleRunEvent(envelope) {
      workspace.backgroundEvent(envelope);
      controller.handleRunEvent(envelope);
    },
    restoreWorkspaceSelection: workspace.restoreAgenticWorkspaceSelection,
    installSmokeHook: smokeHook.installSmokeHook
  };
}

module.exports = { createAgenticFeature, createAgenticThreadId };
