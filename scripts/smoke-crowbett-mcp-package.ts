const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: delay } = require('node:timers/promises');
const { readZipEntries } = require('./zip-archive');
const { defaultConfig } = require('../src/config');
const { installMcpZipPackage } = require('../src/agentic/mcpInstallStore');
const { createMcpConnectionRegistry } = require('../src/agentic/mcpConnectionRegistry');
const { createMcpManager } = require('../src/agentic/mcpManager');
const { CROWBETT_MCP_ID, prepareCrowbettMcp } = require('../src/agentic/crowbettMcp');

function fixture(root, name, symbol) {
  // Both workspaces have the same leaf name, but contain distinct source.
  const workspaceRoot = path.join(root, name, 'project');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'target.ts'), 'export function ' + symbol + '() { return 1; }\n');
  fs.writeFileSync(path.join(workspaceRoot, 'stable.ts'), 'export function stableSymbol() { return 2; }\n');
  return { root: workspaceRoot, symbol, id: name };
}

function workspaceOptions(options, project) {
  return { ...options, workspaceContext: { kind: 'local', workspaceId: project.id, workspaceRoot: project.root } };
}

function cacheRoots(dataRoot) {
  const root = path.join(dataRoot, 'mcp-workspaces', CROWBETT_MCP_ID);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).map(name => path.join(root, name));
}

function openScope(agenticConfig, server) {
  return createMcpManager({ agenticConfig: { ...agenticConfig, mcp: { ...agenticConfig.mcp, servers: [server] } } });
}

async function find(manager, symbol) {
  const result = await manager.callTool(CROWBETT_MCP_ID, 'codegraph_find', { query: symbol });
  assert(result.ok === true && result.isError !== true, result.error || JSON.stringify(result.content));
  const data = result.structuredContent || JSON.parse(result.content.find(item => item.type === 'text').text);
  return (data.data || data).hits.some(item => item.name === symbol);
}

function stableRecord(cacheRoot) {
  const db = new DatabaseSync(path.join(cacheRoot, 'codegraph', 'graph.db'), { readOnly: true });
  try {
    return db.prepare('SELECT id, hash FROM files WHERE path = ?').get('stable.ts');
  } finally {
    db.close();
  }
}

