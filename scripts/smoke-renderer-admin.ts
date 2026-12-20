/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');
const primaryPages = ['settings', 'tools', 'operations'];
const adminRoutes = [
  'settings', 'settings/model', 'settings/search', 'settings/agent',
  'tools', 'tools/json', 'operations', 'operations/maintenance', 'operations/logs'
];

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

function assertThrows(operation, expectedMessage) {
  let caught = null;
  try {
    operation();
  } catch (err) {
    caught = err;
  }
  assert(caught, `expected error: ${expectedMessage}`);
  assert(caught.message === expectedMessage, `error changed: ${caught.message}`);
}

function constructionGuard() {
  const touches = [];
  let active = true;
  function touch(name) {
    if (!active) return;
    touches.push(name);
    throw new Error(`Admin construction touched ${name}`);
  }
  function boundary(name, operation) {
    return (...args) => {
      touch(name);
      return operation(...args);
    };
  }
  function browserGlobal(name) {
    return new Proxy({}, {
      get(_target, property) {
        touch(`${name}.${String(property)}`);
        return undefined;
      },
      set(_target, property) {
        touch(`${name}.${String(property)}`);
        return true;
      }
    });
  }
  return {
    globals: {
      window: browserGlobal('window'),
      document: browserGlobal('document'),
      setTimeout: boundary('setTimeout', setTimeout),
      clearTimeout: boundary('clearTimeout', clearTimeout),
      setInterval: boundary('setInterval', setInterval),
      clearInterval: boundary('clearInterval', clearInterval),
      requestAnimationFrame: boundary('requestAnimationFrame', () => 0),
      cancelAnimationFrame: boundary('cancelAnimationFrame', () => undefined)
    },
    boundary,
    assertSilent(serviceName) {
      assert(touches.length === 0, `${serviceName} construction side effects: ${JSON.stringify(touches)}`);
      active = false;
    }
  };
}

