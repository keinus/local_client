/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readRendererSources } = require('./renderer-source-index');
const {
  unresolvedRendererIdentifiers,
  rendererDependencyViolations,
  assertSoleRendererEntry,
  assertRendererModuleApi
} = require('./renderer-architecture');
const {
  rendererDeclaration,
  commonJsExportNames
} = require('./renderer-ast');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertDeclarationOwners(sources, relativePath, names) {
  for (const name of names) {
    const declaration = rendererDeclaration(sources, name);
    assert(
      declaration.relativePath === relativePath,
      `renderer declaration owner mismatch:${name}:${declaration.relativePath}:${relativePath}`
    );
  }
}

function assertExactExports(sources, relativePath, expectedNames) {
  const actual = commonJsExportNames(sources, relativePath).sort();
  const expected = [...expectedNames].sort();
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `renderer module exports mismatch:${relativePath}:${JSON.stringify(actual)}`
  );
}

const phase2OwnerContracts = [
  ['renderer/shared/format.ts', [
    'esc', 'escAttr', 'deepClone', 'formatTime', 'formatNumber', 'formatCharsCompact',
    'formatBytesCompact', 'isoToMs', 'safeDateLabel', 'parseStructuredText',
    'compactJsonPreview', 'parseTags', 'parseDelimitedValues', 'serializeDelimitedValues'
  ]],
  ['renderer/shared/conversation-text.ts', [
    'compactConversationText', 'appendReadableTextChunk', 'appendAgenticReasoningChunk',
    'normalizeAgenticAssistantDisplayText', 'clipConversationText'
  ]],
  ['renderer/shared/storage.ts', [
    'STORAGE_KEY_PREFIX', 'LEGACY_STORAGE_KEY_PREFIX',
    'LAST_ACTIVE_THREAD_STORAGE_KEY', 'LAST_AGENTIC_WORKSPACE_STORAGE_KEY',
    'LAST_AGENTIC_THREAD_STORAGE_KEY', 'AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY',
    'LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY', 'LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY',
    'LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY', 'LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY',
    'readStoragePreference', 'writeStoragePreference', 'saveStoredActiveThreadId',
    'saveStoredAgenticThreadId', 'saveStoredAgenticWorkspaceId',
    'loadStoredAgenticThreadId', 'loadStoredAgenticWorkspaceId'
  ]],
  ['renderer/state.ts', ['createConversationFindState', 'createRendererState']],
  ['renderer/shared/dom.ts', [
    'setInfo', 'setValue', 'setChecked', 'setNotice', 'focusElementWithoutScroll',
    'afterConversationRender',
    'scrollScrollableToBottom', 'scrollMaxTop', 'elementHasVerticalScroll',
    'elementAllowsVerticalScroll', 'scrollDistanceFromBottom',
    'shouldKeepScrollAtBottom', 'restoreScrollablePosition'
  ]],
  ['renderer/shared/citations.ts', [
    'normalizeRagCitationId', 'usedRagCitationIds', 'wikiPathFromCitation',
    'buildRagCitationMap', 'buildMarkdownCitationMap'
  ]],
  ['renderer/shared/agentic-events.ts', [
    'agenticEventErrorMessage', 'agenticMergeableDeltaEvent', 'agenticAlwaysRetainEvent',
    'trimAgenticEventRows', 'agenticDeltaMergeKey', 'mergeAgenticRunEventList',
    'mergeAgenticFinalEventList', 'agenticEventFingerprint', 'agenticTerminalErrorMergeKey',
    'canonicalAgenticEventList', 'agenticTextDeltaEvent', 'agenticTextDeltaValue',
    'mergeAgenticTextDeltaSnapshots', 'mergeAgenticEventListsPreservingLocal',
    'agenticEventNeedsTranscriptRender', 'agenticEventCanPatchLiveTranscript',
    'agenticEventRequiresApproval'
  ]],
  ['renderer/shared/attachments.ts', [
    'BYTES_PER_MB', 'CHAT_IMAGE_MIME_TYPES', 'CHAT_TEXT_MIME_TYPES',
    'CHAT_TEXT_EXTENSIONS', 'CHAT_TEXT_FILENAMES', 'CHAT_ATTACHMENT_ACCEPT',
    'CHAT_TEXT_ATTACHMENT_ACCEPT', 'CHAT_ATTACHMENT_MAX_COUNT',
    'CHAT_IMAGE_MAX_SOURCE_BYTES', 'CHAT_IMAGE_MAX_OUTPUT_BYTES', 'CHAT_IMAGE_MAX_EDGE',
    'CHAT_IMAGE_THUMB_MAX_EDGE', 'CHAT_IMAGE_DEFAULT_PROMPT', 'CHAT_TEXT_DEFAULT_PROMPT',
    'CHAT_TEXT_MAX_SOURCE_BYTES', 'CHAT_TEXT_PREVIEW_MAX_CHARS',
    'normalizeChatImageMime', 'chatFileBaseName', 'chatFileExtension',
    'normalizeChatTextMime', 'readFileAsArrayBuffer', 'isProbablyBinaryBuffer',
    'dataUrlByteSize', 'readFileAsDataUrl', 'loadImageFromDataUrl', 'scaledImageSize',
    'drawImageToCanvas', 'jpegDataUrlUnderLimit', 'renderImageDataUrl',
    'prepareChatImageAttachment', 'chatAttachmentMetadata', 'chatAttachmentMetadataList',
    'chatAttachmentDuplicateKey', 'buildUserMessageContent', 'isChatImageFile',
    'isChatTextFile', 'chatAttachmentFileDedupKey', 'chatAttachmentFileDedupKeys',
    'uniqueChatClipboardFiles', 'chatImageExtensionForMime', 'chatClipboardImageFile',
    'chatAttachmentFileFromClipboardItem', 'chatAttachmentFilesFromClipboard',
    'attachmentPromptAttr', 'safeAttachedFileContent', 'formatTextAttachmentForPrompt',
    'buildPromptWithTextAttachments', 'prepareChatTextAttachment'
  ]],
  ['renderer/shared/models.ts', [
    'createModelService', 'fallbackModelId', 'fallbackModelRecord', 'availableModelRecords',
    'availableAdminModelRecords', 'normalizeStoredModelMeta', 'findModelRecord',
    'findAdminModelRecord', 'agenticCapableModelRecords', 'defaultAgenticModelId',
    'refreshRuntimeModels', 'refreshAdminModelCatalog'
  ]],
  ['renderer/shared/jobs.ts', [
    'createJobService', 'refreshJobs', 'cancelSelectedJob', 'isTerminalJobStatus',
    'activeJobCount', 'vectorRebuildJobs', 'vectorDrainJobs', 'vectorJobs',
    'latestVectorRebuildJob', 'latestVectorDrainJob', 'activeVectorRebuildJob',
    'activeVectorDrainJob', 'currentVectorJob'
  ]],
  ['renderer/features/knowledge/view.ts', [
    'showKnowledgeNotice'
  ]],
  ['renderer/app.ts', [
    'agenticThreadModel', 'agenticModelLocked', 'resolveAgenticModelSelection',
    'hasDuplicateAgenticAttachment', 'addAgenticAttachmentFiles',
    'bindEvents', 'bootstrap'
  ]]
];

