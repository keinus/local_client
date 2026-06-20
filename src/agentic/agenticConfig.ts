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

function defaultAgenticSettings() {
  return {
    toolOutput: {
      maxBytes: 100000,
      maxLines: 2000,
      maxLineLength: 4000,
      persistOverBytes: 60000
    },
    approvals: {
      mode: 'manual',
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
      allowedSubdirs: ['references', 'templates', 'scripts', 'assets']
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
  return {
    toolOutput: {
      maxBytes: clampNumber(toolOutput.maxBytes || toolOutput.max_bytes, defaults.toolOutput.maxBytes, 1000, 10 * 1024 * 1024),
      maxLines: clampNumber(toolOutput.maxLines || toolOutput.max_lines, defaults.toolOutput.maxLines, 10, 100000),
      maxLineLength: clampNumber(toolOutput.maxLineLength || toolOutput.max_line_length, defaults.toolOutput.maxLineLength, 100, 100000),
      persistOverBytes: clampNumber(toolOutput.persistOverBytes || toolOutput.persist_over_bytes, defaults.toolOutput.persistOverBytes, 1000, 10 * 1024 * 1024)
    },
    approvals: {
      mode: normalizeMode(approvals.mode, ['manual', 'smart', 'off'], defaults.approvals.mode),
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
      allowedSubdirs: normalizeStringArray(skills.allowedSubdirs || skills.allowed_subdirs, defaults.skills.allowedSubdirs, 20)
    }
  };
}

function validateAgenticSettings(settings) {
  normalizeAgenticSettings(settings);
}

module.exports = {
  defaultAgenticSettings,
  normalizeAgenticSettings,
  validateAgenticSettings
};
