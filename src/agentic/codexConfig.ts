const path = require('node:path');
const { normalizeWorkspacePolicy } = require('./workspacePolicy');
const { codexContextConfig } = require('./codexContext');
const { normalizeApiPaths, joinBaseUrlAndApiPath } = require('../apiPaths');

function toml(value) {
  if (Array.isArray(value)) return `[${value.map(toml).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).map(([key, entry]) => `${JSON.stringify(key)}=${toml(entry)}`).join(',')}}`;
  return JSON.stringify(value);
}

function codexPermissionConfig(context: any = {}, readOnlyPaths: string[] = [], isolated = false) {
  const policy = normalizeWorkspacePolicy(context.policy);
  const root = context.workspaceRoot;
  if (!root) throw new Error('workspace_required');
  if (!policy.readRoots.length) throw new Error('codex_read_roots_empty');
  const denyPatterns = [...policy.denyPatterns, ...policy.secrets.denyPatterns];
  if (!isolated && policy.readRoots.length === 1 && policy.readRoots[0] === '.' && !denyPatterns.length) {
    return { default_permissions: policy.writeMode === 'deny' ? ':read-only' : ':workspace' };
  }
  const paths = context.kind === 'ssh' ? path.posix : path;
  const scoped: any = {};
  for (const value of policy.readRoots) {
    const relative = paths.relative(root, paths.resolve(root, value)).replaceAll('\\', '/');
    if (relative === '..' || relative.startsWith('../') || paths.isAbsolute(relative)) throw new Error('codex_read_root_outside_workspace');
    scoped[relative || '.'] = policy.writeMode === 'deny' ? 'read' : 'write';
  }
  for (const pattern of denyPatterns) {
    const relative = pattern.replaceAll('\\', '/').replace(/^\.\//, '');
    if (relative.startsWith('/') || relative.split('/').includes('..') || /[\r\n\0]/.test(relative)) throw new Error('codex_deny_pattern_invalid');
    scoped[`**/${relative}`] = 'deny';
    if (!relative.includes('*')) scoped[`**/${relative}/**`] = 'deny';
  }
  return {
    default_permissions: 'privatearchive',
    'permissions.privatearchive.filesystem': { ':root': 'deny', ':minimal': 'read', ...Object.fromEntries(readOnlyPaths.map((entry) => [entry, 'read'])), [root]: scoped },
    'permissions.privatearchive.network.enabled': false
  };
}

function codexProviderBaseUrl(runtime) {
  if (!runtime.baseUrl || !runtime.model) throw new Error('codex_provider_required');
  const url = new URL(runtime.baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('codex_provider_url_invalid');
  const responsePath = normalizeApiPaths(runtime.apiPaths).upstreamResponsesPath;
  if (!responsePath.endsWith('/responses')) throw new Error('codex_responses_path_must_end_with_responses');
  return runtime.apiPaths || !url.pathname.replace(/\/+$/, '').endsWith('/v1')
    ? joinBaseUrlAndApiPath(url.href, responsePath, runtime.apiPaths).replace(/\/responses\/?$/, '')
    : url.href.replace(/\/+$/, '');
}

function resolveBundledRipgrep() {
  const name = process.platform === 'win32' ? 'rg.exe' : 'rg';
  try {
    return require.resolve('@vscode/ripgrep-' + process.platform + '-' + process.arch + '/bin/' + name)
      .replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
  } catch {
    return null;
  }
}

function codexProcessOptions(options, home) {
  const runtime = options.runtime || {};
  const baseUrl = codexProviderBaseUrl(runtime);
  const env: any = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CODEX_|OPENAI_|CHATGPT_|ELECTRON_|PRIVATEARCHIVE_CODEX_)/i.test(key)));
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path');
  if (pathKey) env[pathKey] = String(env[pathKey]).split(path.delimiter)
    .filter((entry) => !/[\\/]\.cache[\\/]codex-runtimes[\\/]|[\\/]\.codex[\\/]tmp[\\/]|[\\/]WindowsApps[\\/]OpenAI\.Codex_/i.test(entry)).join(path.delimiter);
  env.CODEX_HOME = home;
  const token = String(runtime.token || runtime.apiKey || '');
  if (/[\r\n\0]/.test(token)) throw new Error('codex_provider_token_invalid');
  if (token) env.PRIVATEARCHIVE_CODEX_API_KEY = token;
  const provider = { name: 'PrivateArchive OSS', base_url: baseUrl, wire_api: 'responses',
    requires_openai_auth: false, supports_websockets: false,
    ...(token ? { env_key: 'PRIVATEARCHIVE_CODEX_API_KEY' } : {}) };
  const context = options.workspaceContext || {};
  const isolated = options.noLocalTools === true;
  const shellEnabled = !isolated && normalizeWorkspacePolicy(context.policy).executeMode !== 'deny';
  const ripgrep = shellEnabled && context.kind !== 'ssh' ? resolveBundledRipgrep() : null;
  const readOnlyPaths = [...(options.skillRoots || [])];
  if (ripgrep) {
    const binDirectory = path.dirname(ripgrep);
    env[pathKey || 'PATH'] = [binDirectory, env[pathKey]].filter(Boolean).join(path.delimiter);
    // The Windows shell needs to enumerate this directory to resolve "rg" on PATH.
    readOnlyPaths.push(binDirectory);
  }
  const settings = {
    model_provider: 'privatearchive', model: runtime.model, 'model_providers.privatearchive': provider,
    ...codexContextConfig(runtime),
    'analytics.enabled': false, 'feedback.enabled': false,
    'shell_environment_policy.exclude': ['PRIVATEARCHIVE_CODEX_*'],
    'features.default_mode_request_user_input': options.allowQuestions !== false,
    'features.shell_tool': shellEnabled, web_search: 'disabled',
    ...(isolated ? {
      'features.apps': false, 'features.multi_agent': false, 'features.multi_agent_v2': false,
      'features.goals': false, 'features.view_image': false, 'features.image_generation': false,
      'features.shell_snapshot': false, 'features.skip_host_skill_discovery': true, project_doc_max_bytes: 0
    } : {}),
    ...(!isolated && context.kind !== 'ssh' && process.platform === 'win32' ? { 'features.prefer_mxc': true, 'windows.sandbox': 'elevated' } : {}),
    ...codexPermissionConfig(context, readOnlyPaths, isolated)
  };
  return { cwd: home, env, args: Object.entries(settings).flatMap(([key, value]) => ['-c', `${key}=${toml(value)}`]) };
}

function codexThreadConfig(options) {
  const config: any = {};
  const mcp = options.agenticConfig?.mcp;
  if (mcp?.enabled) {
    config.mcp_servers = {};
    for (const server of mcp.servers || []) {
      if (!server.enabled || !server.command) continue;
      config.mcp_servers[server.id] = {
        command: server.command, args: server.args || [], env: server.env || {}, env_vars: server.envFromHost || [],
        ...(server.cwd ? { cwd: server.cwd } : {}),
        ...(server.allowTools?.length ? { enabled_tools: server.allowTools } : {}),
        ...(server.denyTools?.length ? { disabled_tools: server.denyTools } : {})
      };
    }
  }
  return config;
}

module.exports = { codexPermissionConfig, codexProcessOptions, codexThreadConfig, codexProviderBaseUrl };
