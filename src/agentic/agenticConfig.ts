const PLAYWRIGHT_MCP_ID = 'playwright';

function clampNumber(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function normalizeMode(value, allowed, fallback) {
  const mode = String(value || '').trim().toLowerCase();
  return allowed.includes(mode) ? mode : fallback;
}

function normalizeStringArray(value, fallback: string[] = [], max = 100) {
  const arr = Array.isArray(value) ? value : fallback;
  return arr
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, max);
}

function normalizeStringMap(value) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const out = {};
  for (const [key, entry] of Object.entries(raw).slice(0, 100)) {
    const name = String(key || '').trim();
    if (!name || name.length > 128) continue;
    out[name] = String(entry == null ? '' : entry).slice(0, 4096);
  }
  return out;
}

function normalizeSkillNameArray(value, fallback: string[] = [], max = 50) {
  return normalizeStringArray(value, fallback, max)
    .map((name) => name.toLowerCase())
    .filter((name) => /^[a-z0-9][a-z0-9._-]{0,63}$/.test(name));
}

function normalizeIdentifier(value, fallback = '', max = 64) {
  const text = String(value || '').trim().slice(0, max);
  return /^[A-Za-z0-9_-]+$/.test(text) ? text : fallback;
}

function normalizeMcpServer(value: any = {}, index = 0) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const id = normalizeIdentifier(raw.id || raw.name, `server_${index + 1}`);
  const type = String(raw.type || raw.transport || 'stdio').trim().toLowerCase();
  const discoveryTimeout = raw.discoveryTimeoutMs ?? raw.discovery_timeout_ms;
  return {
    id,
    title: String(raw.title || raw.label || id).trim().slice(0, 128) || id,
    enabled: raw.enabled === true,
    type: type || 'stdio',
    command: String(raw.command || '').trim().slice(0, 1024),
    args: normalizeStringArray(raw.args, [], 100).map((arg) => arg.slice(0, 2048)),
    cwd: String(raw.cwd || raw.workingDirectory || raw.working_directory || '').trim().slice(0, 4096),
    env: normalizeStringMap(raw.env),
    envFromHost: normalizeStringArray(raw.envFromHost || raw.env_from_host, [], 100),
    allowTools: normalizeStringArray(raw.allowTools || raw.allow_tools, [], 200),
    denyTools: normalizeStringArray(raw.denyTools || raw.deny_tools, [], 200),
    ...(['crowbett', 'serena'].includes(id) && raw.sshEnabled === true ? { sshEnabled: true } : {}),
    autoApproveReadOnly: raw.autoApproveReadOnly === true || raw.auto_approve_read_only === true,
    ragSearchEnabled: raw.ragSearchEnabled !== false && raw.rag_search_enabled !== false,
    ...(id === PLAYWRIGHT_MCP_ID && raw.bundled === true ? { bundled: true } : {}),
    ...(discoveryTimeout == null || discoveryTimeout === '' ? {} : {
      discoveryTimeoutMs: clampNumber(discoveryTimeout, 5000, 1000, 60000)
    })
  };
}

function normalizeMcpSettings(input: any = {}) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const candidates = Array.isArray(raw.servers) ? raw.servers : [];
  const bundled = candidates.find((server) => server?.id === PLAYWRIGHT_MCP_ID && server.bundled === true);
  // Keep all 50 user-configured slots available after adding the app bundle.
  const servers = (bundled ? candidates.filter((server) => server !== bundled) : candidates).slice(0, 50);
  if (bundled) servers.push(bundled);
  return {
    enabled: raw.enabled === undefined || raw.enabled === true,
    maxRevealedTools: clampNumber(raw.maxRevealedTools ?? raw.max_revealed_tools, 12, 1, 50),
    maxSchemaTokens: clampNumber(raw.maxSchemaTokens ?? raw.max_schema_tokens, 6000, 256, 60000),
    discoveryTimeoutMs: clampNumber(raw.discoveryTimeoutMs || raw.discovery_timeout_ms, 5000, 1000, 60000),
    callTimeoutMs: clampNumber(raw.callTimeoutMs || raw.call_timeout_ms, 300000, 1000, 1800000),
    cacheTtlMs: clampNumber(raw.cacheTtlMs || raw.cache_ttl_ms, 30000, 1000, 300000),
    ...(raw.bundledPlaywrightRegistered === true ? { bundledPlaywrightRegistered: true } : {}),
    servers: servers.map(normalizeMcpServer)
  };
}

