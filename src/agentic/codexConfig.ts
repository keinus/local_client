const path = require('node:path');
const os = require('node:os');
const { normalizeWorkspacePolicy } = require('./workspacePolicy');
const { CROWBETT_MCP_ID } = require('./crowbettMcp');
const { resolveMcpServerPaths } = require('./mcpPaths');
const { codexContextConfig } = require('./codexContext');
const { normalizeApiPaths, joinBaseUrlAndApiPath } = require('../apiPaths');

const EXECUTION_APPROVAL = {
  always: { confirmExecution: false, approvalPolicy: 'never', mcpApprovalMode: 'approve' },
  manual: { confirmExecution: true, approvalPolicy: 'untrusted', mcpApprovalMode: 'auto' }
};

function codexApprovalPolicy(options: any = {}) {
  return EXECUTION_APPROVAL[options.agenticConfig?.approvals?.executionMode === 'manual' ? 'manual' : 'always'];
}

function toml(value) {
  if (Array.isArray(value)) return `[${value.map(toml).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).map(([key, entry]) => `${JSON.stringify(key)}=${toml(entry)}`).join(',')}}`;
  return JSON.stringify(value);
}

function codexPermissionConfig(context: any = {}, readOnlyPaths: string[] = [], isolated = false, automatic = false) {
  const policy = normalizeWorkspacePolicy(context.policy);
  const root = context.workspaceRoot;
  if (!root) throw new Error('workspace_required');
  if (!policy.readRoots.length) throw new Error('codex_read_roots_empty');
  const denyPatterns = [...policy.denyPatterns, ...policy.secrets.denyPatterns];
  const networkEnabled = !isolated;
  if (!isolated && policy.readRoots.length === 1 && policy.readRoots[0] === '.' && !denyPatterns.length) {
    if (automatic && policy.writeMode !== 'deny' && policy.executeMode !== 'deny') {
      return { default_permissions: ':danger-full-access' };
    }
    return {
      default_permissions: 'privatearchive',
      'permissions.privatearchive.extends': policy.writeMode === 'deny' ? ':read-only' : ':workspace',
      ...(policy.writeMode !== 'deny' ? { 'permissions.privatearchive.filesystem': { [os.tmpdir()]: 'write' } } : {}),
      'permissions.privatearchive.network.enabled': networkEnabled
    };
  }
  const scoped: any = {};
  // SSH tools enforce the remote path rules. Keep restricted local staging directories read-only.
  const remote = context.kind === 'ssh';
  if (remote) scoped['.'] = 'read';
  for (const value of remote ? [] : policy.readRoots) {
    const relative = path.relative(root, path.resolve(root, value)).replaceAll('\\', '/');
    if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('codex_read_root_outside_workspace');
    scoped[relative || '.'] = policy.writeMode === 'deny' ? 'read' : 'write';
  }
  for (const pattern of remote ? [] : denyPatterns) {
    const relative = pattern.replaceAll('\\', '/').replace(/^\.\//, '');
    if (relative.startsWith('/') || relative.split('/').includes('..') || /[\r\n\0]/.test(relative)) throw new Error('codex_deny_pattern_invalid');
    scoped[`**/${relative}`] = 'deny';
    if (!relative.includes('*')) scoped[`**/${relative}/**`] = 'deny';
  }
  return {
    default_permissions: 'privatearchive',
    'permissions.privatearchive.filesystem': { ':root': 'deny', ':minimal': 'read', ...Object.fromEntries(readOnlyPaths.map((entry) => [entry, 'read'])), [root]: scoped },
    'permissions.privatearchive.network.enabled': networkEnabled
  };
}

function codexProviderBaseUrl(runtime) {
  if (!runtime.baseUrl || !runtime.model) throw new Error('codex_provider_required');
  const url = new URL(runtime.baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('codex_provider_url_invalid');
  const responsePath = normalizeApiPaths(runtime.apiPaths).upstreamResponsesPath;
  if (!responsePath.endsWith('/responses')) throw new Error('codex_responses_path_must_end_with_responses');
  return joinBaseUrlAndApiPath(url.href, responsePath, runtime.apiPaths).replace(/\/responses\/?$/, '');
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
    // A retry after an HTTP failure already goes through Codex's stream retry loop.
    ...(options.agenticRun ? { request_max_retries: 0, stream_max_retries: 2 } : {}),
    ...(token ? { env_key: 'PRIVATEARCHIVE_CODEX_API_KEY' } : {}) };
  const context = options.workspaceContext || {};
  const isolated = options.noLocalTools === true;
  const approval = codexApprovalPolicy(options);
  const remote = context.kind === 'ssh';
  const shellEnabled = !isolated && !remote && normalizeWorkspacePolicy(context.policy).executeMode !== 'deny';
  const ripgrep = shellEnabled ? resolveBundledRipgrep() : null;
  const readOnlyPaths = [...(options.skillRoots || [])];
  if (ripgrep) {
    const binDirectory = path.dirname(ripgrep);
    env[pathKey || 'PATH'] = [binDirectory, env[pathKey]].filter(Boolean).join(path.delimiter);
    // The Windows shell needs to enumerate this directory to resolve "rg" on PATH.
    readOnlyPaths.push(binDirectory);
  }
  const permissions = codexPermissionConfig(context, readOnlyPaths, isolated, !approval.confirmExecution);
  const requiresWindowsSandbox = !isolated && context.kind !== 'ssh' && process.platform === 'win32'
    && permissions.default_permissions !== ':danger-full-access';
  const settings = {
    model_provider: 'privatearchive', model: runtime.model, 'model_providers.privatearchive': provider,
    ...codexContextConfig(runtime),
    ...(options.workspaceSession ? { sqlite_home: home, 'features.local_thread_store_compression': false } : {}),
    'analytics.enabled': false, 'feedback.enabled': false,
    ...(options.agenticRun === true || options.workspaceMemoryGeneration === true ? {
      'features.memories': false, 'memories.use_memories': false, 'memories.generate_memories': false
    } : {}),
    'shell_environment_policy.exclude': ['PRIVATEARCHIVE_CODEX_*'],
    ...(process.platform === 'win32' && shellEnabled ? {
      'shell_environment_policy.set.PYTHONUTF8': '1',
      'shell_environment_policy.set.PYTHONIOENCODING': 'utf-8'
    } : {}),
    'features.default_mode_request_user_input': options.allowQuestions !== false,
    'features.shell_tool': shellEnabled, web_search: 'disabled',
    ...(isolated || remote ? {
      'features.apps': false, 'features.multi_agent': false, 'features.multi_agent_v2': false,
      'features.goals': options.allowGoals === true, 'features.view_image': false, 'features.image_generation': false,
      'features.shell_snapshot': false, 'features.skip_host_skill_discovery': true, project_doc_max_bytes: 0
    } : {}),
    ...(requiresWindowsSandbox ? { 'features.prefer_mxc': true, 'windows.sandbox': 'elevated' } : {}),
    ...permissions
  };
  return { cwd: home, env, requiresWindowsSandbox, permissionProfile: permissions.default_permissions,
    args: Object.entries(settings).flatMap(([key, value]) => ['-c', `${key}=${toml(value)}`]) };
}

function codexThreadConfig(options, workspaceCrowbett = null) {
  const config: any = { 'tools.update_plan.enabled': true };
  const mcp = options.agenticConfig?.mcp;
  if (mcp?.enabled) {
    config.mcp_servers = {};
    for (const configured of mcp.servers || []) {
      if (!configured.enabled || !configured.command) continue;
      if (options.workspaceContext?.kind === 'ssh' && ['crowbett', 'serena'].includes(configured.id)) continue;
      const server = configured.id === CROWBETT_MCP_ID ? workspaceCrowbett : resolveMcpServerPaths(configured);
      if (!server) continue;
      config.mcp_servers[server.id] = {
        command: server.command, args: server.args || [], env: server.env || {}, env_vars: server.envFromHost || [],
        default_tools_approval_mode: codexApprovalPolicy(options).mcpApprovalMode,
        ...(server.cwd ? { cwd: server.cwd } : {}),
        ...(server.allowTools?.length ? { enabled_tools: server.allowTools } : {}),
        ...(server.denyTools?.length ? { disabled_tools: server.denyTools } : {})
      };
    }
  }
  return config;
}

module.exports = { codexApprovalPolicy, codexPermissionConfig, codexProcessOptions, codexThreadConfig, codexProviderBaseUrl };