function checkConfigFormConstruction() {
  const guard = constructionGuard();
  const elements: Record<string, any> = {};
  for (const id of [
    'adminBaseUrl',
    'adminPersonalSystemPrompt',
    'adminFileWriteChunkingEnabled',
    'adminFileWriteChunkMaxChars',
    'upstreamToken',
    'adminModelSelect',
    'adminEditModel',
    'adminTemperature',
    'adminReasoningEffort',
    'adminReasoningBudgetTokens',
    'adminMaxCompletionTokens',
    'adminUpstreamModelCatalogPath',
    'adminUpstreamChatCompletionsPath',
    'adminUpstreamTimeoutMs',
    'adminRagEnabledDefault',
    'adminRagMcpSearchEnabled',
    'adminDocTopKDefault',
    'adminContextWindowTokens',
    'adminContextWindowTokensRange',
    'adminContextDocsMaxChars',
    'adminUpstreamMaxBytes',
    'adminReversePacking',
    'adminWikiSemanticSearchEnabled',
    'adminWikiAnnLimit',
    'adminWikiBm25Limit',
    'adminWikiSearchRankingMode',
    'adminWikiDenseTopK',
    'adminWikiBm25AppendTopN',
    'adminWikiBm25MinAppend',
    'adminWikiGraphAppendTopN',
    'adminGraphContextMaxTokens',
    'adminWikiNgramLimit',
    'adminWikiGraphEnabled',
    'adminWikiGraphTotalLimit',
    'adminWikiRrfK',
    'adminWikiAnnWeight',
    'adminWikiBm25Weight',
    'adminWikiNgramWeight',
    'adminWikiExactWeight',
    'adminWikiGraphWeight',
    'adminWikiIncludeNeedsRefreshInRag',
    'adminWikiSemanticScoreThreshold',
    'adminWikiEmbeddingTimeoutMs',
    'adminWikiEmbeddingBatchSize',
    'adminWikiEmbeddingMaxBatchSize',
    'adminWikiSearchProjectionPipelineDepth',
    'adminWikiSearchLexicalFirst',
    'adminWikiEmbeddingCacheEnabled',
    'adminLogLevel',
    'adminLogRotateMaxBytes',
    'adminLogRotateMaxFiles',
    'adminAgenticToolOutputMaxBytes',
    'adminAgenticRagEnabled',
    'adminAgenticApiMode',
    'adminUpstreamResponsesPath',
    'adminAgenticToolPersistOverBytes',
    'adminAgenticApprovalMode',
    'adminAgenticExecutionApproval',
    'adminAgenticApprovalTimeoutMs',
    'adminAgenticAlwaysAllow',
    'adminAgenticTerminalBackend',
    'adminAgenticTerminalTimeoutMs',
    'adminAgenticPythonPath',
    'adminAgenticCodeMode',
    'adminAgenticSkillManageEnabled',
    'adminAgenticSkillGuardMode',
    'adminAgenticMcpJson',
    'rangeNumber',
    'rangeInput'
  ]) {
    elements[id] = {
      id,
      value: '',
      checked: false,
      min: '',
      max: '',
      step: '',
      type: [
        'adminFileWriteChunkingEnabled',
        'adminRagEnabledDefault',
        'adminRagMcpSearchEnabled',
        'adminReversePacking',
        'adminWikiSemanticSearchEnabled',
        'adminWikiGraphEnabled',
        'adminWikiIncludeNeedsRefreshInRag',
        'adminWikiSearchLexicalFirst',
        'adminWikiEmbeddingCacheEnabled',
        'adminAgenticAlwaysAllow',
        'adminAgenticRagEnabled',
        'adminAgenticSkillManageEnabled'
      ].includes(id) ? 'checkbox' : 'text',
      validity: { valid: true },
      validationMessage: '',
      closest: () => null
    };
  }
  elements.upstreamToken.value = 'draft-token';
  elements.adminModelSelect.value = 'model-a';
  elements.rangeNumber.value = '99';
  elements.rangeInput.min = '1';
  elements.rangeInput.max = '10';
  elements.rangeInput.step = '1';
  guard.globals.document = {
    getElementById: guard.boundary('document.getElementById', (id) => elements[id] || null)
  };
  const configModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/config-form.ts',
    guard.globals
  );
  const draftModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/draft-state.ts',
    guard.globals
  );
  const searchModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/settings-search.ts',
    guard.globals
  );
  assertExactKeys(configModule, [
    'createAdminConfigForm',
    'previewMegabytesToBytes',
    'previewPositiveInt',
    'previewUnitNumber',
    'syncAdminRangePair'
  ], 'Admin config module exports changed');

  const savedConfig = {
    chat: { personalSystemPrompt: '한국어로 답해 주세요.\n핵심 내용을 먼저 적어 주세요.' },
    rag: {
      enabledDefault: false,
      mcpSearchEnabled: true,
      docTopKDefault: 12,
      contextMaxCharsTotal: 70000,
      contextDocsMaxChars: 50000,
      upstreamMaxBytes: 131072,
      reversePacking: false,
      graphContextMaxTokens: 1200
    },
    upstream: {
      timeoutMs: 12345,
      fileWriteChunkingEnabled: false,
      fileWriteChunkMaxChars: 4000,
      baseUrl: 'http://127.0.0.1:1234',
      profileId: 'profile-a',
      model: 'model-a',
      modelMeta: { id: 'model-a', name: 'Model A', supportedParameters: ['temperature', 'thinking_token_budget', 'reasoning_effort'], reasoningEfforts: ['none', 'low', 'medium', 'high'], thinkingMandatory: false },
      modelOverrides: {} as Record<string, any>
    },
    apiPaths: {
      upstreamModelCatalogPath: '/v1/models',
      upstreamChatCompletionsPath: '/v1/chat/completions',
      upstreamResponsesPath: '/v1/responses'
    },
    wiki: {
      semanticSearchEnabled: true,
      annEnabled: true,
      annLimit: 60,
      bm25Limit: 40,
      searchRankingMode: 'vector_first',
      denseTopK: 20,
      bm25AppendTopN: 5,
      bm25MinAppend: 0,
      graphAppendTopN: 3,
      ngramLimit: 40,
      graphEnabled: true,
      graphTotalLimit: 60,
      rrfK: 60,
      annWeight: 1,
      bm25Weight: 0.85,
      ngramWeight: 0.7,
      exactWeight: 1.2,
      graphWeight: 0.2,
      includeNeedsRefreshInRag: true,
      semanticScoreThreshold: 0.65,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'exp-models/dragonkue-KoEn-E5-Tiny-ONNX',
      embeddingDimensions: 384,
      embeddingDevice: 'cpu',
      embeddingDtype: 'q8',
      embeddingBaseUrl: '',
      embeddingTokenEnv: 'UPSTREAM_BEARER_TOKEN',
      embeddingTimeoutMs: 61000,
      embeddingBatchMode: 'auto',
      embeddingBatchSize: 16,
      embeddingMaxBatchSize: 32,
      embeddingMaxBatchTokens: 16384,
      embeddingCacheEnabled: true,
      searchLexicalFirst: true,
      searchProjectionPipelineDepth: 2
    },
    logging: { level: 'DEBUG', rotateMaxBytes: 2097152, rotateMaxFiles: 7 },
    agentic: {
      apiMode: 'responses',
      rag: { enabled: false },
      toolOutput: { maxBytes: 120000, persistOverBytes: 65000 },
      approvals: { mode: 'manual', executionMode: 'manual', timeoutMs: 310000, alwaysAllow: true },
      terminal: { backend: 'local', defaultTimeoutMs: 320000 },
      codeExecution: { runtime: 'python', pythonPath: 'python.exe', mode: 'project' },
      skills: { skillManageEnabled: true, guardMode: 'strict' },
      mcp: { servers: { local: { command: 'node' } } }
    }
  };
  const calls = [];
  const draftState = draftModule.createAdminDraftState();
  const form = configModule.createAdminConfigForm({
    state: {
      configSnapshot: {
        saved: savedConfig,
        applied: savedConfig,
        defaults: { apiPaths: savedConfig.apiPaths }
      }
    },
    getCurrentConfig: guard.boundary('getCurrentConfig', () => JSON.parse(JSON.stringify(savedConfig))),
    modelService: {
      normalizeStoredModelMeta: guard.boundary('normalizeStoredModelMeta', (record) => record),
      findAdminModelRecord: guard.boundary('findAdminModelRecord', (id) => ({ id, name: 'Model A',
        supportedParameters: ['temperature', id === 'model-a' ? 'thinking_token_budget' : 'reasoning_budget_tokens', 'reasoning_effort'],
        reasoningEfforts: ['none', 'low', 'medium', 'high'], thinkingMandatory: false }))
    },
    adminAgenticMcpJson: guard.boundary('adminAgenticMcpJson', (agentic) => JSON.stringify(agentic.mcp || {}, null, 2)),
    renderAdminMcpPanel: guard.boundary('renderAdminMcpPanel', () => calls.push('mcp')),
    renderAdminUi: guard.boundary('renderAdminUi', () => calls.push('ui')),
    renderAdminModelCatalog: guard.boundary('renderAdminModelCatalog', () => calls.push('models')),
    renderAdminOverview: guard.boundary('renderAdminOverview', () => calls.push('overview')),
    draftState,
    settingFields: searchModule.ADMIN_SETTING_FIELDS,
    renderDraftState: guard.boundary('renderDraftState', () => calls.push('draft'))
  });
  guard.assertSilent('Admin config form');
  assertExactKeys(form, [
    'resetModelGeneration',
    'selectModelForField',
    'buildModelCatalogRequestFromForm',
    'selectModel', 'getDraftConnectionRequest', 'clearAdminConnectionDraft', 'adminConnectionSaveError',
    'captureTrackedBaseline',
    'currentProfileId',
    'readConfigForm',
    'readTrackedFieldValues',
    'resetConfigDraft',
    'syncConfigForm',
    'syncMcpConfig',
    'hasUnsavedChanges',
    'syncModelContextWindow',
    'trackConfigField',
    'validateTrackedField'
  ], 'Admin config form API changed');
  assert(configModule.previewMegabytesToBytes('2', 1048576) === 2097152, 'Admin megabyte preview changed');
  assert(configModule.previewPositiveInt('3.9', 20) === 3, 'Admin positive integer preview changed');
  assert(configModule.previewUnitNumber('0.65', 0.7) === 0.65, 'Admin unit preview changed');
  assert(configModule.syncAdminRangePair('rangeNumber', 'rangeInput') === 10, 'Admin range clamp changed');
  assert(form.currentProfileId() === 'profile-a', 'Admin profile selection changed');

  form.syncConfigForm();
  assert(JSON.stringify(calls) === JSON.stringify(['mcp', 'ui', 'models', 'overview', 'draft']), 'Admin config sync render order changed');
  assert(draftState.dirtyCount() === 0, 'sync must capture a clean baseline');
  const baselineUrl = elements.adminBaseUrl.value;
  elements.adminBaseUrl.value = 'http://changed';
  form.trackConfigField(elements.adminBaseUrl);
  assert(draftState.dirtyKeys()[0] === 'adminBaseUrl', 'field input was not tracked');
  form.resetConfigDraft();
  assert(elements.adminBaseUrl.value === baselineUrl, 'draft reset did not restore the DOM');
  assert(draftState.dirtyCount() === 0, 'draft reset should clear dirty fields');
  elements.adminUpstreamTimeoutMs.validity.valid = false;
  elements.adminUpstreamTimeoutMs.validationMessage = '제한시간을 확인하세요.';
  form.trackConfigField(elements.adminUpstreamTimeoutMs);
  assert(draftState.hasErrors() && draftState.errorEntries()[0][0] === 'adminUpstreamTimeoutMs', 'native field validation changed');
  elements.adminUpstreamTimeoutMs.validity.valid = true;
  elements.adminUpstreamTimeoutMs.validationMessage = '';
  form.trackConfigField(elements.adminUpstreamTimeoutMs);
  assert(!draftState.hasErrors(), 'valid field should clear its draft error');
  elements.adminBaseUrl.value = 'http://unapplied.invalid';
  elements.adminUpstreamModelCatalogPath.value = '/unapplied/models';
  assert(JSON.stringify(form.buildModelCatalogRequestFromForm({ strict: true })) === JSON.stringify({
    baseUrl: 'http://127.0.0.1:1234',
    profileId: 'profile-a',
    apiPaths: {
      upstreamModelCatalogPath: '/v1/models',
      upstreamChatCompletionsPath: '/v1/chat/completions',
      upstreamResponsesPath: '/v1/responses'
    },
    strict: true
  }), 'catalog probes must use applied routing and leave unsaved credentials on the form');
  elements.adminBaseUrl.value = baselineUrl;
  elements.adminUpstreamModelCatalogPath.value = savedConfig.apiPaths.upstreamModelCatalogPath;
  const roundTrip = form.readConfigForm();
  assert(JSON.stringify(roundTrip) === JSON.stringify(savedConfig), `Admin config round trip changed: ${JSON.stringify(roundTrip)}`);
  assert(elements.adminPersonalSystemPrompt.value === savedConfig.chat.personalSystemPrompt, 'saved personal instructions must be shown');
  elements.adminPersonalSystemPrompt.value = '';
  form.trackConfigField(elements.adminPersonalSystemPrompt);
  assert(draftState.isDirty('adminPersonalSystemPrompt'), 'clearing the personal prompt must be tracked');
  assert(form.readConfigForm().chat.personalSystemPrompt === '', 'clearing the personal prompt must save');
  form.resetConfigDraft();
  assert(elements.adminPersonalSystemPrompt.value === savedConfig.chat.personalSystemPrompt, 'reset must restore the saved personal prompt');
  assert(elements.adminAgenticApiMode.value === 'responses', 'Agentic API selection must survive form synchronization');
  assert(elements.adminAgenticExecutionApproval.value === 'manual', 'Saved execution approval must be shown');
  elements.adminAgenticExecutionApproval.value = 'always';
  assert(form.readConfigForm().agentic.approvals.executionMode === 'always', 'Execution approval selection must save');
  elements.adminAgenticExecutionApproval.value = 'manual';
  elements.adminAgenticApiMode.value = 'chat_completions';
  elements.adminUpstreamResponsesPath.value = '/custom/responses';
  assert(form.readConfigForm().agentic.apiMode === 'responses', 'Codex must retain Responses even if a stale form sends Chat Completions');
  assert(form.readConfigForm().apiPaths.upstreamResponsesPath === '/custom/responses', 'Responses path must save');
  elements.adminAgenticApiMode.value = 'responses';
  elements.adminUpstreamResponsesPath.value = '/v1/responses';
  assert(elements.adminAgenticRagEnabled.checked === false, 'Disabled Agentic RAG must survive form synchronization');
  elements.adminAgenticRagEnabled.checked = true;
  assert(form.readConfigForm().agentic.rag.enabled === true, 'Agentic RAG toggle must be included in the saved draft');
  elements.adminAgenticRagEnabled.checked = false;
  elements.adminWikiBm25MinAppend.value = '2';
  form.trackConfigField(elements.adminWikiBm25MinAppend);
  assert(form.readConfigForm().wiki.bm25MinAppend === 2, 'BM25 minimum must save');
  assert(draftState.isDirty('adminWikiBm25MinAppend'), 'BM25 minimum edit must be tracked');
  elements.adminWikiGraphAppendTopN.value = '1';
  elements.adminGraphContextMaxTokens.value = '600';
  form.trackConfigField(elements.adminWikiGraphAppendTopN);
  form.trackConfigField(elements.adminGraphContextMaxTokens);
  assert(form.readConfigForm().wiki.graphAppendTopN === 1 && form.readConfigForm().rag.graphContextMaxTokens === 600,
    'independent graph document/token limits must save');
  elements.adminWikiBm25MinAppend.value = '6';
  assertThrows(() => form.readConfigForm(), 'BM25 최소 추가는 추가 상한 이하여야 합니다.');
  form.resetConfigDraft();
  assert(elements.adminWikiBm25MinAppend.value === '0', 'reset must restore BM25 minimum');
  assert(elements.adminFileWriteChunkMaxChars.disabled === true, 'chunk limit should be disabled when off');
  elements.adminFileWriteChunkingEnabled.checked = true;
  form.trackConfigField(elements.adminFileWriteChunkingEnabled);
  assert(elements.adminFileWriteChunkMaxChars.disabled === false, 'enabling chunk writes should enable the limit');
  elements.adminFileWriteChunkMaxChars.value = '2000';
  form.trackConfigField(elements.adminFileWriteChunkMaxChars);
  const splitConfig = form.readConfigForm();
  assert(splitConfig.upstream.fileWriteChunkingEnabled && splitConfig.upstream.fileWriteChunkMaxChars === 2000, 'chunk fields must save');
  assert(draftState.isDirty('adminFileWriteChunkingEnabled') && draftState.isDirty('adminFileWriteChunkMaxChars'), 'chunk edits must be tracked');
  elements.adminFileWriteChunkMaxChars.value = '64001';
  assertThrows(() => form.readConfigForm(), '호출당 파일 내용은 최대 64,000자입니다.');
  form.resetConfigDraft();
  assert(elements.adminFileWriteChunkMaxChars.disabled === true && elements.adminFileWriteChunkMaxChars.value === '4000', 'reset must restore chunk defaults');

  assert(elements.adminContextWindowTokens.value === '0', 'missing model context must stay automatic, not convert legacy chars');
  elements.adminContextWindowTokens.value = '65536';
  form.trackConfigField({ id: 'adminContextWindowTokensRange', closest: () => ({ dataset: { adminSettingId: 'adminContextWindowTokens' } }) });
  assert(draftState.isDirty('adminContextWindowTokens'), 'range input must mark the canonical token field dirty');
  assert(form.readConfigForm().upstream.modelOverrides['model-a'].contextWindow === 65536, 'token setting must persist by selected model');
  elements.adminEditModel.value = 'model-b';
  form.syncModelContextWindow();
  assert(elements.adminContextWindowTokens.value === '0', 'model B must not inherit model A capacity');
  elements.adminContextWindowTokens.value = '32769';
  form.trackConfigField(elements.adminContextWindowTokens);
  elements.adminEditModel.value = 'model-a';
  form.syncModelContextWindow();
  assert(elements.adminContextWindowTokens.value === '65536', 'model A draft must survive switching models');
  const bothModels = form.readConfigForm().upstream.modelOverrides;
  assert(bothModels['model-a'].contextWindow === 65536 && bothModels['model-b'].contextWindow === 32769, 'all edited model budgets must be saved without rounding');
  assert(draftState.changes().filter(change => change.id === 'adminContextWindowTokens').map(change => change.modelId).sort().join(',') === 'model-a,model-b', 'review must distinguish edits to the same setting on different models');
  form.resetConfigDraft();
  assert(elements.adminContextWindowTokens.value === '0' && !draftState.isDirty('adminContextWindowTokens'), 'reset must clear token drafts');
  savedConfig.upstream.modelOverrides = { 'model-a': { contextWindowTokens: 65536, supportsTemperature: false } };
  form.syncConfigForm();
  assert(elements.adminContextWindowTokens.value === '65536', 'saved token setting must reload');
  elements.adminContextWindowTokens.value = '0';
  form.trackConfigField(elements.adminContextWindowTokens);
  const automatic = form.readConfigForm().upstream.modelOverrides['model-a'];
  assert(automatic.contextWindowTokens == null && automatic.contextWindow == null && automatic.supportsTemperature === false, 'automatic mode must remove capacity aliases while preserving other overrides');
  elements.adminContextWindowTokens.value = '-1';
  form.trackConfigField(elements.adminContextWindowTokens);
  assert(draftState.hasErrors(), 'invalid token limits must disable saving');
  form.resetConfigDraft();

  elements.adminReasoningBudgetTokens.value = '0';
  form.trackConfigField(elements.adminReasoningBudgetTokens);
  elements.adminMaxCompletionTokens.value = '90000';
  form.trackConfigField(elements.adminMaxCompletionTokens);
  assert(form.readConfigForm().upstream.modelOverrides['model-a'].generation.reasoningBudgetTokens === 0, 'zero reasoning budget must survive form serialization');
  elements.adminEditModel.value = 'model-b';
  form.syncModelContextWindow();
  assert(form.readConfigForm().upstream.model === 'model-a', 'editing model B must preserve the default model');
  assert(elements.adminReasoningBudgetTokens.value === '', 'model B must use server defaults');
  elements.adminTemperature.value = '0';
  form.trackConfigField(elements.adminTemperature);
  assert(form.readConfigForm().upstream.modelOverrides['model-b'].generation.temperature === 0, 'zero temperature must be saved');
  elements.adminReasoningBudgetTokens.value = '-1';
  form.trackConfigField(elements.adminReasoningBudgetTokens);
  elements.adminEditModel.value = 'model-a';
  form.syncModelContextWindow();
  assert(elements.adminReasoningBudgetTokens.value === '0', 'model generation drafts must survive model navigation');
  assert(elements.adminTemperature.value === '', 'model A must not inherit model B temperature');
  const generationModels = form.readConfigForm().upstream.modelOverrides;
  assert(generationModels['model-b'].generation.reasoningBudgetTokens === -1 && generationModels['model-a'].generation.maxCompletionTokens === 90000, 'save must include all edited models');
  assert(generationModels['model-a'].supportsTemperature === false, 'generation edits must preserve unrelated overrides');
  elements.adminEditModel.value = 'model-b';
  form.syncModelContextWindow();
  assert(elements.adminTemperature.value === '0', 'zero temperature draft must survive model switching');
  elements.adminTemperature.value = '2.1';
  form.trackConfigField(elements.adminTemperature);
  assert(draftState.hasErrors(), 'invalid temperature must prevent saving');
  elements.adminTemperature.value = '0.123';
  form.trackConfigField(elements.adminTemperature);
  assert(!draftState.hasErrors(), 'decimal temperature must clear validation errors');
  assert(form.readConfigForm().upstream.modelOverrides['model-b'].generation.temperature === 0.123, 'temperature must preserve decimal precision');
  elements.adminEditModel.value = 'model-a';
  form.syncModelContextWindow();
  elements.adminReasoningBudgetTokens.value = '-2';
  form.trackConfigField(elements.adminReasoningBudgetTokens);
  assert(draftState.hasErrors(), 'invalid generation budget must prevent saving');
  form.resetConfigDraft();
  assert(!draftState.hasErrors() && draftState.dirtyCount() === 0, 'reset must clear generation drafts and errors');
  savedConfig.upstream.modelOverrides['model-a'] = { defaultExtraBody: { temperature: 0, reasoning_effort: 'high' }, supportsTemperature: false };
  form.syncConfigForm();
  assert(elements.adminReasoningEffort.value === 'high', 'legacy effort must display');
  assert(elements.adminTemperature.value === '0', 'legacy zero temperature must display for reset');
  form.resetModelGeneration();
  const resetGeneration = form.readConfigForm().upstream.modelOverrides['model-a'];
  assert(resetGeneration.generation.reasoningEffort === null && resetGeneration.generation.reasoningBudgetTokens === null, 'reset to server defaults must persist explicit nulls');
  assert(resetGeneration.generation.temperature === null, 'reset must explicitly clear temperature');
  assert(resetGeneration.defaultExtraBody.reasoning_effort === 'high', 'legacy source must remain recoverable while managed settings take precedence');
  form.resetConfigDraft();

  elements.adminDocTopKDefault.value = '0';
  assertThrows(
    () => form.readConfigForm(),
    '통합 근거 Top-K 값이 올바르지 않습니다.'
  );
}

