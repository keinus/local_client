/* eslint-disable no-console */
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
    'upstreamToken',
    'adminModelSelect',
    'adminProviderModelsPath',
    'adminProviderChatCompletionsPath',
    'adminProviderWikiDocsPath',
    'adminProviderWikiQueryPath',
    'adminUpstreamModelCatalogPath',
    'adminUpstreamChatCompletionsPath',
    'adminUpstreamTimeoutMs',
    'adminRagEnabledDefault',
    'adminRagMcpSearchEnabled',
    'adminDocTopKDefault',
    'adminContextMaxCharsTotal',
    'adminContextDocsMaxChars',
    'adminUpstreamMaxBytes',
    'adminReversePacking',
    'adminWikiSemanticSearchEnabled',
    'adminWikiIncludeNeedsRefreshInRag',
    'adminWikiSemanticScoreThreshold',
    'adminWikiEmbeddingTimeoutMs',
    'adminWikiRerankCandidateLimit',
    'adminWikiRerankBatchSize',
    'adminWikiRerankMaxLength',
    'adminWikiRerankTimeoutMs',
    'adminWikiRerankScoreWeight',
    'adminLogLevel',
    'adminLogRotateMaxBytes',
    'adminLogRotateMaxFiles',
    'adminAgenticToolOutputMaxBytes',
    'adminAgenticToolPersistOverBytes',
    'adminAgenticApprovalMode',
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
    elements[id] = { value: '', checked: false, min: '', max: '', step: '' };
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
  assertExactKeys(configModule, [
    'createAdminConfigForm',
    'previewMegabytesToBytes',
    'previewPositiveInt',
    'previewUnitNumber',
    'syncAdminRangePair'
  ], 'Admin config module exports changed');

  const savedConfig = {
    provider: { upstreamTimeoutMs: 12345 },
    rag: {
      enabledDefault: false,
      mcpSearchEnabled: true,
      docTopKDefault: 12,
      contextMaxCharsTotal: 70000,
      contextDocsMaxChars: 50000,
      upstreamMaxBytes: 131072,
      reversePacking: false
    },
    upstream: {
      baseUrl: 'http://127.0.0.1:1234',
      profileId: 'profile-a',
      model: 'model-a',
      modelMeta: { id: 'model-a', name: 'Model A' }
    },
    apiPaths: {
      providerModelsPath: '/api/provider/models',
      providerChatCompletionsPath: '/api/provider/chat/completions',
      providerWikiDocsPath: '/api/provider/wiki/docs',
      providerWikiQueryPath: '/api/provider/wiki/query',
      upstreamModelCatalogPath: '/v1/models',
      upstreamChatCompletionsPath: '/v1/chat/completions'
    },
    wiki: {
      semanticSearchEnabled: true,
      includeNeedsRefreshInRag: true,
      semanticScoreThreshold: 0.65,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'intfloat/multilingual-e5-small',
      embeddingDimensions: 384,
      embeddingDevice: 'auto',
      embeddingDtype: 'q8',
      embeddingBaseUrl: '',
      embeddingTokenEnv: 'UPSTREAM_BEARER_TOKEN',
      embeddingTimeoutMs: 61000,
      rerankProvider: 'local_transformers',
      rerankModel: 'onnx-community/gte-multilingual-reranker-base',
      rerankCandidateLimit: 30,
      rerankBatchSize: 6,
      rerankMaxLength: 640,
      rerankTimeoutMs: 21000,
      rerankScoreWeight: 0.75,
      rerankAllowRemoteModels: false,
      rerankDtype: 'q8'
    },
    logging: { level: 'DEBUG', rotateMaxBytes: 2097152, rotateMaxFiles: 7 },
    agentic: {
      toolOutput: { maxBytes: 120000, persistOverBytes: 65000 },
      approvals: { mode: 'manual', timeoutMs: 310000, alwaysAllow: true },
      terminal: { backend: 'local', defaultTimeoutMs: 320000 },
      codeExecution: { runtime: 'python', pythonPath: 'python.exe', mode: 'project' },
      skills: { skillManageEnabled: true, guardMode: 'strict' },
      mcp: { servers: { local: { command: 'node' } } }
    }
  };
  const calls = [];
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
      findAdminModelRecord: guard.boundary('findAdminModelRecord', (id) => ({ id, name: 'Model A' }))
    },
    adminAgenticMcpJson: guard.boundary('adminAgenticMcpJson', (agentic) => JSON.stringify(agentic.mcp || {}, null, 2)),
    renderAdminMcpPanel: guard.boundary('renderAdminMcpPanel', () => calls.push('mcp')),
    renderAdminUi: guard.boundary('renderAdminUi', () => calls.push('ui')),
    renderAdminModelCatalog: guard.boundary('renderAdminModelCatalog', () => calls.push('models')),
    renderAdminOverview: guard.boundary('renderAdminOverview', () => calls.push('overview'))
  });
  guard.assertSilent('Admin config form');
  assertExactKeys(form, [
    'syncConfigForm',
    'readConfigForm',
    'buildModelCatalogRequestFromForm',
    'currentProfileId'
  ], 'Admin config form API changed');
  assert(configModule.previewMegabytesToBytes('2', 1048576) === 2097152, 'Admin megabyte preview changed');
  assert(configModule.previewPositiveInt('3.9', 20) === 3, 'Admin positive integer preview changed');
  assert(configModule.previewUnitNumber('0.65', 0.7) === 0.65, 'Admin unit preview changed');
  assert(configModule.syncAdminRangePair('rangeNumber', 'rangeInput') === 10, 'Admin range clamp changed');
  assert(form.currentProfileId() === 'profile-a', 'Admin profile selection changed');

  form.syncConfigForm();
  assert(JSON.stringify(calls) === JSON.stringify(['mcp', 'ui', 'models', 'overview']), 'Admin config sync render order changed');
  assert(JSON.stringify(form.buildModelCatalogRequestFromForm({ strict: true })) === JSON.stringify({
    baseUrl: 'http://127.0.0.1:1234',
    token: 'draft-token',
    profileId: 'profile-a',
    apiPaths: {
      providerModelsPath: '/api/provider/models',
      providerChatCompletionsPath: '/api/provider/chat/completions',
      providerWikiDocsPath: '/api/provider/wiki/docs',
      providerWikiQueryPath: '/api/provider/wiki/query',
      upstreamModelCatalogPath: '/v1/models',
      upstreamChatCompletionsPath: '/v1/chat/completions'
    },
    strict: true
  }), 'Admin model catalog request changed');
  const roundTrip = form.readConfigForm();
  assert(JSON.stringify(roundTrip) === JSON.stringify(savedConfig), `Admin config round trip changed: ${JSON.stringify(roundTrip)}`);

  elements.adminDocTopKDefault.value = '0';
  assertThrows(
    () => form.readConfigForm(),
    '통합 근거 Top-K 값이 올바르지 않습니다.'
  );
}

function main() {
  checkConfigFormConstruction();
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