async function verifyMcp(options, a, b, unboundServer) {
  const registry = createMcpConnectionRegistry();
  try {
    await registry.configure(options.agenticConfig);
    await registry.warm();
    assert(!fs.existsSync(path.join(unboundServer.env.KIT_DATA_DIR, 'codegraph', 'graph.db')),
      'application MCP warmup must leave workspace graph dormant');
  } finally {
    await registry.close();
  }
  const probe = openScope(options.agenticConfig, unboundServer);
  try {
    const discovery = await probe.discoverServer(CROWBETT_MCP_ID, { force: true });
    assert(discovery.available && discovery.tools.some(tool => tool.name === 'codegraph_find'),
      'manual package discovery must work before a workspace is selected');
    assert(!await find(probe, a.symbol), 'the package probe must stay outside user workspaces');
  } finally {
    await probe.close();
  }

  assert.equal(await prepareCrowbettMcp(options), null);
  const aOptions = workspaceOptions(options, a);
  assert.equal(await prepareCrowbettMcp({ ...aOptions, noLocalTools: true }), null);
  assert.equal(await prepareCrowbettMcp({ ...aOptions, workspaceContext: { ...aOptions.workspaceContext, kind: 'ssh' } }), null);
  assert.equal(await prepareCrowbettMcp({
    ...aOptions, workspaceContext: { ...aOptions.workspaceContext, policy: { readRoots: ['src'] } }
  }), null);
  assert.equal(await prepareCrowbettMcp({
    ...aOptions, workspaceContext: { ...aOptions.workspaceContext, policy: { denyPatterns: ['target.ts'] } }
  }), null);
  assert.deepEqual(cacheRoots(options.dataRoot), [], 'unavailable workspaces must not create an index');

  const [aServer, sharedA] = await Promise.all([prepareCrowbettMcp(aOptions), prepareCrowbettMcp(aOptions)]);
  assert.deepEqual(sharedA, aServer);
  assert.deepEqual(aServer.args, ['mcp']);
  assert.equal(aServer.env.RAYON_NUM_THREADS, '2');
  const aCache = aServer.env.KIT_DATA_DIR;
  const config = fs.readFileSync(path.join(aCache, 'codegraph.toml'), 'utf8');
  assert.equal(config, 'roots = [' + JSON.stringify(fs.realpathSync.native(a.root).replaceAll('\\', '/')) + ']\nthreads = 2\n');
  assert.deepEqual(cacheRoots(options.dataRoot), [aCache]);
  const stable = stableRecord(aCache);
  assert(stable?.hash, 'index must contain the unchanged file');
  const ready = fs.statSync(path.join(aCache, 'indexed-executable')).mtimeMs;

  let manager = openScope(options.agenticConfig, aServer);
  try {
    assert(await find(manager, a.symbol), 'A must find its own symbol');
    assert(!await find(manager, b.symbol), 'A must not see B');
  } finally {
    await manager.close();
  }
  const bServer = await prepareCrowbettMcp(workspaceOptions(options, b));
  assert.notEqual(bServer.env.KIT_DATA_DIR, aCache);
  assert.equal(cacheRoots(options.dataRoot).length, 2);
  manager = openScope(options.agenticConfig, bServer);
  try {
    assert(await find(manager, b.symbol), 'B must find its own symbol after switching');
    assert(!await find(manager, a.symbol), 'B must not see A');
  } finally {
    await manager.close();
  }

  const returnedA = await prepareCrowbettMcp(aOptions);
  assert.equal(returnedA.env.KIT_DATA_DIR, aCache);
  assert.equal(fs.statSync(path.join(aCache, 'indexed-executable')).mtimeMs, ready,
    'returning to a workspace must reuse its initial index');
  manager = openScope(options.agenticConfig, returnedA);
  try {
    assert(await find(manager, a.symbol));
    fs.writeFileSync(path.join(a.root, 'target.ts'), 'export function alphaAfterEdit() { return 123; }\n');
    const deadline = Date.now() + 10000;
    let found = false;
    while (Date.now() < deadline && !(found = await find(manager, 'alphaAfterEdit'))) await delay(150);
    assert(found, 'the live MCP connection must discover the edited symbol');
    assert(!await find(manager, a.symbol), 'the live graph must remove the old symbol');
    assert.deepEqual(stableRecord(aCache), stable, 'an unchanged file must keep its indexed row');
    assert.equal(fs.statSync(path.join(aCache, 'indexed-executable')).mtimeMs, ready,
      'an edit must refresh through MCP using the existing index');
  } finally {
    await manager.close();
  }
}