function checkAgenticAdminConstruction() {
  const guard = constructionGuard();
  const agenticModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/agentic-admin.ts',
    guard.globals
  );
  assertExactKeys(agenticModule, ['createAgenticAdminView'], 'Agentic Admin module exports changed');
  const state = {
    adminSkills: [
      { origin: 'builtin', name: 'using-superpowers', title: 'Built in', description: 'core', enabled: true, relativeDir: 'superpowers/using-superpowers' },
      { origin: 'user', name: 'user-skill', title: 'User skill', description: 'custom', enabled: true }
    ],
    adminSkillQuery: '',
    adminSkillFilter: 'user',
    adminSelectedSkillKey: '',
    adminSkillEditor: null,
    adminSkillPacks: [],
    adminSkillPackBusy: false,
    adminSkillsError: '',
    adminSkillsLoading: false,
    adminAgenticMcpJsonDraft: JSON.stringify({
      enabled: true,
      servers: [{ id: 'server-a', env: { API_KEY: 'secret' } }]
    }),
    adminAgenticMcpInstallations: {
      enabled: true,
      installed: [
        { id: 'server-a', packageVersion: '1.0.0' },
        { id: 'server-b', title: 'Server B', command: 'node', enabled: true, packageVersion: '2.0.0' }
      ]
    },
    adminAgenticMcpStatus: {
      enabled: true,
      servers: [{ id: 'server-a', available: true, tools: 1, serverVersion: { name: 'server-a', version: '1.2.3' } }]
    },
    adminAgenticMcpBusy: false,
    adminAgenticMcpError: '',
    adminAgenticMcpSelectedServerId: '',
    adminMcpDetailsOpen: false,
    adminAgenticMcpManualOpen: false,
    adminAgenticMcpManifestOpen: false,
    adminAgenticMcpManifestDraft: '',
    adminAgenticToolDiagnostics: { codex: { available: true, sandbox: { status: 'ready' } } },
    adminAgenticProcesses: [{ id: 'proc-a', status: 'running', pid: 42, command: 'node task.js' }],
    adminAgenticToolError: '',
    adminAgenticToolLoading: false
  };
  const dependencies = {
    state,
    getCurrentConfig: guard.boundary('getCurrentConfig', () => ({
      agentic: {
        mcp: {
          enabled: true,
          discoveryTimeoutMs: 5000,
          callTimeoutMs: 300000,
          cacheTtlMs: 30000,
          servers: [{ id: 'server-a', title: 'Server A', command: 'node', enabled: true }]
        },
        toolOutput: { maxBytes: 100000, persistOverBytes: 60000 },
        approvals: { mode: 'manual', timeoutMs: 300000, alwaysAllow: false },
        terminal: { backend: 'local', defaultTimeoutMs: 300000 },
        codeExecution: { pythonPath: '', mode: 'project' },
        skills: { skillManageEnabled: true, guardMode: 'strict' }
      }
    })),
    renderAdminUi: guard.boundary('renderAdminUi', () => undefined)
  };

  const skillsModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/pages/skills.ts',
    guard.globals
  );
  const mcpModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/pages/mcp.ts',
    guard.globals
  );
  const runtimeModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/pages/agent-runtime.ts',
    guard.globals
  );
  assertExactKeys(skillsModule, ['createAdminSkillsPage'], 'Admin Skills page exports changed');
  assertExactKeys(mcpModule, ['createAdminMcpPage'], 'Admin MCP page exports changed');
  assertExactKeys(runtimeModule, ['createAdminAgentRuntimePage'], 'Admin runtime page exports changed');
  const skillsPage = skillsModule.createAdminSkillsPage(dependencies);
  const mcpPage = mcpModule.createAdminMcpPage(dependencies);
  const runtimePage = runtimeModule.createAdminAgentRuntimePage(dependencies);
  guard.assertSilent('Agentic Admin pages');
  assertExactKeys(skillsPage, [
    'adminSkillByKey', 'adminSkillKey', 'adminSkillsHtml',
    'defaultSkillTemplate', 'filteredAdminSkills', 'renderAdminSkills'
  ], 'Admin Skills page API changed');
  const bundledSkillsHtml = skillsPage.adminSkillsHtml();
  assert(bundledSkillsHtml.includes('기본 제공 · Skill 1개') && bundledSkillsHtml.includes('Git 버전 설치'), 'bundled Superpowers should be shown before any Git install');
  state.adminSkillPacks.push({ id: 'superpowers', installed: true, skillCount: 2, version: '7.0.2' });
  const installedSkillsHtml = skillsPage.adminSkillsHtml();
  assert(installedSkillsHtml.includes('Git 설치 · Skill 2개 · v7.0.2') && installedSkillsHtml.includes('Git 버전 업데이트'), 'installed Superpowers should keep its Git update action');
  assertExactKeys(mcpPage, [
    'adminAgenticMcpJson', 'adminAgenticMcpSecretWarning',
    'adminMcpInstalledRows', 'adminMcpManagementHtml', 'adminMcpRowById',
    'adminAgenticMcpSavedJson', 'validateAdminMcpJson',
    'defaultAgenticMcpSettings', 'renderAdminMcpPanel', 'renderAdminMcpUi',
    'updateAdminMcpSecretWarning'
  ], 'Admin MCP page API changed');
  const validServers = [
    { id: 'playwright', bundled: true, enabled: false, type: 'stdio' },
    { name: 'docs', label: 'Docs', transport: 'stdio', command: 'node', args: ['server.js'], env_from_host: ['PATH'], auto_approve_read_only: true, rag_search_enabled: false }
  ];
  assert(mcpPage.validateAdminMcpJson(JSON.stringify({ enabled: true, servers: validServers })) === '', 'existing installation and legacy server aliases must remain editable');
  const marker = 'private-smoke-value';
  for (const [servers, expected] of [
    [{}, '서버 배열'],
    [[{ id: 'same', command: 'node' }, { name: 'same', command: 'node' }], '다른 ID'],
    [[{ id: 'bad-args', command: 'node', args: [42] }], 'args'],
    [[{ id: 'no-command', enabled: true, env: { SOME_TOKEN: marker } }], '실행 명령']
  ] as const) {
    const error = mcpPage.validateAdminMcpJson(JSON.stringify({ enabled: true, servers }));
    assert(typeof error === 'string' && error.includes(expected) && !error.includes(marker), 'invalid MCP server must identify the failing field without exposing values: ' + expected);
  }
  state.adminMcpDetailsOpen = true;
  state.adminAgenticMcpSelectedServerId = 'server-a';
  const startupServer = { id: 'server-b', available: false, state: 'idle', lastError: '', tools: 0, serverVersion: null };
  state.adminAgenticMcpStatus.servers.push(startupServer);
  const idleHtml = mcpPage.adminMcpManagementHtml();
  assert(idleHtml.includes('admin-overview-badge neutral">대기 중</span>') && !idleHtml.includes('사용 불가'), 'Deferred MCP should wait for first use without reporting a failure');
  startupServer.state = 'starting';
  assert(mcpPage.adminMcpManagementHtml().includes('admin-overview-badge neutral">연결 중</span>'), 'MCP discovery should show a pending connection');
  startupServer.state = 'failed';
  startupServer.lastError = 'connection failed';
  const failedHtml = mcpPage.adminMcpManagementHtml();
  assert(failedHtml.includes('admin-overview-badge danger">오류</span>') && failedHtml.includes('connection failed'), 'MCP discovery failures should remain visible');
  state.adminAgenticMcpStatus.servers.pop();
  const mcpHtml = mcpPage.adminMcpManagementHtml();
  assert(mcpHtml.includes('data-admin-mcp-action="toggle-rag-search"'), 'Admin MCP details should expose a Chat RAG inclusion toggle');
  assert(mcpHtml.includes('서버 버전 1.2.3 · 패키지 버전 1.0.0'), 'MCP rows should distinguish runtime and package versions');
  assert(mcpHtml.includes('패키지 버전 2.0.0'), 'MCP rows should show package versions before server discovery');
  assert(mcpHtml.includes('<strong>서버 버전</strong>1.2.3'), 'MCP details should show the runtime version');
  assert(mcpHtml.includes('<strong>패키지 버전</strong>1.0.0'), 'MCP details should show the installed package version');
  state.adminAgenticMcpStatus.servers[0].serverVersion.version = ' ';
  state.adminAgenticMcpInstallations.installed[0].packageVersion = '';
  assert(mcpPage.adminMcpManagementHtml().includes('버전 미확인'), 'MCP rows should explicitly show unknown versions');
  state.adminAgenticMcpStatus.servers[0].serverVersion.version = '<img src=x onerror=alert(1)>';
  state.adminAgenticMcpInstallations.installed[0].packageVersion = '<script>test</script>';
  const escapedVersionHtml = mcpPage.adminMcpManagementHtml();
  assert(!escapedVersionHtml.includes('<img src=x') && escapedVersionHtml.includes('&lt;img'), 'runtime versions should be escaped');
  assert(!escapedVersionHtml.includes('<script>test') && escapedVersionHtml.includes('&lt;script&gt;test'), 'package versions should be escaped');
  state.adminAgenticMcpStatus.servers[0].serverVersion.version = '1.2.3';
  state.adminAgenticMcpInstallations.installed[0].packageVersion = '1.0.0';
  state.adminMcpDetailsOpen = false;
  state.adminAgenticMcpManualOpen = true;
  assert(mcpPage.adminMcpManagementHtml().includes('id="adminMcpManualRagSearch"'), 'manual MCP form should configure Chat RAG inclusion');
  state.adminAgenticMcpManualOpen = false;
  assertExactKeys(runtimePage, [
    'adminAgenticProcessesHtml', 'adminAgenticRuntimeHtml',
    'adminAgenticToolsHtml', 'renderAdminAgenticRuntimeStatus'
  ], 'Admin runtime page API changed');
  const runtimeHtml = runtimePage.adminAgenticRuntimeHtml();
  for (const id of [
    'adminAgenticApiMode', 'adminUpstreamResponsesPath', 'adminAgenticRagEnabled', 'adminAgenticApprovalTimeoutMs'
  ]) {
    assert(runtimeHtml.includes(`id="${id}"`), `Admin runtime setting missing: ${id}`);
  }
  assert(!runtimeHtml.includes('id="adminAgenticAlwaysAllow"'), 'removed legacy engine controls must not be offered');
  assert(!runtimeHtml.includes('id="adminAgenticExecutionApproval"'), 'Execution approval control must only appear on the settings home');
  state.adminAgenticToolDiagnostics = { codex: { available: true, sandbox: { status: 'notConfigured' } } };
  assert(runtimePage.adminAgenticRuntimeHtml().includes('data-admin-agentic-tool-action="setup-codex"'), 'Windows setup must be available only when native readiness requires it');
  assert(!runtimeHtml.includes('data-admin-process-kill'), 'process action leaked into runtime settings');
  const processesHtml = runtimePage.adminAgenticProcessesHtml();
  assert(processesHtml.includes('data-admin-process-kill="proc-a"'), 'Admin process action markup changed');
  assert(!processesHtml.includes('id="adminAgenticToolOutputMaxBytes"'), 'runtime setting leaked into processes');

  const view = agenticModule.createAgenticAdminView(dependencies);
  guard.assertSilent('Agentic Admin view');
  assertExactKeys(view, [
    'adminAgenticMcpJson', 'adminAgenticMcpSecretWarning',
    'adminAgenticMcpSavedJson', 'validateAdminMcpJson',
    'adminAgenticProcessesHtml', 'adminAgenticRuntimeHtml',
    'adminAgenticToolsHtml', 'adminMcpInstalledRows', 'adminMcpManagementHtml',
    'adminMcpRowById', 'adminSkillByKey', 'adminSkillKey', 'adminSkillsHtml',
    'defaultAgenticMcpSettings', 'defaultSkillTemplate', 'filteredAdminSkills',
    'renderAdminAgenticRuntimeStatus', 'renderAdminMcpPanel',
    'renderAdminMcpUi', 'renderAdminSkills',
    'updateAdminMcpSecretWarning'
  ], 'Agentic Admin compatibility API changed');
  assert(view.filteredAdminSkills().map((skill) => skill.name).join(',') === 'user-skill', 'Admin skill filtering changed');
  assert(view.adminSkillKey({ origin: 'user', name: 'user-skill' }) === 'user:user-skill', 'Admin skill key changed');
  assert(view.adminAgenticMcpSecretWarning().includes('server-a.API_KEY'), 'Admin MCP secret warning changed');
  assert(view.adminMcpInstalledRows().map((row) => row.id).join(',') === 'server-a,server-b', 'Admin MCP row merge order changed');
  assert(view.adminAgenticToolsHtml().includes('data-admin-process-kill="proc-a"'), 'Admin compatibility markup changed');
}

