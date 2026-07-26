const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_LOCK_PATH = path.join(
  PROJECT_ROOT,
  'resources',
  'mcp',
  'duckduckgo',
  'lock-win-x64.json'
);
const REQUIRED_WHEELS = new Map([
  ['duckduckgo-mcp-server', '0.5.0'],
  ['mcp', '1.28.1'],
  ['curl-cffi', '0.15.0'],
  ['httpx', '0.28.1'],
  ['httpcore', '1.0.9']
]);
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const READ_ONLY_ANNOTATIONS = [
  'READ_ONLY_OPEN_WORLD_ANNOTATIONS = ToolAnnotations(',
  '    readOnlyHint=True,',
  '    destructiveHint=False,',
  '    idempotentHint=True,',
  '    openWorldHint=True,',
  ')'
].join('\n');

function normalizeDistributionName(value) {
  return String(value || '').trim().toLowerCase().replace(/[._-]+/g, '-');
}

function validateLockedDownload(value, label) {
  const row = value && typeof value === 'object' ? value : {};
  const name = String(row.name || '').trim();
  const version = String(row.version || '').trim();
  const filename = String(row.filename || '').trim();
  const url = String(row.url || '').trim();
  const sha256 = String(row.sha256 || '').trim();
  if (!name || !version || !filename || path.basename(filename) !== filename) {
    throw new Error(`duckduckgo_lock_invalid:${label}`);
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(`duckduckgo_lock_invalid_url:${label}`);
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error(`duckduckgo_lock_https_required:${label}`);
  }
  if (decodeURIComponent(path.posix.basename(parsedUrl.pathname)) !== filename) {
    throw new Error(`duckduckgo_lock_filename_mismatch:${label}`);
  }
  if (!SHA256_PATTERN.test(sha256)) {
    throw new Error(`duckduckgo_lock_sha256_invalid:${label}`);
  }
  return { name, version, filename, url, sha256 };
}

function loadDuckDuckGoLock(lockPath = DEFAULT_LOCK_PATH) {
  const raw = JSON.parse(fs.readFileSync(path.resolve(lockPath), 'utf8'));
  if (raw?.schemaVersion !== 1) throw new Error('duckduckgo_lock_schema_invalid');
  if (raw?.target !== 'win32-x64-cp313') {
    throw new Error('duckduckgo_lock_target_invalid');
  }
  const python = validateLockedDownload(raw.python, 'python');
  if (
    python.name !== 'CPython'
    || python.version !== '3.13.14'
    || python.filename !== 'python-3.13.14-embed-amd64.zip'
  ) {
    throw new Error('duckduckgo_lock_python_invalid');
  }
  const wheels = Array.isArray(raw.wheels)
    ? raw.wheels.map((row, index) => validateLockedDownload(row, `wheel:${index}`))
    : [];
  if (wheels.length !== 42) throw new Error('duckduckgo_lock_wheel_count_invalid');

  const names = new Set();
  const filenames = new Set();
  for (const row of wheels) {
    const normalizedName = normalizeDistributionName(row.name);
    const normalizedFilename = row.filename.toLowerCase();
    if (!normalizedName || names.has(normalizedName)) {
      throw new Error(`duckduckgo_lock_name_duplicate:${row.name}`);
    }
    if (filenames.has(normalizedFilename)) {
      throw new Error(`duckduckgo_lock_filename_duplicate:${row.filename}`);
    }
    names.add(normalizedName);
    filenames.add(normalizedFilename);
  }
  for (const [name, version] of REQUIRED_WHEELS) {
    const row = wheels.find(
      (candidate) => normalizeDistributionName(candidate.name) === name
    );
    if (!row || row.version !== version) {
      throw new Error(`duckduckgo_lock_required_version:${name}:${version}`);
    }
  }
  return {
    schemaVersion: 1,
    target: 'win32-x64-cp313',
    python,
    wheels
  };
}

function assertSha256(data, expected, label) {
  const actual = crypto.createHash('sha256').update(data).digest('hex');
  if (actual !== String(expected || '').toLowerCase()) {
    throw new Error(`sha256_mismatch:${label}:${actual}`);
  }
}

function countMatches(value, pattern) {
  return (String(value || '').match(pattern) || []).length;
}

function patchDuckDuckGoServer(source) {
  const text = String(source || '');
  const fastMcpImport = 'from mcp.server.fastmcp import FastMCP, Context';
  if (countMatches(text, /from mcp\.server\.fastmcp import FastMCP, Context/g) !== 1) {
    throw new Error('duckduckgo_upstream_shape_changed');
  }
  if (countMatches(text, /^@mcp\.tool\(\)$/gm) !== 2) {
    throw new Error('duckduckgo_upstream_shape_changed');
  }
  const decoratedFunctions = [
    ...text.matchAll(/^@mcp\.tool\(\)\r?\nasync def ([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm)
  ].map((match) => match[1]);
  if (
    decoratedFunctions.length !== 2
    || decoratedFunctions[0] !== 'search'
    || decoratedFunctions[1] !== 'fetch_content'
  ) {
    throw new Error('duckduckgo_upstream_shape_changed');
  }
  if (
    text.includes('from mcp.types import ToolAnnotations')
    || text.includes('READ_ONLY_OPEN_WORLD_ANNOTATIONS')
  ) {
    throw new Error('duckduckgo_upstream_shape_changed');
  }
  return text
    .replace(
      fastMcpImport,
      [
        fastMcpImport,
        'from mcp.types import ToolAnnotations',
        '',
        READ_ONLY_ANNOTATIONS
      ].join('\n')
    )
    .replaceAll(
      '@mcp.tool()',
      '@mcp.tool(annotations=READ_ONLY_OPEN_WORLD_ANNOTATIONS)'
    );
}

module.exports = {
  assertSha256,
  loadDuckDuckGoLock,
  normalizeDistributionName,
  patchDuckDuckGoServer
};
