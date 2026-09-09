/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');
const {
  readRendererSources,
  rendererFilesContaining,
  rendererSourceText
} = require('./renderer-source-index');
const {
  literalRelativeRequires,
  unresolvedRendererIdentifiers,
  rendererDependencyViolations,
  assertSoleRendererEntry,
  assertRendererModuleApi
} = require('./renderer-architecture');
const {
  rendererDeclaration,
  commonJsExportNames,
  rendererFactoryMemberNames,
  rendererOwnedExecutableBindingNames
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

function assertExactFactoryMembers(sources, contract) {
  const actual = rendererFactoryMemberNames(
    sources,
    contract.relativePath,
    contract.factoryName
  ).sort();
  const expected = [...contract.members].sort();
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `renderer factory members mismatch:${contract.relativePath}:${contract.factoryName}:${JSON.stringify(actual)}`
  );
}

function factoryMemberNamesInOrder(sources, contract) {
  const source = rendererSourceText(sources, contract.relativePath);
  const sourceFile = ts.createSourceFile(
    contract.relativePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  let factory = null;
  function findFactory(node) {
    if (factory) return;
    if (ts.isFunctionDeclaration(node) && node.name?.text === contract.factoryName) {
      factory = node;
      return;
    }
    ts.forEachChild(node, findFactory);
  }
  findFactory(sourceFile);
  assert(factory?.body, `renderer factory missing:${contract.relativePath}:${contract.factoryName}`);

  const members = [];
  function visit(node) {
    if (node !== factory && ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && ts.isObjectLiteralExpression(node.expression)) {
      for (const property of node.expression.properties) {
        if (
          ts.isPropertyAssignment(property)
          || ts.isShorthandPropertyAssignment(property)
          || ts.isMethodDeclaration(property)
          || ts.isGetAccessorDeclaration(property)
          || ts.isSetAccessorDeclaration(property)
        ) {
          const name = property.name;
          if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) {
            members.push(String(name.text));
          }
        }
      }
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(factory.body);
  return members;
}

function assertExactFactoryMemberOrder(sources, contract) {
  const actual = factoryMemberNamesInOrder(sources, contract);
  assert(
    JSON.stringify(actual) === JSON.stringify(contract.members),
    `renderer factory member order mismatch:${contract.relativePath}:${contract.factoryName}:${JSON.stringify(actual)}`
  );
}

function assertExactDependencies(sources, relativePath, expectedRequests) {
  const source = rendererSourceText(sources, relativePath);
  const actual = literalRelativeRequires(relativePath, source).sort();
  const expected = [...expectedRequests].sort();
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `renderer module dependencies mismatch:${relativePath}:${JSON.stringify(actual)}`
  );
}

const phase5NonFunctionOwnerNames = new Set([
  'boundKnowledgeHosts', 'KNOWLEDGE_TAB_DEFS', 'KNOWLEDGE_TABS',
  'KNOWLEDGE_FRESHNESS_META', 'KNOWLEDGE_MANAGEMENT_META'
]);

function assertExactOwnedExecutableBindings(sources, relativePath, factoryName, ownerNames) {
  const actual = rendererOwnedExecutableBindingNames(sources, relativePath, factoryName).sort();
  const expected = ownerNames
    .filter((name) => !phase5NonFunctionOwnerNames.has(name))
    .sort();
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `renderer owned executable bindings mismatch:${relativePath}:${JSON.stringify(actual)}`
  );
}

const phase2OwnerContracts = [
  ['renderer/shared/format.ts', [
    'esc', 'escAttr', 'deepClone', 'formatTime', 'formatNumber', 'formatCharsCompact',
    'formatBytesCompact', 'isoToMs', 'safeDateLabel', 'parseStructuredText',
    'compactJsonPreview', 'parseTags', 'parseDelimitedValues', 'serializeDelimitedValues',
    'slugifyClient'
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
    'agenticEventErrorMessage', 'agenticEventIpcSequence', 'agenticMergeableDeltaEvent', 'agenticAlwaysRetainEvent',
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
    'activeVectorDrainJob', 'currentVectorJob', 'jobTone'
  ]],
  ['renderer/features/knowledge/view.ts', [
    'showKnowledgeNotice'
  ]],
  ['renderer/features/agentic/workspace.ts', [
    'agenticThreadModel', 'agenticModelLocked', 'resolveAgenticModelSelection'
  ]],
  ['renderer/features/agentic/run-controller.ts', [
    'hasDuplicateAgenticAttachment', 'addAgenticAttachmentFiles'
  ]],
  ['renderer/app.ts', [
    'bootstrap'
  ]]
];