function checkAdminJobsViewConstruction() {
  const guard = constructionGuard();
  const elements: Record<string, any> = {};
  for (const id of [
    'jobsList',
    'adminJobRows', 'adminJobDialog', 'adminJobDialogTitle', 'adminJobDialogBody', 'adminJobDialogNotice',
    'jobCountPill',
    'adminVectorStatusGrid',
    'adminVectorNotice',
    'adminVectorProgress',
    'adminRebuildVectorIndexBtn',
    'adminFullRebuildVectorIndexBtn',
    'adminWikiSearchRebuildExecutionMode',
    'adminDrainVectorSyncBtn',
    'adminPrewarmEmbeddingBtn',
    'adminWikiSemanticSearchEnabled',
    'adminWikiSemanticScoreThreshold',
    'opsSummary',
    'cancelJobId',
    'jobFilter',
    'jobsRaw'
  ]) {
    elements[id] = {
      value: '',
      checked: false,
      disabled: false,
      hidden: false,
      innerHTML: '',
      textContent: '',
      className: ''
    };
  }
  for (const id of ['adminJobRows', 'adminJobDialogBody', 'adminJobDialog']) {
    elements[id].contains = () => false;
    elements[id].dataset = {};
  }
  elements.adminJobDialog.showModal = () => { elements.adminJobDialog.open = true; };
  elements.adminWikiSemanticSearchEnabled.checked = true;
  elements.adminWikiSemanticScoreThreshold.value = '0.7';
  guard.globals.document = {
    getElementById: guard.boundary('document.getElementById', (id) => elements[id] || null)
  };
  const jobsModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/jobs-view.ts',
    guard.globals
  );
  assertExactKeys(jobsModule, ['createAdminJobsView'], 'Admin jobs module exports changed');
  const drainJob = {
    job_id: 'drain-active',
    kind: 'wiki_search_drain',
    status: 'running',
    phase: 'writing_graph',
    created_at: '2026-08-04T00:00:00.000Z',
    payload: { mode: 'repair' },
    progress: {
      current: 2,
      total: 5,
      unit: 'docs',
      processed: 2,
      remaining: 3,
      elapsedMs: 2000,
      stageCurrent: 25,
      stageTotal: 100,
      stageUnit: 'edges',
      stageElapsedMs: 1200
    },
    stats: { processed: 2, remaining: 3, failed: 0 }
  };
  const state = {
    view: 'admin',
    adminSection: 'operations',
    jobs: [
      drainJob,
      {
        job_id: 'failed-job',
        kind: 'generic_job',
        status: 'failed',
        created_at: '2026-08-04T00:01:00.000Z',
        error: 'failed'
      }
    ],
    jobFilter: 'all',
    threads: [],
    messages: [{ role: 'user', content: 'hello' }],
    historyMeta: { mode: 'sqlite' },
    status: {
      historyStoreMode: 'sqlite',
      sqliteSearchEnabled: true,
      wikiVectorSupport: {
        ok: true,
        embeddingEnabled: true,
        embeddingProvider: 'local_transformers',
        embeddingModel: 'exp-models/dragonkue-KoEn-E5-Tiny-ONNX',
        embeddingDimensions: 384,
        embeddingDevice: 'cpu',
        embeddingDtype: 'q8'
      },
      wikiSearchStatus: {
        ready: true,
        generation: 1,
        manifest: { chunks_table: 'wiki_search_chunks_v2_g1' },
        tables: { chunks: 4, vectors: 4, edges: 1, heads: 2 },
        required: { bm25: true, ngram: true, ann: true, scalar: true, labels: true },
        errors: []
      }
    },
    wikiStats: {
      searchPending: 3,
      searchFailed: 0,
      searchState: { activeGeneration: 1, requiresFullRebuild: false, reason: '' },
      searchSupport: { ok: true }
    }
  };
  const calls = [];
  const jobsView = jobsModule.createAdminJobsView({
    state,
    getCurrentConfig: guard.boundary('getCurrentConfig', () => ({
      wiki: {
        semanticSearchEnabled: true,
        semanticScoreThreshold: 0.7,
        embeddingProvider: 'local_transformers',
        embeddingModel: 'exp-models/dragonkue-KoEn-E5-Tiny-ONNX',
        embeddingDimensions: 384,
        embeddingDevice: 'cpu',
        embeddingDtype: 'q8'
      }
    })),
    jobService: {
      isTerminalJobStatus: (status) => ['completed', 'failed', 'canceled'].includes(String(status || '')),
      activeJobCount: () => state.jobs.filter((job) => !['completed', 'failed', 'canceled'].includes(job.status)).length,
      activeVectorDrainJob: () => drainJob,
      currentVectorJob: () => drainJob
    },
    jobTone: (status) => status === 'failed' ? 'danger' : status === 'completed' ? 'good' : status === 'canceled' ? 'muted' : 'warning',
    previewUnitNumber: guard.boundary('previewUnitNumber', (raw, fallback) => {
      const value = Number(raw);
      return Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
    }),
    renderSidebarSummary: guard.boundary('renderSidebarSummary', () => calls.push('sidebar')),
    renderAdminOverview: guard.boundary('renderAdminOverview', () => calls.push('overview'))
  });
  guard.assertSilent('Admin jobs view');
  assertExactKeys(jobsView, [
    'adminMiniStatHtml',
    'formatCompactJobDuration',
    'renderAdminVectorStatus',
    'renderAdminVectorProgress',
    'renderOpsSummary',
    'renderJobs',
    'setJobControls',
    'renderRawJobs',
    'renderCancelError'
  ], 'Admin jobs view API changed');

  jobsView.renderJobs();
  assert(elements.adminJobRows.innerHTML.includes('검색 대기열 처리') && elements.adminJobRows.innerHTML.includes('data-admin-job-open="drain-active"'), 'Admin job kind and details trigger must identify the active job');
  elements.adminJobRows.onclick({ target: { closest: () => ({ dataset: { adminJobOpen: 'drain-active' } }) } });
  assert(elements.adminJobDialog.open && elements.adminJobDialogBody.innerHTML.includes('wiki_search_drain') && elements.adminJobDialogBody.innerHTML.includes('data-job-cancel="drain-active"'), 'Admin job details must retain its kind and scoped cancel action');
  elements.adminJobDialog.open = false;

  state.jobFilter = 'completed';
  jobsView.renderJobs();
  assert(elements.adminJobRows.innerHTML.includes('선택한 상태의 작업이 없습니다.'), 'Admin empty job filter rendering changed');
  state.jobFilter = 'all';

  jobsView.renderAdminVectorStatus();
  assert(elements.adminVectorStatusGrid.innerHTML.includes('SQLite hybrid search'), 'Admin LanceDB search status rendering changed');
  assert(elements.adminVectorStatusGrid.innerHTML.includes('BM25 · n-gram · ANN'), 'Admin hybrid index rendering changed');
  jobsView.renderAdminVectorProgress();
  assert(elements.adminVectorProgress.className.includes('warning'), 'Admin vector progress tone changed');
  assert(elements.adminVectorProgress.innerHTML.includes('remaining='), 'Admin vector progress detail changed');
  assert(elements.adminVectorProgress.innerHTML.includes('stage 25 / 100 edges'), 'Admin graph row progress is missing');
  assert(elements.adminVectorProgress.innerHTML.includes('stage elapsed=2s'), 'Admin graph heartbeat elapsed time is missing');
  assert(elements.adminDrainVectorSyncBtn.disabled === true, 'Admin vector action disablement changed');

  drainJob.phase = 'chunking';
  drainJob.progress = {
    ...drainJob.progress,
    stageCurrent: 3,
    stageTotal: 5,
    stageUnit: 'documents',
    documentCurrent: 4,
    documentTotal: 5,
    documentPath: 'wiki/concepts/fast-token-chunking.md',
    chunkCurrent: 7,
    charCurrent: 4096,
    charTotal: 8192,
    reusedChunks: true,
    budgetChecks: 9,
    documentElapsedMs: 1750
  } as any;
  jobsView.renderAdminVectorProgress();
  assert(elements.adminVectorProgress.innerHTML.includes('doc 4 / 5: wiki/concepts/fast-token-chunking.md'),
    'Admin document chunking progress is missing');
  assert(elements.adminVectorProgress.innerHTML.includes('chunks=7') && elements.adminVectorProgress.innerHTML.includes('chunks=reused'),
    'Admin chunk count/reuse progress is missing');
  assert(elements.adminVectorProgress.innerHTML.includes('token checks=9') && elements.adminVectorProgress.innerHTML.includes('doc elapsed=2s'),
    'Admin tokenizer/document timing progress is missing');

  jobsView.setJobControls({ activeJob: drainJob });
  assert(elements.cancelJobId.value === 'drain-active' && elements.jobFilter.value === 'all', 'Admin job controls changed');
  const rawDisclosure = { open: false };
  elements.jobsRaw.closest = () => rawDisclosure;
  jobsView.renderRawJobs();
  assert(elements.jobsRaw.textContent.includes('펼치면'), 'Closed Admin raw jobs should stay lazy');
  rawDisclosure.open = true;
  jobsView.renderRawJobs();
  assert(elements.jobsRaw.textContent.includes('drain-active'), 'Admin raw jobs rendering changed');
  jobsView.renderCancelError(new Error('cancel failed'));
  assert(elements.jobsRaw.textContent === '오류: cancel failed', 'Admin cancel error rendering changed');

  jobsView.renderOpsSummary();
  assert(calls.join(',') === 'sidebar', 'Admin operations callback order changed');
  assert(elements.opsSummary.innerHTML.includes('Active Jobs'), 'Admin operations summary did not render while visible');
  calls.length = 0;
  elements.opsSummary.innerHTML = 'preserved';
  state.view = 'workspace';
  jobsView.renderOpsSummary();
  assert(calls.join(',') === 'sidebar', 'Hidden Admin job refresh should only update the sidebar');
  assert(elements.opsSummary.innerHTML === 'preserved', 'Hidden Admin job refresh rewrote operations DOM');
}

function checkAdminViewConstruction() {
  const guard = constructionGuard();
  function classList() {
    return {
      toggle() {},
      remove() {}
    };
  }
  const elements: Record<string, any> = {};
  for (const id of [
    'view-admin',
    'adminAdvancedSections',
    'upstreamToken',
    'toggleUpstreamTokenVisibility',
    'adminDocTopKDefaultHint',
    'adminContextMaxCharsTotalHint',
    'adminContextDocsMaxCharsHint',
    'adminUpstreamMaxBytesHint',
    'adminLogRotateMaxBytes',
    'adminLogRotateMaxBytesHint'
  ]) {
    elements[id] = {
      value: '',
      checked: false,
      hidden: false,
      innerHTML: '',
      textContent: '',
      className: '',
      classList: classList(),
      attributes: {},
      setAttribute(name, value) {
        this.attributes[name] = String(value);
      }
    };
  }
  elements.adminLogRotateMaxBytes.value = '20';
  const sectionButtons: Record<string, any> = {};
  const sectionPanels: Record<string, any> = {};
  for (const key of ['runtime', 'retrieval', 'skills', 'tools', 'mcp', 'history', 'advanced']) {
    sectionButtons[key] = {
      dataset: { adminSection: key },
      classList: classList(),
      attributes: {},
      tabIndex: -1,
      setAttribute(name, value) {
        this.attributes[name] = String(value);
      }
    };
    sectionPanels[key] = {
      dataset: { adminSectionPanel: key },
      classList: classList(),
      hidden: false
    };
  }
  guard.globals.document = {
    getElementById: guard.boundary('document.getElementById', (id) => elements[id] || null),
    querySelectorAll: guard.boundary('document.querySelectorAll', (selector) => {
      if (selector === '[data-admin-section]') return Object.values(sectionButtons);
      if (selector === '[data-admin-section-panel]') return Object.values(sectionPanels);
      return [];
    })
  };
  const viewModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/view.ts',
    guard.globals
  );
  assertExactKeys(viewModule, ['createAdminView'], 'Admin view module exports changed');
  const state = {
    adminSection: 'runtime',
    adminTokenVisible: false,
    configSnapshot: {
      saved: {
        provider: { upstreamTimeoutMs: 900000 },
        upstream: { baseUrl: 'http://127.0.0.1:1234', profileId: 'profile-a', model: 'model-a' },
        rag: { enabledDefault: true, docTopKDefault: 20, contextMaxCharsTotal: 64000 },
        wiki: {},
        logging: {},
        agentic: {}
      }
    },
    status: { upstream: {}, wikiVectorSupport: { ok: true } },
    tokenMeta: { exists: true },
    model: 'model-a',
    adminModelOptions: [],
    adminModelOptionsLoading: false,
    adminModelOptionsError: '',
    adminModelOptionsSourceUrl: '',
    historyReviewThreadId: '',
    threadId: 'a'
  };
  const adminView = viewModule.createAdminView({
    state,
    getCurrentConfig: guard.boundary('getCurrentConfig', () => JSON.parse(JSON.stringify(state.configSnapshot.saved))),
    modelService: {
      fallbackModelId: guard.boundary('fallbackModelId', () => 'model-a'),
      availableAdminModelRecords: guard.boundary('availableAdminModelRecords', () => []),
      findAdminModelRecord: guard.boundary('findAdminModelRecord', () => null),
      findModelRecord: guard.boundary('findModelRecord', () => null)
    },
    configHelpers: {
      previewMegabytesToBytes: guard.boundary('previewMegabytesToBytes', () => 20 * 1048576),
      previewPositiveInt: guard.boundary('previewPositiveInt', (raw, fallback) => Number(raw) || fallback),
      syncAdminRangePair: guard.boundary('syncAdminRangePair', (_numberId, _rangeId, options) => options.fallback)
    },
    agenticAdminView: {
      adminSkillsHtml: () => '<section>skills</section>',
      adminAgenticToolsHtml: () => '<section>tools</section>',
      adminMcpManagementHtml: () => '<section>mcp</section>',
      renderAdminSkills: guard.boundary('renderAdminSkills', () => undefined)
    },
    jobsView: {
      adminMiniStatHtml: () => '<article>stat</article>',
      formatCompactJobDuration: () => '1s',
      renderOpsSummary: () => undefined,
      renderAdminVectorStatus: guard.boundary('renderAdminVectorStatus', () => undefined)
    },
    threadDisplayTitle: guard.boundary('threadDisplayTitle', (row) => row.threadId || 'thread')
  });
  guard.assertSilent('Admin view');
  assertExactKeys(adminView, [
    'mount',
    'render',
    'renderAdminUi',
    'renderDraftSummary',
    'renderAdminOverview',
    'renderAdminModelCatalog',
    'renderTokenMeta',
    'selectHistoryReviewThread',
    'renderAdminHistoryReview',
    'showAdminNotice',
    'renderOpsSummary',
    'renderAdminVectorStatus'
  ], 'Admin view API changed');

  adminView.mount();
  assert(elements['view-admin'].innerHTML.includes('id="admin-panel-runtime"'), 'Admin runtime host changed');
  assert(elements['view-admin'].innerHTML.includes('id="admin-panel-history"'), 'Admin history host changed');

  state.adminSection = 'history';
  adminView.renderAdminUi();
  assert(sectionButtons.history.attributes['aria-selected'] === 'true', 'Admin selected tab ARIA changed');
  assert(sectionPanels.runtime.hidden === true && sectionPanels.history.hidden === false, 'Admin section visibility changed');

  const selected = adminView.selectHistoryReviewThread({
    groups: [{ threadId: 'a' }, { threadId: 'b' }],
    preferredThreadId: 'b',
    fallbackThreadId: 'a'
  });
  assert(selected === 'b', 'Admin history thread selection changed');
}