const phase3OwnerContracts = [
  ['renderer/features/admin/config-form.ts', [
    'createAdminConfigForm', 'bytesToAdminMegabytes', 'previewMegabytesToBytes',
    'ensureMegabytesToBytes', 'ensurePositiveInt', 'ensureUnitNumber',
    'previewPositiveInt', 'previewUnitNumber', 'adminApiPathDefaults',
    'adminApiPaths', 'readAdminApiPath', 'buildAdminApiPathsFromForm',
    'currentProfileId', 'syncAdminRangePair', 'syncConfigForm',
    'readConfigForm', 'buildModelCatalogRequestFromForm'
  ]],
  ['renderer/features/admin/agentic-admin.ts', [
    'createAgenticAdminView', 'adminSkillKey', 'adminSkillByKey',
    'filteredAdminSkills', 'adminSkillRowHtml', 'defaultSkillTemplate',
    'adminSkillEditorHtml', 'adminSkillPackSummaryHtml', 'adminSkillsHtml',
    'renderAdminSkills', 'defaultAgenticMcpSettings', 'adminAgenticMcpJson',
    'adminAgenticMcpSecretWarning', 'updateAdminMcpSecretWarning',
    'adminAgenticMcpStatusHtml', 'adminMcpConfig', 'adminMcpServersFromConfig',
    'adminMcpStatusById', 'adminMcpInstalledRows', 'adminMcpStatusLabel',
    'adminMcpMetricLine', 'adminMcpInstalledRowHtml', 'adminMcpManualFormHtml',
    'adminMcpManifestFormHtml', 'adminMcpSelectedRow', 'adminMcpRowById',
    'adminMcpDetailsHtml', 'adminMcpManagementHtml', 'renderAdminMcpPanel',
    'renderAdminMcpUi', 'adminAgenticToolsHtml'
  ]],
  ['renderer/features/admin/jobs-view.ts', [
    'createAdminJobsView', 'metricCardHtml', 'adminMiniStatHtml',
    'formatJobProgress', 'formatCompactJobDuration', 'vectorJobMetric',
    'formatVectorJobThroughput', 'summarizeJobStats', 'filteredJobs',
    'embeddingProviderLabel', 'vectorReasonLabel', 'vectorReasonRowsHtml',
    'renderAdminVectorStatus', 'renderAdminVectorProgress', 'renderOpsSummary',
    'renderJobs', 'setJobControls', 'renderRawJobs', 'renderCancelError'
  ]],
  ['renderer/features/admin/view.ts', [
    'ADMIN_SECTIONS', 'createAdminView', 'adminOverviewCardHtml',
    'adminSectionKeys', 'normalizeAdminSection', 'adminSubnavHtml',
    'structuredSummary', 'structuredScalarHtml', 'structuredValueHtml',
    'historyRoleLabel', 'historyContentText', 'historyContentPreview',
    'historyMessageContentHtml', 'historyMetadataHtml',
    'historyMessageReviewHtml', 'resolveHistoryReviewThreadId',
    'buildHistoryReviewTurns', 'historyTurnMessageHtml',
    'historyTurnReviewHtml', 'renderAdminHistoryReview', 'showAdminNotice',
    'renderAdminUi', 'formatModelMetaValue', 'renderAdminModelCatalog',
    'renderTokenMeta', 'adminCommandBarHtml', 'adminConnectionSettingsHtml',
    'adminEndpointSettingsHtml', 'adminTokenSettingsHtml',
    'adminSettingsFolderChevronHtml', 'adminRagSettingsHtml',
    'adminVectorSettingsHtml', 'adminHistoryReviewHtml',
    'adminAdvancedSettingsHtml', 'renderAdminOverview', 'mountAdminView',
    'renderAdminView', 'selectHistoryReviewThread'
  ]],
  ['renderer/features/admin/controller.ts', [
    'createAdminController', 'refreshAdminSkills',
    'installAdminSuperpowersSkillPack', 'refreshAdminAgenticTools',
    'refreshAdminAgenticMcp', 'reloadAdminAgenticMcp',
    'testAdminAgenticMcpServer', 'installAdminAgenticMcpZip',
    'setAdminAgenticMcpEnabled', 'setAdminAgenticMcpServerEnabled',
    'removeAdminAgenticMcpServer', 'linesFromTextarea',
    'saveManualAdminAgenticMcpServer', 'installAdminAgenticMcpManifest',
    'killAdminAgenticProcess', 'openAdminSkill', 'beginNewAdminSkill',
    'saveAdminSkillEditor', 'importAdminSkillFolder', 'deleteAdminSkill',
    'toggleAdminSkillPinned', 'toggleBuiltinAdminSkill', 'refreshConfig',
    'refreshStatus', 'refreshTokenMeta', 'saveAdminConfig',
    'saveUpstreamToken', 'prewarmAdminEmbedding', 'rebuildAdminVectorIndex',
    'startAdminVectorDrain'
  ]],
  ['renderer/features/admin/events.ts', ['bindAdminEvents']],
  ['renderer/features/admin/index.ts', ['createAdminFeature', 'onJobsChanged']]
];