const phase3OwnerContracts = [
  ['renderer/features/admin/navigation.ts', [
    'ADMIN_PAGE_GROUPS', 'ADMIN_PAGE_ALIASES', 'adminPageKeys',
    'normalizeAdminPage', 'adminNavigationHtml'
  ]],
  ['renderer/features/admin/settings-search.ts', [
    'ADMIN_SETTING_FIELDS', 'field', 'normalizeSearchText',
    'adminSettingById', 'searchAdminSettings', 'groupAdminSearchResults'
  ]],
  ['renderer/features/admin/draft-state.ts', ['createAdminDraftState']],
  ['renderer/features/admin/pages/ai-connection.ts', [
    'createAdminAiConnectionPage', 'aiConnectionModelMetaValue',
    'aiConnectionCurrentConfig', 'aiConnectionSettingsHtml',
    'aiConnectionEndpointsHtml', 'aiConnectionTokenHtml', 'aiConnectionHtml',
    'renderAiConnectionModelCatalog', 'renderAiConnectionTokenMeta',
    'renderAiConnectionStatus'
  ]],
  ['renderer/features/admin/pages/retrieval.ts', [
    'createAdminRetrievalPage', 'retrievalSettingsHtml',
    'retrievalAdvancedHtml', 'retrievalPageHtml', 'renderRetrievalHints',
    'renderRetrievalStatus'
  ]],
  ['renderer/features/admin/pages/operations.ts', [
    'createAdminOperationsPage', 'operationsMaintenanceHtml',
    'operationsJobsHtml', 'operationsPageHtml', 'renderOperationsStatus'
  ]],
  ['renderer/features/admin/pages/records.ts', [
    'createAdminRecordsPage', 'recordsMiniStatHtml', 'recordsStructuredSummary',
    'recordsStructuredScalarHtml', 'recordsStructuredValueHtml',
    'recordsRoleLabel', 'recordsContentText', 'recordsContentPreview',
    'recordsMessageContentHtml', 'recordsMetadataHtml',
    'recordsMessageReviewHtml', 'resolveRecordsReviewThreadId',
    'buildRecordsReviewTurns', 'recordsTurnMessageHtml',
    'recordsTurnReviewHtml', 'renderRecordsHistoryReview',
    'selectRecordsHistoryReviewThread', 'recordsLoggingHtml',
    'recordsPageHtml', 'renderRecordsStatus'
  ]],
  ['renderer/features/admin/config-form.ts', [
    'createAdminConfigForm', 'bytesToAdminMegabytes', 'previewMegabytesToBytes',
    'ensureMegabytesToBytes', 'ensurePositiveInt', 'ensureUnitNumber',
    'previewPositiveInt', 'previewUnitNumber', 'trackedFieldById',
    'readTrackedFieldValue', 'writeTrackedFieldValue',
    'readTrackedFieldValues', 'captureTrackedBaseline',
    'setTrackedFieldError', 'validateTrackedField', 'trackConfigField',
    'adminApiPathDefaults',
    'adminApiPaths', 'readAdminApiPath', 'buildAdminApiPathsFromForm',
    'currentProfileId', 'syncAdminRangePair', 'syncConfigForm', 'resetConfigDraft',
    'readConfigForm', 'buildModelCatalogRequestFromForm'
  ]],
  ['renderer/features/admin/agentic-admin.ts', ['createAgenticAdminView']],
  ['renderer/features/admin/pages/skills.ts', [
    'createAdminSkillsPage', 'adminSkillKey', 'adminSkillByKey',
    'filteredAdminSkills', 'adminSkillRowHtml', 'defaultSkillTemplate',
    'adminSkillEditorHtml', 'adminSkillPackSummaryHtml', 'adminSkillsHtml',
    'renderAdminSkills'
  ]],
  ['renderer/features/admin/pages/mcp.ts', [
    'createAdminMcpPage', 'mcpCurrentConfig', 'defaultAgenticMcpSettings',
    'adminAgenticMcpJson', 'adminAgenticMcpSecretWarning',
    'updateAdminMcpSecretWarning', 'adminAgenticMcpStatusHtml',
    'adminMcpConfig', 'adminMcpServersFromConfig', 'adminMcpStatusById',
    'adminMcpInstalledRows', 'adminMcpStatusLabel', 'adminMcpMetricLine',
    'adminMcpInstalledRowHtml', 'adminMcpManualFormHtml',
    'adminMcpManifestFormHtml', 'adminMcpSelectedRow', 'adminMcpRowById',
    'adminMcpDetailsHtml', 'adminMcpManagementHtml', 'renderAdminMcpPanel',
    'renderAdminMcpUi'
  ]],
  ['renderer/features/admin/pages/agent-runtime.ts', [
    'createAdminAgentRuntimePage', 'adminAgenticRuntimeHtml',
    'adminAgenticProcessesHtml', 'renderAdminAgenticRuntimeStatus',
    'adminAgenticToolsHtml'
  ]],
  ['renderer/features/admin/jobs-view.ts', [
    'createAdminJobsView', 'metricCardHtml', 'adminMiniStatHtml',
    'formatJobProgress', 'formatCompactJobDuration', 'vectorJobMetric',
    'formatVectorJobThroughput', 'summarizeJobStats', 'filteredJobs',
    'embeddingProviderLabel', 'renderAdminVectorStatus',
    'renderAdminVectorProgress', 'renderOpsSummary',
    'renderJobs', 'setJobControls', 'renderRawJobs', 'renderCancelError'
  ]],
  ['renderer/features/admin/view.ts', [
    'createAdminView', 'adminPageByKey', 'adminPageTitle',
    'adminCommandBarHtml', 'adminSearchResultsHtml', 'renderAdminDraftState',
    'mountAdminView', 'renderAdminUi',
    'renderAdminOverview', 'renderAdminModelCatalog', 'renderTokenMeta',
    'selectHistoryReviewThread', 'renderAdminHistoryReview',
    'showAdminNotice', 'renderAdminView'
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
  ['renderer/shared/jobs.ts', ['createJobService', 'jobTone']]
];

const phase3ExportContracts = [
  ['renderer/features/admin/navigation.ts', [
    'ADMIN_PAGE_GROUPS', 'adminNavigationHtml', 'adminPageKeys',
    'normalizeAdminPage'
  ]],
  ['renderer/features/admin/settings-search.ts', [
    'ADMIN_SETTING_FIELDS', 'adminSettingById', 'groupAdminSearchResults',
    'searchAdminSettings'
  ]],
  ['renderer/features/admin/draft-state.ts', ['createAdminDraftState']],
  ['renderer/features/admin/pages/ai-connection.ts', ['createAdminAiConnectionPage']],
  ['renderer/features/admin/pages/retrieval.ts', ['createAdminRetrievalPage']],
  ['renderer/features/admin/pages/operations.ts', ['createAdminOperationsPage']],
  ['renderer/features/admin/pages/records.ts', ['createAdminRecordsPage']],
  ['renderer/features/admin/config-form.ts', [
    'createAdminConfigForm', 'previewMegabytesToBytes',
    'previewPositiveInt', 'previewUnitNumber', 'syncAdminRangePair'
  ]],
  ['renderer/features/admin/agentic-admin.ts', ['createAgenticAdminView']],
  ['renderer/features/admin/pages/skills.ts', ['createAdminSkillsPage']],
  ['renderer/features/admin/pages/mcp.ts', ['createAdminMcpPage']],
  ['renderer/features/admin/pages/agent-runtime.ts', ['createAdminAgentRuntimePage']],
  ['renderer/features/admin/jobs-view.ts', ['createAdminJobsView']],
  ['renderer/features/admin/view.ts', ['createAdminView']],
  ['renderer/features/admin/controller.ts', ['createAdminController']],
  ['renderer/features/admin/events.ts', ['bindAdminEvents']],
  ['renderer/features/admin/index.ts', ['createAdminFeature']]
];

const phase3DependencyContracts = [
  ['renderer/features/admin/navigation.ts', ['../../shared/format']],
  ['renderer/features/admin/settings-search.ts', ['./navigation']],
  ['renderer/features/admin/draft-state.ts', []],
  ['renderer/features/admin/pages/ai-connection.ts', ['../../../shared/format']],
  ['renderer/features/admin/pages/retrieval.ts', [
    '../../../shared/attachments', '../../../shared/dom', '../../../shared/format'
  ]],
  ['renderer/features/admin/pages/operations.ts', []],
  ['renderer/features/admin/agentic-admin.ts', [
    './pages/agent-runtime', './pages/mcp', './pages/skills'
  ]],
  ['renderer/features/admin/pages/skills.ts', ['../../../shared/format']],
  ['renderer/features/admin/pages/mcp.ts', ['../../../shared/format']],
  ['renderer/features/admin/pages/agent-runtime.ts', ['../../../shared/format']],
  ['renderer/features/admin/pages/records.ts', ['../../../shared/format']],
  ['renderer/features/admin/view.ts', ['../../shared/dom', '../../shared/format']],
  ['renderer/features/admin/index.ts', [
    '../../shared/dom', './agentic-admin', './config-form', './controller',
    './draft-state', './events', './jobs-view', './navigation',
    './pages/ai-connection', './pages/operations', './pages/records',
    './pages/retrieval', './settings-search', './view'
  ]]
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
  ['renderer/features/chat/smoke-hook.ts', [
    'createChatSmokeHook', 'chatSmokeRenderHookEnabled',
    'installChatSmokeRenderHook'
  ]],
  ['renderer/features/chat/index.ts', ['createChatFeature', 'renderChatFeature']]
];

const phase4ExportContracts = [
  ['renderer/features/chat/history.ts', ['createChatHistory']],
  ['renderer/features/chat/rag.ts', ['createChatRag']],
  ['renderer/features/chat/messages-view.ts', ['createChatMessagesView']],
  ['renderer/features/chat/view.ts', ['createChatView']],
  ['renderer/features/chat/controller.ts', ['createChatController']],
  ['renderer/features/chat/events.ts', ['bindChatEvents']],
  ['renderer/features/chat/smoke-hook.ts', ['createChatSmokeHook']],
  ['renderer/features/chat/index.ts', ['createChatFeature']]
];

const phase5OwnerContracts = [
  ['renderer/features/knowledge/review.ts', 'createKnowledgeReview', [
    'createKnowledgeReview', 'activeMaterializedDocForRaw',
    'typeFromPath', 'docByPath', 'isStackMode', 'setMobilePane',
    'activeMaterializeStreamForRaw', 'normalizeWikiChangeSetItem',
    'normalizeWikiChangeSet', 'rememberWikiChangeSet',
    'hydrateWikiChangeSetCurrentDocs', 'resetToRawSourceDetail',
    'renderWikiChangeSetPreview', 'wikiChangeBodyPreview',
    'wikiChangeLineStats', 'renderWikiLegacyCoverageReview',
    'renderWikiCoverageReview', 'renderWikiMaterializeChangeSetReview',
    'renderWikiLegacyChangeSetReview', 'renderWikiChangeSetReview',
    'collectMaterializedDoc', 'findWikiChangeSet', 'collectWikiChangeSetDraft'
  ]],
  ['renderer/features/knowledge/layout.ts', 'createKnowledgeLayout', [
    'createKnowledgeLayout', 'preferenceStorage', 'clampExplorerWidth',
    'persist', 'hydrate', 'setExplorerWidth', 'toggleExplorer',
    'toggleExplorerDrawer', 'toggleDocumentInfo', 'closeOverlays'
  ]],
  ['renderer/features/knowledge/library.ts', 'createKnowledgeLibrary', [
    'createKnowledgeLibrary', 'preferenceStorage', 'readJson', 'write', 'hydrate', 'normalizePaths',
    'preferredDocument', 'rememberSelection', 'rememberReaderScroll', 'readerScrollFor',
    'isFavorite', 'toggleFavorite', 'rememberRecent', 'captureCatalogReturnState',
    'openReader', 'returnToCatalog', 'rewritePath', 'removePaths',
    'moveSearchSelection', 'resetSearchSelection', 'searchResultRows'
  ]],
  ['renderer/features/knowledge/catalog.ts', 'createKnowledgeCatalog', [
    'createKnowledgeCatalog', 'wikiRows', 'wikiPathParts', 'collectionPathForDoc',
    'collectionLabel', 'collectionEntries', 'catalogRows', 'navTitle', 'navButton',
    'renderNavigation', 'formatUpdated', 'freshnessMeta', 'renderCatalogRow',
    'renderCatalog', 'renderAskBlock', 'renderCatalogUtility'
  ]],
  ['renderer/features/knowledge/tree.ts', 'createKnowledgeTree', [
    'createKnowledgeTree', 'wikiSearchMatches', 'wikiPageCategory',
    'requestMoreWikiTreeDocs', 'requestMoreWikiFilterDocs',
    'wikiSortOrder', 'wikiPagePathDepth', 'compareWikiSidebarRows',
    'wikiAvailableCategories', 'renderWikiCategoryOptions',
    'nextWikiSortOrderForCategory', 'wikiSortablePagesForCategory',
    'filteredWikiRawDocs', 'filteredWikiPages', 'isAdminWikiSystemPath',
    'isGeneratedWikiPath', 'canEditWikiDoc', 'canDeleteWikiDoc',
    'wikiDocs', 'wikiFolders', 'wikiTreeLayer', 'wikiTreeRootPath',
    'normalizeWikiTreeParentPath', 'wikiTreeCacheKey',
    'wikiTreeChildrenForPath', 'isWikiTreePathLoading', 'wikiTreePathError',
    'mergeWikiDocs', 'mergeWikiFolders', 'mergeWikiRowsByPath',
    'wikiPathLayer', 'wikiParentFolderPathForDoc', 'wikiTreeAncestorPaths',
    'wikiTreeRefreshPathsForDocMove', 'removeWikiDocPathFromState',
    'wikiTreeLoadedDocCount', 'wikiTreeHasMoreDocs', 'wikiTreeNextPageOffset',
    'cacheWikiTreeChildren', 'knowledgeTreeLoadMoreSentinel',
    'knowledgeFilterLoadMoreSentinel', 'handleKnowledgeTreeScroll',
    'wikiFilterModeActive', 'wikiFilterSearchQuery', 'wikiFilterCacheKey',
    'wikiFilterCache', 'wikiFilterLoading', 'wikiFilterError',
    'wikiRowsForLayer', 'wikiDocByPath', 'wikiTreeLeafTitle',
    'wikiTreePathParts', 'createWikiTreeNode', 'wikiTreeNodeKey',
    'wikiTreeNodeExpanded', 'wikiFolderDescendantDocCount', 'buildWikiTree',
    'wikiTreeCountCache', 'wikiTreePageCount', 'createWikiTreeRenderContext',
    'compareWikiTreePages', 'wikiDocFolderPath', 'wikiDocFileName',
    'wikiFolderParentPath', 'canMoveWikiDoc', 'wikiMoveSelectionSet',
    'isWikiMoveDocSelected', 'setWikiMoveDocSelected',
    'selectedWikiMoveDocs', 'selectedWikiDeleteDocs',
    'clearWikiMoveSelection', 'openWikiFolderDraft',
    'openWikiFolderMoveDraft', 'activeWikiFolderDraft',
    'activeWikiFolderMoveDraft', 'wikiFolderDraftTargetPath',
    'wikiFolderMoveTargetPath', 'rewriteWikiPathPrefix',
    'rewriteWikiTreeCollapsedPathPrefix', 'removeWikiTreeCollapsedPathPrefix',
    'rewriteWikiClientPathState', 'removeWikiClientPathState',
    'knowledgeListTabFromElement', 'captureKnowledgeListScroll',
    'restoreKnowledgeListScroll', 'renderWikiFolderDraftPanel',
    'renderWikiFolderMoveOptions', 'renderWikiFolderMovePanel',
    'renderWikiFolderOptions', 'renderWikiMoveControl', 'renderWikiBulkMoveBar',
    'wikiSelectionModeEnabled', 'renderWikiSelectionModeToggle',
    'renderWikiTreeDocActions', 'renderWikiTreeLeaf',
    'renderWikiTreeFolderActions', 'wikiTreeRenderedPageLimit',
    'renderWikiTreeOverflow', 'renderWikiTreeLoadMoreRow',
    'renderWikiFilterLoadMoreRow', 'wikiLazyTreeFolderExpanded',
    'renderWikiTreeLoadingRow', 'renderWikiTreeErrorRow',
    'renderLazyWikiFolder', 'renderLazyWikiTree', 'renderWikiTreeNode',
    'renderWikiStructureList', 'renderWikiNavigatorFilters'
  ]],
  ['renderer/features/knowledge/editor.ts', 'createKnowledgeEditor', [
    'createKnowledgeEditor', 'wikiStatCount', 'wikiRawSourceLimitChars',
    'editorSourceDisplayTitle',
    'renderWikiRawBodySizeMeter', 'updateWikiRawBodySizeMeter',
    'wikiDocFreshnessStatus', 'wikiDocManagementMode',
    'renderWikiFreshnessBadge', 'renderWikiManagementBadge',
    'wikiSourceDraftState', 'wikiSourceDraftValue', 'wikiSourceDraftIsDirty',
    'hasDirtyWikiSourceDrafts', 'wikiEditorSessionKey',
    'serializedWikiEditorPayload', 'captureWikiEditorBaseline',
    'wikiEditorFormIsDirty', 'rememberWikiEditorDraftFromForm',
    'clearWikiEditorBaseline', 'rememberWikiSourceDraft',
    'clearWikiSourceDraft', 'syncWikiSourceDirtyUi', 'discardWikiSourceDraft',
    'confirmWikiSourceNavigation', 'isKnowledgeStackMode', 'isExplorerDrawerMode',
    'setKnowledgeMobilePane', 'currentKnowledgeMobilePane',
    'chipFieldKindForId', 'chipFieldPrefix', 'chipFieldLimitForId',
    'chipFieldValuesFromId', 'renderChipItemsHtml',
    'renderKnowledgeMobileBackButton', 'clearWikiEditorMode',
    'wikiDocSourceLinks', 'renderWikiRawToolbar', 'wikiEditButtonHtml',
    'wikiDeleteButtonHtml', 'wikiSaveCancelButtonsHtml',
    'renderWikiDocActionStrip', 'renderWikiDocBody', 'wikiDetailFormPayload',
    'wikiTypeFromPath', 'wikiSourceEditorValue'
  ]],
  ['renderer/features/knowledge/import.ts', 'createKnowledgeImport', [
    'createKnowledgeImport', 'wikiImportJobs', 'wikiKbImportJobs',
    'synchronizeVectorStateForImport', 'showKnowledgeImportNotice',
    'clearEditorModeAfterImport', 'refreshKnowledgeAfterImport',
    'renderKnowledgeSummaryAfterImport', 'renderKnowledgeSidebarAfterImport',
    'onMarkdownImportCompleted', 'onKbImportCompleted',
    'latestWikiImportJob', 'activeWikiImportJob',
    'latestCompletedWikiImportJob', 'currentWikiImportPanelJob',
    'latestWikiKbImportJob', 'activeWikiKbImportJob',
    'latestCompletedWikiKbImportJob', 'currentWikiKbImportPanelJob',
    'parseWikiImportError', 'wikiImportErrorMessage', 'wikiImportStatusLabel',
    'formatWikiImportProgress', 'summarizeWikiImportStats',
    'wikiImportCompletionMessage', 'wikiKbImportErrorMessage',
    'wikiKbImportStatusLabel', 'formatWikiKbImportProgress',
    'summarizeWikiKbImportStats', 'wikiKbImportCompletionMessage',
    'wikiImportFolderName', 'wikiImportDefaultTargetPath',
    'renderWikiImportStatusHtml', 'renderWikiImportStatusPillHtml',
    'renderWikiImportActionsHtml', 'syncWikiImportControlsState',
    'renderWikiImportStatus', 'renderKbZipStatusHtml',
    'renderKbZipStatusPillHtml', 'renderKbZipPanel', 'renderKbZipStatus',
    'renderWikiImportPanel', 'renderImportStatusHtml', 'currentImportJob',
    'currentKbImportJob', 'synchronizeKnowledgeJobs',
    'syncWikiImportState', 'syncWikiKbImportState'
  ]],
  ['renderer/features/knowledge/add-data.ts', 'createKnowledgeAddData', [
    'createKnowledgeAddData', 'initialState', 'active', 'open', 'close', 'setMode',
    'readFiles', 'setPasteDraft', 'reviewRows', 'setCandidateIncluded', 'goTo',
    'back', 'markProgress', 'markResult', 'setOrganization', 'setGrouping',
    'setCombinedTitle', 'rememberChangeSetResult', 'renderModeButton',
    'renderCandidateRows', 'renderStepBody', 'currentStepCanContinue',
    'renderStepActions', 'renderWorkspace'
  ]],
  ['renderer/features/knowledge/view.ts', 'createKnowledgeView', [
    'createKnowledgeView', 'ensureSelectedDocumentDetail', 'mountKnowledgeView',
    'syncWikiLayout', 'firstWikiDocForTab',
    'selectedWikiDocForTab', 'showKnowledgeNotice', 'wikiDateOnlyLabel', 'renderKnowledgeSummary',
    'wikiTabCount', 'renderWikiTabSwitch', 'wikiSourceTitleComparable',
    'wikiRawTitleLooksLikeFileName', 'wikiTitleLooksLikeFileName',
    'wikiPageDisplayTitle', 'wikiSourceDisplayTitle', 'wikiMarkdownPreview',
    'wikiExtractLinks', 'wikiDocOutlinks', 'wikiDocBacklinks',
    'renderWikiInlineTags', 'focusInputById', 'restoreInputFocusAfterRender',
    'focusWikiFolderDraftName', 'unmountWikiMarkdownHosts',
    'normalizeWikiReaderHeading', 'wikiReaderPresentationMarkdown',
    'renderWikiMarkdownHosts', 'setKnowledgeDetailHtml',
    'renderWikiPendingChangeSetsPanel', 'renderWikiSystemMaintenancePanel',
    'renderMaterializedDocEditor', 'renderWikiSourceReadHeader',
    'renderWikiDocContextSection', 'renderWikiDocContextPanel',
    'wikiLintSummaryText', 'renderWikiLintPanel', 'wikiSourceLinkIsStale',
    'wikiDocumentHeadings', 'wikiReadingMinutes', 'renderWikiReaderBreadcrumb',
    'renderWikiDocumentInfoDrawer', 'renderWikiReaderUtility', 'renderWikiReadDetail',
    'renderWikiEditorDetail', 'renderWikiDocDetail', 'renderWikiDocRelations',
    'renderKnowledgeLibrarySkeleton', 'renderWikiSearchResults',
    'renderWikiExplorer', 'renderSourceExplorer',
    'renderWikiKnowledgeWorkbench', 'renderAddDataChangeSetReviews',
    'renderAddDataWorkspace', 'renderKnowledgeWorkbench',
    'renderKnowledgeView', 'renderKnowledgeImportStatuses'
  ]],
  ['renderer/features/knowledge/controller.ts', 'createKnowledgeController', [
    'createKnowledgeController', 'knowledgeAppApi', 'cacheWikiDocDetail',
    'loadWikiTreeChildren', 'reloadWikiTreePaths',
    'refreshWikiStateAfterDocMove', 'refreshWikiStateAfterDocBulkMove',
    'refreshWikiStateAfterDocBulkDelete', 'loadMoreWikiTreeDocs',
    'loadWikiFilterDocs', 'ensureWikiFilterDocs', 'loadMoreWikiFilterDocs',
    'loadWikiDocDetail', 'refreshSelectedWikiDocDetail',
    'refreshWikiChangeSets', 'wikiDirectCreateDraftFromSource',
    'wikiDirectSourceProvenance', 'expandedWikiTreePaths',
    'rehydrateExpandedWikiTreePaths', 'refreshWikiState', 'syncVectorState',
    'refreshKbStats', 'handleWikiMaterializeStream', 'runWikiAction',
    'friendlyWikiErrorMessage', 'mergeWikiDocIntoState',
    'saveWikiRawSourceEditor', 'materializeWikiRawSource',
    'cancelWikiMaterialize', 'openWikiChangeSet', 'applyWikiChangeSet',
    'rejectWikiChangeSet', 'draftWikiEditWithLlm',
    'runWikiLint', 'canCancelWikiMaterialize',
    'synchronizeKnowledgeControllerJobs', 'getWikiDocument',
    'createWikiDocument', 'onWikiDraftSaved', 'openWikiDocument',
    'moveWikiDocument', 'bulkMoveWikiDocuments',
    'bulkDeleteWikiDocuments', 'exportWikiKbZip', 'importWikiKbZip',
    'selectWikiImportFolder', 'startWikiMarkdownImport',
    'startBlankWikiFromAddData', 'openKnowledgeAddDataResult',
    'saveAddDataSourceCandidates', 'submitKnowledgeAddData',
    'advanceKnowledgeAddData', 'onMarkdownImportCompleted',
    'onKbImportCompleted',
    'saveWikiFolderDraft', 'createWikiFolder', 'renameWikiFolder',
    'moveWikiFolder', 'deleteWikiFolder', 'reorderWikiDocuments',
    'createWikiRawSource', 'createWikiChangeSetFromSource',
    'saveWikiDocument', 'deleteWikiDocument', 'saveWikiMaterializedDocument',
    'cancelKnowledgeJob', 'handoffToAssistant'
  ]],
  ['renderer/features/knowledge/events.ts', 'bindKnowledgeEvents', [
    'boundKnowledgeHosts', 'bindKnowledgeEvents', 'trapAddDataFocus',
    'synchronizeAddDataChangeSetResult', 'applyPanelWidth', 'setEditorPropertiesOpen',
    'focusKnowledgeControlAfterRender', 'focusDrawerTrigger', 'focusAddDataControl',
    'synchronizeWikiDocumentSearch', 'currentWikiSearchResults',
    'revealKnowledgeCitationSource', 'finishPanelResize'
  ]],
  ['renderer/features/knowledge/index.ts', 'createKnowledgeFeature', [
    'KNOWLEDGE_TAB_DEFS', 'KNOWLEDGE_TABS', 'KNOWLEDGE_FRESHNESS_META',
    'KNOWLEDGE_MANAGEMENT_META', 'knowledgeDocDetailCache',
    'knowledgePathLeaf', 'knowledgeLintFindings', 'createKnowledgeFeature',
    'bindKnowledgeFeatureEvents'
  ]]
];

const phase5ExportContracts = [
  ['renderer/features/knowledge/review.ts', ['createKnowledgeReview']],
  ['renderer/features/knowledge/layout.ts', ['createKnowledgeLayout']],
  ['renderer/features/knowledge/library.ts', ['createKnowledgeLibrary']],
  ['renderer/features/knowledge/catalog.ts', ['createKnowledgeCatalog']],
  ['renderer/features/knowledge/tree.ts', ['createKnowledgeTree']],
  ['renderer/features/knowledge/editor.ts', ['createKnowledgeEditor']],
  ['renderer/features/knowledge/import.ts', ['createKnowledgeImport']],
  ['renderer/features/knowledge/add-data.ts', ['createKnowledgeAddData']],
  ['renderer/features/knowledge/view.ts', ['createKnowledgeView']],
  ['renderer/features/knowledge/controller.ts', ['createKnowledgeController']],
  ['renderer/features/knowledge/events.ts', ['bindKnowledgeEvents']],
  ['renderer/features/knowledge/index.ts', ['createKnowledgeFeature']]
];

const phase5FactoryContracts = [
  {
    relativePath: 'renderer/features/knowledge/review.ts',
    factoryName: 'createKnowledgeReview',
    members: [
      'activeMaterializedDocForRaw', 'activeMaterializeStreamForRaw',
      'normalizeChangeSetItem', 'normalizeChangeSet', 'rememberChangeSet',
      'hydrateCurrentDocs', 'resetToRawSourceDetail', 'renderChangeSetPreview',
      'renderChangeSetReview', 'collectMaterializedDoc', 'findChangeSet',
      'collectChangeSetDraft', 'hasDirtyDrafts', 'clearDirtyDrafts',
      'setItemIncluded', 'includedItemIds', 'setOmissionAccepted',
      'acceptedOmissionIds', 'coverageBlockReason', 'buildApplyPayload',
      'clearDraft', 'isSingleMaterializeChangeSet'
    ]
  },
  {
    relativePath: 'renderer/features/knowledge/layout.ts',
    factoryName: 'createKnowledgeLayout',
    members: [
      'hydrate', 'setExplorerWidth', 'toggleExplorer',
      'toggleExplorerDrawer', 'toggleDocumentInfo', 'closeOverlays'
    ]
  },
  {
    relativePath: 'renderer/features/knowledge/library.ts',
    factoryName: 'createKnowledgeLibrary',
    members: [
      'hydrate', 'preferredDocument', 'rememberSelection', 'rememberReaderScroll',
      'readerScrollFor', 'isFavorite', 'toggleFavorite', 'rememberRecent',
      'captureCatalogReturnState', 'openReader', 'returnToCatalog', 'rewritePath',
      'removePaths', 'moveSearchSelection', 'resetSearchSelection', 'searchResultRows'
    ]
  },
  {
    relativePath: 'renderer/features/knowledge/catalog.ts',
    factoryName: 'createKnowledgeCatalog',
    members: [
      'rows', 'navigation', 'catalog', 'catalogUtility', 'askBlock',
      'collectionLabel', 'collectionPathForDoc'
    ]
  },
  {
    relativePath: 'renderer/features/knowledge/tree.ts',
    factoryName: 'createKnowledgeTree',
    members: [
      'pageCategory', 'sortOrder', 'sortablePagesForCategory', 'canEditDoc',
      'canDeleteDoc', 'docs', 'folders', 'treeLayer', 'pathLayer', 'docByPath',
      'treeAncestorPaths', 'treeRefreshPathsForDocMove', 'rowsForLayer',
      'cacheTreeChildren', 'removeDocPathFromState', 'rewriteClientPathState',
      'removeClientPathState', 'openFolderDraft', 'openFolderMoveDraft',
      'selectedMoveDocs', 'selectedDeleteDocs', 'clearMoveSelection',
      'renderStructureList', 'renderNavigatorFilters', 'handleTreeScroll',
      'initialPageRenderLimit', 'nodePageRenderLimit', 'filterPageLimit',
      'availableCategories', 'renderCategoryOptions', 'nextSortOrderForCategory',
      'filteredRawDocs', 'filteredPages', 'isAdminSystemPath', 'isGeneratedPath',
      'treeRootPath', 'normalizeTreeParentPath', 'treeCacheKey',
      'treeChildrenForPath', 'isTreePathLoading', 'mergeDocs', 'mergeRowsByPath',
      'parentFolderPathForDoc', 'treeLoadedDocCount', 'treeHasMoreDocs',
      'treeNextPageOffset', 'filterModeActive', 'filterSearchQuery',
      'filterCacheKey', 'filterCache', 'filterLoading',
      'folderDescendantDocCount', 'docFileName', 'setMoveDocSelected',
      'activeFolderDraft', 'activeFolderMoveDraft', 'folderDraftTargetPath',
      'folderMoveTargetPath', 'removeTreeCollapsedPathPrefix',
      'captureListScroll', 'restoreListScroll', 'renderFolderDraftPanel',
      'renderFolderMovePanel', 'renderFolderOptions', 'renderMoveControl',
      'renderBulkMoveBar', 'selectionModeEnabled', 'renderSelectionModeToggle'
    ]
  },
  {
    relativePath: 'renderer/features/knowledge/editor.ts',
    factoryName: 'createKnowledgeEditor',
    members: [
      'statCount', 'rawSourceLimitChars', 'renderRawBodySizeMeter',
      'updateRawBodySizeMeter', 'docFreshnessStatus', 'docManagementMode',
      'sourceDraftIsDirty', 'rememberEditorDraftFromForm', 'clearEditorMode',
      'clearEditorBaseline', 'confirmNavigation', 'isStackMode', 'isExplorerDrawerMode', 'setMobilePane',
      'chipFieldLimitForId', 'chipFieldValuesFromId', 'renderChipItemsHtml',
      'detailFormPayload', 'typeFromPath', 'docSourceLinks', 'sourceEditorValue',
      'renderFreshnessBadge', 'renderManagementBadge', 'sourceDraftState',
      'hasDirtySourceDrafts', 'editorSessionKey', 'captureEditorBaseline',
      'editorFormIsDirty', 'rememberSourceDraft', 'clearSourceDraft',
      'syncSourceDirtyUi', 'currentMobilePane', 'renderMobileBackButton',
      'renderRawToolbar', 'renderDocActionStrip', 'renderDocBody'
    ]
  },
  {
    relativePath: 'renderer/features/knowledge/import.ts',
    factoryName: 'createKnowledgeImport',
    members: [
      'importErrorMessage', 'kbImportErrorMessage', 'renderImportPanel',
      'renderImportStatus', 'renderKbZipPanel', 'renderKbZipStatus',
      'synchronizeJobs', 'syncImportState', 'syncKbImportState',
      'renderImportStatusHtml', 'renderKbZipStatusHtml', 'currentImportJob', 'currentKbImportJob'
    ]
  },
  {
    relativePath: 'renderer/features/knowledge/add-data.ts',
    factoryName: 'createKnowledgeAddData',
    members: [
      'open', 'close', 'setMode', 'readFiles', 'setPasteDraft', 'reviewRows',
      'setCandidateIncluded', 'goTo', 'back', 'markProgress', 'markResult',
      'setOrganization', 'setGrouping', 'setCombinedTitle', 'rememberChangeSetResult',
      'active', 'renderWorkspace'
    ]
  },
  {
    relativePath: 'renderer/features/knowledge/view.ts',
    factoryName: 'createKnowledgeView',
    members: [
      'mount', 'render', 'showNotice', 'renderSummary', 'renderWorkbench',
      'setDetailHtml', 'renderMarkdownHosts', 'refreshInputFocus',
      'restoreInputFocus', 'syncLayout', 'renderImportStatuses',
      'renderAddDataWorkspace', 'sourceDisplayTitle'
    ]
  },
  {
    relativePath: 'renderer/features/knowledge/controller.ts',
    factoryName: 'createKnowledgeController',
    members: [
      'getDocument', 'createDocument', 'onDraftSaved', 'openDocument',
      'loadTreeChildren', 'loadMoreTreeDocs', 'loadMoreFilterDocs',
      'loadDocument', 'refreshSelectedDocument', 'refreshChangeSets',
      'refresh', 'refreshStats', 'runAction', 'saveRawSource',
      'materializeRawSource', 'cancelMaterialize', 'openChangeSet',
      'applyChangeSet', 'rejectChangeSet', 'draftEditWithLlm',
      'runLint', 'handleMaterializeStream',
      'ensureFilterDocs', 'canCancelMaterialize', 'synchronizeJobs',
      'moveDocument', 'bulkMoveDocuments',
      'bulkDeleteDocuments', 'exportKbZip', 'importKbZip',
      'selectImportFolder', 'startMarkdownImport', 'createFolder',
      'advanceAddData', 'submitAddData', 'startBlankWikiFromAddData',
      'openAddDataResult', 'onMarkdownImportCompleted', 'onKbImportCompleted',
      'renameFolder', 'moveFolder', 'deleteFolder', 'reorderDocuments',
      'createRawSource', 'createChangeSetFromSource', 'saveDocument',
      'deleteDocument', 'saveMaterializedDocument', 'cancelJob', 'handoffToAssistant'
    ]
  },
  {
    relativePath: 'renderer/features/knowledge/index.ts',
    factoryName: 'createKnowledgeFeature',
    members: [
      'mount', 'render', 'bindEvents', 'showNotice', 'confirmNavigation',
      'isStackMode', 'isExplorerDrawerMode', 'setMobilePane', 'statCount', 'docSourceLinks',
      'typeFromPath', 'getDocument', 'createDocument', 'onDraftSaved',
      'openDocument', 'renderSummary', 'synchronizeJobs', 'refresh',
      'refreshStats', 'handleMaterializeStream', 'clearEditorMode',
      'loadDocument', 'renderWorkbench'
    ]
  }
];

const phase5DependencyContracts = [
  ['renderer/features/knowledge/review.ts', ['../../../src/wikiChangeSetReviewState']],
  ['renderer/features/knowledge/layout.ts', []],
  ['renderer/features/knowledge/library.ts', []],
  ['renderer/features/knowledge/catalog.ts', []],
  ['renderer/features/knowledge/tree.ts', []],
  ['renderer/features/knowledge/editor.ts', []],
  ['renderer/features/knowledge/import.ts', []],
  ['renderer/features/knowledge/add-data.ts', []],
  ['renderer/features/knowledge/view.ts', []],
  ['renderer/features/knowledge/controller.ts', []],
  ['renderer/features/knowledge/events.ts', []],
  ['renderer/features/knowledge/index.ts', [
    './review', './layout', './library', './catalog', './tree', './editor', './import', './add-data', './view', './controller', './events'
  ]]
];

const phase6OwnerContracts = [
  ['renderer/features/agentic/transcript.ts', 'createAgenticTranscript', [
    'agenticAppendSegmentText', 'agenticCommandFromPrompt', 'agenticCommandFromRun',
    'agenticCommandToken', 'agenticConversationMessages', 'agenticConversationRuns',
    'agenticCompletionEvidenceLabel', 'agenticCurrentActivity', 'agenticErrorDetailText', 'agenticErrorGroupKey',
    'agenticErrorGroups', 'agenticErrorStatus', 'agenticEventLabel',
    'agenticEventOutputText', 'agenticEventSummary', 'agenticFinalTextAlreadyRendered',
    'agenticFirstPresent', 'agenticInlineSummary', 'agenticInputBlocked',
    'agenticIsStepActivitySegment', 'agenticLatestReasoningSegment',
    'agenticMergeSegmentObject', 'agenticModelStepSummary', 'agenticRecoveryOutputLine',
    'agenticRecoveryReasonMessage', 'agenticRunAnswerText', 'agenticRunDisplayPrompt',
    'agenticRunErrorLogRows', 'agenticRunEventList', 'agenticRunIdValue', 'agenticRunImageArtifacts',
    'agenticRunMessages', 'agenticRunThinkingText', 'agenticRunThreadId',
    'agenticRunTimeLabel', 'agenticRunTitle', 'agenticRunTranscriptSegments',
    'agenticRunWorkspaceId', 'agenticSegmentAppendText', 'agenticSegmentDataText',
    'agenticSegmentKind', 'agenticSegmentSummary', 'agenticSegmentTextFromEvent',
    'agenticSegmentTitle', 'agenticStepActivitySummary', 'agenticStepActivityTone',
    'agenticStreamErrorEvent', 'agenticSupersededTextSteps', 'agenticTerminalProgress',
    'agenticTextLooksTruncated', 'agenticTodoEvidenceText', 'agenticTodosFromOutput',
    'agenticTodoStatusLabel', 'agenticTodoStatusTone', 'agenticTodoSummaryFromRows',
    'agenticToolActivityFailed', 'agenticToolInputSummary', 'agenticToolResultSummary',
    'agenticTranscriptSegmentId', 'agenticUpsertSegment', 'canonicalAgenticCommandName',
    'createAgenticTranscript', 'isAgenticRunLive', 'latestAgenticTodoOutput',
    'longerAgenticText', 'mergeAgenticRunPreservingLocal',
    'normalizeAgenticCommandForDisplay', 'normalizeAgenticImageArtifact', 'preferredAgenticFinalText',
    'renderAgenticCommandBadge', 'shouldRenderAgenticManualMessages'
  ]],
  ['renderer/features/agentic/transcript-view.ts', 'createAgenticTranscriptView', [
    'agenticLazyCodeKey', 'agenticLazyCodeText', 'agenticLazyCodeValueHasContent',
    'agenticLiveTextNode', 'agenticOutputScrollElement', 'agenticRunMessageNodes',
    'agenticStructuredGroupNode', 'agenticTrailingNewlineCount', 'agenticTranscriptStepHost', 'appendAgenticLiveAssistantText',
    'appendAgenticLiveOutput', 'appendAgenticLiveReasoningText',
    'appendAgenticLiveThinking', 'beginAgenticScrollMutationGuard',
    'bindAgenticOutputScroll', 'clearAgenticLazyCodeHosts', 'contextRecoveryGroupKey',
    'createAgenticTranscriptView', 'detachAgenticMessagesForViewRender',
    'discardAgenticLiveAttempt', 'endAgenticScrollMutationGuard',
    'findAgenticLiveThinkingHost', 'flushAgenticLiveDeltaPatches', 'flushAgenticMessagesRender',
    'handleAgenticLazyDetailsToggle', 'hasAgenticUserScrollIntent',
    'hydrateAgenticLazyCodeHosts', 'isAgenticProgrammaticScroll',
    'markAgenticProgrammaticScroll', 'markAgenticUserScrollIntent', 'markdownViewer',
    'patchAgenticStructuredEventGroup', 'pinAgenticOutputToBottom', 'prepareAgenticLivePlainHost',
    'queueAgenticLiveDeltaPatch', 'recentAgenticGroupRows', 'registerAgenticLazyCode', 'rememberAgenticOutputScroll',
    'renderAgenticContextRecoveryGroup', 'renderAgenticConversationRun', 'renderAgenticErrorGroup',
    'renderAgenticGroupOmission', 'renderAgenticLazyCodeBlock', 'renderAgenticLiveMessages',
    'renderAgenticLiveThinkingHtml', 'renderAgenticLiveThinkingMarkdownHosts',
    'renderAgenticMessages', 'renderAgenticRunMessagesFromState',
    'renderAgenticRunMessagesInPlace', 'renderAgenticStepActivityGroup',
    'renderAgenticStepActivityItem', 'renderAgenticThinkingMarkdownHost',
    'renderAgenticTranscriptSegment', 'renderAgenticTranscriptSegments',
    'renderAgenticTranscriptSegmentsFromRows', 'resetAgenticLazyCodeRegistry',
    'resetAgenticOutputScrollState', 'restoreAgenticOutputAfterMutation',
    'revealAgenticLazyFindMatches', 'scheduleAgenticLivePostMutation',
    'scheduleAgenticMessagesRender', 'scrollAgenticOutputToBottom',
    'snapshotRenderCounters', 'syncAgenticJumpToLatestButton',
    'syncAgenticOutputScrollAfterRender', 'unmountAgenticLiveThinkingMarkdownHosts',
    'unmountAgenticMessages'
  ]],
  ['renderer/features/agentic/git.ts', 'createAgenticGit', [
    'agenticGitCountSummary', 'agenticGitStatusLabel', 'agenticGitStatusTone',
    'createAgenticGit', 'initSelectedAgenticGitRepository', 'refreshAgenticGit',
    'renderAgenticGitFileRows', 'renderAgenticGitSummary', 'renderAgenticGitView',
    'renderAgenticGitScopeButtons', 'renderAgenticGitWorktrees',
    'runSelectedAgenticGitAction'
  ]],
  ['renderer/features/agentic/workspace.ts', 'createAgenticWorkspace', [
    'activeAgenticRun', 'agenticModelLocked', 'agenticRunLastSequence', 'agenticRunMatchesCurrentThread',
    'agenticThreadModel', 'agenticTodoPanelRun', 'applyAgenticWorkspaceSelection',
    'createAgenticThreadId', 'createAgenticWorkspace', 'explicitlySelectedAgenticRun',
    'latestCurrentThreadAgenticRun', 'openSelectedAgenticWorkspace',
    'rebuildAgenticRunSequenceWatermarks', 'refreshAgenticRuns', 'resolveAgenticModelSelection',
    'restoreAgenticWorkspaceSelection', 'selectAgenticWorkspace',
    'selectLocalAgenticWorkspace', 'selectedAgenticRun', 'startNewAgenticConversation'
  ]],
  ['renderer/features/agentic/run-workspace-view.ts', 'createAgenticRunWorkspaceView', [
    'agenticApprovalPresentation', 'agenticRunPresentation', 'agenticTodoProgress',
    'createAgenticRunWorkspaceView', 'elapsedLabel', 'renderAgenticActivityView',
    'renderAgenticCenterTabs', 'renderAgenticRunHeader', 'renderAgenticTodoInspector'
  ]],
  ['renderer/features/agentic/history-view.ts', 'createAgenticHistoryView', [
    'createAgenticHistoryView', 'filterAgenticHistoryRuns',
    'renderAgenticHistoryList', 'renderAgenticHistoryOverlay',
    'renderAgenticWorkspaceActions'
  ]],
  ['renderer/features/agentic/view.ts', 'createAgenticView', [
    'agenticApprovalRowsForRun', 'agenticStatusTone', 'captureAgenticPromptFocus',
    'createAgenticView', 'mount', 'onModelsChanged',
    'render', 'renderAgenticAnswerViewer', 'renderAgenticApprovalDecisionButtons',
    'renderAgenticApprovalList',
    'renderAgenticAttachmentPreview', 'renderAgenticCommandMenu',
    'renderAgenticComposer', 'renderAgenticHistoryListMount', 'renderAgenticModelControl',
    'renderAgenticOutcome', 'renderAgenticOutputApprovalPanel', 'renderAgenticRunList',
    'renderAgenticTodoPanelMount', 'renderAgenticTodoRows',
    'renderAgenticWorkspaceActions',
    'renderAgenticWorkspaceScopeSummary', 'resizePrompt',
    'restoreAgenticPromptFocus', 'syncAgenticApprovalFocus', 'syncAgenticElapsedClock'
  ]],
  ['renderer/features/agentic/run-controller.ts', 'createAgenticRunController', [
    'addAgenticAttachmentFiles', 'appendAgenticFinalReplayChunk',
    'appendAgenticRunEvent', 'appendAgenticRunOutput', 'appendAgenticRunThinking',
    'applyAgenticCommandDraft', 'cancelAgenticRun', 'clearAgenticFinalReplay',
    'createAgenticRunController', 'currentAgenticRunIdForApproval',
    'decideAgenticApproval', 'handleAgenticApprovalClick', 'handleAgenticRunEvent',
    'hasDuplicateAgenticAttachment', 'refreshAgenticApprovals',
    'removeAgenticAttachment', 'startAgenticRun', 'takeAgenticFinalReplayText',
    'updateAgenticRun'
  ]],
  ['renderer/features/agentic/events.ts', 'bindAgenticEvents', [
    'bindAgenticEvents', 'bindAgenticToggleEvent', 'closeAgenticDrawers',
    'focusAgenticDrawer', 'schedulePromptResize', 'trapAgenticDrawerFocus'
  ]],
  ['renderer/features/agentic/smoke-hook.ts', 'createAgenticSmokeHook', [
    'agenticSmokeRenderHookEnabled', 'createAgenticSmokeHook',
    'installAgenticSmokeRenderHook'
  ]],
  ['renderer/features/agentic/index.ts', 'createAgenticFeature', [
    'addAgenticWorkspaceOpenEvent', 'bindSshApiEvents', 'createAgenticFeature', 'selectCenterView'
  ]]
];

const phase6ExportContracts = [
  ['renderer/features/agentic/transcript.ts', ['createAgenticTranscript']],
  ['renderer/features/agentic/transcript-view.ts', ['createAgenticTranscriptView']],
  ['renderer/features/agentic/git.ts', ['createAgenticGit']],
  ['renderer/features/agentic/workspace.ts', ['createAgenticThreadId', 'createAgenticWorkspace']],
  ['renderer/features/agentic/run-workspace-view.ts', ['createAgenticRunWorkspaceView']],
  ['renderer/features/agentic/history-view.ts', ['createAgenticHistoryView']],
  ['renderer/features/agentic/view.ts', ['createAgenticView']],
  ['renderer/features/agentic/run-controller.ts', ['createAgenticRunController']],
  ['renderer/features/agentic/events.ts', ['bindAgenticEvents', 'bindAgenticToggleEvent']],
  ['renderer/features/agentic/smoke-hook.ts', ['createAgenticSmokeHook']],
  ['renderer/features/agentic/index.ts', ['createAgenticFeature', 'createAgenticThreadId']]
];

const phase6FactoryContracts = [
  {
    relativePath: 'renderer/features/agentic/transcript.ts',
    factoryName: 'createAgenticTranscript',
    members: [
      'canonicalAgenticCommandName', 'agenticCommandToken', 'agenticCommandFromPrompt',
      'normalizeAgenticCommandForDisplay', 'agenticCommandFromRun',
      'agenticRunDisplayPrompt', 'renderAgenticCommandBadge', 'agenticRunTitle',
      'agenticRunTimeLabel', 'agenticRunIdValue', 'agenticRunThreadId',
      'agenticRunWorkspaceId', 'agenticRunEventList', 'agenticRunImageArtifacts', 'mergeAgenticRunPreservingLocal',
      'agenticRunTranscriptSegments', 'agenticLatestReasoningSegment',
      'agenticEventLabel', 'agenticEventSummary', 'agenticEventOutputText',
      'agenticEventRequiresApproval', 'agenticEventNeedsTranscriptRender',
      'agenticEventCanPatchLiveTranscript', 'agenticErrorStatus',
      'agenticStreamErrorEvent', 'agenticErrorGroups', 'agenticSegmentKind',
      'agenticIsStepActivitySegment', 'agenticErrorGroupKey', 'agenticSegmentTitle',
      'agenticSegmentSummary', 'agenticSegmentDataText', 'agenticInlineSummary',
      'agenticModelStepSummary', 'agenticStepActivitySummary',
      'agenticStepActivityTone', 'agenticTodosFromOutput', 'agenticTodoEvidenceText',
      'agenticTodoStatusTone', 'agenticTodoStatusLabel', 'agenticToolInputSummary',
      'agenticToolResultSummary', 'latestAgenticTodoOutput', 'agenticCurrentActivity',
      'agenticRunAnswerText', 'agenticRunThinkingText', 'isAgenticRunLive',
      'agenticInputBlocked', 'shouldRenderAgenticManualMessages',
      'agenticConversationRuns', 'agenticRunMessages', 'agenticConversationMessages'
    ]
  },
  {
    relativePath: 'renderer/features/agentic/transcript-view.ts',
    factoryName: 'createAgenticTranscriptView',
    members: [
      'scheduleMessagesRender', 'flushMessagesRender', 'renderRunMessagesFromState',
      'renderMessages', 'unmountMessages', 'detachMessagesForViewRender',
      'appendLiveOutput', 'appendLiveThinking', 'discardLiveAttempt', 'patchStructuredEventGroup', 'resetOutputScrollState',
      'outputScrollElement', 'revealFindMatches', 'handleLazyDetailsToggle',
      'bindOutputScroll', 'snapshotRenderCounters'
    ]
  },
  {
    relativePath: 'renderer/features/agentic/git.ts',
    factoryName: 'createAgenticGit',
    members: [
      'renderAgenticGitSummary', 'renderAgenticGitView', 'refreshAgenticGit',
      'runSelectedAgenticGitAction', 'initSelectedAgenticGitRepository'
    ]
  },
  {
    relativePath: 'renderer/features/agentic/workspace.ts',
    factoryName: 'createAgenticWorkspace',
    members: [
      'agenticThreadModel', 'agenticModelLocked', 'resolveAgenticModelSelection',
      'agenticRunMatchesCurrentThread', 'selectedAgenticRun', 'activeAgenticRun',
      'explicitlySelectedAgenticRun', 'latestCurrentThreadAgenticRun',
      'agenticTodoPanelRun', 'applyAgenticWorkspaceSelection', 'refreshAgenticRuns',
      'startNewAgenticConversation', 'selectAgenticWorkspace',
      'openSelectedAgenticWorkspace', 'restoreAgenticWorkspaceSelection'
    ]
  },
  {
    relativePath: 'renderer/features/agentic/run-workspace-view.ts',
    factoryName: 'createAgenticRunWorkspaceView',
    members: [
      'agenticTodoProgress', 'agenticRunPresentation',
      'agenticApprovalPresentation', 'renderAgenticRunHeader',
      'renderAgenticCenterTabs', 'renderAgenticActivityView',
      'renderAgenticTodoInspector'
    ]
  },
  {
    relativePath: 'renderer/features/agentic/history-view.ts',
    factoryName: 'createAgenticHistoryView',
    members: [
      'filterAgenticHistoryRuns', 'renderAgenticWorkspaceActions',
      'renderAgenticHistoryList', 'renderAgenticHistoryOverlay'
    ]
  },
  {
    relativePath: 'renderer/features/agentic/view.ts',
    factoryName: 'createAgenticView',
    members: [
      'mount', 'render', 'resizePrompt', 'onModelsChanged',
      'renderAttachmentPreview', 'renderOutputApprovalPanel', 'renderTodoPanelMount',
      'renderHistoryListMount'
    ]
  },
  {
    relativePath: 'renderer/features/agentic/run-controller.ts',
    factoryName: 'createAgenticRunController',
    members: [
      'hasDuplicateAttachment', 'addAttachmentFiles', 'removeAttachment',
      'applyCommandDraft', 'updateRun', 'appendRunOutput', 'appendRunThinking',
      'appendRunEvent', 'appendFinalReplayChunk', 'takeFinalReplayText',
      'clearFinalReplay', 'refreshApprovals', 'decideApproval',
      'handleApprovalClick', 'startRun', 'cancelRun', 'handleRunEvent'
    ]
  },
  {
    relativePath: 'renderer/features/agentic/smoke-hook.ts',
    factoryName: 'createAgenticSmokeHook',
    members: ['agenticSmokeRenderHookEnabled', 'installSmokeHook']
  },
  {
    relativePath: 'renderer/features/agentic/index.ts',
    factoryName: 'createAgenticFeature',
    members: [
      'mount', 'render', 'bindToggleEvent', 'bindEvents', 'resizePrompt',
      'revealFindMatches', 'onModelsChanged', 'eventLabel', 'handleRunEvent',
      'restoreWorkspaceSelection', 'installSmokeHook'
    ]
  }
];

const phase6DependencyContracts = [
  ['renderer/features/agentic/transcript.ts', []],
  ['renderer/features/agentic/transcript-view.ts', []],
  ['renderer/features/agentic/git.ts', []],
  ['renderer/features/agentic/workspace.ts', []],
  ['renderer/features/agentic/run-workspace-view.ts', []],
  ['renderer/features/agentic/history-view.ts', []],
  ['renderer/features/agentic/view.ts', []],
  ['renderer/features/agentic/run-controller.ts', []],
  ['renderer/features/agentic/events.ts', []],
  ['renderer/features/agentic/smoke-hook.ts', []],
  ['renderer/features/agentic/index.ts', [
    './events', './git', './history-view', './run-controller', './smoke-hook', './ssh-connection-sheet',
    './transcript', './transcript-view', './run-workspace-view', './view', './workspace'
  ]]
];

const phase7OwnerContracts = [
  ['renderer/features/shell/conversation-find.ts', 'createConversationFind', [
    'createConversationFind', 'normalizeConversationFindSurface',
    'visibleConversationFindSurface', 'conversationFindState',
    'conversationFindContainer', 'conversationFindCountLabel',
    'conversationFindToolbarHtml', 'renderConversationFindControls',
    'syncConversationFindHighlights', 'syncVisibleConversationFindHighlights',
    'focusConversationFindInput', 'openConversationFind',
    'closeConversationFind', 'updateConversationFindQuery',
    'moveConversationFind', 'handleConversationFindKeydown'
  ]],
  ['renderer/features/shell/navigation.ts', 'createShellNavigation', [
    'createShellNavigation', 'compactMetricHtml', 'showBootstrapWarning',
    'syncUiBusyState', 'beginUiBusy', 'withUiBusy', 'resizePromptElement',
    'nextPaintFrame', 'setPrimaryNavigationOpen', 'setView',
    'renderSidebarSummary', 'navIconHtml', 'renderMenu', 'bindNavFooter', 'mount', 'render'
  ]],
  ['renderer/features/shell/shutdown.ts', 'createShutdownView', [
    'createShutdownView', 'formatShutdownElapsed', 'renderShutdownProgress'
  ]],
  ['renderer/features/shell/events.ts', 'createShellEvents', [
    'createShellEvents', 'bindNavigationEvents', 'bindQuickViewEvents',
    'bindGlobalEvents'
  ]],
  ['renderer/features/shell/theme.ts', 'createShellTheme', [
    'normalizeTheme', 'createShellTheme', 'readStoredTheme', 'storeTheme',
    'syncControls', 'applyTheme', 'bindEvents', 'mount'
  ]],
  ['renderer/features/shell/index.ts', 'createShellFeature', [
    'createShellFeature'
  ]]
];

const phase7ExportContracts = [
  ['renderer/features/shell/conversation-find.ts', ['createConversationFind']],
  ['renderer/features/shell/navigation.ts', ['createShellNavigation']],
  ['renderer/features/shell/shutdown.ts', ['createShutdownView']],
  ['renderer/features/shell/events.ts', ['createShellEvents']],
  ['renderer/features/shell/theme.ts', [
    'DEFAULT_THEME', 'THEME_STORAGE_KEY', 'createShellTheme', 'normalizeTheme'
  ]],
  ['renderer/features/shell/index.ts', ['createShellFeature']]
];

const phase7FactoryContracts = [
  {
    relativePath: 'renderer/features/shell/conversation-find.ts',
    factoryName: 'createConversationFind',
    members: [
      'conversationFindState', 'conversationFindToolbarHtml',
      'syncConversationFindHighlights', 'syncVisibleConversationFindHighlights',
      'handleConversationFindKeydown', 'openConversationFind',
      'closeConversationFind', 'updateConversationFindQuery',
      'moveConversationFind'
    ]
  },
  {
    relativePath: 'renderer/features/shell/navigation.ts',
    factoryName: 'createShellNavigation',
    members: [
      'mount', 'render', 'setView', 'setPrimaryNavigationOpen',
      'renderSidebarSummary', 'showBootstrapWarning', 'withUiBusy',
      'nextPaintFrame', 'resizePromptElement'
    ]
  },
  {
    relativePath: 'renderer/features/shell/shutdown.ts',
    factoryName: 'createShutdownView',
    members: ['renderShutdownProgress']
  },
  {
    relativePath: 'renderer/features/shell/events.ts',
    factoryName: 'createShellEvents',
    members: ['bindNavigationEvents', 'bindQuickViewEvents', 'bindGlobalEvents']
  },
  {
    relativePath: 'renderer/features/shell/theme.ts',
    factoryName: 'createShellTheme',
    members: ['mount', 'applyTheme', 'getTheme']
  },
  {
    relativePath: 'renderer/features/shell/index.ts',
    factoryName: 'createShellFeature',
    members: [
      'mount', 'render', 'setView', 'renderSidebarSummary',
      'showBootstrapWarning', 'withUiBusy', 'nextPaintFrame',
      'resizePromptElement', 'conversationFindState',
      'conversationFindToolbarHtml', 'syncConversationFindHighlights',
      'bindNavigationEvents', 'bindQuickViewEvents', 'bindGlobalEvents',
      'renderShutdownProgress', 'applyTheme', 'getTheme'
    ]
  }
];

const phase7DependencyContracts = [
  ['renderer/features/shell/conversation-find.ts', []],
  ['renderer/features/shell/navigation.ts', []],
  ['renderer/features/shell/shutdown.ts', []],
  ['renderer/features/shell/events.ts', []],
  ['renderer/features/shell/theme.ts', []],
  ['renderer/features/shell/index.ts', [
    './conversation-find', './events', './navigation', './shutdown', './theme'
  ]]
];

const phase7FacadeMembers = [
  'mount', 'render', 'setView', 'renderSidebarSummary',
  'showBootstrapWarning', 'withUiBusy', 'nextPaintFrame',
  'resizePromptElement', 'conversationFindState',
  'conversationFindToolbarHtml', 'syncConversationFindHighlights',
  'bindNavigationEvents', 'bindQuickViewEvents', 'bindGlobalEvents',
  'renderShutdownProgress', 'applyTheme', 'getTheme'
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
    relativePath: 'renderer/features/chat/smoke-hook.ts',
    factoryName: 'createChatSmokeHook',
    members: ['chatSmokeRenderHookEnabled', 'installSmokeHook']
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
      'adminAgenticProcessesHtml', 'adminAgenticRuntimeHtml',
      'renderAdminAgenticRuntimeStatus', 'adminAgenticToolsHtml'
    ]
  },
  {
    relativePath: 'renderer/features/admin/pages/skills.ts',
    factoryName: 'createAdminSkillsPage',
    members: [
      'adminSkillKey', 'adminSkillByKey', 'filteredAdminSkills',
      'adminSkillsHtml', 'renderAdminSkills', 'defaultSkillTemplate'
    ]
  },
  {
    relativePath: 'renderer/features/admin/pages/mcp.ts',
    factoryName: 'createAdminMcpPage',
    members: [
      'defaultAgenticMcpSettings', 'adminAgenticMcpJson',
      'adminAgenticMcpSecretWarning', 'updateAdminMcpSecretWarning',
      'adminMcpInstalledRows', 'adminMcpRowById', 'adminMcpManagementHtml',
      'renderAdminMcpPanel', 'renderAdminMcpUi'
    ]
  },
  {
    relativePath: 'renderer/features/admin/pages/agent-runtime.ts',
    factoryName: 'createAdminAgentRuntimePage',
    members: [
      'adminAgenticProcessesHtml', 'adminAgenticRuntimeHtml',
      'renderAdminAgenticRuntimeStatus', 'adminAgenticToolsHtml'
    ]
  },
  {
    relativePath: 'renderer/features/admin/pages/records.ts',
    factoryName: 'createAdminRecordsPage',
    members: [
      'html', 'renderHistoryReview', 'renderStatus',
      'selectHistoryReviewThread'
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
  assertDependencyViolation({
    'renderer/app.ts': "require('../src/wikiChangeSetReviewState');\n",
    'src/wikiChangeSetReviewState.ts': 'module.exports = {};\n'
  }, 'external-renderer-require');
  assertDependencyViolation({
    'renderer/features/knowledge/view.ts': "require('../../../src/wikiChangeSetReviewState');\n",
    'src/wikiChangeSetReviewState.ts': 'module.exports = {};\n'
  }, 'external-renderer-require');
  assertDependencyViolation({
    'renderer/features/knowledge/view.ts': "require('../../state');\n",
    'renderer/state.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/features/knowledge/view.ts': "require('../chat/view');\n",
    'renderer/features/chat/view.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/features/knowledge/review.ts': "require('../../../src/ipc');\n",
    'src/ipc.ts': 'module.exports = {};\n'
  }, 'external-renderer-require');

  withFixture({
    'renderer/features/knowledge/review.ts': "require('../../../src/wikiChangeSetReviewState');\n",
    'src/wikiChangeSetReviewState.ts': 'module.exports = {};\n'
  }, (fixtureRoot) => {
    const violations = rendererDependencyViolations(fixtureRoot);
    assert(
      violations.length === 0,
      `allowed Knowledge source dependency failed: ${JSON.stringify(violations)}`
    );
  });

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
    /shellFeature\.bindGlobalEvents\(\)/.test(appSource)
      && !/window\.addEventListener\(/.test(appSource),
    'renderer app must delegate global Chat-adjacent listeners to Shell'
  );
}

function bindingIdentifierNames(name, output = []) {
  if (ts.isIdentifier(name)) {
    output.push(name.text);
  } else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    for (const element of name.elements) {
      if (ts.isBindingElement(element)) bindingIdentifierNames(element.name, output);
    }
  }
  return output;
}

function moduleBindingRecords(sourceFile) {
  const records = [];
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      records.push({ name: statement.name.text, executable: true });
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const executable = Boolean(
        declaration.initializer
        && (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))
      );
      for (const name of bindingIdentifierNames(declaration.name)) {
        records.push({ name, executable });
      }
    }
  }
  return records;
}