function checkAdminControlDeckViewConstruction() {
  const guard = constructionGuard();
  const element = (dataset: Record<string, string> = {}) => ({
    dataset, hidden: false, open: false, innerHTML: '', textContent: '', value: '', disabled: false, type: '',
    attributes: {} as Record<string, string>, classList: { toggle() {} }, contains: () => false,
    dialogs: [] as Array<{ open: boolean, close: () => void }>,
    querySelectorAll(selector) { return selector === 'dialog[open]' ? this.dialogs.filter(dialog => dialog.open) : []; },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    removeAttribute(name) { delete this.attributes[name]; }
  });
  const elements = Object.fromEntries([
    'view-admin', 'adminPageTitle', 'adminBack', 'upstreamToken', 'toggleUpstreamTokenVisibility', 'adminNotice',
    'adminSettingsSearch', 'adminSettingsSearchResults', 'adminModifiedOnly', 'adminSearchDialog', 'adminReviewDialog',
    'adminReviewList', 'adminReviewSave', 'adminDraftbar', 'adminDirtyCount', 'saveConfigBtn', 'resetConfigDraftBtn'
  ].map(id => [id, element()]));
  const buttons = primaryPages.map(key => element({ adminPage: key }));
  const panels = [...adminRoutes, 'operations'].map(key => element({ adminPagePanel: key }));
  const detailDialog = { open: false, close() { this.open = false; } };
  panels.find(panel => panel.dataset.adminPagePanel === 'tools').dialogs.push(detailDialog);
  const rows = ['adminBaseUrl', 'adminUpstreamTimeoutMs', 'adminWikiEmbeddingTimeoutMs'].map(id => element({ adminSettingId: id }));
  guard.globals.document = {
    getElementById: guard.boundary('document.getElementById', id => elements[id] || null),
    querySelector: guard.boundary('document.querySelector', () => null),
    querySelectorAll: guard.boundary('document.querySelectorAll', selector => ({
      '[data-admin-page]': buttons, '[data-admin-page-panel]': panels, '[data-admin-setting-id]': rows
    })[selector] || [])
  };
  const navigation = loadRendererModule(repoRoot, 'renderer/features/admin/navigation.ts');
  const draftModule = loadRendererModule(repoRoot, 'renderer/features/admin/draft-state.ts');
  const settingsSearch = loadRendererModule(repoRoot, 'renderer/features/admin/settings-search.ts');
  const viewModule = loadRendererModule(repoRoot, 'renderer/features/admin/view.ts', guard.globals);
  const state = {
    adminSection: 'settings', adminTokenVisible: false, adminSettingsQuery: '', adminSettingsModifiedOnly: false,
    adminSettingsHighlightId: '', adminConfigSaving: false
  };
  const draftState = draftModule.createAdminDraftState();
  draftState.captureBaseline({ adminBaseUrl: 'http://one', adminUpstreamTimeoutMs: '900000', adminWikiEmbeddingTimeoutMs: '60000' });
  const renderCalls = [];
  const pages = ['ai-connection', 'retrieval', 'agent-runtime', 'skills', 'mcp', 'operations', 'records'].map(key => ({
    key, html: () => '<section></section>', render: guard.boundary('render:' + key, () => renderCalls.push(key)),
    selectHistoryReviewThread: key === 'records' ? ({ preferredThreadId }) => preferredThreadId : undefined
  }));
  const adminView = viewModule.createAdminView({
    state, navigation, pages, draftState, settingsSearch,
    savedMcpJson: guard.boundary('savedMcpJson', () => '{}'),
    jobsView: {
      renderOpsSummary: guard.boundary('renderOpsSummary', () => undefined),
      renderAdminVectorStatus: guard.boundary('renderAdminVectorStatus', () => undefined)
    }
  });
  guard.assertSilent('Admin view');
  assertExactKeys(adminView, [
    'mount', 'render', 'renderAdminUi', 'renderDraftSummary', 'renderAdminOverview', 'renderSearchResults',
    'renderReview', 'getDraftChanges', 'renderAdminModelCatalog', 'renderTokenMeta', 'selectHistoryReviewThread',
    'renderAdminHistoryReview', 'showAdminNotice', 'renderOpsSummary', 'renderAdminVectorStatus'
  ], 'Admin view API changed');

  adminView.mount();
  const markup = elements['view-admin'].innerHTML;
  for (const id of ['adminSettingsSearch', 'adminModifiedOnly', 'adminOpenSearch', 'adminSearchDialog', 'adminDirtyCount', 'adminReviewDialog', 'adminBack']) {
    assert(markup.includes('id="' + id + '"'), 'Admin shell control missing: ' + id);
  }
  assert(!markup.includes('admin-panel-advanced') && !markup.includes('adminNavigationToggle'), 'obsolete Admin navigation remained');
  assert(elements.adminDraftbar.hidden && elements.saveConfigBtn.disabled, 'clean draft footer should be hidden');

  for (const route of adminRoutes) {
    state.adminSection = route;
    adminView.renderAdminUi();
    assert(panels.every(panel => panel.hidden === (panel.dataset.adminPagePanel !== route)), 'Admin panel visibility changed: ' + route);
    assert(buttons.every(button => (button.attributes['aria-current'] === 'page') === (button.dataset.adminPage === route.split('/')[0])), 'Admin active primary ARIA changed: ' + route);
    assert(elements.adminBack.hidden === !route.includes('/'), 'back control should appear on details: ' + route);
    if (route === 'tools') detailDialog.open = true;
    if (route === 'tools/json') assert(!detailDialog.open, 'leaving Tools must close a resource dialog hosted in its panel');
  }
  assert(renderCalls.at(-1) === 'records', 'log route should refresh the records module');
  assert(adminView.selectHistoryReviewThread({ preferredThreadId: 'b' }) === 'b', 'Admin records delegation changed');

  draftState.update('adminBaseUrl', 'http://changed');
  elements.adminSearchDialog.open = true;
  elements.adminReviewDialog.open = true;
  state.adminSettingsQuery = 'timeout';
  adminView.renderAdminUi();
  assert(!elements.adminDraftbar.hidden && !elements.saveConfigBtn.disabled && elements.adminDirtyCount.textContent.includes('1'), 'single dirty draft footer changed');
  assert(rows[0].attributes['data-admin-dirty'] === 'true', 'Admin dirty row marker missing');
  assert(elements.adminReviewList.innerHTML.includes('<del>http://one</del>') && elements.adminReviewList.innerHTML.includes('<ins>http://changed</ins>'), 'review must present both values');
  assert(elements.adminSettingsSearchResults.innerHTML.includes('adminUpstreamTimeoutMs') && elements.adminSettingsSearchResults.innerHTML.includes('adminWikiEmbeddingTimeoutMs'), 'cross-page timeout search results missing');
  state.adminSettingsQuery = '';
  state.adminSettingsModifiedOnly = true;
  adminView.renderAdminUi();
  assert(elements.adminSettingsSearchResults.innerHTML.includes('data-admin-search-result="adminBaseUrl"') && !elements.adminSettingsSearchResults.innerHTML.includes('adminUpstreamTimeoutMs'), 'modified-only finder should restrict hits to dirty fields');
  assert(rows.every(row => !row.hidden), 'filtering the finder must keep all supported settings on their pages');
}

function checkAdminNavigation() {
  const navigationModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/navigation.ts'
  );
  assertExactKeys(navigationModule, [
    'adminNavigationHtml', 'adminPageKeys', 'adminPageTitle', 'adminViewKeys', 'normalizeAdminPage', 'primaryAdminPage'
  ], 'Admin navigation exports changed');
  assert(navigationModule.adminPageKeys().join(',') === primaryPages.join(','), 'Admin primary page order changed');
  assert(navigationModule.adminViewKeys().join(',') === adminRoutes.join(','), 'Admin detail routes changed');
  for (const route of adminRoutes) {
    assert(navigationModule.normalizeAdminPage(route) === route, 'canonical route lost: ' + route);
    const primary = route.split('/')[0];
    const buttons = navigationModule.adminNavigationHtml(route).match(/<button\b[^>]*>/g) || [];
    const active = buttons.filter(button => button.includes('aria-current="page"'));
    assert(buttons.length === 3 && active.length === 1 && active[0].includes('data-admin-page="' + primary + '"'),
      'child route should keep its primary button active: ' + route);
  }
  for (const [legacy, route] of Object.entries({
    runtime: 'settings', 'ai-connection': 'settings', advanced: 'settings/model', retrieval: 'settings/search',
    'agent-runtime': 'settings/agent', skills: 'tools', mcp: 'tools', records: 'operations', history: 'operations', unknown: 'settings'
  })) {
    assert(navigationModule.normalizeAdminPage(legacy) === route, 'legacy Admin route changed: ' + legacy);
  }
  const stateModule = loadRendererModule(repoRoot, 'renderer/state.ts');
  const state = stateModule.createRendererState();
  assert(state.adminSection === 'settings', 'Admin initial page changed');
  assert(state.adminSettingsQuery === '', 'Admin search default changed');
  assert(state.adminSettingsModifiedOnly === false, 'Admin modified filter default changed');
  assert(state.adminConnectionCheck === null, 'Admin must not report a connection check before running one');
  assert(state.adminSettingsHighlightId === '', 'Admin highlight default changed');
  assert(state.adminConfigSaving === false, 'Admin saving state default changed');
}

function checkAdminSettingsSearchAndDraft() {
  const searchModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/settings-search.ts'
  );
  assertExactKeys(searchModule, [
    'ADMIN_SETTING_FIELDS', 'adminSettingById', 'finderResults', 'groupAdminSearchResults',
    'searchAdminSettings'
  ], 'Admin search exports changed');
  assert(searchModule.ADMIN_SETTING_FIELDS.length === 53 && new Set(searchModule.ADMIN_SETTING_FIELDS.map(field => field.id)).size === 53, 'Admin search must cover 53 distinct config fields');
  assert(!searchModule.ADMIN_SETTING_FIELDS.some(field => field.id === 'adminAgenticAlwaysAllow'), 'removed engine settings must not appear in search');
  assert(searchModule.searchAdminSettings('Responses').some(row => row.id === 'adminAgenticApiMode'), 'Responses API setting must be searchable');
  assert(searchModule.searchAdminSettings('시스템 프롬프트').some(row => row.id === 'adminPersonalSystemPrompt'), 'personal prompt setting must be searchable');
  assert(searchModule.searchAdminSettings('사용자 승인').some(row => row.id === 'adminAgenticExecutionApproval'), 'Execution approval must be searchable');
  assert(searchModule.ADMIN_SETTING_FIELDS.every(field => !field.id.startsWith('adminProvider')), 'external API settings must not be searchable');
  for (const query of ['temperature', '온도', '샘플링']) {
    assert(searchModule.searchAdminSettings(query).some(row => row.id === 'adminTemperature'), 'temperature setting must be searchable: ' + query);
  }
  assert(
    searchModule.searchAdminSettings('timeout').map((row) => row.id).includes('adminUpstreamTimeoutMs'),
    'timeout search missing connection setting'
  );
  assert(
    searchModule.searchAdminSettings('로그').filter(row => row.page === 'operations/logs').map(row => row.id).sort().join(',')
      === 'adminLogLevel,adminLogRotateMaxBytes,adminLogRotateMaxFiles',
    'Korean log search should find all three log policy settings on the logs detail page'
  );
  assert(
    searchModule.searchAdminSettings('', {
      dirtyKeys: ['adminBaseUrl'],
      modifiedOnly: true
    })[0].id === 'adminBaseUrl',
    'modified filter changed'
  );
  assert(
    Object.keys(searchModule.groupAdminSearchResults([
      searchModule.adminSettingById('adminLogLevel'),
      searchModule.adminSettingById('adminBaseUrl')
    ])).join(',') === 'settings,operations/logs',
    'search result page order changed'
  );

  const draftModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/draft-state.ts'
  );
  assertExactKeys(draftModule, ['createAdminDraftState'], 'Admin draft exports changed');
  const draft = draftModule.createAdminDraftState();
  assertExactKeys(draft, [
    'captureBaseline', 'changes', 'commitCurrent', 'currentValues', 'dirtyCount',
    'dirtyKeys', 'errorEntries', 'hasErrors', 'isDirty',
    'resetToBaseline', 'setError', 'setModelChanges', 'update'
  ], 'Admin draft API changed');
  draft.captureBaseline({ adminBaseUrl: 'http://one', adminRagEnabledDefault: true });
  draft.update('adminBaseUrl', 'http://two');
  assert(draft.dirtyCount() === 1 && draft.isDirty('adminBaseUrl'), 'draft dirty transition changed');
  draft.setError('adminBaseUrl', 'URL을 입력하세요');
  assert(draft.hasErrors() && draft.errorEntries()[0][0] === 'adminBaseUrl', 'draft error transition changed');
  assert(JSON.stringify(draft.changes()) === JSON.stringify([{
    id: 'adminBaseUrl', modelId: '', before: 'http://one', after: 'http://two', error: 'URL을 입력하세요'
  }]), 'review must include the original value, edited value and validation error');
  draft.update('adminBaseUrl', 'http://one');
  draft.setError('adminBaseUrl', '');
  assert(draft.dirtyCount() === 0 && !draft.hasErrors(), 'draft clean transition changed');
  draft.update('adminRagEnabledDefault', false);
  draft.commitCurrent();
  assert(
    draft.dirtyCount() === 0 && draft.currentValues().adminRagEnabledDefault === false,
    'draft commit changed'
  );
}

