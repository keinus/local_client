/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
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
  const { createModelService } = loadRendererModule(repoRoot, 'renderer/shared/models.ts');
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
    getAppApi: () => api,
    getCurrentConfig: () => ({ upstream: { model: 'saved-model', modelMeta: { label: 'Saved' } } }),
    onRuntimeModelsChanged: () => calls.push(['runtime', state.modelOptionsLoading, state.modelOptions.length]),
    onAdminModelsChanged: () => calls.push(['admin', state.adminModelOptionsLoading, state.adminModelOptions.length])
  });
  assert(calls.length === 0, 'model service construction has side effects');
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
  state.modelOptions = [];
  state.configSnapshot = null;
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
  response = { models: [], sourceUrl: 'http://models', error: 'offline' };
  await service.refreshRuntimeModels();
  assert(state.modelOptions[0].id === 'prior', 'runtime error response no longer preserves prior models');
  assert(state.modelOptionsError === 'offline', 'runtime error response text changed');

  calls.length = 0;
  response = new Error('runtime failed');
  await service.refreshRuntimeModels();
  assert(state.modelOptions[0].id === 'prior', 'thrown runtime request no longer preserves prior models');
  assert(state.modelOptionsError === 'runtime failed', 'thrown runtime request error changed');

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
}

async function checkJobs() {
  const { createJobService } = loadRendererModule(repoRoot, 'renderer/shared/jobs.ts');
  const state = { jobs: [] };
  const calls = [];
  let getAppApiCalls = 0;
  let listResult = [
    { job_id: 'done', status: 'completed' },
    { job_id: 'active', status: 'running' }
  ];
  let cancelError: Error | null = null;
  const api = {
    async listJobs(payload) {
      calls.push(['list', payload]);
      return listResult;
    },
    async cancelJob(payload) {
      calls.push(['cancel', payload]);
      if (cancelError) throw cancelError;
    }
  };
  const service = createJobService({
    state,
    getAppApi: () => {
      getAppApiCalls += 1;
      return api;
    },
    terminalStatuses: new Set(['completed', 'failed', 'canceled']),
    async onJobsChanged({ jobs, activeJob }) {
      calls.push(['changed', jobs.length, activeJob?.job_id || '']);
    },
    onCancelError(error) {
      calls.push(['error', error.message]);
    }
  });
  assert(calls.length === 0 && getAppApiCalls === 0, 'job service construction has side effects');
  await service.refreshJobs();
  assert(JSON.stringify(calls) === JSON.stringify([
    ['list', { limit: 50 }],
    ['changed', 2, 'active']
  ]), `job refresh order changed: ${JSON.stringify(calls)}`);
  assert(state.jobs === listResult, 'job list assignment identity changed');

  calls.length = 0;
  listResult = [];
  await service.cancelSelectedJob('active');
  assert(JSON.stringify(calls) === JSON.stringify([
    ['cancel', { jobId: 'active' }],
    ['list', { limit: 50 }],
    ['changed', 0, '']
  ]), `job cancel/refresh order changed: ${JSON.stringify(calls)}`);

  calls.length = 0;
  cancelError = new Error('cancel failed');
  await service.cancelSelectedJob('active');
  assert(JSON.stringify(calls) === JSON.stringify([
    ['cancel', { jobId: 'active' }],
    ['error', 'cancel failed']
  ]), `job cancel error boundary changed: ${JSON.stringify(calls)}`);

  calls.length = 0;
  await service.cancelSelectedJob('');
  assert(calls.length === 0, 'empty job ID no longer returns early');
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
