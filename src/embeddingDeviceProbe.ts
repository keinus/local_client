const { embedTexts, getWikiVectorSupportStatus } = require('./wikiVectorStore');

const WEBGPU_DEVICE_PROBE_TEXT = 'embedding device probe';

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function cloneConfig(config) {
  return JSON.parse(JSON.stringify(asObject(config)));
}

function normalizeProvider(value) {
  return String(value || '').trim().toLowerCase().replace(/-/g, '_');
}

function shouldProbeWebGpuEmbedding(config) {
  const wiki = asObject(asObject(config).wiki);
  const provider = normalizeProvider(wiki.embeddingProvider || 'local_transformers');
  const device = String(wiki.embeddingDevice || '').trim().toLowerCase();
  return provider === 'local_transformers' && device === 'webgpu';
}

async function probeEmbeddingRuntimeDevice(config) {
  await embedTexts([WEBGPU_DEVICE_PROBE_TEXT], config, { inputType: 'query', priority: 'probe' });
  const support = getWikiVectorSupportStatus(config);
  return {
    runtimeDevice: String(support.embeddingRuntimeDevice || '').trim().toLowerCase(),
    fallbackReason: String(support.embeddingDeviceFallbackReason || '')
  };
}

async function settleSavedEmbeddingDevice(config, options: any = {}) {
  const nextConfig = cloneConfig(config);
  if (!shouldProbeWebGpuEmbedding(nextConfig)) {
    return {
      config: nextConfig,
      probed: false,
      runtimeDevice: '',
      fallbackReason: ''
    };
  }

  const probe = typeof options.probe === 'function' ? options.probe : probeEmbeddingRuntimeDevice;
  const probeResult = await probe(nextConfig);
  const runtimeDevice = String(probeResult?.runtimeDevice || '').trim().toLowerCase();
  const fallbackReason = String(probeResult?.fallbackReason || '');
  if (runtimeDevice === 'cpu' || runtimeDevice === 'webgpu') {
    nextConfig.wiki = asObject(nextConfig.wiki);
    nextConfig.wiki.embeddingDevice = runtimeDevice;
  }

  return {
    config: nextConfig,
    probed: true,
    runtimeDevice,
    fallbackReason
  };
}

module.exports = {
  probeEmbeddingRuntimeDevice,
  settleSavedEmbeddingDevice
};