const ownerNames = Object.fromEntries(phase2OwnerContracts);
const phase2ExportContracts = [
  ['renderer/shared/format.ts', ownerNames['renderer/shared/format.ts']],
  ['renderer/shared/conversation-text.ts', ownerNames['renderer/shared/conversation-text.ts']],
  ['renderer/shared/storage.ts', [
    'LAST_ACTIVE_THREAD_STORAGE_KEY', 'LAST_AGENTIC_WORKSPACE_STORAGE_KEY',
    'LAST_AGENTIC_THREAD_STORAGE_KEY', 'AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY',
    'LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY', 'LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY',
    'LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY', 'LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY',
    'readStoragePreference', 'writeStoragePreference', 'saveStoredActiveThreadId',
    'saveStoredAgenticThreadId', 'saveStoredAgenticWorkspaceId',
    'loadStoredAgenticThreadId', 'loadStoredAgenticWorkspaceId'
  ]],
  ['renderer/state.ts', ownerNames['renderer/state.ts']],
  ['renderer/shared/dom.ts', ownerNames['renderer/shared/dom.ts']],
  ['renderer/shared/citations.ts', ownerNames['renderer/shared/citations.ts']],
  ['renderer/shared/agentic-events.ts', ownerNames['renderer/shared/agentic-events.ts']],
  ['renderer/shared/attachments.ts', ownerNames['renderer/shared/attachments.ts']],
  ['renderer/shared/models.ts', ['createModelService']],
  ['renderer/shared/jobs.ts', ['createJobService']]
];