function checkAdminAiConnectionPage() {
  const guard = constructionGuard();
  const pageModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/pages/ai-connection.ts',
    guard.globals
  );
  assertExactKeys(
    pageModule,
    ['createAdminAiConnectionPage'],
    'AI connection page exports changed'
  );
  const page = pageModule.createAdminAiConnectionPage({
    state: {
      adminModelOptions: [],
      adminModelOptionsLoading: false,
      adminModelOptionsError: '',
      adminModelOptionsSourceUrl: '',
      configSnapshot: { saved: { upstream: { model: 'model-a' } } },
      model: 'model-a',
      status: { upstream: { appliedBaseUrl: 'http://127.0.0.1:8080' } },
      tokenMeta: { exists: true }
    },
    getCurrentConfig: guard.boundary('getCurrentConfig', () => ({
      provider: { upstreamTimeoutMs: 900000 },
      upstream: { baseUrl: 'http://127.0.0.1:8080', model: 'model-a' }
    })),
    modelService: {
      fallbackModelId: guard.boundary('fallbackModelId', () => 'model-a'),
      availableAdminModelRecords: guard.boundary('availableAdminModelRecords', () => []),
      findAdminModelRecord: guard.boundary('findAdminModelRecord', () => null),
      findModelRecord: guard.boundary('findModelRecord', () => null)
    },
    adminMiniStatHtml: guard.boundary('adminMiniStatHtml', () => '<article></article>'),
    setNotice: guard.boundary('setNotice', () => undefined)
  });
  guard.assertSilent('AI connection page');
  assertExactKeys(
    page,
    ['html', 'renderModelCatalog', 'renderStatus', 'renderTokenMeta'],
    'AI connection page API changed'
  );
  const html = page.html();
  for (const id of [
    'adminBaseUrl', 'adminModelSelect', 'adminContextWindowTokens', 'adminContextWindowTokensRange', 'adminContextWindowTokensHint', 'adminUpstreamModelCatalogPath',
    'adminUpstreamChatCompletionsPath', 'adminUpstreamTimeoutMs',
    'upstreamToken', 'toggleUpstreamTokenVisibility', 'saveUpstreamToken',
    'checkUpstreamToken', 'adminModelCatalogNotice', 'adminModelMetaGrid',
    'adminTokenMeta'
  ]) {
    assert(html.includes(`id="${id}"`), `AI connection field missing: ${id}`);
  }
  assert(html.includes('data-admin-advanced="ai-connection"'), 'connection advanced disclosure missing');
  assert(html.includes('보안 저장소'), 'token persistence boundary is not explained');
}

function checkAdminRetrievalAndOperationsPages() {
  const retrievalGuard = constructionGuard();
  const retrievalModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/pages/retrieval.ts',
    retrievalGuard.globals
  );
  assertExactKeys(
    retrievalModule,
    ['createAdminRetrievalPage'],
    'Admin retrieval page exports changed'
  );
  const retrievalPage = retrievalModule.createAdminRetrievalPage({
    state: {},
    configHelpers: {
      syncAdminRangePair: retrievalGuard.boundary('syncAdminRangePair', () => 20)
    },
    jobsView: {
      renderAdminVectorStatus: retrievalGuard.boundary('renderAdminVectorStatus', () => undefined),
      renderAdminVectorProgress: retrievalGuard.boundary('renderAdminVectorProgress', () => undefined)
    }
  });
  retrievalGuard.assertSilent('Admin retrieval page');
  assertExactKeys(
    retrievalPage,
    ['html', 'renderHints', 'renderStatus'],
    'Admin retrieval page API changed'
  );
  const retrievalHtml = retrievalPage.html();
  assert(retrievalHtml.includes('id="adminAgenticExecutionApproval"') && retrievalHtml.includes('value="always" selected>항상 승인') && retrievalHtml.includes('value="manual">사용자에게 확인'), 'Execution approval must default to always and offer manual confirmation');
  assert(!retrievalHtml.includes('adminContextWindowTokens'), 'model context capacity belongs only to AI connection');
  assert(retrievalHtml.includes('id="adminReversePacking"'), 'reverse packing missing from retrieval');
  for (const legacyId of [
    'adminWikiRerankCandidateLimit',
    'adminWikiRerankBatchSize',
    'adminWikiRerankMaxLength',
    'adminWikiRerankTimeoutMs',
    'adminWikiRerankScoreWeight'
  ]) {
    assert(!retrievalHtml.includes(`id="${legacyId}"`), `legacy retrieval control remains: ${legacyId}`);
  }
  assert(retrievalHtml.includes('벡터 우선') && retrievalHtml.includes('BM25 최소 추가'), 'retrieval page should describe vector-first selection and BM25 minimum');
  assert(retrievalHtml.includes('id="adminWikiGraphAppendTopN"') && retrievalHtml.includes('id="adminGraphContextMaxTokens"'), 'graph controls missing');
  assert(!/rerank/i.test(retrievalHtml), 'retrieval page should not describe reranking');
  assert(!retrievalHtml.includes('id="adminFullRebuildVectorIndexBtn"'), 'maintenance leaked into retrieval');

  const operationsGuard = constructionGuard();
  const operationsModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/pages/operations.ts',
    operationsGuard.globals
  );
  assertExactKeys(
    operationsModule,
    ['createAdminOperationsPage'],
    'Admin operations page exports changed'
  );
  const operationsPage = operationsModule.createAdminOperationsPage({
    agenticAdminView: {
      adminAgenticProcessesHtml: operationsGuard.boundary(
        'adminAgenticProcessesHtml',
        () => '<section data-admin-processes></section>'
      )
    },
    jobsView: {
      renderAdminVectorStatus: operationsGuard.boundary('renderAdminVectorStatus', () => undefined),
      renderAdminVectorProgress: operationsGuard.boundary('renderAdminVectorProgress', () => undefined),
      renderOpsSummary: operationsGuard.boundary('renderOpsSummary', () => undefined),
      renderJobs: operationsGuard.boundary('renderJobs', () => undefined),
      renderRawJobs: operationsGuard.boundary('renderRawJobs', () => undefined)
    }
  });
  operationsGuard.assertSilent('Admin operations page');
  assertExactKeys(
    operationsPage,
    ['html', 'renderStatus'],
    'Admin operations page API changed'
  );
  const operationsHtml = operationsPage.html();
  for (const id of [
    'adminPrewarmEmbeddingBtn', 'adminDrainVectorSyncBtn',
    'adminRebuildVectorIndexBtn', 'adminFullRebuildVectorIndexBtn',
    'adminWikiSearchRebuildExecutionMode',
    'adminVectorStatusGrid', 'adminVectorProgress', 'jobsList'
  ]) {
    assert(operationsHtml.includes(`id="${id}"`), `operations target missing: ${id}`);
  }
  assert(
    operationsHtml.includes('data-admin-confirm-impact="full-reindex"'),
    'full reindex impact metadata missing'
  );
}

function checkAdminRecordsPage() {
  const guard = constructionGuard();
  const recordsModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/pages/records.ts',
    guard.globals
  );
  assertExactKeys(recordsModule, ['createAdminRecordsPage'], 'Admin records page exports changed');
  const recordsPage = recordsModule.createAdminRecordsPage({
    state: { historyReviewThreadId: '', threadId: 'a' },
    threadDisplayTitle: guard.boundary('threadDisplayTitle', (row) => row.threadId)
  });
  guard.assertSilent('Admin records page');
  assertExactKeys(recordsPage, [
    'html', 'renderHistoryReview', 'selectHistoryReviewThread'
  ], 'Admin records page API changed');
  const recordsHtml = recordsPage.html();
  for (const id of [
    'refreshHistory', 'historyReview', 'historySummary',
    'adminLogLevel', 'adminLogRotateMaxBytes', 'adminLogRotateMaxFiles'
  ]) {
    assert(recordsHtml.includes(`id="${id}"`), `records target missing: ${id}`);
  }
  assert(recordsPage.selectHistoryReviewThread({
    groups: [{ threadId: 'a' }, { threadId: 'b' }],
    preferredThreadId: 'b',
    fallbackThreadId: 'a'
  }) === 'b', 'records selection changed');
}

