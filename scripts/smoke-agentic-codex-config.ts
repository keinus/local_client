import assert from 'node:assert/strict';
import path from 'node:path';

const { codexProcessOptions, codexThreadConfig, codexPermissionConfig } = require('../src/agentic/codexConfig');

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
  assert(codexProcessOptions({ ...base, workspaceContext: { workspaceRoot, policy: { execute_mode: 'deny' } } }, processOptions.cwd)
    .args.includes('features.shell_tool=false'), 'legacy execution denial must hide the shell tool');
  assert.equal(processOptions.env.PRIVATEARCHIVE_CODEX_API_KEY, 'provider-secret');
  assert(processOptions.args.some((arg) => arg.includes('http://localhost:11434/v1')));
  const threadConfig = codexThreadConfig(base);
  assert.equal(threadConfig.mcp_servers.docs.env.TOKEN, 'mcp-secret');
  assert(!threadConfig.mcp_servers.disabled);
  assert.deepEqual(threadConfig.mcp_servers.docs.enabled_tools, ['search']);
  assert.deepEqual(threadConfig.mcp_servers.docs.disabled_tools, ['delete']);
  const permissions = codexPermissionConfig(base.workspaceContext);
  assert.equal(permissions.default_permissions, 'privatearchive');
  const filesystem = permissions['permissions.privatearchive.filesystem'];
  assert.equal(filesystem[':root'], 'deny');
  assert.equal(filesystem[workspaceRoot].src, 'read');
  assert.equal(filesystem[workspaceRoot]['**/.env'], 'deny');
  assert.equal(filesystem[workspaceRoot]['**/.env.*'], 'deny');
  assert.equal(filesystem[workspaceRoot]['**/*.key'], 'deny');
  assert(!filesystem[workspaceRoot]['.']);
  assert.throws(() => codexPermissionConfig({ workspaceRoot, policy: { readRoots: [], writeMode: 'allow' } }), /codex_read_roots_empty/);
  assert.throws(() => codexPermissionConfig({ workspaceRoot, policy: { readRoots: ['../outside'] } }), /codex_read_root_outside_workspace/);
  assert.throws(() => codexProcessOptions({ ...base, runtime: { ...base.runtime, baseUrl: 'http://user:secret@localhost' } }, 'home'), /codex_provider_url_invalid/);
  assert.equal(codexThreadConfig({ agenticConfig: {} }).mcp_servers, undefined);
  console.log('PASS: Codex permissions, MCP config, provider URLs and credential isolation');

}
try { main(); } catch (error) { console.error('SMOKE FAIL:', error); process.exitCode = 1; }
