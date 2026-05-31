const { normalizeBaseUrl } = require('./urlUtils');

const DEFAULT_API_PATHS = Object.freeze({
  providerModelsPath: '/v1/models',
  providerChatCompletionsPath: '/v1/chat/completions',
  providerWikiDocsPath: '/v1/wiki/docs',
  providerWikiQueryPath: '/v1/wiki/query',
  upstreamModelCatalogPath: '/v1/models',
  upstreamChatCompletionsPath: '/v1/chat/completions',
  upstreamOpenWebUiModelCatalogPath: '/api/v1/models',
  upstreamOpenWebUiChatCompletionsPath: '/api/chat/completions',
  upstreamOpenWebUiV1ChatCompletionsPath: '/api/v1/chat/completions'
});

const API_PATH_KEYS = Object.keys(DEFAULT_API_PATHS);

function invalidPath(key, detail) {
  throw new Error(`invalid_config: apiPaths.${key} ${detail}`);
}

function normalizeApiPath(value, key = 'path') {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) invalidPath(key, 'must be a non-empty path');
  if (raw.length > 256) invalidPath(key, 'is too long');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) invalidPath(key, 'must be a path, not a full URL');
  if (!raw.startsWith('/')) invalidPath(key, 'must start with /');
  if (/[?#\\\s]/.test(raw)) invalidPath(key, 'must not contain query, fragment, slash escapes, or whitespace');
  const normalized = raw.replace(/\/+$/, '') || '/';
  if (normalized === '/') invalidPath(key, 'must not be /');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    invalidPath(key, 'must not contain . or .. segments');
  }
  return normalized;
}

function normalizeApiPaths(input: any = {}) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  for (const key of API_PATH_KEYS) {
    out[key] = normalizeApiPath(
      Object.prototype.hasOwnProperty.call(source, key) ? source[key] : DEFAULT_API_PATHS[key],
      key
    );
  }
  return out;
}

function validateApiPaths(input) {
  const paths = normalizeApiPaths(input);
  const providerKeys = [
    'providerModelsPath',
    'providerChatCompletionsPath',
    'providerWikiDocsPath',
    'providerWikiQueryPath'
  ];
  const seen = new Set();
  for (const key of providerKeys) {
    const value = paths[key];
    if (seen.has(value)) {
      throw new Error('invalid_config: apiPaths provider route paths must be unique');
    }
    seen.add(value);
  }
}

function sameApiPath(left, right) {
  try {
    return normalizeApiPath(left, 'requestPath') === normalizeApiPath(right, 'configuredPath');
  } catch {
    return false;
  }
}

function normalizedRequestPath(pathname) {
  const raw = String(pathname || '/').trim();
  const normalized = raw.replace(/\/+$/, '') || '/';
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

function apiPathValues(apiPaths) {
  return [...new Set(Object.values(normalizeApiPaths(apiPaths)).map((value) => String(value)))]
    .sort((a, b) => String(b).length - String(a).length);
}

function stripKnownApiPathSuffix(pathname, apiPaths) {
  const basePath = normalizedRequestPath(pathname);
  if (basePath === '/') return '';
  for (const apiPath of apiPathValues(apiPaths)) {
    if (basePath === apiPath || basePath.endsWith(apiPath)) {
      return basePath.slice(0, -apiPath.length).replace(/\/+$/, '') || '';
    }
  }
  return basePath;
}

function joinBaseUrlAndApiPath(baseUrl, apiPath, apiPaths = null) {
  const normalized = normalizeBaseUrl(baseUrl);
  if (!normalized) return '';
  const url = new URL(normalized);
  const basePath = stripKnownApiPathSuffix(url.pathname, apiPaths);
  const path = normalizeApiPath(apiPath, 'apiPath');
  url.pathname = `${basePath}${path}` || path;
  return url.toString();
}

function replacePathSuffix(pathname, sourceSuffix, targetSuffix) {
  const basePath = normalizedRequestPath(pathname);
  const sourcePath = normalizeApiPath(sourceSuffix, 'sourceSuffix');
  const targetPath = normalizeApiPath(targetSuffix, 'targetSuffix');
  if (!basePath.endsWith(sourcePath)) return '';
  return `${basePath.slice(0, -sourcePath.length)}${targetPath}`;
}

module.exports = {
  API_PATH_KEYS,
  DEFAULT_API_PATHS,
  joinBaseUrlAndApiPath,
  normalizeApiPath,
  normalizeApiPaths,
  replacePathSuffix,
  sameApiPath,
  validateApiPaths
};