async function checkAdminControllerConstruction() {
  const guard = constructionGuard();
  const calls = [];
  const notices = [];
  const state: Record<string, any> = {};
  const elements: Record<string, any> = {
    upstreamToken: { value: 'secret-token' },
    adminMcpManualId: { value: 'manual-one' },
    adminMcpManualTitle: { value: 'Manual One' },
    adminMcpManualCommand: { value: 'node' },
    adminMcpManualArgs: { value: 'server.js\n--stdio' },
    adminMcpManualCwd: { value: 'C:\\workspace' },
    adminMcpManualEnvFromHost: { value: 'TOKEN\nHOME' },
    adminMcpManualAutoApprove: { checked: true },
    adminMcpManualRagSearch: { checked: true },
    adminMcpManifestJson: { value: '{"name":"manifest-one"}' },
    adminSkillNameInput: { value: 'demo-skill' },
    adminSkillContentInput: { value: '# Demo' },
    adminSkillOverwriteInput: { checked: false },
    adminPrewarmEmbeddingBtn: { disabled: false },
    adminRebuildVectorIndexBtn: { disabled: false },
    adminFullRebuildVectorIndexBtn: { disabled: false },
    adminWikiSearchRebuildExecutionMode: { value: 'balanced' },
    adminDrainVectorSyncBtn: { disabled: false }
  };
  let configDraft: Record<string, any> = {};
  let mcpRow: Record<string, any> | null = null;
  let skillRecord: Record<string, any> | null = null;
  let runtimeModelRefreshCount = 0;
  let configSyncCount = 0;
  let draftDirty = false;
  const catalogRequests = [];
  guard.globals.document = {
    querySelector: () => null,
    getElementById: guard.boundary('document.getElementById', (id) => elements[id] || null)
  };
  (guard.globals.document as any).body = { appendChild() {} };
  (guard.globals.document as any).createElement = () => {
    let close;
    return { setAttribute() {}, addEventListener(_name, callback) { close = callback; }, showModal() { this.returnValue = 'confirm'; close(); }, remove() {} };
  };
  guard.globals.window = { confirm: guard.boundary('window.confirm', () => true) };
  (guard.globals as any).performance = { now: () => 42 };
  const api: Record<string, any> = {
    async getRuntimeConfig() {
      calls.push(['api:getRuntimeConfig']);
      return { saved: {}, applied: {}, restartRequired: false };
    },
    async getStatus() {
      calls.push(['api:getStatus']);
      return { ok: true };
    }
  };
  const controllerModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/controller.ts',
    guard.globals
  );
  assertExactKeys(controllerModule, ['createAdminController'], 'Admin controller module exports changed');
  const controller = controllerModule.createAdminController({
    state,
    getAppApi: guard.boundary('getAppApi', () => api),
    configForm: {
      syncConfigForm: guard.boundary('syncConfigForm', () => {
        configSyncCount += 1;
        draftDirty = false;
        calls.push(['admin:sync-form']);
      }),
      syncMcpConfig: guard.boundary('syncMcpConfig', () => calls.push(['admin:sync-mcp'])),
      readConfigForm: guard.boundary('readConfigForm', () => configDraft),
      buildModelCatalogRequestFromForm: guard.boundary('buildModelCatalogRequestFromForm', () => ({})),
      getDraftConnectionRequest: guard.boundary('getDraftConnectionRequest', () => null),
      adminConnectionSaveError: guard.boundary('adminConnectionSaveError', () => ''),
      currentProfileId: guard.boundary('currentProfileId', () => 'profile-a')
    },
    adminView: {
      renderAdminUi: guard.boundary('renderAdminUi', () => calls.push(['admin:ui'])),
      renderAdminOverview: guard.boundary('renderAdminOverview', () => calls.push(['admin:overview'])),
      renderTokenMeta: guard.boundary('renderTokenMeta', () => calls.push(['admin:token'])),
      showAdminNotice: guard.boundary('showAdminNotice', (message, tone) => {
        calls.push(['admin:notice']);
        notices.push({ message, tone });
      })
    },
    jobsView: {
      renderOpsSummary: guard.boundary('renderOpsSummary', () => calls.push(['admin:ops'])),
      renderAdminVectorStatus: guard.boundary('renderAdminVectorStatus', () => calls.push(['admin:vector'])),
      renderAdminVectorProgress: guard.boundary('renderAdminVectorProgress', () => calls.push(['admin:vector-progress'])),
      formatCompactJobDuration: guard.boundary('formatCompactJobDuration', () => '1ms')
    },
    agenticAdminView: {
      renderAdminSkills: guard.boundary('renderAdminSkills', () => calls.push(['admin:skills'])),
      renderAdminMcpUi: guard.boundary('renderAdminMcpUi', () => calls.push(['admin:mcp'])),
      adminMcpInstalledRows: guard.boundary('adminMcpInstalledRows', () => []),
      adminMcpRowById: guard.boundary('adminMcpRowById', () => mcpRow),
      adminSkillByKey: guard.boundary('adminSkillByKey', () => skillRecord),
      defaultSkillTemplate: guard.boundary('defaultSkillTemplate', () => '# Skill')
    },
    modelService: {
      refreshRuntimeModels: guard.boundary('refreshRuntimeModels', async () => {
        runtimeModelRefreshCount += 1;
      }),
      refreshAdminModelCatalog: guard.boundary('refreshAdminModelCatalog', async (request) => {
        catalogRequests.push(request);
      })
    },
    applyInitialChatDefaults: guard.boundary('applyInitialChatDefaults', () => calls.push(['chat:apply-defaults'])),
    syncChatControls: guard.boundary('syncChatControls', () => calls.push(['chat:sync-controls'])),
    renderKnowledgeSummary: guard.boundary('renderKnowledgeSummary', () => calls.push(['knowledge:summary'])),
    renderWorkspaceSidebar: guard.boundary('renderWorkspaceSidebar', () => calls.push(['workspace:sidebar'])),
    renderWorkspaceConversation: guard.boundary('renderWorkspaceConversation', () => calls.push(['workspace:conversation'])),
    renderStatusSummary: guard.boundary('renderStatusSummary', () => calls.push(['renderer:status'])),
    setInfo: guard.boundary('setInfo', () => calls.push(['admin:raw-config'])),
    refreshJobs: guard.boundary('refreshJobs', async () => calls.push(['jobs:refresh']))
  });
  guard.assertSilent('Admin controller');
  assertExactKeys(controller, [
    'checkAdminConnection',
    'scheduleAdminConnectionPreview',
    'refreshAdminSkills',
    'installAdminSuperpowersSkillPack',
    'refreshAdminAgenticTools',
    'refreshAdminAgenticMcp',
    'reloadAdminAgenticMcp',
    'testAdminAgenticMcpServer',
    'installAdminAgenticMcpZip',
    'setAdminAgenticMcpEnabled',
    'setAdminAgenticMcpServerEnabled',
    'setAdminAgenticMcpServerRagSearchEnabled',
    'removeAdminAgenticMcpServer',
    'saveManualAdminAgenticMcpServer',
    'installAdminAgenticMcpManifest',
    'killAdminAgenticProcess',
    'openAdminSkill',
    'beginNewAdminSkill',
    'saveAdminSkillEditor',
    'importAdminSkillFolder',
    'deleteAdminSkill',
    'toggleAdminSkillPinned',
    'toggleBuiltinAdminSkill',
    'refreshConfig',
    'refreshStatus',
    'refreshTokenMeta',
    'saveAdminConfig',
    'saveUpstreamToken',
    'prewarmAdminEmbedding',
    'rebuildAdminVectorIndex',
    'startAdminVectorDrain'
  ], 'Admin controller API changed');

  await controller.refreshConfig();
  assert(JSON.stringify(calls) === JSON.stringify([
    ['api:getRuntimeConfig'],
    ['chat:apply-defaults'],
    ['chat:sync-controls'],
    ['admin:sync-form'],
    ['knowledge:summary'],
    ['admin:ops'],
    ['admin:raw-config'],
    ['admin:notice'],
    ['admin:overview']
  ]), `Admin config refresh order changed: ${JSON.stringify(calls)}`);

  state.configSnapshot.applied = { upstream: { baseUrl: 'http://running', profileId: 'profile-a' } };
  api.listProviderModels = async (...args) => {
    assert(args.length === 0, 'connection check must use the applied server and its stored credential');
    return { sourceUrl: 'http://running/v1/models', models: [{ id: 'active' }] };
  };
  await controller.checkAdminConnection();
  assert(state.adminConnectionCheck.ok && state.adminConnectionCheck.baseUrl === 'http://running' && state.adminConnectionCheck.profileId === 'profile-a', 'connection check must identify the applied profile');
  for (const response of [
    { models: [{ id: 'cached' }] },
    { sourceUrl: 'http://running/v1/models', fallbackReason: 'model_catalog_empty' },
    { sourceUrl: 'http://running/v1/models', error: 'connection refused' }
  ]) {
    api.listProviderModels = async () => response;
    await controller.checkAdminConnection();
    assert(!state.adminConnectionCheck.ok && notices.at(-1)?.tone === 'danger', 'unconfirmed model lists must not be reported as successful connection checks');
  }

  calls.length = 0;
  await controller.refreshStatus();
  assert(JSON.stringify(calls) === JSON.stringify([
    ['api:getStatus'],
    ['knowledge:summary'],
    ['workspace:sidebar'],
    ['workspace:conversation'],
    ['admin:ops'],
    ['renderer:status'],
    ['admin:overview'],
    ['admin:vector']
  ]), `Admin status refresh order changed: ${JSON.stringify(calls)}`);

  calls.length = 0;
  notices.length = 0;
  configDraft = { upstream: { model: 'saved-model' }, wiki: {} };
  draftDirty = true;
  const syncCountBeforeSuccess = configSyncCount;
  let savedConfigPayload = null;
  let savingStateObserved = false;
  api.saveRuntimeConfig = async (payload) => {
    savingStateObserved = state.adminConfigSaving === true;
    savedConfigPayload = payload;
    return {
      saved: { upstream: { model: 'saved-model' } },
      applied: { upstream: { model: 'saved-model' } },
      restartRequired: false
    };
  };
  api.upstreamTokenMeta = async ({ profileId }) => ({ profileId, exists: true });
  await controller.saveAdminConfig();
  assert(savedConfigPayload?.config === configDraft, 'Admin config save payload changed');
  assert(state.model === 'saved-model', 'Admin config save model synchronization changed');
  assert(runtimeModelRefreshCount === 1 && catalogRequests.length === 1, 'Admin config save refresh fanout changed');
  assert(notices.at(-1)?.tone === 'good', 'Admin config save success notice changed');
  assert(configSyncCount === syncCountBeforeSuccess + 1 && !draftDirty, 'Admin config save should commit the draft after persistence');
  assert(savingStateObserved && state.adminConfigSaving === false, 'Admin config saving state changed');

  notices.length = 0;
  draftDirty = true;
  savingStateObserved = false;
  const syncCountBeforeFailure = configSyncCount;
  api.saveRuntimeConfig = async () => {
    savingStateObserved = state.adminConfigSaving === true;
    throw new Error('config rejected');
  };
  await controller.saveAdminConfig();
  assert(notices.at(-1)?.tone === 'danger' && notices.at(-1)?.message.includes('config rejected'), 'Admin config save error handling changed');
  assert(configSyncCount === syncCountBeforeFailure && draftDirty === true, 'Admin config save failure should preserve the draft');
  assert(savingStateObserved && state.adminConfigSaving === false, 'Admin config saving failure cleanup changed');

  notices.length = 0;
  let savedTokenPayload = null;
  api.saveUpstreamToken = async (payload) => {
    savedTokenPayload = payload;
  };
  await controller.saveUpstreamToken();
  assert(JSON.stringify(savedTokenPayload) === JSON.stringify({ profileId: 'profile-a', token: 'secret-token' }), 'Admin token save payload changed');
  assert(elements.upstreamToken.value === '', 'Admin token field cleanup changed');
  assert(notices.at(-1)?.tone === 'good', 'Admin token save notice changed');

  api.listAgenticMcpInstallations = async () => ({ installations: [] });
  api.getAgenticMcpStatus = async () => ({ ok: true, servers: [] });
  state.adminAgenticMcpStatus = {
    enabled: true,
    servers: [{ id: 'other-server', serverVersion: { name: 'other', version: '2.0.0' } }]
  };
  api.testAgenticMcpServer = async () => ({
    ok: true,
    server: { id: 'manual-one' },
    serverVersion: { name: 'manual', version: '1.2.3' }
  });
  await controller.testAdminAgenticMcpServer('manual-one');
  assert(state.adminAgenticMcpStatus.servers.find((row) => row.id === 'manual-one')?.serverVersion?.version === '1.2.3', 'MCP test should retain the returned runtime version');
  assert(state.adminAgenticMcpStatus.servers[0].serverVersion.version === '2.0.0', 'testing a server should preserve other server versions');
  api.testAgenticMcpServer = async () => ({ ok: false, server: { id: 'manual-one' }, error: 'unavailable' });
  await controller.testAdminAgenticMcpServer('manual-one');
  assert(state.adminAgenticMcpStatus.servers.length === 2 && state.adminAgenticMcpStatus.servers[1].serverVersion === null, 'a failed test should clear only that server version without duplicating rows');
  let savedMcpPayload = null;
  api.saveAgenticMcpServer = async (payload) => {
    savedMcpPayload = payload;
    return { installations: { installations: [] } };
  };
  await controller.saveManualAdminAgenticMcpServer();
  assert(JSON.stringify(savedMcpPayload) === JSON.stringify({
    server: {
      id: 'manual-one',
      title: 'Manual One',
      enabled: true,
      type: 'stdio',
      command: 'node',
      args: ['server.js', '--stdio'],
      cwd: 'C:\\workspace',
      envFromHost: ['TOKEN', 'HOME'],
      autoApproveReadOnly: true,
      ragSearchEnabled: true
    }
  }), 'Admin manual MCP payload changed');
  assert(state.adminAgenticMcpBusy === false, 'Admin manual MCP busy cleanup changed');

  let sshTogglePayload = null;
  api.setAgenticMcpServerEnabled = async payload => {
    sshTogglePayload = payload;
    return { installations: { installations: [] } };
  };
  await controller.setAdminAgenticMcpServerEnabled('serena', true, true);
  assert(sshTogglePayload.serverId === 'serena' && sshTogglePayload.ssh && sshTogglePayload.enabled,
    'SSH MCP toggle must not change local enablement');

  let ragSearchTogglePayload = null;
  api.setAgenticMcpServerRagSearchEnabled = async (payload) => {
    ragSearchTogglePayload = payload;
    return { installations: { installations: [] } };
  };
  await controller.setAdminAgenticMcpServerRagSearchEnabled('manual-one', false);
  assert(
    JSON.stringify(ragSearchTogglePayload) === JSON.stringify({ serverId: 'manual-one', enabled: false }),
    'Admin MCP Chat RAG toggle payload changed'
  );
  assert(state.adminAgenticMcpBusy === false, 'Admin MCP Chat RAG toggle busy cleanup changed');

  let manifestPayload = null;
  api.installAgenticMcpManifest = async (payload) => {
    manifestPayload = payload;
    return { server: { id: 'manifest-one' }, installations: { installations: [] } };
  };
  await controller.installAdminAgenticMcpManifest();
  assert(JSON.stringify(manifestPayload) === JSON.stringify({ manifestJson: '{"name":"manifest-one"}' }), 'Admin MCP manifest payload changed');
  assert(state.adminAgenticMcpManifestOpen === false && state.adminAgenticMcpBusy === false, 'Admin MCP manifest cleanup changed');

  notices.length = 0;
  mcpRow = { id: 'managed-one', title: 'Managed One', packageRoot: 'C:\\managed\\one' };
  api.removeAgenticMcpServer = async () => ({ ok: false, packageDir: 'C:\\managed\\one', error: 'cleanup failed' });
  api.openPathInExplorer = async () => {
    throw new Error('explorer failed');
  };
  await controller.removeAdminAgenticMcpServer('managed-one');
  assert(state.adminAgenticMcpError === 'cleanup failed', 'Admin MCP cleanup failure state changed');
  assert(state.adminAgenticMcpBusy === false, 'Admin MCP removal busy cleanup changed');
  assert(notices.some((notice) => notice.message.includes('explorer failed') && notice.tone === 'danger'), 'Admin MCP cleanup explorer error changed');

  notices.length = 0;
  state.adminSkillEditor = { mode: 'create', name: '', content: '' };
  skillRecord = { name: 'demo-skill', origin: 'user', editable: true };
  let savedSkillPayload = null;
  api.saveAgenticSkill = async (payload) => {
    savedSkillPayload = payload;
    return { skill: { name: 'demo-skill' } };
  };
  api.listAgenticSkills = async () => ({ skills: [skillRecord] });
  api.listAgenticSkillPacks = async () => ({ packs: [] });
  api.getAgenticSkill = async () => ({ skill: { ...skillRecord, content: '# Demo' } });
  await controller.saveAdminSkillEditor();
  assert(JSON.stringify(savedSkillPayload) === JSON.stringify({ name: 'demo-skill', content: '# Demo', overwrite: false }), 'Admin Skill save payload changed');
  assert(state.adminSelectedSkillKey === 'user:demo-skill' && state.adminSkillEditor?.mode === 'view', 'Admin Skill save selection changed');

  notices.length = 0;
  let prewarmPayload = null;
  api.wikiPrewarmEmbedding = async (payload) => {
    prewarmPayload = payload;
    throw new Error('prewarm failed');
  };
  await controller.prewarmAdminEmbedding();
  assert(JSON.stringify(prewarmPayload) === JSON.stringify({}), 'Admin embedding prewarm payload changed');
  assert(elements.adminPrewarmEmbeddingBtn.disabled === false, 'Admin embedding prewarm finally cleanup changed');
  assert(notices.at(-1)?.tone === 'danger' && notices.at(-1)?.message.includes('prewarm failed'), 'Admin embedding prewarm error changed');

  calls.length = 0;
  let rebuildPayload = null;
  api.startWikiSearchRebuildJob = async (payload) => {
    rebuildPayload = payload;
    return { job_id: 'rebuild-one' };
  };
  await controller.rebuildAdminVectorIndex(true);
  assert(JSON.stringify(rebuildPayload) === JSON.stringify({
    executionMode: 'balanced',
    forceFullRebuild: true
  }), 'Admin vector rebuild payload changed');
  assert(state.wikiVectorRebuildJobId === 'rebuild-one', 'Admin vector rebuild job state changed');
  assert(calls.filter(([name]) => name === 'admin:vector-progress').length === 3, 'Admin vector rebuild must render starting, running and settled state');

  calls.length = 0;
  let drainPayload = null;
  api.startWikiSearchDrainJob = async (payload) => {
    drainPayload = payload;
    return { job_id: 'drain-one', reason: 'queue_empty' };
  };
  await controller.startAdminVectorDrain();
  assert(JSON.stringify(drainPayload) === JSON.stringify({}), 'Admin vector drain payload changed');
  assert(state.wikiVectorDrainJobId === 'drain-one', 'Admin vector drain job state changed');
  assert(calls.filter(([name]) => name === 'admin:vector-progress').length === 3, 'Admin vector drain must render starting, running and settled state');
}

