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

function constructionGuard() {
  const touches = [];
  let active = true;
  function touch(name) {
    if (!active) return;
    touches.push(name);
    throw new Error(`service construction touched ${name}`);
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

function modelState() {
  return {
    view: 'agentic',
    model: 'saved-model',
    modelOptions: [],
    modelOptionsLoading: false,
    modelOptionsError: '',
    modelOptionsSourceUrl: '',
    adminModelOptions: [],
    adminModelOptionsLoading: false,
    adminModelOptionsError: '',
    adminModelOptionsSourceUrl: '',
    configSnapshot: null
  };
}

async function checkModels() {
  const guard = constructionGuard();
  const modelModule = loadRendererModule(repoRoot, 'renderer/shared/models.ts', guard.globals);
  assertExactKeys(modelModule, ['createModelService'], 'model module exports changed');
  const { createModelService } = modelModule;
  const state = modelState();
  const calls = [];
  let response: any = { models: [{ id: 'qwen', label: 'Qwen' }], sourceUrl: 'http://models', error: '' };
  const api = {
    async listProviderModels(payload) {
      calls.push(['api', payload, state.modelOptionsLoading]);
      if (response instanceof Error) throw response;
      return response;
    }
  };
  const service = createModelService({
    state,
    getAppApi: guard.boundary('getAppApi', () => api),
    getCurrentConfig: guard.boundary(
      'getCurrentConfig',
      () => ({ upstream: { model: 'saved-model', modelMeta: { label: 'Saved' } } })
    ),
    onRuntimeModelsChanged: guard.boundary(
      'onRuntimeModelsChanged',
      () => calls.push(['runtime', state.modelOptionsLoading, state.modelOptions.length])
    ),
    onAdminModelsChanged: guard.boundary(
      'onAdminModelsChanged',
      () => calls.push(['admin', state.adminModelOptionsLoading, state.adminModelOptions.length])
    )
  });
  guard.assertSilent('model service');
  assertExactKeys(service, [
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
  ], 'model service API changed');
  assert(service.fallbackModelId() === 'saved-model', 'fallback model ID changed');
  assert(service.fallbackModelRecord().label === 'Saved', 'fallback model metadata changed');
  const normalized = service.normalizeStoredModelMeta({
    id: ' model-a ',
    families: [' qwen ', ''],
    profile: { supportsNativeToolCalls: true, recommendedForAgentic: false, warnings: [' caution '] }
  });
  assert(normalized.id === 'model-a', 'stored model ID normalization changed');
  assert(JSON.stringify(normalized.families) === JSON.stringify(['qwen']), 'stored model family normalization changed');
  assert(normalized.supportsNativeToolCalls === true, 'nested model capability fallback changed');
  assert(normalized.recommendedForAgentic === false, 'Agentic recommendation normalization changed');
  state.modelOptions = [
    { id: 'blocked', recommendedForAgentic: false },
    { id: 'agent', recommendedForAgentic: true }
  ];
  state.configSnapshot = { saved: { upstream: { model: 'agent' } } };
  assert(service.agenticCapableModelRecords().map((row) => row.id).join(',') === 'agent', 'Agentic model filtering changed');
  assert(service.defaultAgenticModelId() === 'agent', 'default Agentic model selection changed');
  state.configSnapshot = { saved: { upstream: { model: 'blocked' } } };
  assert(service.defaultAgenticModelId() === 'agent', 'default Agentic model capable fallback changed');
  state.modelOptions = [{ id: 'blocked', recommendedForAgentic: false }];
  assert(service.defaultAgenticModelId() === '', 'default Agentic model must be empty without a capable model');
  state.modelOptions = [];
  state.configSnapshot = { applied: { upstream: { baseUrl: 'http://models' } } };
  await service.refreshRuntimeModels();
  assert(JSON.stringify(calls) === JSON.stringify([
    ['runtime', true, 0],
    ['api', undefined, true],
    ['runtime', false, 1]
  ]), `runtime model callback order changed: ${JSON.stringify(calls)}`);
  assert(state.modelOptions[0].id === 'qwen' && state.modelOptionsSourceUrl === 'http://models', 'runtime model success state changed');

  calls.length = 0;
  state.modelOptions = [];
  response = { models: [], sourceUrl: 'http://models', error: '' };
  await service.refreshRuntimeModels();
  assert(state.modelOptions.length === 1 && state.modelOptions[0].id === 'saved-model', 'empty runtime catalog fallback changed');

  calls.length = 0;
  state.modelOptions = [{ id: 'prior' }];
  const unavailableCatalog = {
    models: [{ id: 'saved-model' }], sourceUrl: '', fallbackReason: 'model_catalog_fetch_failed', error: 'offline'
  };
  response = unavailableCatalog;
  await service.refreshRuntimeModels();
  assert(state.modelOptions[0].id === 'prior', 'a failed refresh must preserve the applied server catalog even when IPC returns a fallback');
  assert(state.modelOptionsError === 'offline', 'runtime error response text changed');

  calls.length = 0;
  response = new Error('runtime failed');
  await service.refreshRuntimeModels();
  assert(state.modelOptions[0].id === 'prior', 'thrown runtime request no longer preserves prior models');
  assert(state.modelOptionsError === 'runtime failed', 'thrown runtime request error changed');

  state.configSnapshot = { applied: { upstream: { baseUrl: 'http://new-server' } } };
  response = unavailableCatalog;
  await service.refreshRuntimeModels();
  assert(state.modelOptions[0].id === 'saved-model', 'a failed refresh for a new connection must clear the previous server catalog');

  calls.length = 0;
  await service.refreshAdminModelCatalog({ strict: true, baseUrl: '' });
  assert(state.adminModelOptionsError === '백엔드 URL을 입력하세요.', 'strict missing URL text changed');
  assert(JSON.stringify(calls) === JSON.stringify([
    ['admin', true, 0],
    ['admin', false, 1]
  ]), `strict admin callback order changed: ${JSON.stringify(calls)}`);

  calls.length = 0;
  response = { models: [], sourceUrl: 'http://admin-models', error: '' };
  await service.refreshAdminModelCatalog({ baseUrl: 'http://backend' });
  assert(state.adminModelOptions.length === 1 && state.adminModelOptions[0].id === 'saved-model', 'empty admin catalog fallback changed');
  assert(state.adminModelOptionsSourceUrl === 'http://admin-models', 'admin model source URL changed');

  calls.length = 0;
  response = new Error('catalog failed');
  await service.refreshAdminModelCatalog({ baseUrl: 'http://backend' });
  assert(state.adminModelOptionsError === 'catalog failed', 'admin thrown error text changed');
  assert(state.adminModelOptions.length === 1 && state.adminModelOptions[0].id === 'saved-model', 'admin thrown error fallback changed');
  assert(calls[0][0] === 'admin' && calls[0][1] === true, 'admin loading notification order changed');
  assert(calls.at(-1)[0] === 'admin' && calls.at(-1)[1] === false, 'admin final notification order changed');

  for (const [refresh, key] of [
    [service.refreshRuntimeModels, 'modelOptions'],
    [service.refreshAdminModelCatalog, 'adminModelOptions']
  ] as const) {
    let finishOld;
    response = new Promise(resolve => { finishOld = resolve; });
    const oldRequest = refresh();
    response = { models: [{ id: 'new-server' }], sourceUrl: 'http://new-server/models' };
    await refresh();
    finishOld({ models: [{ id: 'old-server' }], sourceUrl: 'http://old-server/models' });
    await oldRequest;
    assert(state[key][0].id === 'new-server', `a late response for an old connection replaced ${key}`);
  }
}

async function checkJobs() {
  const guard = constructionGuard();
  const jobModule = loadRendererModule(repoRoot, 'renderer/shared/jobs.ts', guard.globals);
  assertExactKeys(jobModule, ['createJobService', 'jobTone'], 'job module exports changed');
  assert(jobModule.jobTone('failed') === 'danger', 'failed job tone changed');
  assert(jobModule.jobTone('completed') === 'good', 'completed job tone changed');
  assert(jobModule.jobTone('canceled') === 'muted', 'canceled job tone changed');
  assert(jobModule.jobTone('running') === 'warning', 'active job tone changed');
  const { createJobService } = jobModule;
  const state = {
    jobs: [],
    wikiImportJobId: '',
    wikiKbImportJobId: '',
    wikiVectorDrainJobId: '',
    wikiVectorRebuildJobId: ''
  };
  const calls = [];
  let listResult: any[] = [
    { job_id: 'done', status: 'completed' },
    { job_id: 'active-first', status: 'running' },
    { job_id: 'active-later', status: 'queued' },
    { job_id: 'failed', status: 'failed' }
  ];
  let cancelError: Error | null = null;
  const api = {
    async listJobs(payload) {
      calls.push(['list', payload]);
      return listResult;
    },
    async getJob(payload) {
      calls.push(['get', payload]);
      const summary = listResult.find((job) => job.job_id === payload.jobId);
      return summary ? { ...summary, result: { ok: true }, history: [{ status: summary.status }] } : null;
    },
    async cancelJob(payload) {
      calls.push(['cancel', payload]);
      if (cancelError) throw cancelError;
    }
  };
  const service = createJobService({
    state,
    getAppApi: guard.boundary('getAppApi', () => api),
    terminalStatuses: new Set(['completed', 'failed', 'canceled']),
    onJobsChanged: guard.boundary('onJobsChanged', async ({ jobs, activeJob }) => {
      calls.push(['changed', jobs.length, activeJob?.job_id || '']);
    }),
    onCancelError: guard.boundary('onCancelError', (error) => {
      calls.push(['error', error.message]);
    })
  });
  guard.assertSilent('job service');
  assertExactKeys(
    service,
    [
      'refreshJobs',
      'loadJobDetails',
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
    ],
    'job service API changed'
  );
  await service.refreshJobs();
  assert(JSON.stringify(calls) === JSON.stringify([
    ['list', { limit: 50, includeHistory: false, includeResult: false }],
    ['changed', 4, 'active-first']
  ]), `job refresh order changed: ${JSON.stringify(calls)}`);
  assert(JSON.stringify(state.jobs) === JSON.stringify(listResult), 'job list assignment changed');

  calls.length = 0;
  const unchanged = await service.refreshJobs();
  assert(JSON.stringify(calls) === JSON.stringify([
    ['list', { limit: 50, includeHistory: false, includeResult: false }]
  ]), `unchanged job refresh should not notify: ${JSON.stringify(calls)}`);
  assert(unchanged.changed === false, 'unchanged job refresh marker changed');

  calls.length = 0;
  listResult = [{
    job_id: 'import-complete',
    kind: 'wiki_import',
    status: 'completed',
    updated_at: 1,
    has_result: true,
    history_count: 2
  }];
  await service.refreshJobs();
  assert(JSON.stringify(calls) === JSON.stringify([
    ['list', { limit: 50, includeHistory: false, includeResult: false }],
    ['get', { jobId: 'import-complete' }],
    ['changed', 1, '']
  ]), `knowledge job detail hydration changed: ${JSON.stringify(calls)}`);
  assert(state.jobs[0].details_loaded === true && state.jobs[0].result?.ok === true, 'knowledge job result was not hydrated');

  calls.length = 0;
  listResult = [{
    job_id: 'detail-job',
    status: 'completed',
    updated_at: 2,
    has_result: true,
    history_count: 1
  }];
  await service.refreshJobs();
  await service.loadJobDetails('detail-job');
  assert(JSON.stringify(calls) === JSON.stringify([
    ['list', { limit: 50, includeHistory: false, includeResult: false }],
    ['changed', 1, ''],
    ['get', { jobId: 'detail-job' }],
    ['changed', 1, '']
  ]), `on-demand job details changed: ${JSON.stringify(calls)}`);
  assert(state.jobs[0].details_loaded === true && state.jobs[0].result?.ok === true, 'job details were not hydrated');

  calls.length = 0;
  listResult = [];
  await service.cancelSelectedJob('active-first');
  assert(JSON.stringify(calls) === JSON.stringify([
    ['cancel', { jobId: 'active-first' }],
    ['list', { limit: 50, includeHistory: false, includeResult: false }],
    ['changed', 0, '']
  ]), `job cancel/refresh order changed: ${JSON.stringify(calls)}`);

  calls.length = 0;
  cancelError = new Error('cancel failed');
  await service.cancelSelectedJob('active-first');
  assert(JSON.stringify(calls) === JSON.stringify([
    ['cancel', { jobId: 'active-first' }],
    ['error', 'cancel failed']
  ]), `job cancel error boundary changed: ${JSON.stringify(calls)}`);

  calls.length = 0;
  await service.cancelSelectedJob('');
  assert(calls.length === 0, 'empty job ID no longer returns early');

  state.jobs = [
    { job_id: 'drain-old', kind: 'wiki_search_drain', status: 'completed' },
    { job_id: 'rebuild-active', kind: 'wiki_search_rebuild', status: 'running' },
    { job_id: 'drain-active', kind: 'wiki_search_drain', status: 'queued' },
    { job_id: 'other', kind: 'wiki_import', status: 'failed' }
  ];
  state.wikiVectorDrainJobId = 'drain-active';
  state.wikiVectorRebuildJobId = 'rebuild-active';
  assert(service.activeJobCount() === 2, 'active job count changed');
  assert(service.vectorJobs().map((job) => job.job_id).join(',') === 'drain-old,rebuild-active,drain-active', 'vector job order changed');
  assert(service.activeVectorDrainJob().job_id === 'drain-active', 'preferred active drain changed');
  assert(service.activeVectorRebuildJob().job_id === 'rebuild-active', 'preferred active rebuild changed');
  assert(service.currentVectorJob().job_id === 'drain-active', 'current vector job priority changed');
  assert(service.isTerminalJobStatus('canceled') === true, 'terminal status recognition changed');
}

async function main() {
  await checkModels();
  await checkJobs();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
