const fs = require('node:fs');
const path = require('node:path');

function configPath(dataRoot) {
  return path.join(dataRoot, 'app-config.json');
}

function stripPersistedSecrets(config) {
  const cloned = JSON.parse(JSON.stringify(config || {}));
  if (cloned.upstream && Object.prototype.hasOwnProperty.call(cloned.upstream, 'token')) {
    delete cloned.upstream.token;
  }
  return cloned;
}

function defaultConfig() {
  return {
    provider: {
      listenHost: '127.0.0.1',
      port: 17373,
      requestBodyMaxBytes: 1048576,
      upstreamTimeoutMs: 60000,
      rateLimitRpm: 0
    },
    rag: {
      enabledDefault: true,
      contextMaxCharsTotal: 24000,
      contextDocsMaxChars: 14000,
      contextCodeMaxChars: 10000,
      docTopKDefault: 8,
      codeTopKDefault: 8
    },
    upstream: {
      baseUrl: process.env.UPSTREAM_BASE_URL || '',
      token: process.env.UPSTREAM_BEARER_TOKEN || '',
      profileId: process.env.UPSTREAM_PROFILE_ID || 'default',
      model: process.env.UPSTREAM_MODEL || ''
    },
    docIngest: {
      docStoreMode: process.env.DOC_STORE_MODE || 'lancedb_required',
      urlMaxBytes: 20 * 1024 * 1024,
      redirectLimit: 5,
      connectTimeoutMs: 5000,
      readTimeoutMs: 30000
    },
    logging: {
      level: 'INFO',
      rotateMaxBytes: 20 * 1024 * 1024,
      rotateMaxFiles: 5
    }
  };
}

function mergeConfig(defaults, raw) {
  return {
    ...defaults,
    ...(raw || {}),
    provider: { ...defaults.provider, ...((raw && raw.provider) || {}) },
    rag: { ...defaults.rag, ...((raw && raw.rag) || {}) },
    upstream: { ...defaults.upstream, ...((raw && raw.upstream) || {}) },
    docIngest: { ...defaults.docIngest, ...((raw && raw.docIngest) || {}) },
    logging: { ...defaults.logging, ...((raw && raw.logging) || {}) }
  };
}

function loadJsonConfig(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function loadRuntimeConfig(dataRoot) {
  const filePath = configPath(dataRoot);
  const defaults = defaultConfig();
  const raw = loadJsonConfig(filePath);
  if (raw == null) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(stripPersistedSecrets(defaults), null, 2), 'utf8');
    validateRuntimeConfig(defaults);
    return defaults;
  }

  const merged = mergeConfig(defaults, stripPersistedSecrets(raw));
  validateRuntimeConfig(merged);
  return merged;
}

function saveRuntimeConfig(dataRoot, rawConfig) {
  const defaults = defaultConfig();
  const merged = mergeConfig(defaults, rawConfig);
  validateRuntimeConfig(merged);

  const persisted = stripPersistedSecrets(merged);

  const filePath = configPath(dataRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(persisted, null, 2), 'utf8');
  return loadRuntimeConfig(dataRoot);
}

function assertPositiveNumber(value, key) {
  if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) {
    throw new Error(`invalid_config: ${key} must be a positive number`);
  }
}

function assertNonNegativeInteger(value, key) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`invalid_config: ${key} must be a non-negative integer`);
  }
}

function validateRuntimeConfig(config) {
  assertPositiveNumber(config.provider.port, 'provider.port');
  assertPositiveNumber(config.provider.requestBodyMaxBytes, 'provider.requestBodyMaxBytes');
  assertPositiveNumber(config.provider.upstreamTimeoutMs, 'provider.upstreamTimeoutMs');
  assertNonNegativeInteger(config.provider.rateLimitRpm, 'provider.rateLimitRpm');

  assertPositiveNumber(config.rag.contextMaxCharsTotal, 'rag.contextMaxCharsTotal');
  assertPositiveNumber(config.rag.contextDocsMaxChars, 'rag.contextDocsMaxChars');
  assertPositiveNumber(config.rag.contextCodeMaxChars, 'rag.contextCodeMaxChars');
  assertPositiveNumber(config.rag.docTopKDefault, 'rag.docTopKDefault');
  assertPositiveNumber(config.rag.codeTopKDefault, 'rag.codeTopKDefault');
  assertPositiveNumber(config.docIngest.urlMaxBytes, 'docIngest.urlMaxBytes');
  assertPositiveNumber(config.docIngest.redirectLimit, 'docIngest.redirectLimit');
  assertPositiveNumber(config.docIngest.connectTimeoutMs, 'docIngest.connectTimeoutMs');
  assertPositiveNumber(config.docIngest.readTimeoutMs, 'docIngest.readTimeoutMs');
  const docStoreModes = new Set(['lancedb_required', 'lancedb_prefer', 'json_only']);
  if (!docStoreModes.has(String(config.docIngest.docStoreMode || '').toLowerCase())) {
    throw new Error('invalid_config: docIngest.docStoreMode must be lancedb_required|lancedb_prefer|json_only');
  }
  assertPositiveNumber(config.logging.rotateMaxBytes, 'logging.rotateMaxBytes');
  assertPositiveNumber(config.logging.rotateMaxFiles, 'logging.rotateMaxFiles');

  const levels = new Set(['OFF', 'ERROR', 'INFO', 'DEBUG']);
  if (!levels.has(String(config.logging.level || '').toUpperCase())) {
    throw new Error('invalid_config: logging.level must be OFF|ERROR|INFO|DEBUG');
  }

  if (config.rag.contextDocsMaxChars + config.rag.contextCodeMaxChars > config.rag.contextMaxCharsTotal) {
    throw new Error('invalid_config: rag context budgets exceed total');
  }

  if (typeof config.upstream.profileId !== 'string' || config.upstream.profileId.trim() === '') {
    throw new Error('invalid_config: upstream.profileId must be a non-empty string');
  }
}

module.exports = {
  defaultConfig,
  loadRuntimeConfig,
  saveRuntimeConfig,
  validateRuntimeConfig
};
