/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertExactKeys(value, expectedKeys, message) {
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}: ${JSON.stringify(actual)}`
  );
}

function constructionGuard() {
  const touches = [];
  let active = true;
  function touch(name) {
    if (!active) return;
    touches.push(name);
    throw new Error(`Chat construction touched ${name}`);
  }
  const browserGlobal = (name) => new Proxy({}, {
    get(_target, property) {
      touch(`${name}.${String(property)}`);
      return undefined;
    },
    set(_target, property) {
      touch(`${name}.${String(property)}`);
      return true;
    }
  });
  return {
    globals: {
      window: browserGlobal('window'),
      document: browserGlobal('document'),
      setTimeout: (...args) => touch(`setTimeout:${args.length}`),
      clearTimeout: (...args) => touch(`clearTimeout:${args.length}`),
      setInterval: (...args) => touch(`setInterval:${args.length}`),
      clearInterval: (...args) => touch(`clearInterval:${args.length}`),
      requestAnimationFrame: (...args) => touch(`requestAnimationFrame:${args.length}`),
      cancelAnimationFrame: (...args) => touch(`cancelAnimationFrame:${args.length}`)
    },
    boundary(name, result: any = undefined) {
      return () => {
        touch(name);
        return result;
      };
    },
    assertSilent(label) {
      assert(touches.length === 0, `${label} construction side effects: ${JSON.stringify(touches)}`);
      active = false;
    }
  };
}

function checkHistory() {
  const guard = constructionGuard();
  const { createChatHistory } = loadRendererModule(
    repoRoot,
    'renderer/features/chat/history.ts',
    guard.globals
  );
  const state = {
    threadId: 't-1',
    messages: [],
    pendingMessages: [
      { thread_id: 't-1', role: 'assistant', content: 'pending', metadata_json: { client_request_id: 'r-1' } },
      { thread_id: 't-2', role: 'assistant', content: 'other', metadata_json: { client_request_id: 'r-2' } }
    ],
    threads: []
  };
  const history = createChatHistory({
    state,
    renderWorkspaceConversation: guard.boundary('renderWorkspaceConversation'),
    restoreWorkspacePromptFocusAfterRequest: guard.boundary('restoreWorkspacePromptFocusAfterRequest'),
    syncChatComposerState: guard.boundary('syncChatComposerState'),
    flushWorkspaceConversationRender: guard.boundary('flushWorkspaceConversationRender'),
    messageThinkingContent: () => ''
  });
  guard.assertSilent('history');
  assertExactKeys(history, [
    'recentLimit', 'activeThreadLimit', 'setPromptResources',
    'answerPolicyMessage', 'latestThreadPreview',
    'threadDisplayTitle', 'threadSearchText', 'parseAssistantFromCompletion',
    'parseAssistantFromSse', 'normalizePayloadMessage',
    'currentThreadPayloadMessages', 'splitHistoryForCompaction',
    'buildCompactionSummaryMessage', 'buildChatAttempts',
    'isPayloadTooLargeResponse', 'parseContextCapacityError', 'getThreadGroups',
    'historyMessageKey', 'mergeHistoryMessages', 'resolveActiveThreadId',
    'clearPendingStream', 'messageThreadId', 'pendingMessagesForThread',
    'visiblePendingMessages', 'messageClientRequestId',
    'hasMatchingHistoryMessage', 'beginPendingStream',
    'releaseActiveChatRequest', 'finalizeCanceledPendingChat'
  ], 'history API changed');
  assert(history.recentLimit === 600, 'recent history limit changed');
  assert(history.activeThreadLimit === 2000, 'active thread history limit changed');
  history.setPromptResources({
    answerPolicy: 'policy',
    recentSummary: 'recent',
    fullSummary: 'full'
  });
  assert(history.answerPolicyMessage().content === 'policy', 'answer policy changed');
  assert(history.messageThreadId({ thread_id: ' t-1 ' }) === 't-1', 'thread id normalization changed');
  assert(history.pendingMessagesForThread('t-1').length === 1, 'pending thread filtering changed');
  assert(history.messageClientRequestId(state.pendingMessages[0]) === 'r-1', 'request id projection changed');
}

function checkRag() {
  const guard = constructionGuard();
  const { createChatRag } = loadRendererModule(
    repoRoot,
    'renderer/features/chat/rag.ts',
    guard.globals
  );
  const state = { ragSearchDebug: null, ragSearchDebugRequestId: '' };
  const rag = createChatRag({
    state,
    showNotice: guard.boundary('showNotice'),
    renderStatus: guard.boundary('renderStatus')
  });
  guard.assertSilent('RAG');
  assertExactKeys(rag, [
    'renderRagSearchDebugDetails', 'renderRagTraceSummary',
    'ragTraceCompactionNoticeKey', 'resetCompactionNotice',
    'maybeShowRagCompactionNotice', 'applyRagTraceToDebug', 'messageRagTrace',
    'messageThinkingContent', 'messageAttachments',
    'stripDuplicateThinkingContent', 'messageCitationAudit',
    'messageAgenticEvents', 'agenticPreludeEventLabel', 'agenticPrelude',
    'ragTraceTimingParts', 'mcpSearchStateLabel', 'ragTracePrelude',
    'citationAuditTimingParts', 'citationAuditPrelude'
  ], 'RAG API changed');
  assert(rag.messageRagTrace({ rag_trace: { query: 'q' } }).query === 'q', 'RAG trace projection changed');
  assert(rag.messageThinkingContent({ thinking: ' thought ' }) === 'thought', 'thinking projection changed');
  assert(Array.isArray(rag.messageAttachments({ attachments: [] })), 'attachment projection changed');
  rag.resetCompactionNotice();
}

function checkMessagesView() {
  const source = fs.readFileSync(path.join(repoRoot, 'renderer', 'features', 'chat', 'messages-view.ts'), 'utf8');
  assert(source.includes("role === 'user' ? '나' : 'Assistant'"), 'fallback Chat role label should stay localized');
  assert(source.includes("sourceButton.className = 'message-source-chip'"), 'Chat source row owner changed');
  assert(source.includes('message-source-id') && source.includes('message-source-copy'), 'Chat source rows should expose citation id and document metadata');
  assert(source.includes('detail: { citationId, citation, messageKey }'), 'Chat source rows must preserve their owning message key');
  assert(source.includes('function revealChatCitationSource(citationId, messageKey'), 'Chat citation reveal must accept an owning message key');
  assert(source.includes('detail.messageKey'), 'Markdown citation events must scope feedback to their owning answer');
  assert(source.includes('scheduleChatWikiSaveActions(box, combined);'), 'Chat action mounting should be coalesced after conversation rendering');
  assert(source.includes('if (!mutationAddsChatMessage(records)) return;'), 'Chat action observer should ignore streaming text mutations');
  assert(!source.includes('mountChatWikiSaveActions(box, combined);'), 'Chat rendering should not synchronously scan every message');
  assert(!source.includes('hasStreamingMessage ? 8 : 2'), 'Chat streaming should not schedule eight follow-up frames per update');
  const guard = constructionGuard();
  const { createChatMessagesView } = loadRendererModule(
    repoRoot,
    'renderer/features/chat/messages-view.ts',
    guard.globals
  );
  const noop = guard.boundary('callback');
  const messagesView = createChatMessagesView({
    state: { model: 'local-mvp-model', sending: false },
    history: { pendingMessagesForThread: noop },
    rag: {
      messageRagTrace: noop,
      messageThinkingContent: noop,
      messageAttachments: noop,
      stripDuplicateThinkingContent: noop,
      agenticPrelude: noop,
      ragTracePrelude: noop,
      citationAuditPrelude: noop
    },
    modelService: {
      findModelRecord: (id) => id === 'local-mvp-model'
        ? { id, label: 'Local MVP' }
        : null
    },
    getSessionPresetLabels: () => ({ balanced: 'Balanced' }),
    view: {
      currentSessionPresetKey: () => 'balanced',
      chatSuggestionCardHtml: (title, detail, prompt) => `<button data-prompt-suggestion="${prompt}">${title} · ${detail}</button>`,
      workspaceRetrievalLabel: () => 'Wiki 20',
      workspacePromptElement: noop,
      resizeWorkspacePrompt: noop,
      afterConversationRender: noop,
      workspaceChatScrollElement: noop,
      workspaceChatScrollTopBeforeRender: noop,
      restoreWorkspaceChatScrollAfterRender: noop
    },
    conversationFind: {
      conversationFindState: noop,
      syncConversationFindHighlights: noop
    },
    knowledgePorts: {
      wikiStatCount: (_group, layer) => layer === 'wiki' ? 12 : 30,
      wikiDocSourceLinks: noop,
      slugifyClient: noop,
      wikiTypeFromPath: noop,
      getWikiDoc: noop,
      createWikiDoc: noop,
      onWikiDraftSaved: noop,
      openKnowledgeDoc: noop
    },
    showNotice: noop
  });
  guard.assertSilent('messages view');
  assertExactKeys(messagesView, [
    'emptyConversationHtml', 'bindEmptyConversationActions',
    'mountChatWikiSaveActions', 'chatWikiDraftTitle',
    'closeChatWikiDraftModal', 'buildChatWikiDraft',
    'showChatWikiDraftModal', 'renderMessages', 'closeChatCitationModal',
    'citationMetaHtml', 'showChatCitationModal', 'revealChatCitationSource',
    'setChatCitationFeedback', 'handleChatCitationClick'
  ], 'messages view API changed');
  assert(
    messagesView.chatWikiDraftTitle({ content: '# Selected title\nbody' }) === 'Selected title',
    'Wiki draft title projection changed'
  );
  const emptyHtml = messagesView.emptyConversationHtml();
  assert(!emptyHtml.includes('START HERE'), 'Chat empty state should not expose an English eyebrow');
  assert(!emptyHtml.includes('chat-empty-meta'), 'Chat empty state should not duplicate runtime Context');
  assert(emptyHtml.includes('무엇을 도와드릴까요?'), 'Chat empty state prompt changed');
  assert((emptyHtml.match(/data-prompt-suggestion=/g) || []).length === 3, 'Chat starter action count changed');
}

function checkUserAttachmentPresentation() {
  const { buildPromptWithTextAttachments, chatAttachmentMetadataList } = loadRendererModule(repoRoot, 'renderer/shared/attachments.ts');
  const text = '<b>literal</b>\n' + 'file body '.repeat(80);
  const file = { kind: 'text', name: 'notes & more.txt', mime: 'text/plain', text, size: text.length, textLength: text.length, preview: text.slice(0, 80) };
  const image = { kind: 'image', name: 'chart.png', thumbnailDataUrl: 'data:image/png;base64,AAAA' };
  const rows = [file, image];
  const prompt = 'Explain this example: <attached_file name="manual">.';
  const stored = buildPromptWithTextAttachments(prompt, rows);
  const state: any = { threadId: 't', messages: [{ role: 'user', content: stored, metadata_json: { attachments: chatAttachmentMetadataList(rows) } }] };
  const box: any = {};
  let model;
  const browser: any = { requestAnimationFrame: () => 1, ChatMarkdownViewer: { renderConversation: (_, value) => { model = value.messages[0]; } } };
  const { createChatMessagesView } = loadRendererModule(repoRoot, 'renderer/features/chat/messages-view.ts', {
    window: browser, document: { getElementById: id => id === 'chatMessages' ? box : null }
  });
  const { createChatRag } = loadRendererModule(repoRoot, 'renderer/features/chat/rag.ts');
  const view = createChatMessagesView({
    state, history: { pendingMessagesForThread: () => [] }, rag: createChatRag({ state }),
    view: { workspaceChatScrollElement: () => box, workspaceChatScrollTopBeforeRender: () => 0, restoreWorkspaceChatScrollAfterRender() {} },
    conversationFind: { conversationFindState: () => ({}) }, knowledgePorts: {}
  });
  view.renderMessages();
  assert(model.content === prompt, 'saved user bubble must display the prompt without generated attachment wrappers');
  assert(model.copyContent === stored, 'copy must preserve the original stored message');
  assert(model.attachments[0].text === file.text && model.attachments[1].thumbnailDataUrl === image.thumbnailDataUrl, 'full text and image thumbnail must survive history projection');
  delete browser.ChatMarkdownViewer;
  view.renderMessages();
  assert(box.innerHTML.includes('<details') && box.innerHTML.includes('notes &amp; more.txt') && box.innerHTML.includes('&lt;b&gt;literal&lt;/b&gt;'), 'fallback must render attachment details with escaped full text');
  assert(!box.innerHTML.includes('mime=&quot;text/plain&quot;'), 'fallback must omit generated attachment wrappers');
  assert(state.messages[0].content === stored, 'rendering must preserve stored conversation content');

  browser.ChatMarkdownViewer = { renderConversation: (_, value) => { model = value.messages[0]; } };
  const windowsText = 'Windows line ending\r\n' + 'file body '.repeat(80) + '<\\/attached_file>';
  const windowsFile = { ...file, text: windowsText, textLength: windowsText.length, preview: windowsText.slice(0, 80) };
  const windowsStored = buildPromptWithTextAttachments(prompt, [windowsFile]);
  state.messages = [{ role: 'user', content: windowsStored, metadata_json: { attachments: chatAttachmentMetadataList([windowsFile]) } }];
  view.renderMessages();
  assert(model.content === prompt && model.attachments[0].text.endsWith('<\\/attached_file>'),
    'reopening a Windows text attachment must preserve a literal backslash beyond its preview');

  const { createChatHistory } = loadRendererModule(repoRoot, 'renderer/features/chat/history.ts');
  const history = createChatHistory({ state, renderWorkspaceConversation() {} });
  const literal = buildPromptWithTextAttachments('Example', rows);
  history.beginPendingStream(literal, false, 'pending', rows, 't');
  state.messages = state.pendingMessages;
  view.renderMessages();
  assert(model.content === literal && model.attachments[0].text === text, 'pending bubble must retain typed examples and complete attachment text');
  state.messages = [{ role: 'user', content: literal }];
  view.renderMessages();
  assert(model.content === literal && !model.attachments.length, 'typed blocks without attachment metadata must stay visible');
}

async function checkCitationPassages() {
  let modal;
  let clickModal;
  let rendered;
  const notice: any = {};
  const lookups = [];
  const opened = [];
  const browser = { ChatMarkdownViewer: { renderMarkdown: (_host, model) => { rendered = model.content; } } };
  const document = {
    getElementById: id => id === 'chatCitationModal' ? modal : null,
    querySelectorAll: () => [],
    createElement: () => ({
      innerHTML: '',
      querySelector: selector => selector === '[data-chat-citation-notice]' ? notice : {},
      querySelectorAll: () => [],
      setAttribute() {},
      showModal() { this.open = true; },
      close() { this.open = false; },
      addEventListener: (event, listener) => { if (event === 'click') clickModal = listener; },
      remove() { modal = null; }
    }),
    body: { appendChild: element => { modal = element; } }
  };
  const { createChatMessagesView } = loadRendererModule(repoRoot, 'renderer/features/chat/messages-view.ts', { window: browser, document });
  let currentDoc = { path: 'wiki/moved.md', title: '개정 문서', body_markdown: '개정된 본문' };
  let pendingRead;
  const view = createChatMessagesView({
    state: {}, history: {}, rag: {}, view: {}, conversationFind: {},
    knowledgePorts: {
      getWikiDoc: async key => { lookups.push(key); return pendingRead || currentDoc; },
      openKnowledgeDoc: async path => { opened.push(path); }
    }
  });
  const cite = citation => view.handleChatCitationClick({ detail: { citationId: 'D1', messageKey: 'answer-1', citation } });
  const path = 'wiki/old.md';
  const openCurrent = () => clickModal({
    target: { closest: selector => selector === '[data-chat-citation-open-doc]' ? { dataset: { chatCitationOpenDoc: path } } : null }
  });
  const snapshot = {
    source_uri: 'wiki:' + path, title: '이전 문서', wiki_doc_id: 'persistent-id', wiki_revision: 2,
    packed_excerpt: '  당시 첫 줄\n\n    들여쓴 구절'
  };
  await cite(snapshot);
  assert(rendered === snapshot.packed_excerpt && lookups.length === 0, 'opening a citation must show the exact answer-time passage without loading the current Wiki');
  assert(modal.innerHTML.includes('답변 당시 근거') && modal.innerHTML.includes('이전 문서'), 'the historical passage must have its own label and title');
  await openCurrent();
  assert(lookups[0] === snapshot.wiki_doc_id && opened[0] === 'wiki/moved.md', 'the current-document action must follow the original Wiki identity after a move');
  await cite(snapshot);
  currentDoc = null;
  await openCurrent();
  assert(modal && rendered === snapshot.packed_excerpt && notice.textContent && opened.length === 1, 'a deleted document must leave its saved citation readable');
  const mcpSnapshot = { source_uri: 'mcp://server/search', pack: 'full', packed_excerpt: 'Matched chunk:\n도구에서 제공한 구절' };
  await cite(mcpSnapshot);
  assert(rendered === '도구에서 제공한 구절' && !modal.innerHTML.includes('data-chat-citation-open-doc'), 'MCP citations must present the saved passage before any packing metadata');
  currentDoc = { path, title: '현재 문서', body_markdown: '현재 본문' };
  await cite({ source_uri: 'wiki:' + path });
  assert(rendered === currentDoc.body_markdown && modal.innerHTML.includes('현재 Wiki 본문'), 'legacy citations must identify the live Wiki fallback');
  let finishRead;
  pendingRead = new Promise(resolve => { finishRead = resolve; });
  const openingLegacy = cite({ source_uri: 'wiki:' + path });
  await cite(snapshot);
  finishRead(currentDoc);
  await openingLegacy;
  assert(rendered === snapshot.packed_excerpt, 'a slow legacy lookup must not replace the passage the reader just opened');
}

function checkView() {
  const guard = constructionGuard();
  const { createChatView } = loadRendererModule(
    repoRoot,
    'renderer/features/chat/view.ts',
    guard.globals
  );
  const noop = guard.boundary('callback');
  const view = createChatView({
    state: {
      model: 'local-mvp-model',
      ragEnabled: true,
      docTopK: 20
    },
    modelService: {
      fallbackModelId: noop,
      availableModelRecords: noop,
      findModelRecord: (id) => id === 'local-mvp-model'
        ? { id, label: 'Local MVP' }
        : null
    },
    history: {
      latestThreadPreview: noop,
      threadDisplayTitle: noop,
      threadSearchText: noop
    },
    rag: { renderRagSearchDebugDetails: noop },
    messagesView: { renderMessages: noop },
    sessionPresets: { balanced: { docTopK: 20 } },
    sessionPresetLabels: { balanced: 'Balanced' },
    shellPorts: {
      resizePromptElement: noop,
      nextPaintFrame: noop,
      conversationFindToolbarHtml: noop
    },
    knowledgePorts: { wikiStatCount: noop },
    jobService: { activeJobCount: noop }
  });
  guard.assertSilent('view');
  assertExactKeys(view, [
    'mount', 'mergeWorkspaceConversationRenderOptions',
    'scheduleWorkspaceConversationRender', 'flushWorkspaceConversationRender',
    'showChatNotice', 'workspacePromptElement', 'setActiveWorkspacePromptValue',
    'captureWorkspaceDraft', 'restoreWorkspaceDraft', 'setComposerExpanded', 'setAttachmentPanelOpen',
    'isCompactWorkspaceViewport', 'workspaceChatControlsExpanded',
    'workspaceContextSummary', 'isWorkspaceConversationDrawer',
    'syncWorkspaceChromeState', 'setWorkspaceConversationRailOpen', 'setWorkspaceChatTab',
    'setWorkspaceContextOpen', 'setWorkspaceComposerMenuOpen',
    'workspacePromptMaxHeight', 'resizeWorkspacePrompt',
    'workspaceChatScrollElement', 'markWorkspaceChatProgrammaticScroll',
    'isWorkspaceChatProgrammaticScroll', 'rememberWorkspaceChatScroll',
    'workspaceChatScrollTopBeforeRender', 'syncWorkspaceChatScrollAfterRender',
    'restoreWorkspaceChatScrollAfterRender', 'afterConversationRender',
    'shouldHonorAsyncWorkspaceForceScroll', 'syncWorkspaceRangePair',
    'renderWorkspaceTuningUi', 'workspaceRagModeLabel', 'workspaceRagTone',
    'workspaceRetrievalLabel', 'currentChatStatusLabel', 'chatStatusTone',
    'chatStatusDetail', 'currentThreadRecord', 'currentThreadTitle',
    'currentWorkspaceMode', 'syncWorkspaceSidebarMode',
    'workspaceStatusPillHtml', 'workspaceSignalCardHtml',
    'chatSuggestionCardHtml', 'renderStatusSummary',
    'syncWorkspaceStatusPanel', 'syncChatComposerState',
    'normalizeSessionTuningValue', 'hasDuplicateChatAttachment',
    'addChatAttachmentFiles', 'removeChatAttachment',
    'renderChatAttachmentPreview', 'currentSessionPresetKey',
    'filteredThreads', 'renderSessionPresetButtons', 'renderModelSelect',
    'renderThreadList', 'renderWorkspaceSidebar', 'renderWorkspaceModeUi',
    'renderWorkspaceConversation', 'syncChatControls'
  ], 'view API changed');
  assert(view.normalizeSessionTuningValue('17', 20) === 17, 'session tuning normalization changed');
  assert(
    view.workspaceContextSummary() === 'Local MVP · 내 지식 사용',
    `Chat Context summary changed: ${view.workspaceContextSummary()}`
  );
}

function checkController() {
  const guard = constructionGuard();
  const { createChatController } = loadRendererModule(
    repoRoot,
    'renderer/features/chat/controller.ts',
    guard.globals
  );
  const noop = guard.boundary('callback');
  const controller = createChatController({
    state: {},
    getAppApi: guard.boundary('getAppApi', {}),
    modelService: { fallbackModelId: noop },
    history: {
      answerPolicyMessage: noop,
      setPromptResources: noop,
      currentThreadPayloadMessages: noop,
      buildChatAttempts: noop,
      isPayloadTooLargeResponse: noop,
      parseContextCapacityError: noop,
      getThreadGroups: noop,
      mergeHistoryMessages: noop,
      resolveActiveThreadId: noop,
      visiblePendingMessages: noop,
      hasMatchingHistoryMessage: noop,
      messageClientRequestId: noop,
      messageThreadId: noop,
      beginPendingStream: noop,
      releaseActiveChatRequest: noop,
      finalizeCanceledPendingChat: noop,
      parseAssistantFromCompletion: noop,
      parseAssistantFromSse: noop
    },
    rag: { applyRagTraceToDebug: noop, resetCompactionNotice: noop },
    view: {
      syncChatControls: noop,
      renderStatusSummary: noop,
      renderWorkspaceSidebar: noop,
      renderWorkspaceConversation: noop,
      shouldHonorAsyncWorkspaceForceScroll: noop,
      flushWorkspaceConversationRender: noop,
      workspacePromptElement: noop,
      syncChatComposerState: noop,
      showChatNotice: noop,
      renderModelSelect: noop,
      resizeWorkspacePrompt: noop,
      renderChatAttachmentPreview: noop,
      scheduleWorkspaceConversationRender: noop
    },
    adminPorts: {
      selectHistoryReviewThread: noop,
      renderOpsSummary: noop,
      onHistoryChanged: noop
    },
    agenticPorts: { handleStream: noop, eventLabel: noop },
    shellPorts: { nextPaintFrame: noop }
  });
  guard.assertSilent('controller');
  assertExactKeys(controller, [
    'sessionPresets', 'sessionPresetLabels', 'createNewThreadId',
    'activateThread', 'openDraft',
    'persistActiveThreadId', 'applyInitialChatDefaults', 'applySessionPreset',
    'buildPayload', 'estimateJsonPayloadBytes', 'prepareRagPayloadForSend',
    'submitChatWithCompactionFallback', 'refreshHistory',
    'refreshHistoryPreservingPending', 'restoreWorkspacePromptFocusAfterRequest',
    'isChatAbortError', 'cancelActiveChat', 'handleChatStream', 'sendChat',
    'loadPromptResources'
  ], 'controller API changed');
  assert(controller.sessionPresets.balanced.docTopK === 25, 'balanced preset must allow dense20 plus BM25 additions');
  assert(controller.sessionPresetLabels.deep === '넓게 · 30개', 'preset label changed');
  assert(/^thread-/.test(controller.createNewThreadId()), 'thread id format changed');
}

async function checkHistoryRefreshReconciliation() {
  const localStorage = {
    getItem: () => '',
    setItem: () => undefined,
    removeItem: () => undefined
  };
  const globals = {
    window: { localStorage },
    document: {
      activeElement: null,
      body: {},
      documentElement: {},
      getElementById: () => null,
      querySelector: () => null
    }
  };
  const { createChatHistory } = loadRendererModule(
    repoRoot,
    'renderer/features/chat/history.ts',
    globals
  );
  const { createChatController } = loadRendererModule(
    repoRoot,
    'renderer/features/chat/controller.ts',
    globals
  );
  const clientRequestId = 'chat-reconciliation-request';
  const state = {
    threadId: 'thread-reconciliation',
    historyInitialized: true,
    historyRefreshGeneration: 0,
    historyReviewThreadId: 'thread-reconciliation',
    threads: [],
    messages: [],
    pendingMessages: [
      {
        role: 'user',
        content: '질문',
        created_at: 100,
        thread_id: 'thread-reconciliation',
        metadata_json: { client_request_id: clientRequestId }
      },
      {
        role: 'assistant',
        content: '동일 답변',
        created_at: 101,
        streaming: true,
        thread_id: 'thread-reconciliation',
        metadata_json: { client_request_id: clientRequestId }
      }
    ],
    activeChatThreadId: 'thread-reconciliation',
    activeStreamRequestId: 'stream-reconciliation',
    workspaceChatUserScrollToken: 0,
    model: 'local-mvp-model',
    ragEnabled: false
  };
  const storedMessages = [
    {
      message_id: 'stored-user',
      role: 'user',
      content: '질문',
      created_at: 200,
      thread_id: 'thread-reconciliation',
      metadata_json: { client_request_id: clientRequestId }
    },
    {
      message_id: 'stored-assistant',
      role: 'assistant',
      content: '동일 답변',
      created_at: 201,
      thread_id: 'thread-reconciliation',
      metadata_json: { client_request_id: clientRequestId }
    }
  ];
  const renderSnapshots = [];
  const noop = () => undefined;
  let history;
  const renderWorkspaceConversation = () => {
    const pendingCount = history.pendingMessagesForThread(state.threadId).length;
    renderSnapshots.push({
      historyCount: state.messages.length,
      pendingCount,
      combinedCount: state.messages.length + pendingCount
    });
  };
  history = createChatHistory({
    state,
    renderWorkspaceConversation,
    restoreWorkspacePromptFocusAfterRequest: noop,
    syncChatComposerState: noop,
    flushWorkspaceConversationRender: noop,
    messageThinkingContent: () => ''
  });
  const appApi = {
    listHistory: async () => storedMessages,
    listHistoryThreads: async () => [{ thread_id: 'thread-reconciliation', updated_at: 201 }],
    historyMeta: async () => ({ lastActiveThreadId: 'thread-reconciliation' }),
    setActiveHistoryThread: async () => ({ ok: true })
  };
  const controller = createChatController({
    state,
    getAppApi: () => appApi,
    modelService: { fallbackModelId: () => 'local-mvp-model' },
    history,
    rag: { applyRagTraceToDebug: noop, resetCompactionNotice: noop },
    view: {
      syncChatControls: noop,
      renderStatusSummary: noop,
      renderWorkspaceSidebar: noop,
      renderWorkspaceConversation,
      shouldHonorAsyncWorkspaceForceScroll: (requested) => Boolean(requested),
      flushWorkspaceConversationRender: noop,
      workspacePromptElement: () => null,
      syncChatComposerState: noop,
      showChatNotice: noop,
      renderModelSelect: noop,
      resizeWorkspacePrompt: noop,
      renderChatAttachmentPreview: noop,
      scheduleWorkspaceConversationRender: noop
    },
    adminPorts: {
      selectHistoryReviewThread: () => 'thread-reconciliation',
      renderOpsSummary: noop,
      onHistoryChanged: noop
    },
    agenticPorts: { eventLabel: () => '' },
    shellPorts: { nextPaintFrame: async () => undefined }
  });

  await controller.refreshHistoryPreservingPending({
    forceScrollToBottom: true,
    preferredThreadId: 'thread-reconciliation'
  });

  assert(renderSnapshots.length === 1, `History reconciliation rendered ${renderSnapshots.length} times`);
  assert(renderSnapshots[0].combinedCount === 2, `History reconciliation exposed ${renderSnapshots[0].combinedCount} messages`);
  assert(renderSnapshots[0].pendingCount === 0, 'History reconciliation rendered pending messages after persistence');
  assert(state.pendingMessages.length === 0, 'History reconciliation did not clear persisted pending messages');
}

function checkFocusedCanvasMarkup() {
  const workspace = { innerHTML: '' };
  const { createChatView } = loadRendererModule(
    repoRoot,
    'renderer/features/chat/view.ts',
    {
      window: {
        innerHeight: 900,
        matchMedia: () => ({ matches: false }),
        requestAnimationFrame: (operation) => {
          operation();
          return 1;
        }
      },
      document: {
        getElementById: (id) => id === 'view-workspace' ? workspace : null,
        querySelector: () => null,
        querySelectorAll: () => []
      }
    }
  );
  const noop = () => undefined;
  const view = createChatView({
    state: {},
    modelService: {
      fallbackModelId: noop,
      availableModelRecords: () => [],
      findModelRecord: noop
    },
    history: {
      latestThreadPreview: noop,
      threadDisplayTitle: noop,
      threadSearchText: noop
    },
    rag: { renderRagSearchDebugDetails: () => '' },
    messagesView: { renderMessages: noop },
    sessionPresets: { balanced: { docTopK: 20 } },
    sessionPresetLabels: { balanced: 'Balanced' },
    shellPorts: {
      resizePromptElement: noop,
      nextPaintFrame: noop,
      conversationFindToolbarHtml: () => '<div data-conversation-find></div>'
    },
    knowledgePorts: { wikiStatCount: () => 0 },
    jobService: { activeJobCount: () => 0 }
  });

  view.mount();
  const html = workspace.innerHTML;
  assert(html.includes('id="workspaceConversationRail"'), 'Chat conversation rail owner missing');
  assert(html.includes('id="openConversationRailBtn"'), 'Chat rail trigger missing');
  assert(html.includes('id="workspaceRailScrim"'), 'Chat rail scrim missing');
  assert(html.includes('id="workspaceContextSummary"'), 'Chat Context summary missing');
  assert(html.includes('id="workspaceContextOwnership"'), 'Chat Context ownership guidance missing');
  assert(html.includes('id="openChatAdminSettingsBtn"'), 'Chat model recovery action missing');
  assert(html.includes('id="sessionRagEnabled" type="checkbox" role="switch"'), 'Composer knowledge toggle missing');
  assert(html.includes('id="workspacePresetSelect"'), 'Composer Mode select missing');
  assert(html.includes('class="chat-advanced-settings"'), 'Progressive disclosure for advanced settings missing');
  assert(!html.includes('id="conversationStatusStrip"'), 'Duplicate Chat status strip should be removed');
  assert(!html.includes('workspace-session-panel'), 'Persistent session settings bar should be removed');
  assert((html.match(/role="log"/g) || []).length === 1, 'Chat should own one live transcript');
}

function checkFeature() {
  const guard = constructionGuard();
  const { createChatFeature } = loadRendererModule(
    repoRoot,
    'renderer/features/chat/index.ts',
    guard.globals
  );
  const noop = guard.boundary('callback');
  const feature = createChatFeature({
    state: {},
    getAppApi: noop,
    modelService: {
      fallbackModelId: noop,
      availableModelRecords: noop,
      findModelRecord: noop
    },
    jobService: { activeJobCount: noop },
    shellPorts: {
      resizePromptElement: noop,
      nextPaintFrame: noop,
      conversationFindToolbarHtml: noop
    },
    conversationFind: {
      conversationFindState: noop,
      syncConversationFindHighlights: noop
    },
    knowledgePorts: {
      wikiStatCount: noop,
      wikiDocSourceLinks: noop,
      slugifyClient: noop,
      wikiTypeFromPath: noop,
      getWikiDoc: noop,
      createWikiDoc: noop,
      onWikiDraftSaved: noop,
      openKnowledgeDoc: noop
    },
    adminPorts: {
      selectHistoryReviewThread: noop,
      renderOpsSummary: noop,
      onHistoryChanged: noop
    },
    agenticPorts: { handleStream: noop, eventLabel: noop }
  });
  guard.assertSilent('Chat feature');
  assertExactKeys(feature, [
    'mount', 'render', 'bindEvents', 'showNotice',
    'workspacePromptElement', 'resizePrompt', 'renderSidebar',
    'renderConversation', 'renderStatus', 'syncControls',
    'onModelsChanged', 'threadDisplayTitle', 'createNewThreadId',
    'persistActiveThreadId', 'applyInitialDefaults', 'applySessionPreset',
    'refreshHistory', 'pendingMessagesForThread', 'clearPendingStream',
    'cancel', 'send', 'openDraft', 'handleStream', 'handleCitationClick',
    'loadPromptResources'
  ], 'Chat feature API changed');
}

function checkEvents() {
  const registrations = [];
  const targets = new Map();
  let documentStub;
  let navigatedView = '';
  function target(id) {
    if (!targets.has(id)) {
      const listeners = new Map();
      const classNames = new Set();
      targets.set(id, {
        id,
        dataset: {},
        hidden: id === 'chatNoticeDetail',
        inert: false,
        attributes: {},
        classList: {
          toggle(name, force) {
            if (force === false) classNames.delete(name);
            else if (force === true || !classNames.has(name)) classNames.add(name);
            else classNames.delete(name);
          },
          add(name) { classNames.add(name); },
          remove(name) { classNames.delete(name); },
          contains(name) { return classNames.has(name); }
        },
        addEventListener(type, handler) {
          registrations.push(`${id}:${type}`);
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(handler);
        },
        dispatch(type, event = {}) {
          const handlers = listeners.get(type) || [];
          assert(handlers.length > 0, `${id}:${type} handler missing`);
          handlers.forEach((handler) => handler({
            key: '',
            preventDefault() {},
            target: this,
            ...event
          }));
        },
        setAttribute(name, value) {
          this.attributes[name] = String(value);
        },
        removeAttribute(name) {
          delete this.attributes[name];
        },
        closest(selector) {
          if (selector.includes('#newThreadBtn') && this.id === 'newThreadBtn') return this;
          if (selector.includes('#threadList [data-thread-id]') && this.dataset.threadId) return this;
          return null;
        },
        querySelector() {
          return null;
        },
        focus() {
          documentStub.activeElement = this;
        }
      });
    }
    return targets.get(id);
  }
  const state = {
    threadId: 'thread-current',
    threads: [{ threadId: 'thread-current', messages: [], updatedAt: Date.now() }],
    messages: [],
    pendingMessages: [],
    chatDraftsByThreadId: {},
    chatThreadViewsByThreadId: {},
    chatNoticesByThreadId: {},
    chatComposerExpanded: false,
    chatAttachmentPanelOpen: false,
    model: 'local-mvp-model',
    modelOptionsError: '',
    modelOptionsLoading: false,
    modelOptionsSourceUrl: '',
    adminSection: 'history',
    ragEnabled: true,
    docTopK: 20,
    workspaceConversationRailCollapsed: false,
    workspaceConversationDrawerOpen: false,
    workspaceChatControlsExpanded: false,
    workspaceComposerMenuOpen: false
  };
  documentStub = {
    activeElement: null,
    getElementById: (id) => id === 'toggleWorkspaceStatusBtn' ? null : target(id),
    querySelector: (selector) => selector === '.workspace-shell' ? target('workspace-shell') : null,
    querySelectorAll: () => [target('session-preset-1'), target('session-preset-2')]
  };
  const { createChatFeature } = loadRendererModule(
    repoRoot,
    'renderer/features/chat/index.ts',
    {
      window: {
        innerWidth: 700,
        matchMedia: () => ({ matches: true }),
        requestAnimationFrame: (operation) => {
          operation();
          return 1;
        }
      },
      document: documentStub
    }
  );
  const noop = () => undefined;
  const feature = createChatFeature({
    state,
    getAppApi: noop,
    modelService: {
      fallbackModelId: noop,
      availableModelRecords: () => [{ id: 'local-mvp-model', label: 'Local MVP' }],
      findModelRecord: (id) => id === 'local-mvp-model' ? { id, label: 'Local MVP' } : null,
      refreshRuntimeModels: noop
    },
    jobService: { activeJobCount: noop },
    shellPorts: {
      resizePromptElement: noop,
      nextPaintFrame: noop,
      conversationFindToolbarHtml: noop,
      setView: (view) => { navigatedView = view; }
    },
    conversationFind: {
      conversationFindState: noop,
      syncConversationFindHighlights: noop
    },
    knowledgePorts: {
      wikiStatCount: noop,
      wikiDocSourceLinks: noop,
      slugifyClient: noop,
      wikiTypeFromPath: noop,
      getWikiDoc: noop,
      createWikiDoc: noop,
      onWikiDraftSaved: noop,
      openKnowledgeDoc: noop
    },
    adminPorts: {
      selectHistoryReviewThread: noop,
      renderOpsSummary: noop,
      onHistoryChanged: noop
    },
    agenticPorts: { handleStream: noop, eventLabel: noop }
  });
  feature.bindEvents();
  feature.bindEvents();
  const requiredRegistrations = [
    'view-workspace:click', 'view-workspace:input', 'view-workspace:keydown',
    'workspaceModelSelect:change', 'sessionRagEnabled:change',
    'sessionStream:change', 'sessionDocTopK:change',
    'sessionDocTopK:input', 'sessionDocTopKRange:input',
    'refreshModelListBtn:click', 'openConversationRailBtn:click',
    'toggleConversationRailBtn:click', 'workspaceRailScrim:click',
    'openChatAdminSettingsBtn:click',
    'toggleWorkspaceChatControlsBtn:click', 'toggleComposerMenuBtn:click',
    'sendChatBtn:click', 'attachChatImageBtn:click', 'chatFileInput:change',
    'clearChatPromptBtn:click',
    'chatPrompt:input', 'chatPrompt:keydown', 'chatPrompt:paste',
    'chatPrompt:select', 'chatPrompt:keyup', 'chatPrompt:pointerup', 'chatPrompt:blur', 'chatPrompt:scroll', 'chatPrompt:compositionstart', 'chatPrompt:compositionend',
    'chatMessages:scroll', 'chatMessages:click', 'view-workspace:scroll',
    'session-preset-1:click', 'session-preset-2:click'
  ];
  requiredRegistrations.forEach((registration) => {
    assert(
      registrations.filter((value) => value === registration).length === (registration === 'view-workspace:click' ? 2 : 1),
      `Chat event registration missing or duplicated: ${registration}`
    );
  });

  target('openConversationRailBtn').dispatch('click');
  assert(state.workspaceConversationDrawerOpen === true, 'Conversation drawer did not open');
  assert(target('workspaceConversationRail').inert === false, 'Open conversation drawer must be interactive');
  const currentThreadButton = target('current-thread');
  currentThreadButton.dataset.threadId = 'thread-current';
  target('view-workspace').dispatch('click', { target: currentThreadButton });
  assert(state.workspaceConversationDrawerOpen === false, 'Selecting the current compact thread must close the drawer');
  assert(documentStub.activeElement === target('chatPrompt'), 'Current compact thread selection must move focus to the prompt');
  assert(target('workspaceConversationRail').inert === true, 'Closed conversation drawer must be inert');
  assert(target('workspaceConversationRail').attributes['aria-hidden'] === 'true', 'Closed conversation drawer must be hidden from assistive tech');

  target('openConversationRailBtn').dispatch('click');
  target('toggleWorkspaceChatControlsBtn').dispatch('click');
  assert(state.workspaceChatControlsExpanded === true, 'Context panel did not open');
  target('toggleComposerMenuBtn').dispatch('click');
  assert(state.workspaceComposerMenuOpen === true, 'Composer menu did not open');

  target('view-workspace').dispatch('keydown', { key: 'Escape' });
  assert(state.workspaceComposerMenuOpen === false, 'Escape did not close composer menu first');
  assert(documentStub.activeElement === target('toggleComposerMenuBtn'), 'Composer menu focus did not return');
  target('view-workspace').dispatch('keydown', { key: 'Escape' });
  assert(state.workspaceChatControlsExpanded === false, 'Escape did not close Context second');
  assert(documentStub.activeElement === target('toggleWorkspaceChatControlsBtn'), 'Context focus did not return');
  target('view-workspace').dispatch('keydown', { key: 'Escape' });
  assert(state.workspaceConversationDrawerOpen === false, 'Escape did not close conversation drawer last');
  assert(documentStub.activeElement === target('openConversationRailBtn'), 'Conversation drawer focus did not return');

  state.modelOptionsError = 'offline';
  feature.onModelsChanged();
  assert(target('toggleWorkspaceChatControlsBtn').classList.contains('warning'), 'Context trigger must surface model errors');
  assert(target('toggleWorkspaceChatControlsBtn').attributes['aria-describedby'] === 'workspaceModelNotice', 'Context model warning must be described by its notice');
  assert(target('openChatAdminSettingsBtn').hidden === false, 'Admin recovery action must appear for model errors');
  target('openChatAdminSettingsBtn').dispatch('click');
  assert(state.adminSection === 'settings', 'Chat recovery action must select Admin connection settings');
  assert(navigatedView === 'admin', 'Chat recovery action must navigate to Admin');
}

async function main() {
  const { conversationSourceGroups } = loadRendererModule(repoRoot, 'renderer/features/chat/sources-view.ts', {});
  const sourceGroups = conversationSourceGroups([
    { role: 'assistant', content: 'First [D1]', rag_trace: { included_hits: [
      { citation_id: 'D1', title: 'First', source_uri: 'wiki:first.md', packed_excerpt: 'First passage', wiki_doc_id: 'original', wiki_revision: 2 },
      { citation_id: 'D2', title: 'Unused', source_uri: 'wiki:unused.md' }
    ] } },
    { role: 'assistant', content: 'Second [D1]', rag_trace: { included_hits: [
      { citation_id: 'D1', title: 'Second', source_uri: 'wiki:second.md', packed_excerpt: 'Second passage' }
    ] } },
    { role: 'user', content: '[D1]', rag_trace: { included_hits: [{ citation_id: 'D1' }] } }
  ], (message) => message.rag_trace, (_message, index) => `message-${index}`);
  assert(sourceGroups.length === 2, 'Sources must be grouped by assistant answer');
  assert(sourceGroups[0].citations.length === 1, 'Unused retrieval hits must not appear as citations');
  assert(sourceGroups[0].citations[0].packed_excerpt === 'First passage' && sourceGroups[1].citations[0].packed_excerpt === 'Second passage', 'each answer must retain its own included citation passage');
  assert(sourceGroups[0].citations[0].wiki_doc_id === 'original' && sourceGroups[0].citations[0].wiki_revision === 2, 'citation navigation must retain the stored document identity and revision');
  const diagnosticHit = sourceGroups[0].diagnostics.search.included_hits[0];
  assert(diagnosticHit.title === 'First' && !('packed_excerpt' in diagnosticHit), 'the search diagnostics panel must not duplicate saved passages');
  assert(sourceGroups[0].messageKey !== sourceGroups[1].messageKey && sourceGroups[1].citations[0].source_uri === 'wiki:second.md', 'Repeated D1 must resolve within its own answer');
  const diagnosticGroups = conversationSourceGroups([
    { role: 'assistant', content: 'No references', rag_trace: { retrieved_count: 0, included_count: 0 } }
  ], (message) => message.rag_trace, () => 'no-citations');
  assert(diagnosticGroups.length === 1 && diagnosticGroups[0].citations.length === 0 && diagnosticGroups[0].diagnostics.search.retrieved_count === 0, 'retrieval diagnostics must remain available when no sources were cited');
  checkHistory();
  checkRag();
  checkMessagesView();
  checkUserAttachmentPresentation();
  await checkCitationPassages();
  checkView();
  checkFocusedCanvasMarkup();
  checkController();
  await checkHistoryRefreshReconciliation();
  checkFeature();
  checkEvents();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