const phase3ExportContracts = [
  ['renderer/features/admin/config-form.ts', [
    'createAdminConfigForm', 'previewMegabytesToBytes',
    'previewPositiveInt', 'previewUnitNumber', 'syncAdminRangePair'
  ]],
  ['renderer/features/admin/agentic-admin.ts', ['createAgenticAdminView']],
  ['renderer/features/admin/jobs-view.ts', ['createAdminJobsView']],
  ['renderer/features/admin/view.ts', ['createAdminView']],
  ['renderer/features/admin/controller.ts', ['createAdminController']],
  ['renderer/features/admin/events.ts', ['bindAdminEvents']],
  ['renderer/features/admin/index.ts', ['createAdminFeature']]
];

const phase4OwnerContracts = [
  ['renderer/features/chat/history.ts', [
    'createChatHistory', 'CHAT_HISTORY_COMPACTION', 'HISTORY_RECENT_LIMIT',
    'HISTORY_ACTIVE_THREAD_LIMIT', 'WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE',
    'latestThreadPreview', 'threadDisplayTitle', 'threadSearchText',
    'parseAssistantFromCompletion', 'parseAssistantFromSse',
    'normalizePayloadMessage', 'currentThreadPayloadMessages',
    'splitHistoryForCompaction', 'buildCompactionSummaryMessage',
    'buildChatAttempts', 'isPayloadTooLargeResponse', 'parseContextCapacityError',
    'getThreadGroups', 'historyMessageKey', 'mergeHistoryMessages',
    'resolveActiveThreadId', 'clearPendingStream', 'messageThreadId',
    'pendingMessagesForThread', 'visiblePendingMessages',
    'messageClientRequestId', 'hasMatchingHistoryMessage', 'beginPendingStream',
    'releaseActiveChatRequest', 'finalizeCanceledPendingChat',
    'setPromptResources', 'answerPolicyMessage'
  ]],
  ['renderer/features/chat/rag.ts', [
    'createChatRag', 'renderRagSearchDebugDetails', 'renderRagTraceSummary',
    'ragTraceCompactionNoticeKey', 'maybeShowRagCompactionNotice',
    'applyRagTraceToDebug', 'messageRagTrace', 'messageThinkingContent',
    'messageAttachments', 'stripDuplicateThinkingContent', 'messageCitationAudit',
    'messageAgenticEvents', 'agenticPreludeEventLabel', 'agenticPrelude',
    'ragTraceTimingParts', 'mcpSearchStateLabel', 'ragTracePrelude',
    'citationAuditTimingParts', 'citationAuditPrelude', 'resetCompactionNotice'
  ]],
  ['renderer/features/chat/messages-view.ts', [
    'createChatMessagesView', 'emptyConversationHtml',
    'bindEmptyConversationActions', 'mountChatWikiSaveActions',
    'chatWikiDraftTitle', 'closeChatWikiDraftModal', 'buildChatWikiDraft',
    'showChatWikiDraftModal', 'renderMessages', 'closeChatCitationModal',
    'citationMetaHtml', 'showChatCitationModal', 'handleChatCitationClick'
  ]],
  ['renderer/features/chat/view.ts', [
    'createChatView', 'mergeWorkspaceConversationRenderOptions',
    'scheduleWorkspaceConversationRender', 'flushWorkspaceConversationRender',
    'showChatNotice', 'workspacePromptElement', 'setActiveWorkspacePromptValue',
    'isCompactWorkspaceViewport', 'workspaceChatControlsExpanded',
    'workspacePromptMaxHeight', 'resizeWorkspacePrompt',
    'workspaceChatScrollElement', 'markWorkspaceChatProgrammaticScroll',
    'isWorkspaceChatProgrammaticScroll', 'rememberWorkspaceChatScroll',
    'workspaceChatScrollTopBeforeRender', 'syncWorkspaceChatScrollAfterRender',
    'restoreWorkspaceChatScrollAfterRender', 'shouldHonorAsyncWorkspaceForceScroll',
    'syncWorkspaceRangePair', 'renderWorkspaceTuningUi', 'workspaceRagModeLabel',
    'workspaceRagTone', 'workspaceRetrievalLabel', 'currentChatStatusLabel',
    'chatStatusTone', 'chatStatusDetail', 'currentThreadRecord',
    'currentThreadTitle', 'currentWorkspaceMode', 'syncWorkspaceSidebarMode',
    'workspaceStatusPillHtml', 'workspaceSignalCardHtml',
    'chatSuggestionCardHtml', 'renderStatusSummary', 'syncWorkspaceStatusPanel',
    'syncChatComposerState', 'normalizeSessionTuningValue',
    'hasDuplicateChatAttachment', 'addChatAttachmentFiles',
    'removeChatAttachment', 'renderChatAttachmentPreview',
    'currentSessionPresetKey', 'filteredThreads', 'renderSessionPresetButtons',
    'renderModelSelect', 'renderThreadList', 'renderWorkspaceSidebar',
    'renderWorkspaceModeUi', 'renderWorkspaceConversation', 'syncChatControls',
    'mountChatView'
  ]],
  ['renderer/features/chat/controller.ts', [
    'createChatController', 'SESSION_PRESETS', 'SESSION_PRESET_LABELS',
    'WORKSPACE_CHAT_MAX_TOKENS', 'PREPARED_RAG_PAYLOAD_BODY_SOFT_LIMIT_BYTES',
    'PREPARED_RAG_PAYLOAD_DOC_TOP_K_LIMIT', 'createNewThreadId',
    'persistActiveThreadId', 'applyInitialChatDefaults', 'applySessionPreset',
    'buildPayload', 'estimateJsonPayloadBytes', 'prepareRagPayloadForSend',
    'submitChatWithCompactionFallback', 'refreshHistory',
    'refreshHistoryPreservingPending', 'restoreWorkspacePromptFocusAfterRequest',
    'isChatAbortError', 'cancelActiveChat', 'handleChatStream', 'sendChat',
    'loadPromptResources'
  ]],
  ['renderer/features/chat/events.ts', ['bindChatEvents']],
  ['renderer/features/chat/index.ts', ['createChatFeature', 'renderChatFeature']]
];

