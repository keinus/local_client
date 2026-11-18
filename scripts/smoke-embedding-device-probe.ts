/* eslint-disable no-console */
const { assert, tempDataRoot } = require('./wiki-smoke-utils');
const { loadRuntimeConfig, normalizeRuntimeConfig, saveRuntimeConfig } = require('../src/config');
const { settleSavedEmbeddingDevice } = require('../src/embeddingDeviceProbe');

function embeddingConfig(device, provider = 'local_transformers') {
  return {
    wiki: {
      semanticSearchEnabled: true,
      embeddingProvider: provider,
      embeddingModel: 'dragonkue/multilingual-e5-small-ko-v2',
      embeddingDimensions: 384,
      embeddingDevice: device,
      embeddingDtype: 'q8',
      embeddingBaseUrl: '',
      embeddingTokenEnv: '',
      embeddingTimeoutMs: 10000
    }
  };
}

async function main() {
  const cpuFallback = await settleSavedEmbeddingDevice(embeddingConfig('webgpu'), {
    probe: async () => ({
      runtimeDevice: 'cpu',
      fallbackReason: 'simulated webgpu unavailable'
    })
  });
  assert(cpuFallback.probed === true, 'webgpu save should probe the embedding runtime');
  assert(cpuFallback.config.wiki.embeddingDevice === 'webgpu', `webgpu fallback should keep configured webgpu, got ${cpuFallback.config.wiki.embeddingDevice}`);
  assert(cpuFallback.runtimeDevice === 'cpu', `fallback runtime should be cpu, got ${cpuFallback.runtimeDevice}`);
  assert(cpuFallback.fallbackReason.includes('simulated webgpu unavailable'), `fallback reason should be preserved, got ${cpuFallback.fallbackReason}`);

  const webgpuOk = await settleSavedEmbeddingDevice(embeddingConfig('webgpu'), {
    probe: async () => ({ runtimeDevice: 'webgpu' })
  });
  assert(webgpuOk.probed === true, 'webgpu success should still report a probe');
  assert(webgpuOk.config.wiki.embeddingDevice === 'webgpu', `webgpu success should keep webgpu, got ${webgpuOk.config.wiki.embeddingDevice}`);
  assert(webgpuOk.runtimeDevice === 'webgpu', `success runtime should be webgpu, got ${webgpuOk.runtimeDevice}`);

  let skippedProbeCalls = 0;
  const auto = await settleSavedEmbeddingDevice(embeddingConfig('auto'), {
    probe: async () => {
      skippedProbeCalls += 1;
      return { runtimeDevice: 'cpu' };
    }
  });
  assert(auto.probed === false, 'auto save should not be rewritten by the explicit webgpu probe');
  assert(auto.config.wiki.embeddingDevice === 'auto', `auto save should stay auto, got ${auto.config.wiki.embeddingDevice}`);

  const remote = await settleSavedEmbeddingDevice(embeddingConfig('webgpu', 'openai_compatible'), {
    probe: async () => {
      skippedProbeCalls += 1;
      return { runtimeDevice: 'cpu' };
    }
  });
  assert(remote.probed === false, 'remote embedding provider should not run a local device probe');
  assert(remote.config.wiki.embeddingDevice === 'webgpu', `remote provider config should be unchanged, got ${remote.config.wiki.embeddingDevice}`);
  assert(skippedProbeCalls === 0, `skipped configs should not call probe, got ${skippedProbeCalls}`);

  const dataRoot = tempDataRoot('local-rag-embedding-device-probe');
  const normalized = normalizeRuntimeConfig(embeddingConfig('webgpu'));
  const settledForSave = await settleSavedEmbeddingDevice(normalized, {
    probe: async () => ({ runtimeDevice: 'cpu' })
  });
  const saved = saveRuntimeConfig(dataRoot, settledForSave.config);
  const reloaded = loadRuntimeConfig(dataRoot);
  assert(saved.wiki.embeddingDevice === 'webgpu', `saved config should keep webgpu, got ${saved.wiki.embeddingDevice}`);
  assert(reloaded.wiki.embeddingDevice === 'webgpu', `reloaded config should keep webgpu, got ${reloaded.wiki.embeddingDevice}`);

  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
