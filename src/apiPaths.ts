const { normalizeBaseUrl } = require('./urlUtils');

const DEFAULT_API_PATHS = Object.freeze({
  upstreamModelCatalogPath: '/v1/models',
  upstreamChatCompletionsPath: '/v1/chat/completions',
  upstreamResponsesPath: '/v1/responses'
});

const API_PATH_KEYS = Object.keys(DEFAULT_API_PATHS);
const STANDARD_API_PATHS: string[] = Object.values(DEFAULT_API_PATHS);
const STANDARD_RESOURCE_PATHS = STANDARD_API_PATHS.map((value) => value.slice('/v1'.length));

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
  normalizeApiPaths(input);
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
  const path = normalizeApiPath(apiPath, 'apiPath');
  if (STANDARD_API_PATHS.includes(path)) {
    // Standard resources are relative to the entered API root, regardless of server type.
    let apiRoot = normalizedRequestPath(url.pathname).replace(/\/+$/, '');
    const customEndpoint = apiPathValues(apiPaths)
      .find((suffix) => !STANDARD_API_PATHS.includes(suffix) && apiRoot.endsWith(suffix));
    if (customEndpoint) {
      // A full custom endpoint input retains its legacy mapping to other configured paths.
      apiRoot = `${apiRoot.slice(0, -customEndpoint.length)}/v1`;
    } else {
      const resource = STANDARD_RESOURCE_PATHS.find((suffix) => apiRoot.endsWith(suffix));
      if (resource) apiRoot = apiRoot.slice(0, -resource.length);
    }
    url.pathname = `${apiRoot || '/v1'}${path.slice('/v1'.length)}`;
  } else {
    // Preserve explicit legacy path overrides, including full endpoint inputs.
    const basePath = stripKnownApiPathSuffix(url.pathname, apiPaths);
    const segments = path.split('/').filter(Boolean);
    let suffix = path;
    for (let count = segments.length - 1; count > 0; count -= 1) {
      const prefix = `/${segments.slice(0, count).join('/')}`;
      if (basePath.endsWith(prefix)) {
        suffix = path.slice(prefix.length);
        break;
      }
    }
    url.pathname = `${basePath}${suffix}`;
  }
  return url.toString();
}

module.exports = {
  API_PATH_KEYS,
  DEFAULT_API_PATHS,
  joinBaseUrlAndApiPath,
  normalizeApiPath,
  normalizeApiPaths,
  validateApiPaths
};
