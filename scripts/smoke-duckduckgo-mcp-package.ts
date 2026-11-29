/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  assertSha256,
  buildDuckDuckGoMcpPackage,
  loadDuckDuckGoLock,
  patchDuckDuckGoServer
} = require('./duckduckgo-mcp-package');
const {
  extractZipBuffer,
  readZipEntries,
  writeZipFromDirectory
} = require('./zip-archive');
const { defaultConfig } = require('../src/config');
const { installMcpZipPackage } = require('../src/agentic/mcpInstallStore');
const { createMcpManager } = require('../src/agentic/mcpManager');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: ${message}`);
}

function runUnitChecks() {
  const lock = loadDuckDuckGoLock();
  assert(lock.schemaVersion === 1, 'lock schema version must be 1');
  assert(lock.python.version === '3.13.14', 'CPython version must stay pinned');
  assert(lock.wheels.length === 42, 'wheel closure must contain exactly 42 files');
  assert(
    new Set(lock.wheels.map((row) => row.name.toLowerCase())).size === 42,
    'wheel names must be unique'
  );

  let hashRejected = false;
  try {
    assertSha256(Buffer.from('tampered'), '0'.repeat(64), 'fixture');
  } catch (err) {
    hashRejected = /sha256_mismatch:fixture/.test(String(err?.message || err));
  }
  assert(hashRejected, 'hash mismatch must fail closed');

  const upstreamFixture = [
    'from mcp.server.fastmcp import FastMCP, Context',
    '',
    'class DuckDuckGoSearcher:',
    '    BASE_URL = "https://html.duckduckgo.com/html"',
    '',
    '@mcp.tool()',
    'async def search():',
    '    return "search"',
    '',
    '@mcp.tool()',
    'async def fetch_content():',
    '    return "fetch"'
  ].join('\n');
  const patched = patchDuckDuckGoServer(upstreamFixture);
  assert(
    /^    BASE_URL = "https:\/\/html\.duckduckgo\.com\/html\/"$/m.test(patched),
    'packaged search must POST to the DuckDuckGo HTML form action'
  );
  assert(
    patched.includes('from mcp.types import ToolAnnotations'),
    'patch must import ToolAnnotations'
  );
  assert(
    (patched.match(/annotations=READ_ONLY_OPEN_WORLD_ANNOTATIONS/g) || []).length === 2,
    'both tools must be annotated'
  );

  let sourceDriftRejected = false;
  try {
    patchDuckDuckGoServer(
      upstreamFixture.replace('@mcp.tool()', '@mcp.tool(name="changed")')
    );
  } catch (err) {
    sourceDriftRejected = /duckduckgo_upstream_shape_changed/.test(
      String(err?.message || err)
    );
  }
  assert(sourceDriftRejected, 'unexpected upstream source must fail closed');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ddg-mcp-zip-unit-'));
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(source, 'mcp-package.json'), '{"id":"fixture"}', 'utf8');
  fs.writeFileSync(path.join(source, 'nested', 'payload.txt'), 'payload', 'utf8');
  const zipPath = path.join(root, 'fixture.zip');
  writeZipFromDirectory(source, zipPath, 'fixture');
  const entries = readZipEntries(fs.readFileSync(zipPath));
  assert(
    entries.some((row) => row.name === 'fixture/mcp-package.json'),
    'ZIP must contain root manifest'
  );
  const extracted = path.join(root, 'extracted');
  extractZipBuffer(fs.readFileSync(zipPath), extracted);
  assert(
    fs.readFileSync(
      path.join(extracted, 'fixture', 'nested', 'payload.txt'),
      'utf8'
    ) === 'payload',
    'ZIP round-trip must preserve data'
  );
}

function assertBuildResult(result) {
  assert(
    path.basename(result.artifactPath)
      === 'PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip',
    'artifact name must match the current release'
  );
  assert(
    result.bytes > 0 && result.bytes < 256 * 1024 * 1024,
    'artifact must fit the MCP ZIP import limit'
  );
  assert(
    /^[a-f0-9]{64}$/.test(result.sha256),
    'artifact SHA-256 must be reported'
  );
  assert(result.pythonVersion === '3.13.14', 'artifact must report CPython 3.13.14');
  assert(result.serverVersion === '0.5.0', 'artifact must report server 0.5.0');
  assert(result.wheelCount === 42, 'artifact must report 42 wheels');
  const artifactEntries = readZipEntries(fs.readFileSync(result.artifactPath));
  assert(
    artifactEntries.some(
      (row) => row.name === 'duckduckgo-mcp/mcp-package.json'
    ),
    'artifact must contain the installer manifest'
  );
  assert(
    artifactEntries.some(
      (row) => row.name === 'duckduckgo-mcp/python/python.exe'
    ),
    'artifact must contain embedded Python'
  );
  assert(
    artifactEntries.some(
      (row) => row.name.endsWith('/duckduckgo_mcp_server/server.py')
    ),
    'artifact must contain upstream server source'
  );
  assert(
    artifactEntries.some(
      (row) => row.name.endsWith('/licenses/THIRD-PARTY-NOTICES.txt')
    ),
    'artifact must contain third-party notices'
  );
  assert(
    !artifactEntries.some((row) => /\.pyc$/i.test(row.name)),
    'build validation must not add host-specific Python bytecode'
  );
  return artifactEntries;
}

async function runBuildChecks() {
  const result = await buildDuckDuckGoMcpPackage({ clean: true });
  assertBuildResult(result);
  return result;
}

function textFromToolResult(result) {
  return Array.isArray(result?.content)
    ? result.content
      .filter((row) => row?.type === 'text')
      .map((row) => String(row.text || ''))
      .join('\n')
    : '';
}

function assertReadOnlyAnnotations(tools) {
  for (const tool of tools) {
    const annotations = tool?.annotations || {};
    assert(
      annotations.readOnlyHint === true,
      `${tool?.name || 'tool'} must be read-only`
    );
    assert(
      annotations.destructiveHint === false,
      `${tool?.name || 'tool'} must be non-destructive`
    );
    assert(
      annotations.idempotentHint === true,
      `${tool?.name || 'tool'} must be idempotent`
    );
    assert(
      annotations.openWorldHint === true,
      `${tool?.name || 'tool'} must declare open-world access`
    );
  }
}

async function runFullChecks() {
  const result = await runBuildChecks();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ddg-mcp-e2e-'));
  const dataRoot = path.join(root, 'data');
  const installed = await installMcpZipPackage(
    dataRoot,
    defaultConfig(),
    result.artifactPath
  );
  assert(installed.server.id === 'duckduckgo', 'manifest server id must install');
  assert(
    installed.server.allowTools.join(',') === 'search,fetch_content',
    'tool allowlist must survive import'
  );
  assert(
    installed.server.autoApproveReadOnly === true,
    'read-only auto approval must survive import'
  );
  assert(
    installed.server.discoveryTimeoutMs === 30000,
    'discovery timeout must survive import'
  );
  assert(
    path.resolve(installed.server.command).startsWith(
      path.resolve(installed.installation.dir) + path.sep
    ),
    'command must stay under the installed package'
  );
  assert(
    fs.existsSync(installed.server.command),
    'installed embedded python.exe must exist'
  );

  const emptyPath = path.join(root, 'empty-path');
  fs.mkdirSync(emptyPath, { recursive: true });
  const originalPath = process.env.PATH;
  process.env.PATH = emptyPath;
  const manager = createMcpManager({
    agenticConfig: {
      ...installed.config.agentic,
      mcp: {
        ...installed.config.agentic.mcp,
        callTimeoutMs: 120000
      }
    }
  });
  let discovery;
  try {
    discovery = await manager.discoverServer(
      'duckduckgo',
      { force: true, probeAll: true }
    );
    assert(
      discovery.available === true,
      `installed DuckDuckGo MCP must discover: ${discovery.error || ''}`
    );
    const tools = [...discovery.tools]
      .sort((left, right) => String(left.name).localeCompare(String(right.name)));
    assert(
      tools.map((tool) => tool.name).join(',') === 'fetch_content,search',
      'discovery must expose exactly fetch_content and search'
    );
    assertReadOnlyAnnotations(tools);

    const queries = [
      'OpenAI official website',
      'Python programming language official website',
      'Model Context Protocol official documentation'
    ];
    let searchText = '';
    for (const query of queries) {
      const searchResult = await manager.callTool('duckduckgo', 'search', {
        query,
        max_results: 3,
        region: 'wt-wt'
      });
      searchText = textFromToolResult(searchResult);
      if (searchResult.ok === true && /Found \d+ search results:/.test(searchText)
        && /URL: https:\/\//.test(searchText)) {
        break;
      }
    }
    assert(
      /Found \d+ search results:/.test(searchText) && /URL: https:\/\//.test(searchText),
      `live DuckDuckGo search must return an HTTPS result: ${searchText.slice(0, 1000)}`
    );

    const publicFetch = await manager.callTool('duckduckgo', 'fetch_content', {
      url: 'https://example.com/',
      max_length: 2000,
      backend: 'auto'
    });
    const publicText = textFromToolResult(publicFetch);
    assert(
      publicFetch.ok === true
      && publicText.includes('Example Domain')
      && publicText.includes('[Content info:'),
      `public fetch must return parsed content: ${publicText.slice(0, 1000)}`
    );

    const privateFetch = await manager.callTool('duckduckgo', 'fetch_content', {
      url: 'http://127.0.0.1:9/private',
      max_length: 2000,
      backend: 'auto'
    });
    const privateText = textFromToolResult(privateFetch);
    assert(
      privateFetch.ok === true
      && privateText.includes('Refusing to fetch')
      && privateText.includes('private/internal addresses'),
      `private fetch must be rejected: ${privateText.slice(0, 1000)}`
    );
  } finally {
    await manager.close();
    if (originalPath == null) delete process.env.PATH;
    else process.env.PATH = originalPath;
  }
  return {
    ...result,
    tools: discovery.tools.map((tool) => tool.name).sort()
  };
}

async function main() {
  if (process.argv.includes('--unit')) {
    runUnitChecks();
    console.log(JSON.stringify({ ok: true, mode: 'unit' }));
    return;
  }
  if (process.argv.includes('--build-only')) {
    const result = await runBuildChecks();
    console.log(JSON.stringify({ ok: true, mode: 'build-only', ...result }));
    return;
  }
  const result = await runFullChecks();
  console.log(JSON.stringify({ ok: true, mode: 'full', ...result }));
}

main().catch((err) => {
  console.error(String(err?.stack || err));
  process.exit(1);
});
