import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const { codexApprovalPolicy, codexProcessOptions, codexThreadConfig, codexPermissionConfig } = require('../src/agentic/codexConfig');

function main() {
  const workspaceRoot = path.resolve('output/codex-migration/policy-workspace');
  const base = { runtime: { model: 'oss', baseUrl: 'http://localhost:11434/v1', apiKey: 'provider-secret' },
    workspaceContext: { workspaceRoot, policy: { readRoots: ['src'], writeMode: 'deny', executeMode: 'deny', denyPatterns: ['.env'], secrets: { denyPatterns: ['*.key'] } } },
    agenticConfig: { mcp: { enabled: true, servers: [
      { id: 'docs', enabled: true, command: 'node', args: ['mcp.js'], env: { TOKEN: 'mcp-secret' }, allowTools: ['search'], denyTools: ['delete'] },
      { id: 'disabled', enabled: false, command: 'node' }
    ] } }
  };
  const processOptions = codexProcessOptions(base, path.resolve('output/codex-migration/private-home'));
  assert(!JSON.stringify(processOptions.args).includes('provider-secret'));
  assert(!JSON.stringify(processOptions.args).includes('mcp-secret'));
  assert(processOptions.args.includes('features.shell_tool=false'));
  const qwenContext = codexProcessOptions({
    ...base, runtime: { ...base.runtime, model: 'qwen3.8-flash-next-iq3_s', contextWindowTokens: 131072 }
  }, processOptions.cwd);
  assert(qwenContext.args.includes('model_context_window=131072'));
  assert(qwenContext.args.includes('model_auto_compact_token_limit=98072'));
  assert(!processOptions.args.some(arg => arg.startsWith('model_context_window=')));
  const enabledShell = codexProcessOptions({ ...base, workspaceContext: { workspaceRoot } }, processOptions.cwd);
  assert(enabledShell.args.includes('default_permissions=":danger-full-access"'), 'automatic workspaces must permit host and network access');
  assert.equal(enabledShell.requiresWindowsSandbox, false, 'full access must not require sandbox setup or elevation');
  assert(!enabledShell.args.some(arg => arg.startsWith('permissions.privatearchive.')), 'default workspaces must not inject app path rules');
  const readOnlyWorkspace = codexProcessOptions({ ...base, workspaceContext: { workspaceRoot, policy: { writeMode: 'deny' } } }, processOptions.cwd);
  assert(readOnlyWorkspace.args.includes('permissions.privatearchive.extends=":read-only"'), 'explicit write denial must remain read-only');
  assert(readOnlyWorkspace.args.includes('permissions.privatearchive.network.enabled=true'));
  for (const executionMode of [undefined, 'always', 'manual']) {
    const options = { ...base, workspaceContext: { workspaceRoot },
      agenticConfig: { ...base.agenticConfig, approvals: { executionMode } } };
    const configured = codexProcessOptions(options, processOptions.cwd);
    const manual = executionMode === 'manual';
    assert.equal(codexApprovalPolicy(options).approvalPolicy, manual ? 'untrusted' : 'never');
    assert.equal(configured.args.includes('default_permissions=":danger-full-access"'), !manual);
    assert.equal(configured.requiresWindowsSandbox, manual && process.platform === 'win32');
    assert.equal(codexThreadConfig(options).mcp_servers.docs.default_tools_approval_mode, manual ? 'auto' : 'approve');
    const ssh = codexProcessOptions({ ...options, workspaceContext: { workspaceRoot, kind: 'ssh' } }, processOptions.cwd);
    assert(ssh.args.includes('features.shell_tool=false'));
    assert.equal(ssh.permissionProfile, configured.permissionProfile);
    assert.equal(ssh.requiresWindowsSandbox, false);
    if (manual) for (const profile of [configured, ssh]) {
      assert(profile.args.includes('permissions.privatearchive.network.enabled=true'));
      assert(profile.args.includes('permissions.privatearchive.extends=":workspace"'));
      assert(profile.args.includes(`permissions.privatearchive.filesystem={${JSON.stringify(os.tmpdir())}="write"}`));
    }
  }
  const restrictedSsh = codexProcessOptions({ ...base, workspaceContext: { ...base.workspaceContext, kind: 'ssh' } }, processOptions.cwd);
  assert.equal(restrictedSsh.permissionProfile, 'privatearchive');
  assert(restrictedSsh.args.some(arg => arg.includes('{"."="read"}')));
  const isolated = codexProcessOptions({ ...base, noLocalTools: true }, processOptions.cwd);
  assert(isolated.args.includes('permissions.privatearchive.network.enabled=false'), 'isolated Chat/Wiki must not gain network access');
  assert(!isolated.args.includes('default_permissions=":danger-full-access"'));
  for (const flag of ['features.memories', 'memories.use_memories', 'memories.generate_memories']) {
    for (const scoped of [{ agenticRun: true }, { agenticRun: true, noLocalTools: true }, { workspaceMemoryGeneration: true, noLocalTools: true }]) {
      assert(codexProcessOptions({ ...base, ...scoped }, processOptions.cwd).args.includes(`${flag}=false`),
        `workspace memory must disable ${flag} in local, SSH and summary processes`);
    }
    assert(!isolated.args.some(arg => arg.startsWith(`${flag}=`)), 'ordinary Chat/Wiki retains its native configuration');
  }
  const bundledRg = require.resolve('@vscode/ripgrep-' + process.platform + '-' + process.arch
    + '/bin/' + (process.platform === 'win32' ? 'rg.exe' : 'rg'));
  const executableDirectory = path.dirname(bundledRg);
  const pathValue = (options) => Object.entries(options.env)
    .find(([key]) => key.toLowerCase() === 'path')?.[1];
  assert.equal(String(pathValue(enabledShell)).split(path.delimiter)[0], executableDirectory,
    'the local Agentic shell must resolve the bundled rg before any system install');
  assert.match(execFileSync(bundledRg, ['--version'], { encoding: 'utf8', windowsHide: true }), /^ripgrep /);
  assert(!String(pathValue(processOptions)).split(path.delimiter).includes(executableDirectory));
  assert(!String(pathValue(codexProcessOptions({ ...base, noLocalTools: true }, processOptions.cwd)))
    .split(path.delimiter).includes(executableDirectory));
  assert(codexProcessOptions({ ...base, workspaceContext: { workspaceRoot, policy: { execute_mode: 'deny' } } }, processOptions.cwd)
    .args.includes('features.shell_tool=false'), 'legacy execution denial must hide the shell tool');
  assert.equal(processOptions.env.PRIVATEARCHIVE_CODEX_API_KEY, 'provider-secret');
  assert(processOptions.args.some((arg) => arg.includes('http://localhost:11434/v1')));
  const threadConfig = codexThreadConfig(base);
  assert.equal(threadConfig.mcp_servers.docs.env.TOKEN, 'mcp-secret');
  assert(!threadConfig.mcp_servers.disabled);
  assert.deepEqual(threadConfig.mcp_servers.docs.enabled_tools, ['search']);
  assert.deepEqual(threadConfig.mcp_servers.docs.disabled_tools, ['delete']);
  const crowbett = { id: 'crowbett', enabled: true, command: 'codegraph.exe', args: ['mcp'],
    env: { KIT_DATA_DIR: 'unbound' } };
  const graphOptions = { ...base, agenticConfig: { mcp: { enabled: true, servers: [crowbett] } } };
  assert.equal(codexThreadConfig(graphOptions).mcp_servers.crowbett, undefined,
    'workspace graph must not be exposed through unscoped MCP configuration');
  const boundGraph = { ...crowbett, cwd: workspaceRoot, env: { KIT_DATA_DIR: 'selected-cache' } };
  assert.equal(codexThreadConfig(graphOptions, boundGraph).mcp_servers.crowbett.env.KIT_DATA_DIR, 'selected-cache');
  const permissions = codexPermissionConfig(base.workspaceContext);
  assert.equal(permissions.default_permissions, 'privatearchive');
  const filesystem = permissions['permissions.privatearchive.filesystem'];
  assert.equal(filesystem[':root'], 'deny');
  assert.equal(filesystem[workspaceRoot].src, 'read');
  assert.equal(filesystem[workspaceRoot]['**/.env'], 'deny');
  assert(!filesystem[workspaceRoot]['**/.env.*'], 'explicit rules must not inject extra filename patterns');
  assert.equal(filesystem[workspaceRoot]['**/*.key'], 'deny');
  assert.equal(permissions['permissions.privatearchive.network.enabled'], true);
  assert(!filesystem[workspaceRoot]['.']);
  assert.throws(() => codexPermissionConfig({ workspaceRoot, policy: { readRoots: [], writeMode: 'allow' } }), /codex_read_roots_empty/);
  assert.throws(() => codexPermissionConfig({ workspaceRoot, policy: { readRoots: ['../outside'] } }), /codex_read_root_outside_workspace/);
  assert.throws(() => codexProcessOptions({ ...base, runtime: { ...base.runtime, baseUrl: 'http://user:secret@localhost' } }, 'home'), /codex_provider_url_invalid/);
  assert.equal(codexThreadConfig({ agenticConfig: {} }).mcp_servers, undefined);
  console.log('PASS: Codex permissions, MCP config, provider URLs and credential isolation');

}
try { main(); } catch (error) { console.error('SMOKE FAIL:', error); process.exitCode = 1; }
