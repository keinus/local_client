const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { loadRuntimeConfig, saveRuntimeConfig } = require('../src/config');
const { ensureDataLayout } = require('../src/paths');
const { codexThreadConfig } = require('../src/agentic/codexConfig');
const { createMcpManager, normalizeServerList } = require('../src/agentic/mcpManager');
const { removeMcpServerConfig } = require('../src/agentic/mcpInstallStore');

async function verifyChrome(manager) {
  const page = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>Playwright bundle smoke</title><h1>Local Chrome fixture</h1>');
  });
  page.listen(0, '127.0.0.1');
  try {
    await once(page, 'listening');
    const result = await manager.callTool('playwright', 'browser_navigate', {
      url: `http://127.0.0.1:${page.address().port}/`
    }, { signal: AbortSignal.timeout(30000) });
    const output = result.content?.map((entry) => entry.text).join('\n') || result.error || '';
    assert.equal(result.ok, true, output);
    assert.match(output, /Playwright bundle smoke/);
    const snapshot = await manager.callTool('playwright', 'browser_snapshot', {}, { signal: AbortSignal.timeout(30000) });
    const snapshotText = snapshot.content?.map((entry) => entry.text).join('\n') || snapshot.error || '';
    assert.equal(snapshot.ok, true, snapshotText);
    assert.match(snapshotText, /Local Chrome fixture/);
    await manager.callTool('playwright', 'browser_close', {});
  } finally {
    page.close();
    page.closeAllConnections();
  }
}