const phase4ExportContracts = [
  ['renderer/features/chat/history.ts', ['createChatHistory']],
  ['renderer/features/chat/rag.ts', ['createChatRag']],
  ['renderer/features/chat/messages-view.ts', ['createChatMessagesView']],
  ['renderer/features/chat/view.ts', ['createChatView']],
  ['renderer/features/chat/controller.ts', ['createChatController']],
  ['renderer/features/chat/events.ts', ['bindChatEvents']],
  ['renderer/features/chat/index.ts', ['createChatFeature']]
];

const phase4FactoryContracts = [
  {
    relativePath: 'renderer/features/chat/history.ts',
    factoryName: 'createChatHistory',
    members: [
      'recentLimit', 'activeThreadLimit', 'setPromptResources',
      'answerPolicyMessage', 'threadDisplayTitle', 'buildChatAttempts',
      'getThreadGroups', 'mergeHistoryMessages', 'pendingMessagesForThread',
      'beginPendingStream', 'releaseActiveChatRequest', 'finalizeCanceledPendingChat'
    ]
  },
  {
    relativePath: 'renderer/features/chat/rag.ts',
    factoryName: 'createChatRag',
    members: [
      'renderRagSearchDebugDetails', 'renderRagTraceSummary',
      'resetCompactionNotice', 'applyRagTraceToDebug', 'messageRagTrace',
      'messageThinkingContent', 'messageAttachments', 'agenticPrelude',
      'ragTracePrelude', 'citationAuditPrelude'
    ]
  },
  {
    relativePath: 'renderer/features/chat/messages-view.ts',
    factoryName: 'createChatMessagesView',
    members: [
      'emptyConversationHtml', 'bindEmptyConversationActions',
      'mountChatWikiSaveActions', 'chatWikiDraftTitle',
      'showChatWikiDraftModal', 'renderMessages', 'showChatCitationModal',
      'handleChatCitationClick'
    ]
  },
  {
    relativePath: 'renderer/features/chat/view.ts',
    factoryName: 'createChatView',
    members: [
      'mount', 'scheduleWorkspaceConversationRender',
      'flushWorkspaceConversationRender', 'showChatNotice',
      'workspacePromptElement', 'resizeWorkspacePrompt',
      'workspaceChatScrollElement', 'renderStatusSummary',
      'syncChatComposerState', 'addChatAttachmentFiles',
      'renderChatAttachmentPreview', 'renderModelSelect',
      'renderWorkspaceSidebar', 'renderWorkspaceConversation',
      'syncChatControls'
    ]
  },
  {
    relativePath: 'renderer/features/chat/controller.ts',
    factoryName: 'createChatController',
    members: [
      'sessionPresets', 'sessionPresetLabels', 'createNewThreadId',
      'persistActiveThreadId', 'applyInitialChatDefaults',
      'applySessionPreset', 'buildPayload', 'prepareRagPayloadForSend',
      'submitChatWithCompactionFallback', 'refreshHistory',
      'refreshHistoryPreservingPending', 'restoreWorkspacePromptFocusAfterRequest',
      'cancelActiveChat', 'handleChatStream', 'sendChat', 'loadPromptResources'
    ]
  },
  {
    relativePath: 'renderer/features/chat/index.ts',
    factoryName: 'createChatFeature',
    members: [
      'mount', 'render', 'bindEvents', 'showNotice',
      'workspacePromptElement', 'resizePrompt', 'renderSidebar',
      'renderConversation', 'renderStatus', 'syncControls',
      'onModelsChanged', 'threadDisplayTitle', 'createNewThreadId',
      'persistActiveThreadId', 'applyInitialDefaults', 'applySessionPreset',
      'refreshHistory', 'pendingMessagesForThread', 'clearPendingStream',
      'cancel', 'send', 'handleStream', 'handleCitationClick',
      'loadPromptResources'
    ]
  }
];

