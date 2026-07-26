/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  assertSha256,
  loadDuckDuckGoLock,
  patchDuckDuckGoServer
} = require('./duckduckgo-mcp-package');
const {
  extractZipBuffer,
  readZipEntries,
  writeZipFromDirectory
} = require('./zip-archive');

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

async function main() {
  if (!process.argv.includes('--unit')) {
    throw new Error('SMOKE FAIL: only --unit mode is implemented');
  }
  runUnitChecks();
  console.log(JSON.stringify({ ok: true, mode: 'unit' }));
}

main().catch((err) => {
  console.error(String(err?.stack || err));
  process.exit(1);
});