function defaultAgenticSettings() {
  return {
    apiMode: 'responses',
    rag: { enabled: true },
    runtime: {
      maxToolCalls: 0,
      toolCheckpointInterval: 200,
      maxParallelToolCalls: 4,
      maxRepeatedRecoveryReason: 3,
      maxDelegationDepth: 1,
      maxConcurrentChildren: 3
    },
    context: {
      toolHistoryTokens: 16000,
      memoryMaxChars: 12000,
      projectMaxChars: 24000,
      adaptiveTools: true
    },
    toolOutput: {
      maxBytes: 100000,
      maxLines: 2000,
      maxLineLength: 4000,
      persistOverBytes: 60000
    },
    approvals: {
      mode: 'manual',
      executionMode: 'always',
      alwaysAllow: false,
      timeoutMs: 300000,
      cronMode: 'deny',
      commandAllowlist: []
    },
    terminal: {
      backend: 'local',
      defaultTimeoutMs: 300000,
      foregroundMaxTimeoutMs: 1800000,
      dockerImage: 'nikolaik/python-nodejs:python3.11-nodejs20',
      singularityImage: 'docker://nikolaik/python-nodejs:python3.11-nodejs20',
      dockerVolumes: [],
      dockerForwardEnv: [],
      dockerEnv: {},
      dockerMountCwdToWorkspace: false,
      dockerRunAsHostUser: false,
      dockerExtraArgs: []
    },
    codeExecution: {
      runtime: 'python',
      mode: 'project',
      pythonPath: '',
      timeoutMs: 300000,
      maxToolCalls: 50,
      stdoutMaxBytes: 50000,
      allowedTools: ['read_file', 'write_file', 'search_files', 'patch', 'terminal']
    },
    skills: {
      skillManageEnabled: true,
      guardMode: 'strict',
      maxSkillBytes: 200000,
      allowedSubdirs: ['references', 'templates', 'scripts', 'assets'],
      bootstrapSkillNames: []
    },
    mcp: {
      enabled: true,
      maxRevealedTools: 12,
      maxSchemaTokens: 6000,
      discoveryTimeoutMs: 5000,
      callTimeoutMs: 300000,
      cacheTtlMs: 30000,
      servers: []
    }
  };
}