const phase3FactoryContracts = [
  {
    relativePath: 'renderer/features/admin/config-form.ts',
    factoryName: 'createAdminConfigForm',
    members: [
      'syncConfigForm', 'readConfigForm', 'buildModelCatalogRequestFromForm',
      'currentProfileId'
    ]
  },
  {
    relativePath: 'renderer/features/admin/agentic-admin.ts',
    factoryName: 'createAgenticAdminView',
    members: [
      'adminSkillKey', 'adminSkillByKey', 'filteredAdminSkills', 'adminSkillsHtml',
      'renderAdminSkills', 'defaultSkillTemplate', 'defaultAgenticMcpSettings',
      'adminAgenticMcpJson', 'adminAgenticMcpSecretWarning',
      'updateAdminMcpSecretWarning', 'adminMcpInstalledRows', 'adminMcpRowById',
      'adminMcpManagementHtml', 'renderAdminMcpPanel', 'renderAdminMcpUi',
      'adminAgenticToolsHtml'
    ]
  },
  {
    relativePath: 'renderer/features/admin/jobs-view.ts',
    factoryName: 'createAdminJobsView',
    members: [
      'adminMiniStatHtml', 'formatCompactJobDuration', 'renderAdminVectorStatus',
      'renderAdminVectorProgress', 'renderOpsSummary', 'renderJobs',
      'setJobControls', 'renderRawJobs', 'renderCancelError'
    ]
  },
  {
    relativePath: 'renderer/features/admin/view.ts',
    factoryName: 'createAdminView',
    members: [
      'mount', 'render', 'renderAdminUi', 'renderAdminOverview',
      'renderAdminModelCatalog', 'renderTokenMeta', 'selectHistoryReviewThread',
      'renderAdminHistoryReview', 'showAdminNotice', 'renderOpsSummary',
      'renderAdminVectorStatus'
    ]
  },
  {
    relativePath: 'renderer/features/admin/controller.ts',
    factoryName: 'createAdminController',
    members: [
      'refreshAdminSkills', 'installAdminSuperpowersSkillPack',
      'refreshAdminAgenticTools', 'refreshAdminAgenticMcp',
      'reloadAdminAgenticMcp', 'testAdminAgenticMcpServer',
      'installAdminAgenticMcpZip', 'setAdminAgenticMcpEnabled',
      'setAdminAgenticMcpServerEnabled', 'removeAdminAgenticMcpServer',
      'saveManualAdminAgenticMcpServer', 'installAdminAgenticMcpManifest',
      'killAdminAgenticProcess', 'openAdminSkill', 'beginNewAdminSkill',
      'saveAdminSkillEditor', 'importAdminSkillFolder', 'deleteAdminSkill',
      'toggleAdminSkillPinned', 'toggleBuiltinAdminSkill', 'refreshConfig',
      'refreshStatus', 'refreshTokenMeta', 'saveAdminConfig',
      'saveUpstreamToken', 'prewarmAdminEmbedding', 'rebuildAdminVectorIndex',
      'startAdminVectorDrain'
    ]
  },
  {
    relativePath: 'renderer/features/admin/index.ts',
    factoryName: 'createAdminFeature',
    members: [
      'mount', 'render', 'bindEvents', 'syncConfigForm', 'refreshConfig',
      'refreshStatus', 'refreshTokenMeta', 'refreshModelCatalog',
      'refreshSkills', 'refreshAgenticTools', 'refreshAgenticMcp',
      'onModelsChanged', 'onJobsChanged', 'onJobCancelError',
      'selectHistoryReviewThread', 'onHistoryChanged', 'renderOpsSummary',
      'showNotice', 'renderVectorStatus'
    ]
  }
];

