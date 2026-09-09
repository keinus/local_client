/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { readZipEntries } = require('./zip-archive');
const { defaultConfig } = require('../src/config');
const { installMcpZipPackage } = require('../src/agentic/mcpInstallStore');
const { createMcpManager } = require('../src/agentic/mcpManager');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: ${message}`);
}

function contentText(result) {
  return (result?.content || []).filter((entry) => entry.type === 'text').map((entry) => entry.text).join('\n');
}

async function checkedTool(manager, tool, args, expected = '') {
  const result = await manager.callTool('serena', tool, args);
  const content = contentText(result);
  assert(result.ok === true && result.isError !== true, `${tool}: ${result.error || content}`);
  assert(!expected || content.includes(expected), `${tool} did not return ${expected}: ${content}`);
  return content;
}

function writeProject(root, language) {
  const project = path.join(root, `${language} project 한글`);
  fs.mkdirSync(path.join(project, '.serena'), { recursive: true });
  fs.writeFileSync(path.join(project, '.serena', 'project.yml'), [
    `project_name: portable-${language}`, `languages: [${language}]`, 'encoding: utf-8', ''
  ].join('\n'));
  const isPython = language === 'python';
  const filename = isPython ? 'fixture.py' : 'fixture.ts';
  const symbol = isPython ? 'portable_sum' : 'portableSum';
  const caller = isPython ? 'call_sum' : 'callSum';
  const source = isPython
    ? 'def portable_sum(a: int, b: int) -> int:\n    return a + b\n\ndef call_sum() -> int:\n    return portable_sum(2, 3)\n'
    : 'export function portableSum(a: number, b: number): number { return a + b; }\nexport function callSum(): number { return portableSum(2, 3); }\n';
  fs.writeFileSync(path.join(project, filename), source);
  if (!isPython) fs.writeFileSync(path.join(project, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'CommonJS', strict: true }, include: ['*.ts'] }));
  return { project, filename, symbol, caller };
}

async function verifySymbols(manager, fixture) {
  await checkedTool(manager, 'activate_project', { project: fixture.project });
  // Activation can report success even if its background language-server startup failed.
  await checkedTool(manager, 'get_symbols_overview', { relative_path: fixture.filename, depth: 0, max_answer_chars: 12000 }, fixture.symbol);
  await checkedTool(manager, 'find_symbol', { name_path_pattern: fixture.symbol, relative_path: fixture.filename, include_body: true, max_answer_chars: 12000 }, fixture.symbol);
  await checkedTool(manager, 'find_referencing_symbols', { name_path: fixture.symbol, relative_path: fixture.filename, max_answer_chars: 12000 }, fixture.caller);
  console.log(`[serena] ${path.extname(fixture.filename)} symbols and references passed`);
}

function isolatedServer(server, home) {
  fs.mkdirSync(home, { recursive: true });
  return {
    ...server,
    envFromHost: ['SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP'],
    env: {
      ...server.env,
      PATH: path.join(process.env.SYSTEMROOT, 'System32'),
      USERPROFILE: home, HOME: home, APPDATA: home, LOCALAPPDATA: home,
      HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9',
      NO_PROXY: '127.0.0.1,localhost', NODE_USE_ENV_PROXY: '1',
      NPM_CONFIG_OFFLINE: 'true', UV_OFFLINE: 'true', PIP_NO_INDEX: '1'
    }
  };
}

function createManager(server) {
  const config = defaultConfig();
  config.agentic.mcp = { ...config.agentic.mcp, enabled: true, callTimeoutMs: 60000, servers: [server] };
  return createMcpManager({ agenticConfig: config.agentic });
}

async function main() {
  assert(process.platform === 'win32' && process.arch === 'x64', 'Windows x64 is required');
  const repoRoot = path.resolve(__dirname, '..', '..');
  const version = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
  const artifactPath = process.argv[2] || path.join(repoRoot, 'dist', `PersonalArchive-${version}-serena-mcp-win-x64.zip`);
  assert(fs.existsSync(artifactPath), 'Build the Serena MCP ZIP first with npm run build:mcp:serena');
  const entries = readZipEntries(fs.readFileSync(artifactPath));
  for (const required of [
    'mcp-package.json', 'runtime/python.exe', 'node/node.exe',
    'lsp/node_modules/typescript/lib/tsserver.js',
    'lsp/node_modules/typescript-language-server/lib/cli.mjs',
    'lsp/node_modules/pyright/langserver.index.js',
    'THIRD-PARTY-NOTICES.txt', 'LICENSE-Serena.txt'
  ]) assert(entries.some((entry) => entry.name === `serena-mcp/${required}`), `Missing archive member: ${required}`);
  assert(!entries.some((entry) => /(?:^|\/)(?:state|__pycache__)(?:\/|$)|\.pyc$/i.test(entry.name)), 'Archive must not contain user state or bytecode');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'serena-package-smoke-'));
  const dataRoot = path.join(root, 'clean install 한글', 'data');
  const installed = await installMcpZipPackage(dataRoot, defaultConfig(), artifactPath);
  assert(installed.ok && installed.server.id === 'serena', 'App ZIP installation must succeed');
  const server = isolatedServer(installed.server, path.join(root, 'isolated-home'));
  const fixtures = ['typescript', 'python'].map((language) => writeProject(root, language));
  let manager = createManager(server);
  let toolCount = 0;
  try {
    const discovery = await manager.discoverServer('serena', { force: true });
    assert(discovery.available, `MCP discovery: ${discovery.error}\n${discovery.stderr}`);
    toolCount = discovery.tools.length;
    for (const name of ['activate_project', 'get_symbols_overview', 'find_symbol', 'find_referencing_symbols']) {
      assert(discovery.tools.some((tool) => tool.name === name), `Missing MCP tool: ${name}`);
    }
    console.log(`[serena] imported final ZIP; discovered ${toolCount} tools in ${discovery.durationMs} ms`);
    for (const fixture of fixtures) await verifySymbols(manager, fixture);
  } finally {
    await manager.close();
  }

  // A package copied to another directory must refresh only its own absolute LSP paths.
  const relocated = path.join(root, 'relocated package 한글');
  fs.cpSync(installed.installation.dir, relocated, { recursive: true });
  const moved = isolatedServer({
    ...server,
    command: path.join(relocated, 'runtime', 'python.exe'),
    args: server.args.map((arg) => arg.endsWith('run_serena.py') ? path.join(relocated, 'run_serena.py') : arg),
    cwd: relocated,
    env: { ...server.env, SERENA_HOME: path.join(relocated, 'state') }
  }, path.join(root, 'relocated-home'));
  manager = createManager(moved);
  try {
    const discovery = await manager.discoverServer('serena', { force: true });
    assert(discovery.available, `Relocated package discovery: ${discovery.error}`);
    await verifySymbols(manager, fixtures[0]);
    const owned = JSON.parse(fs.readFileSync(path.join(relocated, 'state', 'portable-language-servers.json'), 'utf8'));
    assert(Object.values(owned).flat().every((value) => String(value).startsWith(relocated + path.sep)), 'Relocated commands must use the new bundle');
  } finally {
    await manager.close();
  }

  const preservation = spawnSync(moved.command, ['-I', '-B', '-X', 'utf8', '-c', [
    'import runpy, pathlib',
    'from ruamel.yaml import YAML',
    'yaml = YAML()',
    `config_path = pathlib.Path(${JSON.stringify(path.join(relocated, 'state', 'serena_config.yml'))})`,
    'config = yaml.load(config_path.read_text(encoding="utf-8"))',
    'config["ls_specific_settings"]["python"]["ls_base_cmd"] = ["custom-python-server"]',
    'yaml.dump(config, config_path)',
    `runpy.run_path(${JSON.stringify(path.join(relocated, 'run_serena.py'))})["configure_bundle"]()`,
    'updated = yaml.load(config_path.read_text(encoding="utf-8"))',
    'assert updated["ls_specific_settings"]["python"]["ls_base_cmd"] == ["custom-python-server"]'
  ].join('\n')], { cwd: relocated, env: { ...process.env, ...moved.env }, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert(preservation.status === 0, `Custom language-server command must be preserved: ${preservation.stderr}`);
  const summary = { ok: true, artifactPath, root, toolCount, languages: ['typescript', 'python'], relocation: true, customSettingsPreserved: true };
  fs.writeFileSync(path.join(repoRoot, 'output', 'serena-build', 'smoke-result.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${String(err?.stack || err)}`);
  process.exit(1);
});