function enclosingFunctionDeclarationName(node) {
  let current = node.parent;
  while (current) {
    if (ts.isFunctionDeclaration(current)) return current.name?.text || '';
    if (ts.isFunctionLike(current)) return '';
    current = current.parent;
  }
  return '';
}

function knowledgeAppStructure(appSource) {
  const sourceFile = ts.createSourceFile(
    'renderer/app.ts',
    appSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const knowledgeActionLiterals = [];
  const stateMembers = [];
  const wikiPreloadMethodAccesses = [];
  const selectorCalls = [];
  const knowledgeViewMembers = [];
  let approvedWikiStreamAccessCount = 0;
  let approvedBusySelectorCount = 0;
  let approvedBusyInertAssignmentCount = 0;

  function visit(node) {
    if (
      ts.isStringLiteralLike(node)
      && /data-(?:wiki|knowledge)-/i.test(node.text)
    ) {
      knowledgeActionLiterals.push(node.text);
    }
    if (ts.isPropertyAccessExpression(node) && /wiki/i.test(node.name.text)) {
      const approved = node.name.text === 'onWikiMaterializeStream'
        && ts.isIdentifier(node.expression)
        && node.expression.text === 'appApi'
        && enclosingFunctionDeclarationName(node) === 'bootstrap';
      if (approved) approvedWikiStreamAccessCount += 1;
      else wikiPreloadMethodAccesses.push(node.name.text);
    }
    if (
      ts.isElementAccessExpression(node)
      && node.argumentExpression
      && ts.isStringLiteralLike(node.argumentExpression)
      && /wiki/i.test(node.argumentExpression.text)
    ) {
      wikiPreloadMethodAccesses.push(node.argumentExpression.text);
    }
    if (
      ts.isPropertyAccessExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'state'
      && /^(?:wiki|knowledge)/i.test(node.name.text)
    ) {
      stateMembers.push(node.name.text);
    }
    if (
      ts.isElementAccessExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'state'
      && node.argumentExpression
      && ts.isStringLiteralLike(node.argumentExpression)
      && /^(?:wiki|knowledge)/i.test(node.argumentExpression.text)
    ) {
      stateMembers.push(node.argumentExpression.text);
    }
    if (
      ts.isPropertyAccessExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'knowledgeView'
    ) {
      knowledgeViewMembers.push(node.name.text);
      if (
        node.name.text === 'inert'
        && ts.isBinaryExpression(node.parent)
        && node.parent.left === node
        && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
      ) {
        approvedBusyInertAssignmentCount += 1;
      }
    }
    if (
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && ['getElementById', 'querySelector', 'querySelectorAll'].includes(node.expression.name.text)
      && node.arguments.length > 0
      && ts.isStringLiteralLike(node.arguments[0])
      && /(?:wiki|knowledge)/i.test(node.arguments[0].text)
    ) {
      const method = node.expression.name.text;
      const selector = node.arguments[0].text;
      const declaration = ts.isVariableDeclaration(node.parent) ? node.parent : null;
      const approved = method === 'getElementById'
        && selector === 'view-knowledge'
        && enclosingFunctionDeclarationName(node) === 'syncUiBusyState'
        && declaration
        && ts.isIdentifier(declaration.name)
        && declaration.name.text === 'knowledgeView'
        && declaration.initializer === node;
      if (approved) approvedBusySelectorCount += 1;
      else selectorCalls.push(`${method}:${selector}`);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);

  return {
    moduleBindings: moduleBindingRecords(sourceFile),
    knowledgeActionLiterals,
    stateMembers,
    wikiPreloadMethodAccesses,
    selectorCalls,
    knowledgeViewMembers,
    approvedWikiStreamAccessCount,
    approvedBusySelectorCount,
    approvedBusyInertAssignmentCount
  };
}

function assertKnowledgeAppBoundary(appSource) {
  const dependencyRequests = literalRelativeRequires('renderer/app.ts', appSource);
  const knowledgeDependencyRequests = dependencyRequests.filter((request) =>
    /^\.\/features\/knowledge(?:\/|$)/.test(request)
    || /wikiChangeSetReviewState/.test(request)
  );
  assert(
    knowledgeDependencyRequests.includes('./features/knowledge'),
    'Knowledge facade import missing'
  );
  assert(
    knowledgeDependencyRequests.length === 1
      && knowledgeDependencyRequests[0] === './features/knowledge',
    'app bypasses Knowledge facade'
  );

  const structure = knowledgeAppStructure(appSource);
  const executableBindings = structure.moduleBindings
    .filter((record) => record.executable && /(?:wiki|knowledge)/i.test(record.name))
    .map((record) => record.name);
  assert(
    executableBindings.length === 0,
    `renderer app still owns Knowledge executable bindings:${JSON.stringify(executableBindings)}`
  );
  const compositionBindings = structure.moduleBindings
    .filter((record) => /(?:wiki|knowledge)/i.test(record.name))
    .map((record) => record.name)
    .sort();
  const approvedCompositionBindings = [
    'createKnowledgeFeature',
    'knowledgeFeature',
    'wikiPathFromCitation'
  ].sort();
  assert(
    JSON.stringify(compositionBindings) === JSON.stringify(approvedCompositionBindings),
    `renderer app Knowledge composition bindings mismatch:${JSON.stringify(compositionBindings)}`
  );
  assert(
    structure.stateMembers.length === 0,
    `renderer app still accesses Knowledge state:${JSON.stringify(structure.stateMembers)}`
  );
  assert(
    structure.knowledgeActionLiterals.length === 0,
    `renderer app still contains Knowledge action literals:${JSON.stringify(structure.knowledgeActionLiterals)}`
  );
  assert(
    structure.wikiPreloadMethodAccesses.length === 0,
    `renderer app still accesses Wiki preload methods:${JSON.stringify(structure.wikiPreloadMethodAccesses)}`
  );
  assert(
    structure.approvedWikiStreamAccessCount === 2,
    `renderer app approved Wiki stream subscription mismatch:${structure.approvedWikiStreamAccessCount}`
  );
  assert(
    structure.selectorCalls.length === 0,
    `renderer app still owns Knowledge selectors:${JSON.stringify(structure.selectorCalls)}`
  );
  assert(
    structure.approvedBusySelectorCount === 0
      && structure.approvedBusyInertAssignmentCount === 0
      && structure.knowledgeViewMembers.length === 0,
    'renderer app still owns Knowledge busy presentation'
  );
  assert(
    /knowledgeFeature\.bindEvents\(\)/.test(appSource),
    'renderer app must delegate Knowledge event registration to the facade'
  );
  assert(
    /shellFeature\.bindNavigationEvents\(\)/.test(appSource)
      && /shellFeature\.bindQuickViewEvents\(\)/.test(appSource)
      && /shellFeature\.bindGlobalEvents\(\)/.test(appSource)
      && /agenticFeature\.bindToggleEvent\(\)/.test(appSource)
      && /agenticFeature\.bindEvents\(\)/.test(appSource),
    'renderer app must retain approved Shell and Agentic event delegation'
  );
}

const phase6FacadeMembers = [
  'mount', 'render', 'bindToggleEvent', 'bindEvents', 'resizePrompt',
  'revealFindMatches', 'onModelsChanged', 'eventLabel', 'handleRunEvent',
  'restoreWorkspaceSelection', 'installSmokeHook'
];

function agenticAppStructure(appSource) {
  const sourceFile = ts.createSourceFile(
    'renderer/app.ts',
    appSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const actionLiterals = [];
  const stateMembers = [];
  const selectorCalls = [];
  const facadeMembers = [];
  const preloadMembers = [];
  const policyBindings = [];
  const agenticHostBindings = new Set();
  const preloadBindings = new Set(['appApi']);
  let hostListenerCount = 0;

  function containsDirectAgenticPolicy(node) {
    const text = node.getText(sourceFile).replace(
      /(?:getAppApi\(\)|window\.appApi|appApi)(?:\?\.|\.)onAgenticRunEvent/g,
      ''
    );
    return /data-agentic-/i.test(text)
      || /state(?:\?\.)?\.agentic/i.test(text)
      || /state\s*\[\s*['"]agentic/i.test(text)
      || /(?:getAppApi\(\)|window\.appApi|appApi)(?:\?\.|\.)[A-Za-z0-9_$]*Agentic/.test(text);
  }

  for (const statement of sourceFile.statements) {
    if (
      ts.isFunctionDeclaration(statement)
      && statement.name
      && containsDirectAgenticPolicy(statement)
    ) {
      policyBindings.push(statement.name.text);
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (
        declaration.initializer
        && (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))
        && containsDirectAgenticPolicy(declaration.initializer)
      ) {
        policyBindings.push(...bindingIdentifierNames(declaration.name));
      }
    }
  }

  function propertyChainText(node) {
    if (ts.isIdentifier(node)) return node.text;
    if (ts.isCallExpression(node)) return propertyChainText(node.expression);
    if (ts.isPropertyAccessExpression(node)) {
      return `${propertyChainText(node.expression)}.${node.name.text}`;
    }
    if (
      ts.isElementAccessExpression(node)
      && node.argumentExpression
      && ts.isStringLiteralLike(node.argumentExpression)
    ) {
      return `${propertyChainText(node.expression)}.${node.argumentExpression.text}`;
    }
    return '';
  }

  function propertyChainRootName(node) {
    let current = node;
    while (current) {
      if (ts.isIdentifier(current)) return current.text;
      if (ts.isCallExpression(current)) current = current.expression;
      else if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
        current = current.expression;
      } else return '';
    }
    return '';
  }

  function moduleExecutableOwnerName(node) {
    let current = node;
    while (current) {
      if (ts.isFunctionDeclaration(current) && current.parent === sourceFile) {
        return current.name?.text || '';
      }
      if (
        (ts.isArrowFunction(current) || ts.isFunctionExpression(current))
        && ts.isVariableDeclaration(current.parent)
        && ts.isVariableStatement(current.parent.parent.parent)
        && current.parent.parent.parent.parent === sourceFile
      ) {
        return bindingIdentifierNames(current.parent.name)[0] || '';
      }
      current = current.parent;
    }
    return '';
  }

  function listenerHostSelector(node) {
    if (!ts.isCallExpression(node)) return '';
    if (!ts.isPropertyAccessExpression(node.expression)) return '';
    if (!['getElementById', 'querySelector'].includes(node.expression.name.text)) return '';
    if (node.arguments.length === 0 || !ts.isStringLiteralLike(node.arguments[0])) return '';
    return node.arguments[0].text;
  }

  function collectAgenticAliases(node) {
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.initializer
    ) {
      const selector = listenerHostSelector(node.initializer);
      if (/^(?:view-agentic|#view-agentic)$/.test(selector)) {
        agenticHostBindings.add(node.name.text);
      }
      const chain = propertyChainText(node.initializer);
      const rootName = propertyChainRootName(node.initializer);
      if (
        chain === 'getAppApi'
        || chain === 'window.appApi'
        || preloadBindings.has(rootName)
      ) {
        preloadBindings.add(node.name.text);
      }
    }
    ts.forEachChild(node, collectAgenticAliases);
  }
  collectAgenticAliases(sourceFile);

  function visit(node) {
    if (ts.isStringLiteralLike(node) && /data-agentic-/i.test(node.text)) {
      actionLiterals.push(node.text);
    }
    if (
      ts.isPropertyAccessExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'state'
      && /^agentic/i.test(node.name.text)
    ) {
      stateMembers.push(node.name.text);
    }
    if (
      ts.isElementAccessExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'state'
      && node.argumentExpression
      && ts.isStringLiteralLike(node.argumentExpression)
      && /^agentic/i.test(node.argumentExpression.text)
    ) {
      stateMembers.push(node.argumentExpression.text);
    }
    if (
      ts.isPropertyAccessExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'agenticFeature'
    ) {
      facadeMembers.push(node.name.text);
    }
    if (
      ts.isElementAccessExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'agenticFeature'
      && node.argumentExpression
      && ts.isStringLiteralLike(node.argumentExpression)
    ) {
      facadeMembers.push(node.argumentExpression.text);
    }
    if (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      && /agentic/i.test(
        ts.isPropertyAccessExpression(node)
          ? node.name.text
          : ts.isStringLiteralLike(node.argumentExpression)
            ? node.argumentExpression.text
            : ''
      )
    ) {
      const chain = propertyChainText(node);
      const rootName = propertyChainRootName(node);
      if (
        /^(?:getAppApi|window\.appApi|appApi)\./.test(chain)
        || preloadBindings.has(rootName)
      ) {
        if (!chain.endsWith('.onAgenticRunEvent')) {
          preloadMembers.push(chain);
          const ownerName = moduleExecutableOwnerName(node);
          if (ownerName) policyBindings.push(ownerName);
        }
      }
    }
    if (
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && ['getElementById', 'querySelector', 'querySelectorAll', 'closest'].includes(node.expression.name.text)
      && node.arguments.length > 0
      && ts.isStringLiteralLike(node.arguments[0])
      && /agentic/i.test(node.arguments[0].text)
    ) {
      selectorCalls.push(node.arguments[0].text);
    }
    if (
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'addEventListener'
    ) {
      const selector = listenerHostSelector(node.expression.expression);
      const receiver = node.expression.expression;
      if (
        /^(?:view-agentic|#view-agentic)$/.test(selector)
        || (ts.isIdentifier(receiver) && agenticHostBindings.has(receiver.text))
      ) {
        hostListenerCount += 1;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);

  return {
    actionLiterals,
    stateMembers,
    selectorCalls,
    facadeMembers,
    preloadMembers,
    policyBindings,
    hostListenerCount,
    moduleBindings: moduleBindingRecords(sourceFile)
  };
}

function assertAgenticAppBoundary(appSource) {
  const dependencyRequests = literalRelativeRequires('renderer/app.ts', appSource);
  const agenticDependencyRequests = dependencyRequests.filter((request) => {
    const normalized = path.posix.normalize(path.posix.join('renderer', request));
    return normalized.startsWith('renderer/features/agentic');
  });
  assert(
    agenticDependencyRequests.length === 1
      && agenticDependencyRequests[0] === './features/agentic',
    'renderer app must use the sole Agentic facade import'
  );

  const structure = agenticAppStructure(appSource);
  const executableBindings = structure.moduleBindings
    .filter((record) => record.executable && /agentic/i.test(record.name))
    .map((record) => record.name);
  assert(
    executableBindings.length === 0 && structure.policyBindings.length === 0,
    `renderer app still owns Agentic executable bindings:${JSON.stringify([
      ...executableBindings,
      ...structure.policyBindings
    ])}`
  );
  assert(
    structure.actionLiterals.length === 0,
    `renderer app still contains Agentic action literals:${JSON.stringify(structure.actionLiterals)}`
  );
  assert(
    structure.stateMembers.length === 0,
    `renderer app still accesses Agentic state:${JSON.stringify(structure.stateMembers)}`
  );
  assert(
    structure.preloadMembers.length === 0,
    `renderer app still accesses Agentic preload methods:${JSON.stringify(structure.preloadMembers)}`
  );
  assert(
    structure.hostListenerCount === 0,
    'renderer app still owns the Agentic host listener'
  );
  const invalidSelectors = structure.selectorCalls.filter((selector) =>
    !['#agenticMessages', '#agenticTaskPrompt', '#view-agentic', '#chatPrompt, #agenticTaskPrompt']
      .includes(selector)
  );
  assert(
    invalidSelectors.length === 0,
    `renderer app still owns Agentic selectors:${JSON.stringify(invalidSelectors)}`
  );
  const actualFacadeMembers = [...new Set(structure.facadeMembers)].sort();
  const expectedFacadeMembers = [...phase6FacadeMembers].sort();
  assert(
    JSON.stringify(actualFacadeMembers) === JSON.stringify(expectedFacadeMembers),
    `renderer app Agentic facade calls mismatch:${JSON.stringify(actualFacadeMembers)}`
  );
}

function assertPhase6DependencyDirection(sources) {
  for (const [relativePath, source] of sources.entries()) {
    const requests = literalRelativeRequires(relativePath, source);
    if (relativePath === 'renderer/app.ts') {
      const agenticRequests = requests.filter((request) => {
        const normalized = path.posix.normalize(
          path.posix.join(path.posix.dirname(relativePath), request)
        );
        return normalized.startsWith('renderer/features/agentic');
      });
      assert(
        agenticRequests.length === 1 && agenticRequests[0] === './features/agentic',
        `Agentic app dependency direction mismatch:${JSON.stringify(agenticRequests)}`
      );
    }
    if (relativePath.startsWith('renderer/shared/')) {
      const featureRequests = requests.filter((request) =>
        path.posix.normalize(
          path.posix.join(path.posix.dirname(relativePath), request)
        ).startsWith('renderer/features/')
      );
      assert(
        featureRequests.length === 0,
        `renderer shared module depends on a feature:${relativePath}:${JSON.stringify(featureRequests)}`
      );
    }
    if (relativePath.startsWith('renderer/features/agentic/')) {
      const invalidRequests = requests.filter((request) => {
        const normalized = path.posix.normalize(
          path.posix.join(path.posix.dirname(relativePath), request)
        );
        return !normalized.startsWith('renderer/features/agentic/')
          && !normalized.startsWith('renderer/shared/');
      });
      assert(
        invalidRequests.length === 0,
        `Agentic module dependency direction mismatch:${relativePath}:${JSON.stringify(invalidRequests)}`
      );
    }
  }
}

function checkKnowledgeSourceImportContract(sources) {
  const importOwners = rendererFilesContaining(
    sources,
    /require\(['"]\.\.\/\.\.\/\.\.\/src\/wikiChangeSetReviewState['"]\)/
  );
  assert(
    JSON.stringify(importOwners) === JSON.stringify(['renderer/features/knowledge/review.ts']),
    `Knowledge review-state import owner mismatch:${JSON.stringify(importOwners)}`
  );
}

function checkPhase5ContractMutations(sources) {
  const appSource = rendererSourceText(sources, 'renderer/app.ts');
  for (const [mutated, expectedMessage] of [
    [
      appSource.replace(
        "require('./features/knowledge')",
        "require('./features/knowledge/view')"
      ),
      'Knowledge facade import missing'
    ],
    [
      `${appSource}\nrequire('./features/knowledge/controller');\n`,
      'app bypasses Knowledge facade'
    ],
    [
      `${appSource}\ndocument.getElementById('view-knowledge')?.addEventListener('click', () => {});\n`,
      'renderer app still owns Knowledge selectors'
    ],
    [
      `${appSource}\nrequire("./features/knowledge/controller");\n`,
      'app bypasses Knowledge facade'
    ],
    [
      `${appSource}\ndocument.querySelector('#view-knowledge')?.addEventListener('click', () => {});\n`,
      'renderer app still owns Knowledge selectors'
    ],
    [
      `${appSource}\ndocument.querySelector('#knowledgeSidebar');\n`,
      'renderer app still owns Knowledge selectors'
    ],
    [
      `${appSource}\nfunction renderUnauthorizedWikiPanel() {}\n`,
      'renderer app still owns Knowledge executable bindings'
    ],
    [
      `${appSource}\nstate.wikiDocs;\n`,
      'renderer app still accesses Knowledge state'
    ],
    [
      `${appSource}\ndocument.addEventListener('click', (event) => {\n  const trigger = event.target.closest('[data-wiki-delete-doc]');\n  if (trigger) trigger.setAttribute('aria-busy', 'true');\n});\n`,
      'renderer app still contains Knowledge action literals'
    ],
    [
      `${appSource}\nfunction handleArchive() {\n  return getAppApi()?.wikiDeleteDoc('wiki/archive.md');\n}\n`,
      'renderer app still accesses Wiki preload methods'
    ]
  ]) {
    assertThrows(
      () => assertKnowledgeAppBoundary(mutated),
      expectedMessage
    );
  }

  assertThrows(
    () => assertKnowledgeAppBoundary(
      `${appSource}\nfunction renderKnowledgeWorkbench() {}\n`
    ),
    'renderer app still owns Knowledge executable bindings'
  );

  const indexOwnerContract = phase5OwnerContracts.find(
    ([relativePath]) => relativePath === 'renderer/features/knowledge/index.ts'
  );
  const indexFactoryName = indexOwnerContract?.[1] || '';
  const indexOwnerNames = indexOwnerContract?.[2] || [];
  const extraDirectBindingSources = new Map(sources);
  extraDirectBindingSources.set(
    'renderer/features/knowledge/index.ts',
    rendererSourceText(sources, 'renderer/features/knowledge/index.ts').replace(
      '  function bindKnowledgeFeatureEvents() {',
      '  const unexpectedKnowledgeBinding = () => {};\n\n  function bindKnowledgeFeatureEvents() {'
    )
  );
  assertThrows(
    () => assertExactOwnedExecutableBindings(
      extraDirectBindingSources,
      'renderer/features/knowledge/index.ts',
      indexFactoryName,
      indexOwnerNames
    ),
    'renderer owned executable bindings mismatch:renderer/features/knowledge/index.ts'
  );

  const nestedBindingSources = new Map(sources);
  nestedBindingSources.set(
    'renderer/features/knowledge/index.ts',
    rendererSourceText(sources, 'renderer/features/knowledge/index.ts').replace(
      '  function bindKnowledgeFeatureEvents() {',
      '  function bindKnowledgeFeatureEvents() {\n    const nestedKnowledgeCallback = () => {};'
    )
  );
  assertExactOwnedExecutableBindings(
    nestedBindingSources,
    'renderer/features/knowledge/index.ts',
    indexFactoryName,
    indexOwnerNames
  );
}

function checkPhase6ContractMutations(sources) {
  const appSource = rendererSourceText(sources, 'renderer/app.ts');
  const mutations = [
    [
      appSource.replace(
        "require('./features/agentic')",
        "require('./features/agentic/view')"
      ),
      'renderer app must use the sole Agentic facade import'
    ],
    [
      appSource.replace(
        "require('./features/agentic')",
        'require("./features/agentic/view")'
      ),
      'renderer app must use the sole Agentic facade import'
    ],
    [
      appSource.replace(
        "require('./features/agentic')",
        "require('./features/agentic/../agentic/view')"
      ),
      'renderer app must use the sole Agentic facade import'
    ],
    [
      `${appSource}\ndocument.addEventListener('click', (event) => {\n  event.target.closest('[data-agentic-approval]');\n});\n`,
      'renderer app still contains Agentic action literals'
    ],
    [
      `${appSource}\ndocument.getElementById('view-agentic')?.addEventListener('click', () => {});\n`,
      'renderer app still owns the Agentic host listener'
    ],
    [
      `${appSource}\nconst host = document.getElementById('view-agentic');\nhost?.addEventListener('click', () => {});\n`,
      'renderer app still owns the Agentic host listener'
    ],
    [
      `${appSource}\nstate.agenticRunId;\n`,
      'renderer app still accesses Agentic state'
    ],
    [
      `${appSource}\nstate['agenticRunId'];\n`,
      'renderer app still accesses Agentic state'
    ],
    [
      `${appSource}\ngetAppApi()?.startAgenticRun({ prompt: 'test' });\n`,
      'renderer app still accesses Agentic preload methods'
    ],
    [
      `${appSource}\ngetAppApi()?.['startAgenticRun']({ prompt: 'test' });\n`,
      'renderer app still accesses Agentic preload methods'
    ],
    [
      `${appSource}\nfunction handleAgenticRequest() {\n  return getAppApi()?.startAgenticRun({ prompt: 'test' });\n}\n`,
      'renderer app still owns Agentic executable bindings'
    ],
    [
      `${appSource}\nfunction handleRequest() {\n  return getAppApi()?.startAgenticRun({ prompt: 'test' });\n}\n`,
      'renderer app still owns Agentic executable bindings'
    ],
    [
      `${appSource}\nfunction handleRequest() {\n  const api = getAppApi();\n  return api?.startAgenticRun({ prompt: 'test' });\n}\n`,
      'renderer app still owns Agentic executable bindings'
    ],
    [
      `${appSource}\nagenticFeature.internalThing();\n`,
      'renderer app Agentic facade calls mismatch'
    ],
    [
      `${appSource}\nagenticFeature['internalThing']();\n`,
      'renderer app Agentic facade calls mismatch'
    ]
  ];
  for (const [mutated, expectedMessage] of mutations) {
    assertThrows(() => assertAgenticAppBoundary(mutated), expectedMessage);
  }

  const dependencyMutationSources = new Map(sources);
  dependencyMutationSources.set(
    'renderer/app.ts',
    appSource.replace(
      "require('./features/agentic')",
      "require('./features/agentic/../agentic/view')"
    )
  );
  assertThrows(
    () => assertPhase6DependencyDirection(dependencyMutationSources),
    'Agentic app dependency direction mismatch'
  );

  const sharedMutationSources = new Map(sources);
  sharedMutationSources.set(
    'renderer/shared/format.ts',
    `${rendererSourceText(sources, 'renderer/shared/format.ts')}\nrequire('../features/agentic');\n`
  );
  assertThrows(
    () => assertPhase6DependencyDirection(sharedMutationSources),
    'renderer shared module depends on a feature'
  );

  const siblingMutationSources = new Map(sources);
  siblingMutationSources.set(
    'renderer/features/agentic/transcript.ts',
    `${rendererSourceText(sources, 'renderer/features/agentic/transcript.ts')}\nrequire('../chat');\n`
  );
  assertThrows(
    () => assertPhase6DependencyDirection(siblingMutationSources),
    'Agentic module dependency direction mismatch'
  );

  const indexOwnerContract = phase6OwnerContracts.find(
    ([relativePath]) => relativePath === 'renderer/features/agentic/index.ts'
  );
  const indexFactoryName = indexOwnerContract?.[1] || '';
  const indexOwnerNames = indexOwnerContract?.[2] || [];
  const extraBindingSources = new Map(sources);
  extraBindingSources.set(
    'renderer/features/agentic/index.ts',
    rendererSourceText(sources, 'renderer/features/agentic/index.ts').replace(
      'function createAgenticFeature(dependencies: any = {}) {',
      'const unexpectedAgenticBinding = () => {};\n\nfunction createAgenticFeature(dependencies: any = {}) {'
    )
  );
  assertThrows(
    () => assertExactOwnedExecutableBindings(
      extraBindingSources,
      'renderer/features/agentic/index.ts',
      indexFactoryName,
      indexOwnerNames
    ),
    'renderer owned executable bindings mismatch:renderer/features/agentic/index.ts'
  );
}

function assertPhase7DependencyDirection(sources) {
  for (const [relativePath, source] of sources.entries()) {
    const requests = literalRelativeRequires(relativePath, source);
    if (relativePath === 'renderer/app.ts') {
      const shellRequests = requests.filter((request) => {
        const normalized = path.posix.normalize(
          path.posix.join(path.posix.dirname(relativePath), request)
        );
        return normalized.startsWith('renderer/features/shell');
      });
      assert(
        shellRequests.length === 1 && shellRequests[0] === './features/shell',
        `Shell app dependency direction mismatch:${JSON.stringify(shellRequests)}`
      );
    }
    if (!relativePath.startsWith('renderer/features/shell/')) continue;
    const invalidRequests = requests.filter((request) => {
      const normalized = path.posix.normalize(
        path.posix.join(path.posix.dirname(relativePath), request)
      );
      return !normalized.startsWith('renderer/features/shell/')
        && !normalized.startsWith('renderer/shared/');
    });
    assert(
      invalidRequests.length === 0,
      `Shell module dependency direction mismatch:${relativePath}:${JSON.stringify(invalidRequests)}`
    );
  }
}

function assertShellAppBoundary(appSource) {
  const dependencyRequests = literalRelativeRequires('renderer/app.ts', appSource);
  const shellRequests = dependencyRequests.filter((request) => {
    const normalized = path.posix.normalize(path.posix.join('renderer', request));
    return normalized.startsWith('renderer/features/shell');
  });
  assert(
    shellRequests.length === 1 && shellRequests[0] === './features/shell',
    'renderer app must use the sole Shell facade import'
  );

  const sourceFile = ts.createSourceFile(
    'renderer/app.ts',
    appSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const executableBindings = moduleBindingRecords(sourceFile)
    .filter((record) => record.executable)
    .map((record) => record.name)
    .sort();
  const expectedBindings = ['bootstrap', 'currentConfig', 'getAppApi'].sort();
  assert(
    JSON.stringify(executableBindings) === JSON.stringify(expectedBindings),
    `renderer app executable bindings mismatch:${JSON.stringify(executableBindings)}`
  );

  const lineCount = appSource.split(/\r?\n/).length;
  assert(lineCount <= 500, `renderer app line limit exceeded:${lineCount}`);
  assert(
    !/function\s+(?:compactMetricHtml|showRendererBootstrapWarning|syncUiBusyState|beginUiBusy|withUiBusy|resizePromptElement|normalizeConversationFindSurface|visibleConversationFindSurface|conversationFindState|conversationFindContainer|conversationFindCountLabel|conversationFindToolbarHtml|renderConversationFindControls|syncConversationFindHighlights|syncVisibleConversationFindHighlights|focusConversationFindInput|openConversationFind|closeConversationFind|updateConversationFindQuery|moveConversationFind|handleConversationFindKeydown|nextPaintFrame|setPrimaryNavigationOpen|setView|renderSidebarSummary|navIconHtml|renderMenu|renderViews|updateView|bindEvents|formatShutdownElapsed|renderShutdownProgress)\b/.test(appSource),
    'renderer app still owns Shell executable bindings'
  );
  assert(
    !/\b(?:VIEW_META|MENU|PROMPT_AUTOSIZE_CHAR_LIMIT|SHUTDOWN_PHASES|shutdownStartedAt|shutdownElapsedTimer)\b/.test(appSource),
    'renderer app still owns Shell constants or timer state'
  );
  assert(
    !/document\.(?:getElementById|querySelector|querySelectorAll|addEventListener)|window\.addEventListener/.test(appSource),
    'renderer app still owns Shell DOM or listener implementation'
  );
  assert(
    !/data-(?:conversation-find|quick-view)|openNavBtn|closeNavBtn|navScrim|shutdownOverlay/.test(appSource),
    'renderer app still contains Shell selectors or action literals'
  );
  assert(
    !/state(?:\.|\[['"])(?:view|uiBusyCount|conversationFind)/.test(appSource),
    'renderer app still owns Shell state policy'
  );
  const intervalCount = (appSource.match(/\bsetInterval\s*\(/g) || []).length;
  assert(intervalCount === 1, `renderer app timer ownership mismatch:${intervalCount}`);
  const intervalOwners = [];
  function collectIntervalOwners(node) {
    if (
      ts.isCallExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'setInterval'
    ) {
      intervalOwners.push(enclosingFunctionDeclarationName(node));
    }
    ts.forEachChild(node, collectIntervalOwners);
  }
  collectIntervalOwners(sourceFile);
  assert(
    intervalOwners.length === 1 && intervalOwners[0] === 'bootstrap',
    `renderer app timer must stay inside bootstrap:${JSON.stringify(intervalOwners)}`
  );
  assert(
    !/shellFeature(?:\.|\[['"])(?:setPrimaryNavigationOpen|syncVisibleConversationFindHighlights|handleConversationFindKeydown|openConversationFind|closeConversationFind|updateConversationFindQuery|moveConversationFind)/.test(appSource),
    'renderer app calls an internal Shell API'
  );
  const shellCalls = [...appSource.matchAll(/shellFeature(?:\.|\[['"])([A-Za-z0-9_]+)/g)]
    .map((match) => match[1]);
  const invalidShellCalls = shellCalls.filter((name) => !phase7FacadeMembers.includes(name));
  assert(
    invalidShellCalls.length === 0,
    `renderer app Shell facade calls mismatch:${JSON.stringify(invalidShellCalls)}`
  );

  const constructionMarkers = [
    'const state = createRendererState',
    'const modelService = createModelService',
    'agenticFeature = createAgenticFeature',
    'const jobService = createJobService',
    'knowledgeFeature = createKnowledgeFeature',
    'chatFeature = createChatFeature',
    'adminFeature = createAdminFeature',
    'shellFeature = createShellFeature'
  ];
  const constructionIndexes = constructionMarkers.map((marker) => appSource.indexOf(marker));
  assert(
    constructionIndexes.every((value) => value >= 0)
      && constructionIndexes.every((value, index) => index === 0 || value > constructionIndexes[index - 1]),
    `renderer composition order changed:${JSON.stringify(constructionIndexes)}`
  );
  const bootstrap = sourceFile.statements.find(
    (statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === 'bootstrap'
  );
  const eventMethodNames = new Set([
    'bindNavigationEvents', 'bindToggleEvent', 'bindQuickViewEvents',
    'bindEvents', 'bindGlobalEvents'
  ]);
  const eventCalls = [];
  function collectBootstrapEventCalls(node) {
    if (node !== bootstrap && ts.isFunctionLike(node)) return;
    if (
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && ts.isIdentifier(node.expression.expression)
      && eventMethodNames.has(node.expression.name.text)
    ) {
      eventCalls.push(`${node.expression.expression.text}.${node.expression.name.text}`);
    }
    ts.forEachChild(node, collectBootstrapEventCalls);
  }
  if (bootstrap?.body) collectBootstrapEventCalls(bootstrap.body);
  const expectedEventCalls = [
    'shellFeature.bindNavigationEvents',
    'agenticFeature.bindToggleEvent',
    'shellFeature.bindQuickViewEvents',
    'agenticFeature.bindEvents',
    'chatFeature.bindEvents',
    'shellFeature.bindGlobalEvents',
    'knowledgeFeature.bindEvents',
    'adminFeature.bindEvents'
  ];
  assert(
    JSON.stringify(eventCalls) === JSON.stringify(expectedEventCalls),
    `renderer event registration order changed:${JSON.stringify(eventCalls)}`
  );
}

function checkPhase7ContractMutations(sources) {
  const appSource = rendererSourceText(sources, 'renderer/app.ts');
  const intervalRemovedSource = appSource.replace(
    /  jobsPollTimer = setInterval\(\(\) => \{\r?\n    refreshJobs\(\)\.catch\(\(\) => \{\}\);\r?\n  \}, 2500\);\r?\n/,
    ''
  );
  assert(intervalRemovedSource !== appSource, 'renderer timer relocation mutation did not remove interval');
  const relocatedIntervalSource = intervalRemovedSource
    .replace(
      'async function bootstrap() {',
      "const relocatedJobsPollTimer = setInterval(() => {}, 2500);\n\nasync function bootstrap() {"
    );
  assert(relocatedIntervalSource !== appSource, 'renderer timer relocation mutation did not apply');
  const mutations = [
    [
      appSource.replace("require('./features/shell')", 'require("./features/shell/events")'),
      'renderer app must use the sole Shell facade import'
    ],
    [
      `${appSource}\nfunction unexpectedShellBinding() {}\n`,
      'renderer app executable bindings mismatch'
    ],
    [
      `${appSource}\ndocument.querySelector('[data-conversation-find-open]');\n`,
      'renderer app still owns Shell DOM or listener implementation'
    ],
    [
      `${appSource}\ndocument.addEventListener('click', () => {});\n`,
      'renderer app still owns Shell DOM or listener implementation'
    ],
    [
      `${appSource}\nwindow.addEventListener('resize', () => {});\n`,
      'renderer app still owns Shell DOM or listener implementation'
    ],
    [
      `${appSource}\nsetInterval(() => {}, 1000);\n`,
      'renderer app timer ownership mismatch'
    ],
    [
      relocatedIntervalSource,
      'renderer app timer must stay inside bootstrap'
    ],
    [
      appSource.replace(
        '  shellFeature.bindNavigationEvents();',
        '  shellFeature.bindNavigationEvents();\n  shellFeature.bindQuickViewEvents();'
      ),
      'renderer event registration order changed'
    ],
    [
      `${appSource}\nstate['conversationFind'];\n`,
      'renderer app still owns Shell state policy'
    ],
    [
      `${appSource}\nshellFeature['moveConversationFind']('workspace', 1);\n`,
      'renderer app calls an internal Shell API'
    ],
    [
      `${appSource}${'\n'.repeat(501)}`,
      'renderer app line limit exceeded'
    ]
  ];
  for (const [mutated, expectedMessage] of mutations) {
    assertThrows(() => assertShellAppBoundary(mutated), expectedMessage);
  }

  const dependencyMutationSources = new Map(sources);
  dependencyMutationSources.set(
    'renderer/features/shell/events.ts',
    `${rendererSourceText(sources, 'renderer/features/shell/events.ts')}\nrequire('../chat');\n`
  );
  assertThrows(
    () => assertPhase7DependencyDirection(dependencyMutationSources),
    'Shell module dependency direction mismatch'
  );

  const exportMutationSources = new Map(sources);
  exportMutationSources.set(
    'renderer/features/shell/index.ts',
    rendererSourceText(sources, 'renderer/features/shell/index.ts').replace(
      'module.exports = { createShellFeature };',
      'module.exports = { createShellFeature, internalShell: true };'
    )
  );
  assertThrows(
    () => assertExactExports(
      exportMutationSources,
      'renderer/features/shell/index.ts',
      ['createShellFeature']
    ),
    'renderer module exports mismatch:renderer/features/shell/index.ts'
  );

  const memberMutationSources = new Map(sources);
  memberMutationSources.set(
    'renderer/features/shell/index.ts',
    rendererSourceText(sources, 'renderer/features/shell/index.ts').replace(
      '    renderShutdownProgress: shutdown.renderShutdownProgress',
      '    renderShutdownProgress: shutdown.renderShutdownProgress,\n    internalShell: navigation.setPrimaryNavigationOpen'
    )
  );
  const indexContract = phase7FactoryContracts.find(
    (contract) => contract.relativePath === 'renderer/features/shell/index.ts'
  );
  assertThrows(
    () => assertExactFactoryMembers(memberMutationSources, indexContract),
    'renderer factory members mismatch:renderer/features/shell/index.ts'
  );

  const eventsSource = rendererSourceText(sources, 'renderer/features/shell/events.ts');
  const orderMutationSource = eventsSource.replace(
    /    bindNavigationEvents,(\r?\n)    bindQuickViewEvents,/,
    '    bindQuickViewEvents,$1    bindNavigationEvents,'
  );
  assert(orderMutationSource !== eventsSource, 'renderer event member order mutation did not apply');
  const orderMutationSources = new Map(sources);
  orderMutationSources.set('renderer/features/shell/events.ts', orderMutationSource);
  const eventsContract = phase7FactoryContracts.find(
    (contract) => contract.relativePath === 'renderer/features/shell/events.ts'
  );
  assertThrows(
    () => assertExactFactoryMemberOrder(orderMutationSources, eventsContract),
    'renderer factory member order mismatch:renderer/features/shell/events.ts'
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
  const layoutMembers = rendererFactoryMemberNames(
    sources,
    'renderer/features/knowledge/layout.ts',
    'createKnowledgeLayout'
  );
  const knowledgeViewText = rendererSourceText(sources, 'renderer/features/knowledge/view.ts');
  const knowledgeStylesText = fs.readFileSync(
    path.join(repoRoot, 'renderer', 'styles-v3', '60-knowledge.css'),
    'utf8'
  );
  const markdownStylesText = fs.readFileSync(
    path.join(repoRoot, 'renderer', 'styles-v3', '80-markdown.css'),
    'utf8'
  );
  assert(layoutMembers.includes('toggleDocumentInfo'), 'single document-info toggle missing');
  assert(layoutMembers.includes('closeOverlays'), 'overlay close API missing');
  assert(knowledgeViewText.includes('renderWikiDocumentInfoDrawer'), 'document-info drawer renderer missing');
  assert(!knowledgeViewText.includes('renderWikiSourceDrawer'), 'legacy Source drawer must be removed');
  assert(!knowledgeViewText.includes('renderWikiOutlineDrawer'), 'legacy outline drawer must be removed');
  assert(!knowledgeStylesText.includes('.wiki-page-markdown-section .markdown-viewer td'), 'Wiki table body must inherit the shared Markdown contract');
  assert(/\.markdown-viewer th,\s*\.markdown-viewer td\s*\{[\s\S]*border-right:\s*1px solid var\(--v3-line\)/.test(markdownStylesText), 'shared Markdown table cell contract missing');
  assert(/\.markdown-table-wrap\s*\{[\s\S]*background:\s*var\(--v3-surface\)/.test(markdownStylesText), 'shared Markdown table surface missing');
  checkChatAppBoundary(sources);
  assertKnowledgeAppBoundary(rendererSourceText(sources, 'renderer/app.ts'));
  assertAgenticAppBoundary(rendererSourceText(sources, 'renderer/app.ts'));
  assertShellAppBoundary(rendererSourceText(sources, 'renderer/app.ts'));
  for (const [relativePath, names] of phase2OwnerContracts) {
    assertDeclarationOwners(sources, relativePath, names);
  }
  for (const [relativePath, names] of phase3OwnerContracts) {
    assertDeclarationOwners(sources, relativePath, names);
  }
  for (const [relativePath, names] of phase4OwnerContracts) {
    assertDeclarationOwners(sources, relativePath, names);
  }
  for (const [relativePath, factoryName, names] of phase5OwnerContracts) {
    assertExactOwnedExecutableBindings(sources, relativePath, factoryName, names);
  }
  for (const [relativePath, factoryName, names] of phase6OwnerContracts) {
    assertExactOwnedExecutableBindings(sources, relativePath, factoryName, names);
  }
  for (const [relativePath, factoryName, names] of phase7OwnerContracts) {
    assertExactOwnedExecutableBindings(sources, relativePath, factoryName, names);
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
  for (const [relativePath, names] of phase5ExportContracts) {
    assertExactExports(sources, relativePath, names);
  }
  for (const [relativePath, names] of phase6ExportContracts) {
    assertExactExports(sources, relativePath, names);
  }
  for (const [relativePath, names] of phase7ExportContracts) {
    assertExactExports(sources, relativePath, names);
  }
  for (const contract of phase3FactoryContracts) {
    assertRendererModuleApi(sources, contract);
  }
  for (const contract of phase4FactoryContracts) {
    assertRendererModuleApi(sources, contract);
  }
  for (const contract of phase5FactoryContracts) {
    assertRendererModuleApi(sources, contract);
    assertExactFactoryMembers(sources, contract);
  }
  for (const contract of phase6FactoryContracts) {
    assertRendererModuleApi(sources, contract);
    assertExactFactoryMembers(sources, contract);
  }
  for (const contract of phase7FactoryContracts) {
    assertRendererModuleApi(sources, contract);
    assertExactFactoryMembers(sources, contract);
    assertExactFactoryMemberOrder(sources, contract);
  }
  for (const [relativePath, requests] of phase3DependencyContracts) {
    assertExactDependencies(sources, relativePath, requests);
  }
  for (const [relativePath, requests] of phase5DependencyContracts) {
    assertExactDependencies(sources, relativePath, requests);
  }
  for (const [relativePath, requests] of phase6DependencyContracts) {
    assertExactDependencies(sources, relativePath, requests);
  }
  for (const [relativePath, requests] of phase7DependencyContracts) {
    assertExactDependencies(sources, relativePath, requests);
  }
  checkKnowledgeSourceImportContract(sources);
  assertPhase6DependencyDirection(sources);
  assertPhase7DependencyDirection(sources);
  checkDependencyRules();
  checkPhase5ContractMutations(sources);
  checkPhase6ContractMutations(sources);
  checkPhase7ContractMutations(sources);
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