function assertThrows(operation, expectedMessage) {
  let caught = null;
  try {
    operation();
  } catch (err) {
    caught = err;
  }
  assert(caught, `expected error containing ${expectedMessage}`);
  assert(
    String(caught?.message || caught).includes(expectedMessage),
    `expected error containing ${expectedMessage}, got ${caught?.message || caught}`
  );
}

function withFixture(files, operation) {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-architecture-'));
  try {
    for (const [relativePath, source] of Object.entries(files)) {
      const absolutePath = path.join(fixtureRoot, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, source, 'utf8');
    }
    return operation(fixtureRoot);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

function assertDependencyViolation(files, kind) {
  withFixture(files, (fixtureRoot) => {
    const violations = rendererDependencyViolations(fixtureRoot);
    assert(violations.length === 1, `expected one ${kind} violation, got ${JSON.stringify(violations)}`);
    assert(violations[0].kind === kind, `expected ${kind}, got ${violations[0].kind}`);
  });
}

function checkDependencyRules() {
  assertDependencyViolation({
    'renderer/features/chat/view.ts': "require('../knowledge/view');\n",
    'renderer/features/knowledge/view.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/features/chat/view.ts': "require('../../state');\n",
    'renderer/state.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/features/chat/view.ts': "require('../../app');\n",
    'renderer/app.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/shared/dom.ts': "require('../features/chat/view');\n",
    'renderer/features/chat/view.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/shared/dom.ts': "require('../state');\n",
    'renderer/state.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/state.ts': "require('./features/chat/view');\n",
    'renderer/features/chat/view.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/features/chat/view.ts': "require('./missing');\n"
  }, 'unresolved-relative-require');
  assertDependencyViolation({
    'renderer/features/chat/view.ts': "require('../../../src/ipc');\n",
    'src/ipc.ts': 'module.exports = {};\n'
  }, 'external-renderer-require');

  withFixture({
    'renderer/app.ts': [
      "require('./state');",
      "require('./shared/dom');",
      "require('./features/chat/view');",
      ''
    ].join('\n'),
    'renderer/state.ts': "require('./shared/dom');\n",
    'renderer/shared/dom.ts': "require('./format');\n",
    'renderer/shared/format.ts': 'module.exports = {};\n',
    'renderer/features/chat/view.ts': "require('./controller');\nrequire('../../shared/dom');\n",
    'renderer/features/chat/controller.ts': 'module.exports = {};\n'
  }, (fixtureRoot) => {
    const violations = rendererDependencyViolations(fixtureRoot);
    assert(violations.length === 0, `allowed dependency graph failed: ${JSON.stringify(violations)}`);
  });
}

function checkModuleApiContract() {
  withFixture({
    'renderer/features/chat/index.ts': [
      'function createChatFeature() {',
      '  function mount() {}',
      '  function render() {}',
      '  function bindEvents() {}',
      '  return { mount, render, bindEvents };',
      '}',
      'module.exports = { createChatFeature };',
      ''
    ].join('\n')
  }, (fixtureRoot) => {
    const sources = readRendererSources(fixtureRoot);
    assertRendererModuleApi(sources, {
      relativePath: 'renderer/features/chat/index.ts',
      factoryName: 'createChatFeature',
      members: ['mount', 'render', 'bindEvents']
    });
    assertThrows(
      () => assertRendererModuleApi(sources, {
        relativePath: 'renderer/features/chat/index.ts',
        factoryName: 'createKnowledgeFeature',
        members: []
      }),
      'renderer_factory_not_exported:renderer/features/chat/index.ts:createKnowledgeFeature'
    );
    assertThrows(
      () => assertRendererModuleApi(sources, {
        relativePath: 'renderer/features/chat/index.ts',
        factoryName: 'createChatFeature',
        members: ['missingMember']
      }),
      'renderer_factory_member_missing:renderer/features/chat/index.ts:createChatFeature:missingMember'
    );
  });
}

function checkSoleEntryContract() {
  withFixture({
    'scripts/build-renderer.ts': [
      'async function buildRendererApp(rootDir) {',
      '  return esbuild.build({',
      "    entryPoints: [path.join(rootDir, 'renderer', 'app.ts'), path.join(rootDir, 'renderer', 'other.ts')],",
      '    bundle: true,',
      "    format: 'iife',",
      "    platform: 'browser'",
      '  });',
      '}',
      ''
    ].join('\n')
  }, (fixtureRoot) => {
    assertThrows(() => assertSoleRendererEntry(fixtureRoot), 'renderer_entry_points_invalid');
  });
}

function checkChatAppBoundary(sources) {
  const appSource = sources.get('renderer/app.ts') || '';
  assert(
    /require\('\.\/features\/chat'\)/.test(appSource),
    'renderer Chat facade import missing'
  );
  assert(
    !/require\('\.\/features\/chat\/(?:history|rag|messages-view|view|controller|events)'\)/.test(appSource),
    'renderer app must not import Chat implementation modules'
  );
  assert(
    /chatFeature\.bindEvents\(\)/.test(appSource),
    'renderer app must delegate Chat event registration to the facade'
  );
  assert(
    !/#newThreadBtn|sessionRagEnabled|sessionDocTopK|sendChatBtn|chatFileInput|data-session-preset/.test(appSource),
    'renderer app still contains Chat-host event implementation'
  );
  assert(
    /window\.addEventListener\('resize'/.test(appSource)
      && /window\.addEventListener\('beforeunload'/.test(appSource)
      && /window\.addEventListener\('chat:citation-click'/.test(appSource),
    'renderer app must retain global Chat-adjacent listeners'
  );
}

function main() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-architecture-'));
  try {
    const rendererDir = path.join(fixtureRoot, 'renderer');
    fs.mkdirSync(rendererDir, { recursive: true });
    fs.writeFileSync(path.join(rendererDir, 'app.ts'), [
      "const row = { label: 'ready' };",
      'function run() {',
      '  console.log(window.location.href, row.label);',
      '  missingRendererName();',
      '}',
      'run();',
      ''
    ].join('\n'), 'utf8');

    const issues = unresolvedRendererIdentifiers(fixtureRoot);
    assert(issues.length === 1, `expected 1 unresolved identifier, got ${JSON.stringify(issues)}`);
    assert(issues[0].relativePath === 'renderer/app.ts', 'unresolved identifier path mismatch');
    assert(issues[0].line === 4, `unresolved identifier line mismatch: ${issues[0].line}`);
    assert(issues[0].column === 3, `unresolved identifier column mismatch: ${issues[0].column}`);
    assert(issues[0].name === 'missingRendererName', `unresolved identifier name mismatch: ${issues[0].name}`);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }

  const repoRoot = path.resolve(__dirname, '..', '..');
  const sources = readRendererSources(repoRoot);
  checkChatAppBoundary(sources);
  for (const [relativePath, names] of phase2OwnerContracts) {
    assertDeclarationOwners(sources, relativePath, names);
  }
  for (const [relativePath, names] of phase3OwnerContracts) {
    assertDeclarationOwners(sources, relativePath, names);
  }
  for (const [relativePath, names] of phase4OwnerContracts) {
    assertDeclarationOwners(sources, relativePath, names);
  }
  for (const [relativePath, names] of phase2ExportContracts) {
    assertExactExports(sources, relativePath, names);
  }
  for (const [relativePath, names] of phase3ExportContracts) {
    assertExactExports(sources, relativePath, names);
  }
  for (const [relativePath, names] of phase4ExportContracts) {
    assertExactExports(sources, relativePath, names);
  }
  for (const contract of phase3FactoryContracts) {
    assertRendererModuleApi(sources, contract);
  }
  for (const contract of phase4FactoryContracts) {
    assertRendererModuleApi(sources, contract);
  }
  assertRendererModuleApi(sources, {
    relativePath: 'renderer/shared/models.ts',
    factoryName: 'createModelService',
    members: [
      'fallbackModelId',
      'fallbackModelRecord',
      'availableModelRecords',
      'availableAdminModelRecords',
      'normalizeStoredModelMeta',
      'findModelRecord',
      'findAdminModelRecord',
      'agenticCapableModelRecords',
      'defaultAgenticModelId',
      'refreshRuntimeModels',
      'refreshAdminModelCatalog'
    ]
  });
  assertRendererModuleApi(sources, {
    relativePath: 'renderer/shared/jobs.ts',
    factoryName: 'createJobService',
    members: [
      'refreshJobs',
      'cancelSelectedJob',
      'isTerminalJobStatus',
      'activeJobCount',
      'vectorRebuildJobs',
      'vectorDrainJobs',
      'vectorJobs',
      'latestVectorRebuildJob',
      'latestVectorDrainJob',
      'activeVectorRebuildJob',
      'activeVectorDrainJob',
      'currentVectorJob'
    ]
  });
  const realIssues = unresolvedRendererIdentifiers(repoRoot);
  assert(
    realIssues.length === 0,
    `unresolved renderer identifiers:\n${JSON.stringify(realIssues, null, 2)}`
  );
  checkDependencyRules();
  checkModuleApiContract();
  checkSoleEntryContract();
  const realViolations = rendererDependencyViolations(repoRoot);
  assert(
    realViolations.length === 0,
    `renderer dependency violations:\n${JSON.stringify(realViolations, null, 2)}`
  );
  assertSoleRendererEntry(repoRoot);
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