function verifyPortablePaths(root) {
  const previous = process.env.PORTABLE_EXECUTABLE_DIR;
  try {
    process.env.PORTABLE_EXECUTABLE_DIR = root;
    const data = path.join(root, 'data');
    const config = loadRuntimeConfig(data);
    const pkg = path.join(data, 'mcp', 'packages', 'demo');
    config.agentic.mcp.enabled = true;
    config.agentic.mcp.servers.push(
      { id: 'demo', enabled: true, command: path.join(pkg, 'tool.exe'), cwd: pkg,
        args: [path.join(pkg, 'main.js'), '--flag'], env: { DB: path.join(pkg, 'db') } },
      { id: 'custom', enabled: true, command: './bin/tool', cwd: 'work', args: ['local.js'] },
      { id: 'node', enabled: true, command: 'node', args: ['server.js'] }
    );
    const saved = saveRuntimeConfig(data, config);
    const demo = saved.agentic.mcp.servers.find(row => row.id === 'demo');
    assert.equal(demo.cwd, './data/mcp/packages/demo');
    const moved = path.join(root, 'new location');
    process.env.PORTABLE_EXECUTABLE_DIR = moved;
    const native = codexThreadConfig({ agenticConfig: saved.agentic }).mcp_servers;
    const target = path.join(moved, 'data', 'mcp', 'packages', 'demo');
    for (const servers of [native, Object.fromEntries(normalizeServerList(saved.agentic).map(s => [s.id, s]))]) {
      assert.equal(servers.demo.command, path.join(target, 'tool.exe'));
      assert.equal(servers.demo.cwd, target);
      assert.deepEqual(servers.demo.args, [path.join(target, 'main.js'), '--flag']);
      assert.equal(servers.demo.env.DB, path.join(target, 'db'));
      assert.equal(servers.custom.command, path.join(moved, 'bin', 'tool'));
      assert.equal(servers.custom.cwd, path.join(moved, 'work'));
      assert.deepEqual(servers.custom.args, ['local.js']);
      assert.equal(servers.node.command, 'node');
      assert.equal(servers.node.cwd, moved);
    }
  } finally {
    if (previous === undefined) delete process.env.PORTABLE_EXECUTABLE_DIR;
    else process.env.PORTABLE_EXECUTABLE_DIR = previous;
  }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'privatearchive-playwright-mcp-'));
  let manager;
  try {
    verifyPortablePaths(root);
    const freshRoot = path.join(root, 'fresh');
    const config = loadRuntimeConfig(freshRoot);
    assert.deepEqual(fs.readdirSync(freshRoot), ['app-config.json']);
    const { mcp } = config.agentic;
    const server = mcp.servers.find((row) => row.id === 'playwright');
    assert.ok(server, 'a fresh install should register Playwright MCP');
    assert.equal(mcp.enabled, false);
    assert.equal(server.enabled, false);
    assert.equal(server.ragSearchEnabled, false);
    assert.equal(server.command, process.execPath);
    assert.equal(path.relative(path.resolve(__dirname, '..', '..'), server.args[0]),
      path.join('node_modules', '@playwright', 'mcp', 'cli.js'));
    assert.deepEqual(server.args.slice(1), ['--browser', 'chrome', '--headless', '--isolated']);

    const legacyRoot = path.join(root, 'legacy');
    fs.mkdirSync(legacyRoot);
    const legacyPath = path.join(legacyRoot, 'app-config.json');
    const legacyServers = Array.from({ length: 50 }, (_, index) => ({ id: `custom_${index}`, command: 'node' }));
    fs.writeFileSync(legacyPath, JSON.stringify({ agentic: { mcp: { enabled: true, servers: legacyServers } } }));
    const upgraded = loadRuntimeConfig(legacyRoot);
    const upgradedMcp = saveRuntimeConfig(legacyRoot, upgraded).agentic.mcp;
    assert.equal(upgradedMcp.enabled, true);
    assert.deepEqual(upgradedMcp.servers.map((row) => row.id), [...legacyServers.map((row) => row.id), 'playwright']);
    assert.equal(upgradedMcp.servers.at(-1).enabled, false);

    const existingPlaywright = { id: 'playwright', enabled: true, command: 'node', args: ['installed-cli.js'] };
    fs.writeFileSync(legacyPath, JSON.stringify({ agentic: { mcp: { servers: [existingPlaywright] } } }));
    const existing = loadRuntimeConfig(legacyRoot).agentic.mcp.servers;
    assert.equal(existing.length, 1);
    assert.equal(existing[0].enabled, true);
    assert.equal(existing[0].command, 'node');
    assert.deepEqual(existing[0].args, ['installed-cli.js']);

    mcp.enabled = true;
    server.enabled = true;
    saveRuntimeConfig(freshRoot, config);
    const movedRoot = path.join(root, 'moved');
    ensureDataLayout(movedRoot);
    fs.copyFileSync(path.join(freshRoot, 'app-config.json'), path.join(movedRoot, 'app-config.json'));
    const moved = loadRuntimeConfig(movedRoot);
    const movedServer = moved.agentic.mcp.servers.find((row) => row.id === 'playwright');
    assert.equal(movedServer.cwd, path.join(movedRoot, 'mcp', 'playwright'));
    const nativeServer = codexThreadConfig({ agenticConfig: moved.agentic }).mcp_servers.playwright;
    assert.equal(nativeServer.command, process.execPath);
    assert.deepEqual(nativeServer.args, server.args);
    assert.equal(nativeServer.cwd, movedServer.cwd);

    manager = createMcpManager({ agenticConfig: moved.agentic });
    const discovery = await manager.discoverServer('playwright', { probeAll: true });
    assert.equal(discovery.available, true, `${discovery.error}\n${discovery.stderr}`);
    assert.ok(discovery.tools.some((tool) => tool.name === 'browser_navigate'));
    if (process.argv.includes('--chrome')) await verifyChrome(manager);

    const removed = removeMcpServerConfig(movedRoot, moved, 'playwright');
    assert.equal(removed.packageDir, '');
    assert.equal(saveRuntimeConfig(movedRoot, removed.config).agentic.mcp.servers.length, 0);
  } finally {
    await manager?.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  console.log(`PASS: bundled Playwright MCP configuration and stdio${process.argv.includes('--chrome') ? ' with Chrome' : ''}`);
}

void main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.stack || err}`);
  process.exitCode = 1;
});
