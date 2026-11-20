/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assertStrict = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { defaultConfig, loadRuntimeConfig, saveRuntimeConfig } = require('../src/config');
const { ensureDataLayout } = require('../src/paths');
const {
  installMcpManifestPackage,
  installMcpZipPackage,
  listMcpInstallations,
  removeMcpServerConfig,
  setMcpServerRagSearchEnabledConfig,
  upsertMcpServerConfig,
  __test
} = require('../src/agentic/mcpInstallStore');
const { createMcpManager, testMcpServer } = require('../src/agentic/mcpManager');
const { registerIpc, __test: ipcTest } = require('../src/ipc');
const { createMcpProcessHost } = require('../src/mcpProcessHost');
const { writeZipFromDirectory, readZipEntries } = require('./zip-archive');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xFFFFFFFF;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function writeZip(zipPath, entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data || ''), 'utf8');
    const uncompressedSize = Number.isInteger(entry.uncompressedSize) ? entry.uncompressedSize : data.length;
    const crc = entry.corruptCrc ? (crc32(data) ^ 1) >>> 0 : crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(uncompressedSize, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(uncompressedSize, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const centralStart = offset;
  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(centralStart, 16);
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  fs.writeFileSync(zipPath, Buffer.concat([...locals, centralBuffer, eocd]));
}

function nodeCommand() {
  return process.env.npm_node_execpath || (process.platform === 'win32' ? 'node.exe' : 'node');
}

function mockServerSource() {
  return `
const { McpServer } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/mcp.js'))});
const { StdioServerTransport } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/stdio.js'))});
const { z } = require(${JSON.stringify(require.resolve('zod'))});
const server = new McpServer({ name: 'mcp-management-smoke', version: '1.0.0' });
server.registerTool('ping', {
  title: 'Ping',
  description: 'Ping smoke tool.',
  inputSchema: { text: z.string().optional() },
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async ({ text }) => ({ content: [{ type: 'text', text: 'pong:' + (text || 'ok') }] }));
server.connect(new StdioServerTransport()).catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
`;
}

function packageEntries(version = '1.0.0') {
  return [
    {
      name: 'mock-mcp/mcp-package.json',
      data: JSON.stringify({
        id: 'mock_mcp',
        title: 'Mock MCP',
        version,
        server: {
          id: 'mock_mcp',
          title: 'Mock MCP',
          command: nodeCommand(),
          args: ['{packageRoot}/server.js'],
          cwd: '{packageRoot}',
          envFromHost: ['PATH'],
          autoApproveReadOnly: true,
          discoveryTimeoutMs: 12000
        }
      }, null, 2)
    },
    { name: 'mock-mcp/server.js', data: mockServerSource() }
  ];
}

async function smokeBundledMcpEnablement(root) {
  const dataRoot = path.join(root, 'ipc-toggle');
  ensureDataLayout(dataRoot);
  const runtimeState = { appliedConfig: loadRuntimeConfig(dataRoot) };
  const host = createMcpProcessHost();
  const handlers = new Map();
  const lifecycle = registerIpc({
    runtimeState, providerKey: '', dataRoot, logFile: '', historyStore: {},
    ipcMainDelegate: { handle: (channel, handler) => handlers.set(channel, handler) },
    // Let the first Admin refresh reach the server before the background warm request.
    configureMcpHost: host.configure,
    createMcpClient: host.createClient
  });
  const event = { senderFrame: { url: ipcTest.trustedRendererUrl() } };
  const invoke = (channel, payload = {}) => handlers.get(channel)(event, payload);
  const playwrightStatus = async () => (await invoke('agentic:get-mcp-status')).servers.find(row => row.id === 'playwright');
  try {
    await invoke('agentic:set-mcp-enabled', { enabled: true });
    assertStrict.equal((await playwrightStatus()).state, 'disabled');

    await invoke('agentic:set-mcp-server-enabled', { serverId: 'playwright', enabled: true });
    const enabled = await playwrightStatus();
    assertStrict.equal(enabled.state, 'ready', 'the first status refresh after enabling Playwright should report a settled connection');
    assertStrict.equal(enabled.available, true, enabled.lastError);
    assertStrict.ok(enabled.tools > 0, 'Playwright should have registered its tools');

    await invoke('agentic:set-mcp-enabled', { enabled: false });
    assertStrict.equal((await playwrightStatus()).state, 'disabled');
    await invoke('agentic:set-mcp-enabled', { enabled: true });
    assertStrict.equal((await playwrightStatus()).state, 'ready', 'enabling MCP globally should reconnect the enabled Playwright server');
  } finally {
    await lifecycle.beginShutdown();
    await host.close();
  }
}

async function smokeMcpRemoval(root, zipPath) {
  const dataRoot = path.join(root, 'removal-data');
  const installed = await installMcpZipPackage(dataRoot, defaultConfig(), zipPath);
  const packageDir = installed.installation.dir;
  const serverPath = path.join(packageDir, 'server.js');
  const pidPath = path.join(dataRoot, 'server.pid');
  fs.writeFileSync(serverPath, [
    `require('node:fs').writeFileSync(${JSON.stringify(pidPath)}, String(process.pid));`,
    mockServerSource(),
    "process.stdin.on('end', () => setTimeout(() => process.exit(0), 150));",
    'setInterval(() => {}, 1000);'
  ].join('\n'));
  if (process.platform === 'win32') {
    const nodePath = spawnSync(nodeCommand(), ['-p', 'process.execPath'], { encoding: 'utf8', windowsHide: true });
    assertStrict.equal(nodePath.status, 0, 'must locate Node for the Windows executable-lock fixture');
    const executable = path.join(packageDir, 'node.exe');
    fs.copyFileSync(nodePath.stdout.trim(), executable);
    installed.config.agentic.mcp.servers[0].command = executable;
  }

  const runtimeState = { appliedConfig: installed.config };
  const host = createMcpProcessHost();
  const handlers = new Map();
  let releaseShutdown;
  const shutdownGate = new Promise<void>((resolve) => { releaseShutdown = resolve; });
  let stopError = '';
  let configurationCalls = 0;
  let removal = null;
  let lifecycle = null;
  try {
    await host.configure(installed.config.agentic);
    await host.warm();
    const serverPid = Number(fs.readFileSync(pidPath, 'utf8'));
    process.kill(serverPid, 0);
    lifecycle = registerIpc({
      runtimeState, providerKey: '', dataRoot, logFile: '', historyStore: {},
      ipcMainDelegate: { handle: (channel, handler) => handlers.set(channel, handler) },
      configureMcpHost: async (agenticConfig) => {
        configurationCalls += 1;
        assertStrict.ok(!agenticConfig.mcp.servers.some((server) => server.id === 'mock_mcp'), 'shutdown config must exclude the removed MCP');
        if (stopError) throw new Error(stopError);
        await shutdownGate;
        return host.configure(agenticConfig);
      }
    });
    const event = { senderFrame: { url: ipcTest.trustedRendererUrl() } };
    const remove = () => handlers.get('agentic:remove-mcp-server')(event, { serverId: 'mock_mcp' });
    let settled = false;
    removal = remove().then((out) => { settled = true; return out; });
    await new Promise((resolve) => setImmediate(resolve));
    assertStrict.equal(settled, false, 'MCP removal must wait for shutdown before responding');
    assertStrict.equal(fs.existsSync(serverPath), true, 'package files must remain intact while shutdown is pending');
    process.kill(serverPid, 0);
    releaseShutdown();
    const removed = await removal;
    assertStrict.equal(removed.ok, true, removed.error);
    assertStrict.equal(configurationCalls, 1, 'removal should await a single host configuration');
    assertStrict.equal(fs.existsSync(packageDir), false, 'package should be deleted after shutdown');
    assertStrict.throws(() => process.kill(serverPid, 0), 'MCP process must have exited when deletion succeeds');

    const failed = await installMcpZipPackage(dataRoot, defaultConfig(), zipPath);
    runtimeState.appliedConfig = failed.config;
    stopError = 'mcp_shutdown_test_failed';
    const failedRemoval = await remove();
    assertStrict.equal(failedRemoval.ok, false, 'shutdown failure must not be reported as successful removal');
    assertStrict.match(failedRemoval.error, /mcp_shutdown_test_failed/);
    assertStrict.equal(fs.existsSync(path.join(failed.installation.dir, 'server.js')), true, 'shutdown failure must leave package files intact');
    assertStrict.ok(!failedRemoval.configSnapshot.applied.agentic.mcp.servers.some((server) => server.id === 'mock_mcp'),
      'partial removal should return the saved config to the UI');

    runtimeState.appliedConfig = upsertMcpServerConfig(defaultConfig(), {
      id: 'mock_mcp', enabled: true, type: 'stdio', command: nodeCommand(), args: [], cwd: root
    });
    const externalRemoval = await remove();
    assertStrict.equal(externalRemoval.ok, false, 'unmanaged MCP removal must also report shutdown failure');
    assertStrict.equal(externalRemoval.packageDir, '', 'unmanaged folders must not become cleanup targets');
  } finally {
    releaseShutdown();
    await removal?.catch(() => {});
    await host.close();
    await lifecycle?.beginShutdown();
    const resolvedRoot = path.resolve(root);
    const resolvedData = path.resolve(dataRoot);
    assertStrict.ok(resolvedData.startsWith(resolvedRoot + path.sep), 'cleanup must stay inside the test root');
    await fs.promises.rm(resolvedData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-mcp-management-'));
  const dataRoot = path.join(root, 'data');
  fs.mkdirSync(dataRoot, { recursive: true });
  const zipPath = path.join(root, 'mock-mcp.zip');
  writeZip(zipPath, packageEntries('1.0.0'));

  const originalRename = fs.renameSync;
  let installed;
  try {
    fs.renameSync = () => { throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); };
    installed = await installMcpZipPackage(dataRoot, defaultConfig(), zipPath);
  } finally {
    fs.renameSync = originalRename;
  }
  assert(installed.ok === true, 'MCP ZIP install should succeed even when directory rename is denied');
  assert(!path.basename(installed.installation.dir).startsWith('.tmp-'), 'MCP should extract directly into its final package directory');
  assert(installed.server.id === 'mock_mcp', 'manifest server id should be used');
  assert(installed.config.agentic.mcp.enabled === true, 'install should enable MCP');
  assert(installed.config.agentic.mcp.servers.length === 1, 'install should add one server');
  assert(String(installed.server.args[0]).includes('server.js'), 'server args should resolve packageRoot template');
  assert(installed.server.discoveryTimeoutMs === 12000, 'manifest server discovery timeout should be preserved');
  const excludedFromChatRag = setMcpServerRagSearchEnabledConfig(installed.config, 'mock_mcp', false);
  assert(
    excludedFromChatRag.agentic.mcp.servers[0].ragSearchEnabled === false,
    'MCP server should support Chat RAG exclusion without disabling the server'
  );
  assert(
    excludedFromChatRag.agentic.mcp.servers[0].enabled === true,
    'Chat RAG exclusion must not disable Agentic MCP access'
  );
  assert(fs.existsSync(path.join(installed.installation.dir, 'mcp-installation.json')), 'install metadata should be written');
  const configWithExtension = defaultConfig();
  configWithExtension.agentic.mcp.customRuntimeOption = { preserve: true };
  const installedWithExtension = await installMcpZipPackage(dataRoot, configWithExtension, zipPath);
  assert(installedWithExtension.config.agentic.mcp.customRuntimeOption?.preserve === true, 'MCP config updates should preserve unknown runtime options');
  assert(installedWithExtension.installation.dir !== installed.installation.dir, 'same-ZIP reinstall must reserve a new final directory');

  const sharedConfig = upsertMcpServerConfig(installed.config, {
    id: 'mock_mcp_shared',
    enabled: true,
    type: 'stdio',
    command: nodeCommand(),
    args: [],
    cwd: path.join(installed.installation.dir, 'nested')
  });
  const firstRemoval = removeMcpServerConfig(dataRoot, sharedConfig, 'mock_mcp');
  assert(firstRemoval.packageDir === '', 'removing one server must not delete a package still referenced by another server');
  const finalRemoval = removeMcpServerConfig(dataRoot, firstRemoval.config, 'mock_mcp_shared');
  assert(finalRemoval.packageDir === installed.installation.dir, 'last managed package reference should resolve to the package root');

  const saved = saveRuntimeConfig(dataRoot, excludedFromChatRag);
  assert(saved.agentic.mcp.servers[0].discoveryTimeoutMs === 12000, 'saved config should preserve server discovery timeout');
  assert(saved.agentic.mcp.servers[0].ragSearchEnabled === false, 'saved config should preserve MCP Chat RAG exclusion');
  const rawConfig = fs.readFileSync(path.join(dataRoot, 'app-config.json'));
  assert(rawConfig[0] !== 0xEF, 'saved app-config.json should not start with UTF-8 BOM');

  if (process.platform === 'win32') {
    const nodePath = spawnSync(nodeCommand(), ['-p', 'process.execPath'], { encoding: 'utf8', windowsHide: true });
    assertStrict.equal(nodePath.status, 0, 'must locate Node for the live reinstall fixture');
    const executable = path.join(installed.installation.dir, 'node.exe');
    fs.copyFileSync(nodePath.stdout.trim(), executable);
    saved.agentic.mcp.servers[0].command = executable;
  }
  const preservedState = path.join(installed.installation.dir, 'server-state.txt');
  fs.writeFileSync(preservedState, 'keep-running-server-state');
  const manager = createMcpManager({ agenticConfig: saved.agentic });
  try {
    const discovery = await manager.discoverServer('mock_mcp', { force: true, probeAll: true });
    assert(discovery.available === true, `installed mock MCP should discover: ${discovery.error || ''}`);
    assert(discovery.tools.some((tool) => tool.name === 'ping'), 'installed mock MCP should expose ping tool');
    const reinstalled = await installMcpZipPackage(dataRoot, saved, zipPath);
    assertStrict.notEqual(reinstalled.installation.dir, installed.installation.dir, 'live MCP reinstall must avoid the active executable and cwd');
    assertStrict.equal(fs.readFileSync(preservedState, 'utf8'), 'keep-running-server-state', 'reinstall must preserve the active package and its state');
    assertStrict.equal(saved.agentic.mcp.servers[0].cwd, installed.installation.dir, 'install must not mutate the applied config in place');
    const ping = await manager.callTool('mock_mcp', 'ping', { text: 'still-running' });
    assertStrict.equal(ping.ok, true, 'old MCP must remain available until config is switched');
    assertStrict.equal(ping.content[0].text, 'pong:still-running', 'old MCP must still serve requests after reinstall');
  } finally {
    await manager.close();
  }

  const updateZipPath = path.join(root, 'mock-mcp-update.zip');
  writeZip(updateZipPath, packageEntries('2.0.0'));
  const updated = await installMcpZipPackage(dataRoot, installed.config, updateZipPath);
  assert(updated.config.agentic.mcp.servers.length === 1, 'duplicate server id should update instead of duplicating');
  assert(updated.installation.version === '2.0.0', 'updated package version should be recorded');
  assert(updated.server.cwd !== installed.server.cwd, 'updated package should get a new managed package dir');

  const packagesRoot = path.join(dataRoot, 'mcp', 'packages');
  const packageNamesBeforeFailure = fs.readdirSync(packagesRoot).sort();
  const brokenZipPath = path.join(root, 'broken-extraction.zip');
  writeZip(brokenZipPath, [
    ...packageEntries('3.0.0'),
    { name: 'mock-mcp/broken.txt', data: 'bad', uncompressedSize: 4 }
  ]);
  await assertStrict.rejects(() => installMcpZipPackage(dataRoot, updated.config, brokenZipPath), /mcp_zip_size_mismatch/);
  assertStrict.deepEqual(fs.readdirSync(packagesRoot).sort(), packageNamesBeforeFailure, 'failed extraction must remove only the new incomplete final directory');
  assertStrict.equal(fs.readFileSync(preservedState, 'utf8'), 'keep-running-server-state', 'failed install must preserve older package state');
  const incompleteDir = path.join(packagesRoot, 'interrupted-install');
  fs.mkdirSync(incompleteDir);
  assertStrict.ok(!listMcpInstallations(dataRoot, updated.config).packages.some((entry) => entry.dir === incompleteDir), 'an interrupted install without completion metadata must not be listed as installed');
  fs.rmdirSync(incompleteDir);

  const corruptZipPath = path.join(root, 'corrupt-crc.zip');
  writeZip(corruptZipPath, [
    ...packageEntries('3.0.1'),
    { name: 'mock-mcp/corrupt.txt', data: 'bad checksum', corruptCrc: true }
  ]);
  await assertStrict.rejects(() => installMcpZipPackage(dataRoot, updated.config, corruptZipPath), /mcp_zip_crc_mismatch/);
  assertStrict.deepEqual(fs.readdirSync(packagesRoot).sort(), packageNamesBeforeFailure, 'CRC failure must clean up the incomplete installation');

  const metadataZipPath = path.join(root, 'metadata-in-archive.zip');
  writeZip(metadataZipPath, [
    ...packageEntries('3.1.0'),
    { name: 'mock-mcp/mcp-installation.json', data: JSON.stringify({ packageId: 'unverified_archive_metadata' }) },
    { name: 'mock-mcp/broken.txt', data: 'bad', uncompressedSize: 4 }
  ]);
  const originalRm = fs.rmSync;
  try {
    fs.rmSync = () => { throw Object.assign(new Error('cleanup locked'), { code: 'EPERM' }); };
    await assertStrict.rejects(() => installMcpZipPackage(dataRoot, updated.config, metadataZipPath), /mcp_zip_size_mismatch/);
  } finally {
    fs.rmSync = originalRm;
  }
  const incompletePackages = fs.readdirSync(packagesRoot).filter((name) => !packageNamesBeforeFailure.includes(name));
  assertStrict.equal(incompletePackages.length, 1, 'denied cleanup fixture should leave one incomplete directory');
  const unfinishedRoot = path.resolve(packagesRoot, incompletePackages[0]);
  assertStrict.equal(path.dirname(unfinishedRoot), path.resolve(packagesRoot), 'fixture cleanup must stay within its package root');
  assertStrict.equal(fs.existsSync(path.join(unfinishedRoot, 'mcp-installation.json')), false, 'archive metadata must not publish a completion marker');
  assertStrict.ok(!listMcpInstallations(dataRoot, updated.config).packages.some((entry) => entry.dir === unfinishedRoot), 'failed cleanup must not make a partial install visible as completed');
  fs.rmSync(unfinishedRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

  if (process.platform === 'win32') {
    const uppercaseZip = path.join(root, 'uppercase-manifest.zip');
    writeZip(uppercaseZip, packageEntries('4.0.0').map((entry) => ({ ...entry, name: entry.name.replace('mcp-package.json', 'MCP-PACKAGE.JSON') })));
    assertStrict.equal((await installMcpZipPackage(dataRoot, defaultConfig(), uppercaseZip)).server.id, 'mock_mcp', 'ZIP preflight must preserve case-insensitive Windows manifest lookup');
  }

  const shortManifestZipPath = path.join(root, 'short-manifest.zip');
  writeZip(shortManifestZipPath, [{
    name: 'short-manifest/mcp-package.json',
    data: JSON.stringify({
      'chrome-devtools': {
        command: 'npx',
        args: ['-y', 'chrome-devtools-mcp@latest']
      }
    }, null, 2)
  }]);
  const shortManifest = await installMcpZipPackage(dataRoot, defaultConfig(), shortManifestZipPath);
  assert(shortManifest.server.id === 'chrome-devtools', 'short manifest key should become server id');
  assert(shortManifest.server.command === 'npx', 'short manifest should preserve command');
  assert(shortManifest.server.args.join(' ') === '-y chrome-devtools-mcp@latest', 'short manifest should preserve args');
  assert(shortManifest.server.cwd === shortManifest.installation.dir, 'short manifest should default cwd to package root');
  assert(shortManifest.installation.packageId === 'chrome-devtools', 'short manifest key should become package id');

  const manifestOnly = installMcpManifestPackage(dataRoot, defaultConfig(), {
    manifest_only: {
      command: nodeCommand(),
      args: ['-e', mockServerSource()],
      envFromHost: ['PATH'],
      autoApproveReadOnly: true
    }
  });
  assert(manifestOnly.server.id === 'manifest_only', 'manifest-only install should use object key as server id');
  assert(fs.existsSync(path.join(manifestOnly.installation.dir, 'mcp-package.json')), 'manifest-only install should persist mcp-package.json');
  const manifestState = path.join(manifestOnly.installation.dir, 'state.txt');
  fs.writeFileSync(manifestState, 'preserve-manifest-state');
  const manifestAgain = installMcpManifestPackage(dataRoot, manifestOnly.config, fs.readFileSync(path.join(manifestOnly.installation.dir, 'mcp-package.json'), 'utf8'));
  assertStrict.notEqual(manifestAgain.installation.dir, manifestOnly.installation.dir, 'manifest reinstall must also reserve a separate final directory');
  assertStrict.equal(fs.readFileSync(manifestState, 'utf8'), 'preserve-manifest-state', 'manifest reinstall must preserve the previous package');
  const manifestManager = createMcpManager({ agenticConfig: manifestOnly.config.agentic });
  try {
    const discovery = await manifestManager.discoverServer('manifest_only', { force: true, probeAll: true });
    assert(discovery.available === true, `manifest-only MCP should discover: ${discovery.error || ''}`);
    assert(discovery.tools.some((tool) => tool.name === 'ping'), 'manifest-only MCP should expose ping tool');
    const status = await manifestManager.status();
    assert(status.servers[0].serverVersion?.version === '1.0.0', 'MCP status should retain the initialized server version');
  } finally {
    await manifestManager.close();
  }
  const manifestTest = await testMcpServer({ agenticConfig: manifestOnly.config.agentic, serverId: 'manifest_only' });
  assert(manifestTest.serverVersion?.version === '1.0.0', 'standalone MCP test should return the initialized server version');
  const missingTest = await testMcpServer({ agenticConfig: manifestOnly.config.agentic, serverId: 'missing' });
  assert(missingTest.ok === false && missingTest.serverVersion === null, 'missing servers should have no reported version');

  const pythonTemplate = installMcpManifestPackage(dataRoot, defaultConfig(), {
    id: 'python_template',
    title: 'Python Template',
    version: '1.0.0',
    server: {
      id: 'python_template',
      command: '{python}',
      args: ['-m', 'private_mcp.airgap_docs.server'],
      cwd: '{packageRoot}',
      env: {
        PYTHONPATH: '{packageRoot}',
        PRIVATE_AIRGAP_DOCS_DB: '{packageRoot}/private_mcp/airgap_docs/seed/docs.sqlite'
      }
    }
  });
  assert(!String(pythonTemplate.server.command || '').includes('{python}'), 'manifest install should resolve python template');
  assert(pythonTemplate.server.env.PYTHONPATH === pythonTemplate.installation.dir, 'manifest env should resolve packageRoot template');
  assert(String(pythonTemplate.server.env.PRIVATE_AIRGAP_DOCS_DB || '').includes('docs.sqlite'), 'manifest env should preserve resolved docs DB path');

  const privateAirgapRoot = path.join(root, 'private-airgap-fixture');
  fs.mkdirSync(path.join(privateAirgapRoot, 'private_mcp', 'airgap_docs', 'seed'), { recursive: true });
  fs.writeFileSync(path.join(privateAirgapRoot, 'private_mcp', 'airgap_docs', 'server.py'), 'def main(): pass\n');
  fs.writeFileSync(path.join(privateAirgapRoot, 'private_mcp', 'airgap_docs', 'seed', 'docs.sqlite'), 'fake');
  const privateAirgap = __test.detectMcpPackage(privateAirgapRoot);
  assert(privateAirgap.packageId === 'private_airgap_docs', 'private airgap docs package should be detected without manifest');
  assert(privateAirgap.server.args.join(' ') === '-m private_mcp.airgap_docs.server', 'private airgap docs package should launch module entrypoint');
  assert(privateAirgap.server.env.PRIVATE_AIRGAP_DOCS_DB.endsWith(path.join('private_mcp', 'airgap_docs', 'seed', 'docs.sqlite')), 'private airgap docs package should point at docs.sqlite');
  const privateAirgapZip = path.join(root, 'private-airgap-legacy.zip');
  writeZip(privateAirgapZip, [
    { name: 'legacy/private_mcp/airgap_docs/server.py', data: 'def main(): pass\n' },
    { name: 'legacy/private_mcp/airgap_docs/seed/docs.sqlite', data: 'fake' }
  ]);
  const legacyInstalled = await installMcpZipPackage(dataRoot, defaultConfig(), privateAirgapZip);
  assertStrict.equal(legacyInstalled.server.id, 'private_airgap_docs', 'manifestless private airgap ZIP must still install');
  assertStrict.ok(path.basename(legacyInstalled.installation.dir).startsWith('private_airgap_docs-0.5.22-'), 'legacy ZIP identity must be determined before extraction');

  const badZipPath = path.join(root, 'bad.zip');
  writeZip(badZipPath, [{ name: '../evil.txt', data: 'nope' }]);
  let unsafeRejected = false;
  try {
    await installMcpZipPackage(dataRoot, defaultConfig(), badZipPath);
  } catch (err) {
    unsafeRejected = String(err?.message || err).includes('mcp_zip_entry_unsafe');
  }
  assert(unsafeRejected, 'unsafe ZIP paths should be rejected');

  const compressibleRoot = path.join(root, 'compressible');
  fs.mkdirSync(compressibleRoot);
  fs.writeFileSync(path.join(compressibleRoot, 'mcp-package.json'), JSON.stringify({
    id: 'compressible', server: { command: '{node}', args: [] }
  }));
  const compressibleData = Buffer.alloc(65535);
  fs.writeFileSync(path.join(compressibleRoot, 'huffman-null-max.in'), compressibleData);
  const compressibleZip = path.join(root, 'compressible.zip');
  writeZipFromDirectory(compressibleRoot, compressibleZip, 'compressible');
  const compressibleEntry = readZipEntries(fs.readFileSync(compressibleZip))
    .find((entry) => entry.name.endsWith('/huffman-null-max.in'));
  assert(compressibleEntry.uncompressedSize / compressibleEntry.compressedSize > 200, 'fixture must exceed the former compression ratio limit');
  const compressibleInstalled = await installMcpZipPackage(dataRoot, defaultConfig(), compressibleZip);
  assertStrict.deepEqual(
    fs.readFileSync(path.join(compressibleInstalled.installation.dir, 'huffman-null-max.in')),
    compressibleData,
    'highly compressible files must install without changing their contents'
  );

  const bombZipPath = path.join(root, 'bomb.zip');
  writeZip(bombZipPath, [{
    name: 'bomb/mcp-package.json',
    data: '{}',
    uncompressedSize: 512 * 1024 * 1024
  }]);
  let bombRejected = false;
  try {
    await installMcpZipPackage(dataRoot, defaultConfig(), bombZipPath);
  } catch (err) {
    bombRejected = /size mismatch|mcp_zip_size_mismatch/.test(String(err?.message || err));
  }
  assert(bombRejected, 'ZIP entries with false uncompressed sizes should still be rejected');

  const largeEntryZipPath = path.join(root, 'large-entry-count.zip');
  const expectedLargeEntryCount = 37068;
  writeZip(largeEntryZipPath, Array.from({ length: expectedLargeEntryCount }, (_value, index) => ({
    name: `large-entry-count/file-${index}.txt`,
    data: ''
  })));
  const largeArchive = await __test.parseZipEntries(largeEntryZipPath);
  largeArchive.close();
  assert(
    largeArchive.entries.length === expectedLargeEntryCount,
    'MCP ZIP parser should accept the validated private airgap package entry count'
  );

  const playwrightZipPath = path.join(root, 'playwright-fake.zip');
  writeZip(playwrightZipPath, [
    { name: 'playwright-pack/node_modules/@playwright/mcp/cli.js', data: 'console.log("fake");\n' },
    { name: 'playwright-pack/node_modules/@playwright/mcp/package.json', data: JSON.stringify({ version: '0.0.76' }) },
    { name: 'playwright-pack/node_modules/playwright-core/.local-browsers/chromium-1226/READY', data: 'ok' }
  ]);
  const playwright = await installMcpZipPackage(dataRoot, defaultConfig(), playwrightZipPath);
  assert(playwright.server.id === 'playwright', 'Playwright fallback should use playwright server id');
  assert(/node(?:\.exe)?$/i.test(path.basename(playwright.server.command)), 'Playwright fallback should use node executable');
  assert(playwright.server.args.some((arg) => String(arg).endsWith('cli.js')), 'Playwright fallback should point at cli.js');
  assert(playwright.server.env.PLAYWRIGHT_BROWSERS_PATH === '0', 'Playwright fallback should set PLAYWRIGHT_BROWSERS_PATH=0');
  assert(playwright.server.env.PLAYWRIGHT_SKIP_BROWSER_GC === '1', 'Playwright fallback should set PLAYWRIGHT_SKIP_BROWSER_GC=1');

  assert(typeof ipcTest.getManagedMcpStatus === 'function', 'Admin MCP status helper should use a managed client');
  assert(typeof ipcTest.testManagedMcpServer === 'function', 'Admin MCP test helper should use a managed client');
  assert(typeof ipcTest.reloadManagedMcp === 'function', 'Admin MCP reload helper should configure the process host');
  assert(typeof ipcTest.configureMcpAfterSave === 'function', 'saved MCP config should be forwarded to the process host');
  const adminScopes = [];
  const configured = [];
  const createMcpClient = (options: any = {}) => {
    const scope = { purpose: String(options.purpose || ''), closed: false };
    adminScopes.push(scope);
    return {
      async status() {
        return { ok: true, enabled: true, servers: [{ id: 'mock_mcp', warm: true }] };
      },
      async discoverServer(serverId) {
        return {
          available: true,
          server: { id: serverId, title: 'Mock MCP' },
          serverVersion: { name: 'mcp-management-smoke', version: '1.2.3' },
          tools: [{ name: 'ping' }],
          resources: [],
          resourceTemplates: [],
          prompts: [],
          error: '',
          stderr: ''
        };
      },
      async discoverAll() {
        return [];
      },
      async close() {
        scope.closed = true;
      }
    };
  };
  const adminStatus = await ipcTest.getManagedMcpStatus(createMcpClient);
  assert(adminStatus.servers[0].warm === true, 'Admin status should return process-backed warm state');
  const adminTest = await ipcTest.testManagedMcpServer(createMcpClient, 'mock_mcp');
  assert(adminTest.ok === true && adminTest.tools === 1, 'Admin test should normalize one server discovery');
  assert(adminTest.serverVersion?.version === '1.2.3', 'Admin test IPC should preserve the discovered server version');
  const reloaded = await ipcTest.reloadManagedMcp({
    createMcpClient,
    configureMcpHost: async (agenticConfig, options) => configured.push({ agenticConfig, options }),
    agenticConfig: saved.agentic,
    serverId: 'mock_mcp'
  });
  assert(reloaded.ok === true, 'Admin reload should return managed status');
  assert(configured.length === 1 && configured[0].options.forceServerIds[0] === 'mock_mcp', 'Admin reload should force only the selected server');
  assert(adminScopes.length === 3 && adminScopes.every((scope) => scope.closed), 'every Admin MCP operation should release its managed scope');
  const savedConfigs = [];
  await ipcTest.configureMcpAfterSave(saved, async (agenticConfig) => savedConfigs.push(agenticConfig));
  assert(savedConfigs.length === 1 && savedConfigs[0] === saved.agentic, 'config forwarding should send the applied agentic snapshot');

  const installState = { appliedConfig: defaultConfig() };
  const installHandlers = new Map();
  const installLifecycle = registerIpc({
    runtimeState: installState, providerKey: '', dataRoot: path.join(root, 'ipc-install'), logFile: '', historyStore: {},
    ipcMainDelegate: { handle: (channel, handler) => installHandlers.set(channel, handler) },
    createMcpClient,
    configureMcpHost: async () => {}
  });
  const originalStat = fs.promises.stat;
  let releaseStat;
  let markStarted;
  const statGate = new Promise<void>((resolve) => { releaseStat = resolve; });
  const statStarted = new Promise<void>((resolve) => { markStarted = resolve; });
  let pendingInstall;
  try {
    fs.promises.stat = async (file, ...args) => {
      if (String(file) === zipPath) {
        markStarted();
        await statGate;
      }
      return originalStat(file, ...args);
    };
    const event = { senderFrame: { url: ipcTest.trustedRendererUrl() } };
    pendingInstall = installHandlers.get('agentic:install-mcp-zip')(event, { zipPath });
    await statStarted;
    installState.appliedConfig = upsertMcpServerConfig(defaultConfig(), {
      id: 'concurrent_server', enabled: false, type: 'stdio', command: nodeCommand(), args: []
    });
    releaseStat();
    const result = await pendingInstall;
    assertStrict.equal(result.ok, true, result.error);
    assertStrict.equal(result.test.ok, true, 'IPC must run discovery after extraction');
    assertStrict.deepEqual(result.configSnapshot.applied.agentic.mcp.servers.map((server) => server.id).sort(),
      ['concurrent_server', 'mock_mcp', 'playwright'], 'async installation must preserve concurrent settings changes');
  } finally {
    releaseStat();
    fs.promises.stat = originalStat;
    await pendingInstall?.catch(() => {});
    await installLifecycle.beginShutdown();
  }

  await smokeBundledMcpEnablement(root);
  await smokeMcpRemoval(root, zipPath);

  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