async function verifyAgentic(options, a, b) {
  const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
  const { startCodexResponseServer, replyCodexText, replyCodexCall } = require('./fixtures/codex-responses');
  let request;
  const upstream = await startCodexResponseServer(({ body, res }) => {
    const tools = body.tools || [];
    const namespace = tools.findIndex(tool => tool.type === 'namespace');
    if (namespace !== -1) {
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        error: { message: 'Tool type namespace not supported', type: 'invalid_request_error', param: 'tools[' + namespace + '].type' }
      }));
      return;
    }
    const result = body.input.find(item => item.type === 'function_call_output' && item.call_id === request.id);
    if (result) {
      request.output = JSON.stringify(result.output);
      replyCodexText(res);
      return;
    }
    const tool = tools.find(item => item.type === 'function' && item.name.includes('crowbett') && item.name.endsWith('codegraph_find'));
    if (tool && !request.called) {
      request.called = true;
      replyCodexCall(res, tool.name, { query: request.symbol }, request.id);
    } else replyCodexText(res);
  });

  const junction = path.join(a.root, 'linked-workspace');
  try {
    fs.symlinkSync(b.root, junction, 'junction');
    const service = createCodexRunService();
    let turn = 0;
    async function query(project, symbol) {
      request = { id: 'crowbett-' + (++turn), symbol, called: false, output: '' };
      const result = await service.execute({ ...workspaceOptions(options, project),
        threadId: project.id, runId: request.id, runtime: { model: 'oss-test', baseUrl: upstream.baseUrl, contextWindowTokens: 65536 },
        messages: [{ role: 'user', content: 'Look for a graph symbol.' }], signal: AbortSignal.timeout(45000) });
      assert(result.ok && request.called && request.output, 'Agentic must expose and invoke the scoped MCP tool');
      return request.output.includes('"name":"' + symbol + '"') || request.output.includes('\\"name\\":\\"' + symbol + '\\"');
    }
    assert(await query(a, a.symbol));
    assert.equal(cacheRoots(options.dataRoot).length, 1);
    assert(!await query(a, b.symbol), 'the graph must not traverse a junction into another workspace');
    assert(await query(b, b.symbol));
    assert(!await query(b, a.symbol), 'switching to B must not expose A');
    assert.equal(cacheRoots(options.dataRoot).length, 2);
    assert(await query(a, a.symbol), 'resuming A must restore the A scope');
    fs.writeFileSync(path.join(a.root, 'target.ts'), 'export function alphaNativeEdit() { return 321; }\n');
    const deadline = Date.now() + 10000;
    let edited = false;
    while (Date.now() < deadline && !(edited = await query(a, 'alphaNativeEdit'))) await delay(250);
    assert(edited, 'a resumed Agentic conversation must find the edited symbol');
    assert(!await query(a, a.symbol), 'the resumed Agentic conversation must drop the previous symbol');
  } finally {
    await shutdownCodexRuns();
    await upstream.close();
    if (fs.lstatSync(junction, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(junction);
  }
}

async function main() {
  assert(process.platform === 'win32' && process.arch === 'x64', 'Windows x64 is required');
  const repoRoot = path.resolve(__dirname, '..', '..');
  const version = require(path.join(repoRoot, 'package.json')).version;
  const artifact = path.join(repoRoot, 'dist', 'PersonalArchive-' + version + '-crowbett-mcp-win-x64.zip');
  assert(fs.existsSync(artifact), 'Build the Windows package with npm run build:mcp:crowbett');
  const archive = readZipEntries(fs.readFileSync(artifact));
  for (const name of ['mcp-package.json', 'codegraph.exe', 'LICENSE', 'lock-win-x64.json', 'probe/codegraph.toml']) {
    assert(archive.some(row => row.name === 'crowbett-mcp/' + name), 'Missing ZIP member ' + name);
  }
  assert(!archive.some(row => /graph\.db|indexed-executable/i.test(row.name)));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crowbett-package-smoke-'));
  try {
    const dataRoot = path.join(root, 'data');
    const installed = await installMcpZipPackage(dataRoot, defaultConfig(), artifact);
    assert.equal(installed.server.id, CROWBETT_MCP_ID);
    assert.equal(installed.server.ragSearchEnabled, false);
    const options = { dataRoot, agenticConfig: installed.config.agentic };
    const a = fixture(root, 'A 한글', 'alphaOriginal');
    const b = fixture(root, 'B', 'betaOnly');
    if (process.argv.includes('--agentic')) {
      await verifyAgentic(options, a, b);
      console.log('PASS: native Agentic workspace switching, junction isolation and incremental edit refresh');
    } else {
      await verifyMcp(options, a, b, installed.server);
      console.log('PASS: offline crowbett ZIP import, two threads, isolated caches, A/B/A switching and incremental edit refresh');
    }
  } finally {
    const target = path.resolve(root);
    if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('crowbett-package-smoke-')) {
      throw new Error('crowbett_smoke_cleanup_path_invalid');
    }
    await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

void main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