function normalizeAgenticSettings(input: any = {}) {
  const defaults = defaultAgenticSettings();
  const raw = input && typeof input === 'object' ? input : {};
  const toolOutput = raw.toolOutput || raw.tool_output || {};
  const approvals = raw.approvals || {};
  const terminal = raw.terminal || {};
  const codeExecution = raw.codeExecution || raw.code_execution || {};
  const skills = raw.skills || {};
  const mcp = raw.mcp || {};
  const context = raw.context || {};
  const runtime = raw.runtime || {};
  return {
    apiMode: raw.apiMode == null || raw.apiMode === 'chat_completions' ? defaults.apiMode : String(raw.apiMode),
    rag: { enabled: isAgenticRagEnabled(raw) },
    runtime: {
      maxToolCalls: clampNumber(runtime.maxToolCalls ?? runtime.max_tool_calls, defaults.runtime.maxToolCalls, 0, Number.MAX_SAFE_INTEGER),
      toolCheckpointInterval: clampNumber(runtime.toolCheckpointInterval, defaults.runtime.toolCheckpointInterval, 1, 10000),
      maxParallelToolCalls: clampNumber(runtime.maxParallelToolCalls ?? runtime.max_parallel_tool_calls, defaults.runtime.maxParallelToolCalls, 1, 16),
      maxRepeatedRecoveryReason: clampNumber(runtime.maxRepeatedRecoveryReason, defaults.runtime.maxRepeatedRecoveryReason, 2, 10),
      maxDelegationDepth: clampNumber(runtime.maxDelegationDepth, defaults.runtime.maxDelegationDepth, 1, 4),
      maxConcurrentChildren: clampNumber(runtime.maxConcurrentChildren, defaults.runtime.maxConcurrentChildren, 1, 3)
    },
    context: {
      toolHistoryTokens: clampNumber(context.toolHistoryTokens, defaults.context.toolHistoryTokens, 2000, 128000),
      memoryMaxChars: clampNumber(context.memoryMaxChars, defaults.context.memoryMaxChars, 1000, 90000),
      projectMaxChars: clampNumber(context.projectMaxChars, defaults.context.projectMaxChars, 1000, 120000),
      adaptiveTools: context.adaptiveTools !== false
    },
    toolOutput: {
      maxBytes: clampNumber(toolOutput.maxBytes || toolOutput.max_bytes, defaults.toolOutput.maxBytes, 1000, 10 * 1024 * 1024),
      maxLines: clampNumber(toolOutput.maxLines || toolOutput.max_lines, defaults.toolOutput.maxLines, 10, 100000),
      maxLineLength: clampNumber(toolOutput.maxLineLength || toolOutput.max_line_length, defaults.toolOutput.maxLineLength, 100, 100000),
      persistOverBytes: clampNumber(toolOutput.persistOverBytes || toolOutput.persist_over_bytes, defaults.toolOutput.persistOverBytes, 1000, 10 * 1024 * 1024)
    },
    approvals: {
      mode: normalizeMode(approvals.mode, ['manual', 'smart', 'off'], defaults.approvals.mode),
      executionMode: normalizeMode(approvals.executionMode, ['always', 'manual'], defaults.approvals.executionMode),
      alwaysAllow: approvals.alwaysAllow === true || approvals.always_allow === true,
      timeoutMs: clampNumber(approvals.timeoutMs || approvals.timeout_ms || approvals.timeout, defaults.approvals.timeoutMs, 1000, 600000),
      cronMode: normalizeMode(approvals.cronMode || approvals.cron_mode, ['deny', 'approve'], defaults.approvals.cronMode),
      commandAllowlist: normalizeStringArray(approvals.commandAllowlist || approvals.command_allowlist, defaults.approvals.commandAllowlist, 200)
    },
    terminal: {
      backend: normalizeMode(terminal.backend || terminal.envType || terminal.env_type, ['local', 'docker', 'singularity'], defaults.terminal.backend),
      defaultTimeoutMs: clampNumber(terminal.defaultTimeoutMs || terminal.default_timeout_ms || terminal.timeoutMs || terminal.timeout, defaults.terminal.defaultTimeoutMs, 1000, 1800000),
      foregroundMaxTimeoutMs: clampNumber(terminal.foregroundMaxTimeoutMs || terminal.foreground_max_timeout_ms, defaults.terminal.foregroundMaxTimeoutMs, 1000, 1800000),
      dockerImage: String(terminal.dockerImage || terminal.docker_image || defaults.terminal.dockerImage).slice(0, 512),
      singularityImage: String(terminal.singularityImage || terminal.singularity_image || defaults.terminal.singularityImage).slice(0, 512),
      dockerVolumes: normalizeStringArray(terminal.dockerVolumes || terminal.docker_volumes, defaults.terminal.dockerVolumes, 100),
      dockerForwardEnv: normalizeStringArray(terminal.dockerForwardEnv || terminal.docker_forward_env, defaults.terminal.dockerForwardEnv, 100),
      dockerEnv: normalizeStringMap(terminal.dockerEnv || terminal.docker_env),
      dockerMountCwdToWorkspace: terminal.dockerMountCwdToWorkspace === true || terminal.docker_mount_cwd_to_workspace === true,
      dockerRunAsHostUser: terminal.dockerRunAsHostUser === true || terminal.docker_run_as_host_user === true,
      dockerExtraArgs: normalizeStringArray(terminal.dockerExtraArgs || terminal.docker_extra_args, defaults.terminal.dockerExtraArgs, 100)
    },
    codeExecution: {
      runtime: normalizeMode(codeExecution.runtime, ['python'], defaults.codeExecution.runtime),
      mode: normalizeMode(codeExecution.mode, ['project', 'strict'], defaults.codeExecution.mode),
      pythonPath: String(codeExecution.pythonPath || codeExecution.python_path || '').slice(0, 1024),
      timeoutMs: clampNumber(codeExecution.timeoutMs || codeExecution.timeout_ms || codeExecution.timeout, defaults.codeExecution.timeoutMs, 1000, 1800000),
      maxToolCalls: clampNumber(codeExecution.maxToolCalls || codeExecution.max_tool_calls, defaults.codeExecution.maxToolCalls, 1, 500),
      stdoutMaxBytes: clampNumber(codeExecution.stdoutMaxBytes || codeExecution.stdout_max_bytes, defaults.codeExecution.stdoutMaxBytes, 1000, 10 * 1024 * 1024),
      allowedTools: normalizeStringArray(codeExecution.allowedTools || codeExecution.allowed_tools, defaults.codeExecution.allowedTools, 50)
    },
    skills: {
      skillManageEnabled: skills.skillManageEnabled !== false && skills.skill_manage_enabled !== false,
      guardMode: normalizeMode(skills.guardMode || skills.guard_mode, ['strict', 'trusted', 'off'], defaults.skills.guardMode),
      maxSkillBytes: clampNumber(skills.maxSkillBytes || skills.max_skill_bytes, defaults.skills.maxSkillBytes, 1000, 10 * 1024 * 1024),
      allowedSubdirs: normalizeStringArray(skills.allowedSubdirs || skills.allowed_subdirs, defaults.skills.allowedSubdirs, 20),
      bootstrapSkillNames: normalizeSkillNameArray(
        skills.bootstrapSkillNames || skills.bootstrap_skill_names,
        defaults.skills.bootstrapSkillNames,
        20
      )
    },
    mcp: normalizeMcpSettings(mcp)
  };
}

function isAgenticRagEnabled(settings: any = {}) {
  return settings?.rag?.enabled !== false;
}

function validateAgenticSettings(settings) {
  const normalized = normalizeAgenticSettings(settings);
  if (normalized.apiMode !== 'responses') {
    throw new Error('invalid_config: agentic.apiMode must be responses');
  }
  const ids = new Set();
  for (const server of normalized.mcp.servers) {
    if (!server.id) throw new Error('invalid_config: agentic.mcp.servers.id must be a non-empty identifier');
    if (ids.has(server.id)) throw new Error('invalid_config: agentic.mcp.servers.id must be unique');
    ids.add(server.id);
    if (server.type !== 'stdio') throw new Error('invalid_config: agentic.mcp.servers.type must be stdio');
    if (server.enabled && !server.command) throw new Error('invalid_config: agentic.mcp.servers.command is required when enabled');
  }
}

module.exports = {
  PLAYWRIGHT_MCP_ID,
  defaultAgenticSettings,
  normalizeAgenticSettings,
  normalizeMcpSettings,
  isAgenticRagEnabled,
  validateAgenticSettings
};