async function checkAdminFeatureConstruction() {
  const guard = constructionGuard();
  const renderOrder = [];
  function trackedElement(name, trackedProperty) {
    const element: Record<string, any> = {
      checked: false,
      disabled: false,
      hidden: false,
      className: '',
      classList: { toggle() {}, remove() {} },
      setAttribute() {},
      contains: () => false
    };
    let trackedValue = '';
    Object.defineProperty(element, trackedProperty, {
      get() {
        return trackedValue;
      },
      set(value) {
        trackedValue = value;
        renderOrder.push(name);
      }
    });
    return element;
  }
  const elements: Record<string, any> = {
    cancelJobId: trackedElement('controls', 'value'),
    jobFilter: { value: 'all' },
    adminVectorStatusGrid: trackedElement('vector', 'innerHTML'),
    adminVectorNotice: { textContent: '', className: '' },
    adminVectorProgress: { className: '', innerHTML: '' },
    adminJobRows: trackedElement('jobs', 'innerHTML'),
    opsSummary: trackedElement('ops', 'innerHTML'),
    jobsRaw: trackedElement('raw', 'textContent'),
    adminDrainVectorSyncBtn: { disabled: false },
    adminRebuildVectorIndexBtn: { disabled: false },
    adminFullRebuildVectorIndexBtn: { disabled: false }
  };
  guard.globals.document = {
    getElementById: guard.boundary('document.getElementById', (id) => elements[id] || null)
  };
  const featureModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/index.ts',
    guard.globals
  );
  assertExactKeys(featureModule, ['createAdminFeature'], 'Admin feature module exports changed');
  const state: Record<string, any> = {
    view: 'workspace',
    jobs: [],
    threads: [],
    messages: [],
    jobFilter: 'all',
    status: { wikiVectorSupport: { ok: false } },
    wikiStats: null,
    configSnapshot: { saved: { upstream: {}, rag: {}, wiki: {}, logging: {}, agentic: {} } },
    adminSection: 'operations',
    adminModelOptions: []
  };
  const feature = featureModule.createAdminFeature({
    state,
    getAppApi: guard.boundary('getAppApi', () => ({})),
    getCurrentConfig: guard.boundary('getCurrentConfig', () => ({
      upstream: {},
      rag: {},
      wiki: {},
      logging: {},
      agentic: {}
    })),
    modelService: {
      fallbackModelId: guard.boundary('fallbackModelId', () => ''),
      availableAdminModelRecords: guard.boundary('availableAdminModelRecords', () => []),
      normalizeStoredModelMeta: guard.boundary('normalizeStoredModelMeta', (record) => record),
      findModelRecord: guard.boundary('findModelRecord', () => null),
      findAdminModelRecord: guard.boundary('findAdminModelRecord', () => null),
      refreshRuntimeModels: guard.boundary('refreshRuntimeModels', async () => undefined),
      refreshAdminModelCatalog: guard.boundary('refreshAdminModelCatalog', async () => undefined)
    },
    jobService: {
      isTerminalJobStatus: guard.boundary('isTerminalJobStatus', () => false),
      activeJobCount: guard.boundary('activeJobCount', () => 0),
      activeVectorDrainJob: guard.boundary('activeVectorDrainJob', () => null),
      currentVectorJob: guard.boundary('currentVectorJob', () => null)
    },
    jobTone: guard.boundary('jobTone', () => ''),
    renderSidebarSummary: guard.boundary('renderSidebarSummary', () => undefined),
    threadDisplayTitle: guard.boundary('threadDisplayTitle', () => 'thread'),
    applyInitialChatDefaults: guard.boundary('applyInitialChatDefaults', () => undefined),
    syncChatControls: guard.boundary('syncChatControls', () => undefined),
    renderKnowledgeSummary: guard.boundary('renderKnowledgeSummary', () => undefined),
    renderWorkspaceSidebar: guard.boundary('renderWorkspaceSidebar', () => undefined),
    renderWorkspaceConversation: guard.boundary('renderWorkspaceConversation', () => undefined),
    renderStatusSummary: guard.boundary('renderStatusSummary', () => undefined),
    setInfo: guard.boundary('setInfo', () => undefined),
    synchronizeKnowledgeJobs: guard.boundary('synchronizeKnowledgeJobs', async () => renderOrder.push('knowledge')),
    bindAdminEvents: guard.boundary('bindAdminEvents', () => undefined)
  });
  guard.assertSilent('Admin feature');
  assertExactKeys(feature, [
    'mount',
    'render',
    'bindEvents',
    'syncConfigForm',
    'refreshConfig',
    'refreshStatus',
    'refreshTokenMeta',
    'refreshModelCatalog',
    'refreshSkills',
    'refreshAgenticTools',
    'refreshAgenticMcp',
    'onModelsChanged',
    'onJobsChanged',
    'onJobCancelError',
    'selectHistoryReviewThread',
    'onHistoryChanged',
    'renderOpsSummary',
    'showNotice',
    'renderVectorStatus'
  ], 'Admin feature API changed');

  await feature.onJobsChanged({ activeJob: { job_id: 'job-one', status: 'running' } });
  const notificationOrder = renderOrder.filter((name) => ['controls', 'knowledge', 'vector', 'jobs', 'ops', 'raw'].includes(name));
  assert(JSON.stringify(notificationOrder) === JSON.stringify(['knowledge']), `Hidden Admin job refresh rendered heavy DOM: ${JSON.stringify(notificationOrder)}`);

  renderOrder.length = 0;
  state.view = 'admin';
  await feature.onJobsChanged({ activeJob: { job_id: 'job-one', status: 'running' } });
  const visibleNotificationOrder = renderOrder.filter((name) => ['controls', 'knowledge', 'vector', 'jobs', 'ops', 'raw'].includes(name));
  assert(JSON.stringify(visibleNotificationOrder) === JSON.stringify([
    'knowledge',
    'ops',
    'controls',
    'vector',
    'jobs',
    'raw'
  ]), `Visible Admin job notification order changed: ${JSON.stringify(visibleNotificationOrder)}`);
}

function checkAdminEventRegistration() {
  const registrations = [];
  const handlers: Record<string, any> = {};
  const calls = [];
  const elements: Record<string, any> = {};
  const documentStub = {
    addEventListener(type, handler) {
      registrations.push('document:' + type);
      handlers['document:' + type] = handler;
    },
    querySelector: () => elements.adminSearchDialog?.open ? elements.adminSearchDialog : null,
    querySelectorAll: () => [],
    getElementById(id) {
      if (!elements[id]) {
        elements[id] = {
          id, focused: false, open: false,
          showModal() { this.open = true; },
          close() { this.open = false; },
          querySelectorAll: () => [],
          focus() {
            this.focused = true;
          },
          addEventListener(type, handler) {
            registrations.push(`${id}:${type}`);
            handlers[`${id}:${type}`] = handler;
          }
        };
      }
      return elements[id];
    }
  };
  const eventsModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/events.ts',
    {
      document: documentStub,
      window: {
        addEventListener(type, handler) {
          registrations.push('window:' + type);
          handlers['window:' + type] = handler;
        }
      },
      requestAnimationFrame: (callback) => callback(),
      setTimeout: () => 1,
      clearTimeout: () => undefined
    }
  );
  assertExactKeys(eventsModule, ['bindAdminEvents'], 'Admin events module exports changed');
  const proxyMethods = (overrides: Record<string, any> = {}) => new Proxy(overrides, {
    get(target, property) {
      if (typeof property === 'string' && property in target) return target[property];
      return () => undefined;
    }
  });
  const state: Record<string, any> = {
    view: 'admin',
    adminSettingsQuery: '',
    adminSettingsModifiedOnly: false
  };
  eventsModule.bindAdminEvents({
    state,
    view: proxyMethods({ renderSearchResults: () => calls.push('search'), renderAdminUi: () => calls.push('render') }),
    configForm: proxyMethods({ trackConfigField: (target) => calls.push(`track:${target.id}`) }),
    agenticAdminView: proxyMethods(),
    controller: proxyMethods(),
    jobsView: proxyMethods(),
    jobService: proxyMethods()
  });
  assert(registrations[0] === 'refreshJobs:click', 'Admin first listener changed');
  assert(registrations.includes('jobsRawDisclosure:toggle'), 'Admin raw jobs lazy rendering listener missing');
  assert(registrations.includes('document:keydown'), 'Admin keyboard shortcuts must work while the admin view is open');
  assert(registrations.includes('view-admin:click'), 'Admin click delegation missing');
  assert(registrations.includes('view-admin:input'), 'Admin input delegation missing');
  assert(registrations.includes('view-admin:change'), 'Admin change delegation missing');
  assert(registrations.at(-1) === 'checkUpstreamToken:click', 'Admin final listener changed');
  const duplicateRegistrations = registrations.filter((registration, index) => registrations.indexOf(registration) !== index);
  assert(duplicateRegistrations.length === 0, `Admin listener registration duplicated: ${JSON.stringify(duplicateRegistrations)}`);

  handlers['view-admin:input']({
    target: { id: 'adminSettingsSearch', value: 'timeout' }
  });
  assert(state.adminSettingsQuery === 'timeout' && calls.at(-1) === 'search', 'Admin search input delegation changed');
  handlers['view-admin:input']({
    target: {
      id: 'adminBaseUrl',
      closest: (selector) => selector === '[data-admin-setting-id]' ? {} : null
    }
  });
  assert(calls.at(-1) === 'track:adminBaseUrl', 'Admin config field input tracking changed');
  const trackedCallCount = calls.filter((call) => call.startsWith('track:')).length;
  handlers['view-admin:input']({
    target: { id: 'upstreamToken', closest: () => null }
  });
  assert(calls.filter((call) => call.startsWith('track:')).length === trackedCallCount, 'Admin token input leaked into config tracking');
  handlers['view-admin:change']({
    target: { id: 'adminModifiedOnly', checked: true }
  });
  assert(state.adminSettingsModifiedOnly === true && calls.at(-1) === 'search', 'Admin modified filter should update the finder');
  let prevented = false;
  handlers['document:keydown']({
    key: '/',
    target: { tagName: 'DIV', isContentEditable: false },
    preventDefault() {
      prevented = true;
    }
  });
  assert(prevented && elements.adminSearchDialog.open && elements.adminSettingsSearch.focused, 'Admin search shortcut should open the finder and focus its input');
  state.adminSettingsQuery = 'timeout';
  elements.adminSearchDialog.close();
  handlers['adminOpenSearch:click']();
  assert(state.adminSettingsQuery === '' && !state.adminSettingsModifiedOnly, 'reopening the finder should reset its query and filter');
}

async function main() {
  checkConfigFormConstruction();
  checkAgenticAdminConstruction();
  checkAdminJobsViewConstruction();
  checkAdminNavigation();
  checkAdminSettingsSearchAndDraft();
  checkAdminAiConnectionPage();
  checkAdminRetrievalAndOperationsPages();
  checkAdminRecordsPage();
  checkAdminControlDeckViewConstruction();
  await checkAdminControllerConstruction();
  await checkAdminFeatureConstruction();
  checkAdminEventRegistration();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
