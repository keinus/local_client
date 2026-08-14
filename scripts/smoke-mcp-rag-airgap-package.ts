/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { createMcpProcessHost } = require('../src/mcpProcessHost');
const { searchMcpRagHits } = require('../src/mcpRagSearch');
const { resolveDataRoot } = require('../src/paths');

const PACKAGE_VERSION = '0.5.24';
const SERVER_ID = 'private_airgap_docs';
const QUERY = 'C# LINQ GroupBy projection';
const TEMP_PREFIX = 'personal-archive-mcp-rag-airgap-';
const SECRET_SENTINEL = 'task5-secret-sentinel-8b772a';
const DRIVE_PATH_SENTINEL = 'C:\\task5-trace-sentinel\\private.txt';
const UNC_PATH_SENTINEL = '\\\\task5-server\\share\\private.txt';
const POSIX_PATH_SENTINEL = '/task5/trace-sentinel/private.txt';
const MAX_SNAPSHOT_ENTRIES = 250000;
const MAX_SNAPSHOT_DEPTH = 64;
const TOP_TRACE_KEYS = [
  'attempted_server_count',
  'duration_ms',
  'enabled',
  'error_count',
  'errors',
  'retrieved_count',
  'searched_server_count',
  'servers',
  'skip_reason',
  'skipped'
];
const SERVER_TRACE_KEYS = [
  'airgap',
  'connection_reused',
  'discovery_ms',
  'id',
  'restart_count',
  'retrieved_count',
  'title',
  'tool',
  'tool_ms',
  'wait_ms'
];
const AIRGAP_TRACE_KEYS = [
  'candidate_count',
  'considered_postings',
  'documents_read',
  'estimated_document_count',
  'fallback_used',
  'mode',
  'partial',
  'recovery_scheduled',
  'result_count',
  'selected',
  'target_count',
  'timed_out',
  'timing_ms'
];
const SELECTED_TRACE_KEYS = ['library_id', 'scope_id'];
const TIMING_TRACE_KEYS = ['hydrate', 'rank', 'ripgrep', 'route', 'total'];

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: ${message}`);
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asStringArray(value, field) {
  assert(Array.isArray(value), `${field} must be an array`);
  assert(value.every((entry) => typeof entry === 'string' && entry.length > 0), `${field} must contain strings`);
  return [...value];
}

function pathInside(parent, child) {
  const root = path.resolve(parent);
  const target = path.resolve(child);
  return target === root || target.startsWith(root + path.sep);
}

function exactKeys(value, expected, label) {
  const row = asObject(value);
  assert(row === value, `${label} must be an object`);
  const actual = Object.keys(row).sort();
  assert(JSON.stringify(actual) === JSON.stringify([...expected].sort()), `${label} keys changed: ${actual.join(',')}`);
  return row;
}

function finiteNumber(value, label, options: any = {}) {
  assert(typeof value === 'number' && Number.isFinite(value), `${label} must be finite`);
  if (options.integer === true) assert(Number.isInteger(value), `${label} must be an integer`);
  if (options.min != null) assert(value >= options.min, `${label} must be at least ${options.min}`);
  if (options.max != null) assert(value <= options.max, `${label} must be at most ${options.max}`);
  return value;
}

function snapshotMetadata(stats, relativePath, type) {
  const size = Number(stats.size);
  assert(Number.isSafeInteger(size) && size >= 0, `snapshot size is invalid: ${relativePath}`);
  const mtimeNs = typeof stats.mtimeNs === 'bigint'
    ? stats.mtimeNs.toString()
    : String(Math.round(Number(stats.mtimeMs) * 1000000));
  return { relative_path: relativePath, type, size, mtime_ns: mtimeNs };
}

function snapshotTree(rootPath, label) {
  const root = path.resolve(rootPath);
  if (!fs.existsSync(root)) return { exists: false, entries: [] };
  const entries = [];
  const visit = (absolutePath, relativePath, depth) => {
    const stats = fs.lstatSync(absolutePath, { bigint: true });
    const isLink = stats.isSymbolicLink();
    const type = isLink ? 'link' : stats.isDirectory() ? 'directory' : stats.isFile() ? 'file' : 'other';
    if (relativePath === '.') {
      assert(!isLink, `${label} snapshot root must not be a link or junction`);
      const canonicalRoot = path.resolve(fs.realpathSync.native(absolutePath));
      assert(path.relative(root, canonicalRoot) === '', `${label} snapshot root must be canonical`);
    }
    entries.push(snapshotMetadata(stats, relativePath, type));
    assert(entries.length <= MAX_SNAPSHOT_ENTRIES, `${label} snapshot exceeded ${MAX_SNAPSHOT_ENTRIES} entries`);
    if (type !== 'directory') return;
    const directory = fs.opendirSync(absolutePath);
    try {
      let child;
      while ((child = directory.readSync()) != null) {
        assert(depth < MAX_SNAPSHOT_DEPTH, `${label} snapshot exceeded depth ${MAX_SNAPSHOT_DEPTH}`);
        assert(entries.length < MAX_SNAPSHOT_ENTRIES, `${label} snapshot exceeded ${MAX_SNAPSHOT_ENTRIES} entries`);
        const childPath = path.join(absolutePath, child.name);
        assert(pathInside(root, childPath), `${label} snapshot path escaped its root`);
        visit(
          childPath,
          relativePath === '.'
          ? child.name.replaceAll('\\', '/')
          : `${relativePath}/${child.name.replaceAll('\\', '/')}`,
          depth + 1
        );
      }
    } finally {
      directory.closeSync();
    }
  };
  visit(root, '.', 0);
  entries.sort((left, right) => left.relative_path.localeCompare(right.relative_path));
  return { exists: true, entries };
}

function assertSnapshotUnchanged(before, after, label) {
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  const beforeRows = new Map(before.entries.map((row) => [row.relative_path, JSON.stringify(row)]));
  const afterRows = new Map(after.entries.map((row) => [row.relative_path, JSON.stringify(row)]));
  const paths = [...new Set([...beforeRows.keys(), ...afterRows.keys()])].sort();
  const changed = paths.find((relativePath) => beforeRows.get(relativePath) !== afterRows.get(relativePath)) || '<root>';
  assert(false, `${label} tree changed at ${changed}`);
}

function resolveTemplate(value, replacements, field) {
  assert(typeof value === 'string', `${field} must be a string`);
  const resolved = value.replace(/\$?\{(packageRoot|python)\}/g, (_match, token) => replacements[token]);
  assert(!/\$?\{[^{}]+\}/.test(resolved), `${field} contains an unsupported template token`);
  return resolved;
}

function resolveServer(manifest, packageRoot, tempRoot) {
  const raw = asObject(manifest.server);
  assert(Object.keys(raw).length > 0, 'mcp-package.json must contain one server');
  assert(!manifest.servers && !manifest.mcpServers && !manifest.mcp_servers, 'mcp-package.json must contain only one server');
  const python = String(process.env.PYTHON || 'python').trim();
  assert(python.length > 0, '{python} must resolve to a command');
  const replacements = { packageRoot, python };
  const args = asStringArray(raw.args, 'server.args').map((value, index) => (
    resolveTemplate(value, replacements, `server.args[${index}]`)
  ));
  const env: any = {};
  for (const [key, value] of Object.entries(asObject(raw.env))) {
    assert(/^[A-Za-z_][A-Za-z0-9_]*$/.test(key), `server.env contains an unsafe key: ${key}`);
    env[key] = resolveTemplate(value, replacements, `server.env.${key}`);
  }
  const server: any = {
    id: String(raw.id || ''),
    title: String(raw.title || raw.id || ''),
    enabled: raw.enabled !== false,
    type: String(raw.type || 'stdio'),
    command: resolveTemplate(String(raw.command || ''), replacements, 'server.command'),
    args,
    cwd: resolveTemplate(String(raw.cwd || packageRoot), replacements, 'server.cwd'),
    env: {
      ...env,
      PYTHONDONTWRITEBYTECODE: '1',
      HOME: tempRoot,
      USERPROFILE: tempRoot,
      APPDATA: tempRoot,
      LOCALAPPDATA: tempRoot,
      TMP: tempRoot,
      TEMP: tempRoot,
      XDG_CACHE_HOME: tempRoot,
      PRIVATE_AIRGAP_SMOKE_SECRET: SECRET_SENTINEL,
      PRIVATE_AIRGAP_SMOKE_DRIVE_PATH: DRIVE_PATH_SENTINEL,
      PRIVATE_AIRGAP_SMOKE_UNC_PATH: UNC_PATH_SENTINEL,
      PRIVATE_AIRGAP_SMOKE_POSIX_PATH: POSIX_PATH_SENTINEL
    },
    envFromHost: asStringArray(raw.envFromHost || [], 'server.envFromHost'),
    allowTools: asStringArray(raw.allowTools || [], 'server.allowTools'),
    denyTools: asStringArray(raw.denyTools || [], 'server.denyTools'),
    autoApproveReadOnly: raw.autoApproveReadOnly === true,
    ragSearchEnabled: true
  };
  assert(server.id === SERVER_ID, `real package server must be ${SERVER_ID}`);
  assert(server.type === 'stdio', 'real package server must use stdio');
  assert(server.command === python, 'server.command must resolve the {python} token');
  assert(path.resolve(server.cwd) === packageRoot, 'server.cwd must resolve to the package root');
  assert(server.allowTools.includes('search_docs'), 'real package allowlist must include search_docs');
  assert(JSON.stringify(server.allowTools) === JSON.stringify(raw.allowTools), 'server allowlist must come from the manifest');
  for (const key of ['PYTHONPATH', 'PRIVATE_AIRGAP_DOCS_ROOT', 'PRIVATE_AIRGAP_RG']) {
    assert(pathInside(packageRoot, server.env[key]), `${key} must stay inside the package root`);
  }
  assert(fs.existsSync(server.env.PRIVATE_AIRGAP_DOCS_ROOT), 'resolved Private Docs root must exist');
  assert(fs.existsSync(server.env.PRIVATE_AIRGAP_RG), 'resolved ripgrep executable must exist');
  return server;
}

function validateSuccessfulTrace(result, label) {
  assert(Array.isArray(result?.hits) && result.hits.length > 0, `${label} real package should return C# LINQ evidence`);
  const hitCount = result.hits.length;
  const trace = exactKeys(result.trace, TOP_TRACE_KEYS, `${label} trace`);
  assert(trace.enabled === true, `${label} trace must be enabled`);
  assert(trace.skipped === false, `${label} trace must not be skipped`);
  assert(trace.skip_reason === '', `${label} trace skip_reason must be empty`);
  assert(trace.attempted_server_count === 1, `${label} trace must attempt one server`);
  assert(trace.searched_server_count === 1, `${label} trace must search one server`);
  assert(trace.retrieved_count === hitCount, `${label} trace retrieved_count must match hits`);
  assert(trace.error_count === 0, `${label} trace must have no errors`);
  assert(Array.isArray(trace.errors) && trace.errors.length === 0, `${label} trace errors must be empty`);
  finiteNumber(trace.duration_ms, `${label} trace duration_ms`, { integer: true, min: 1 });
  assert(Array.isArray(trace.servers) && trace.servers.length === 1, `${label} trace must contain exactly one server row`);

  const server = exactKeys(trace.servers[0], SERVER_TRACE_KEYS, `${label} server trace`);
  assert(server.id === SERVER_ID, `${label} server id changed`);
  assert(server.title === 'Private Airgap Docs MCP', `${label} server title changed`);
  assert(server.tool === 'search_docs', `${label} server tool changed`);
  assert(server.retrieved_count === hitCount, `${label} server retrieved_count must match hits`);
  assert(server.connection_reused === true, `${label} server must reuse the warmed connection`);
  assert(server.wait_ms === 0, `${label} warmed server wait_ms must be zero`);
  assert(server.discovery_ms === 0, `${label} warmed server discovery_ms must be zero`);
  finiteNumber(server.tool_ms, `${label} server tool_ms`, { integer: true, min: 1 });
  assert(server.restart_count === 0, `${label} real package must not restart the MCP server`);

  const airgap = exactKeys(server.airgap, AIRGAP_TRACE_KEYS, `${label} Airgap trace`);
  assert(airgap.mode === 'fast', `${label} Airgap mode changed`);
  assert(airgap.partial === false, `${label} Airgap result must be complete`);
  assert(airgap.timed_out === false, `${label} Airgap result must not time out`);
  assert(airgap.fallback_used === false, `${label} Airgap result must not use fallback`);
  assert(airgap.recovery_scheduled === false, `${label} Airgap result must not schedule recovery`);
  finiteNumber(airgap.result_count, `${label} result_count`, { integer: true, min: 1 });
  assert(airgap.result_count === hitCount, `${label} result_count must match returned hits`);
  finiteNumber(airgap.documents_read, `${label} documents_read`, { integer: true, min: 1, max: 64 });
  finiteNumber(airgap.candidate_count, `${label} candidate_count`, { integer: true, min: airgap.documents_read });
  finiteNumber(airgap.considered_postings, `${label} considered_postings`, { integer: true, min: 1 });
  finiteNumber(airgap.target_count, `${label} target_count`, { integer: true, min: 1 });
  finiteNumber(airgap.estimated_document_count, `${label} estimated_document_count`, { integer: true, min: airgap.documents_read });
  assert(Array.isArray(airgap.selected) && airgap.selected.length === 1, `${label} Airgap trace must select one scope`);
  const selected = exactKeys(airgap.selected[0], SELECTED_TRACE_KEYS, `${label} selected scope`);
  assert(selected.library_id === '/languages/csharp', `${label} selected library changed`);
  assert(selected.scope_id === 'linq', `${label} selected scope changed`);

  const timing = exactKeys(airgap.timing_ms, TIMING_TRACE_KEYS, `${label} timing trace`);
  for (const key of ['route', 'ripgrep', 'hydrate', 'rank']) {
    finiteNumber(timing[key], `${label} timing ${key}`, { min: 0 });
  }
  finiteNumber(timing.total, `${label} timing total`, { min: Number.MIN_VALUE, max: 2499.999999 });

  return {
    enabled: true,
    skipped: false,
    skip_reason: '',
    attempted_server_count: 1,
    searched_server_count: 1,
    retrieved_count: hitCount,
    error_count: 0,
    servers: [{
      id: SERVER_ID,
      title: 'Private Airgap Docs MCP',
      tool: 'search_docs',
      retrieved_count: hitCount,
      connection_reused: true,
      wait_ms: 0,
      discovery_ms: 0,
      tool_ms: server.tool_ms,
      restart_count: 0,
      airgap: {
        mode: 'fast',
        partial: false,
        timed_out: false,
        fallback_used: false,
        recovery_scheduled: false,
        result_count: airgap.result_count,
        candidate_count: airgap.candidate_count,
        considered_postings: airgap.considered_postings,
        documents_read: airgap.documents_read,
        estimated_document_count: airgap.estimated_document_count,
        target_count: airgap.target_count,
        selected: [{ library_id: '/languages/csharp', scope_id: 'linq' }],
        timing_ms: {
          route: timing.route,
          ripgrep: timing.ripgrep,
          hydrate: timing.hydrate,
          rank: timing.rank,
          total: timing.total
        }
      }
    }],
    errors: [],
    duration_ms: trace.duration_ms
  };
}

function assertSearch(result, elapsedMs, label) {
  assert(typeof elapsedMs === 'number' && Number.isFinite(elapsedMs) && elapsedMs > 0, `${label} client timing must be positive and finite`);
  assert(elapsedMs < 2500, `${label} real Private Docs fast search exceeded guard: ${elapsedMs}ms`);
  return validateSuccessfulTrace(result, label);
}

function validUnitResult() {
  return {
    hits: [{ content: 'unit fixture evidence' }],
    trace: {
      enabled: true,
      skipped: false,
      skip_reason: '',
      attempted_server_count: 1,
      searched_server_count: 1,
      retrieved_count: 1,
      error_count: 0,
      servers: [{
        id: SERVER_ID,
        title: 'Private Airgap Docs MCP',
        tool: 'search_docs',
        retrieved_count: 1,
        connection_reused: true,
        wait_ms: 0,
        discovery_ms: 0,
        tool_ms: 1,
        restart_count: 0,
        airgap: {
          mode: 'fast',
          partial: false,
          timed_out: false,
          fallback_used: false,
          recovery_scheduled: false,
          result_count: 1,
          candidate_count: 1,
          considered_postings: 1,
          documents_read: 1,
          estimated_document_count: 1,
          target_count: 1,
          selected: [{ library_id: '/languages/csharp', scope_id: 'linq' }],
          timing_ms: { route: 0.1, ripgrep: 0.1, hydrate: 0.1, rank: 0.1, total: 1 }
        }
      }],
      errors: [],
      duration_ms: 1
    }
  };
}

function runUnitChecks() {
  const zeroTelemetryResult = validUnitResult();
  zeroTelemetryResult.trace.servers[0].tool_ms = 0;
  zeroTelemetryResult.trace.servers[0].airgap.candidate_count = 0;
  zeroTelemetryResult.trace.servers[0].airgap.considered_postings = 0;
  zeroTelemetryResult.trace.servers[0].airgap.documents_read = 0;
  zeroTelemetryResult.trace.servers[0].airgap.estimated_document_count = 0;
  zeroTelemetryResult.trace.servers[0].airgap.target_count = 0;
  zeroTelemetryResult.trace.servers[0].airgap.timing_ms.total = 0;
  let rejected = false;
  try {
    assertSearch(zeroTelemetryResult, 1, 'zero telemetry mutation');
  } catch {
    rejected = true;
  }
  assert(rejected, 'zero telemetry mutation must be rejected');

  const unsafeSchemaResult: any = validUnitResult();
  unsafeSchemaResult.trace.servers[0].drive_path = DRIVE_PATH_SENTINEL;
  unsafeSchemaResult.trace.servers[0].unc_path = UNC_PATH_SENTINEL;
  unsafeSchemaResult.trace.servers[0].airgap.secret = SECRET_SENTINEL;
  unsafeSchemaResult.trace.query = QUERY;
  unsafeSchemaResult.trace.posix_path = POSIX_PATH_SENTINEL;
  rejected = false;
  try {
    assertSearch(unsafeSchemaResult, 1, 'unsafe schema mutation');
  } catch {
    rejected = true;
  }
  assert(rejected, 'unsafe trace schema mutation must be rejected');
}

function traceStrings(value, rows = []) {
  if (typeof value === 'string') rows.push(value);
  else if (Array.isArray(value)) value.forEach((entry) => traceStrings(entry, rows));
  else if (value && typeof value === 'object') Object.values(value).forEach((entry) => traceStrings(entry, rows));
  return rows;
}

function assertTraceSafe(result, publicTrace, packageRoot, tempRoot, runtimeRoot) {
  const rawTraceStrings = traceStrings(result.trace);
  const publicTraceStrings = traceStrings(publicTrace);
  const forbidden = [
    ['query', QUERY],
    ['secret', SECRET_SENTINEL],
    ['Windows path', DRIVE_PATH_SENTINEL],
    ['UNC path', UNC_PATH_SENTINEL],
    ['POSIX path', POSIX_PATH_SENTINEL],
    ['package root', packageRoot],
    ['temporary root', tempRoot],
    ['runtime root', runtimeRoot]
  ];
  for (const [label, value] of forbidden) {
    assert(!rawTraceStrings.some((entry) => entry.includes(value)), `raw trace must not include ${label} sentinel`);
    assert(!publicTraceStrings.some((entry) => entry.includes(value)), `public trace must not include ${label} sentinel`);
  }
  const allowedAbsoluteIds = new Set(['/languages/csharp']);
  for (const value of [...rawTraceStrings, ...publicTraceStrings]) {
    if (allowedAbsoluteIds.has(value)) continue;
    assert(!path.win32.isAbsolute(value), 'trace must not include a Windows drive or UNC path');
    assert(!path.posix.isAbsolute(value), 'trace must not include a POSIX absolute path');
  }
  for (const hit of result.hits) {
    const body = String(hit.content || '');
    if (body.length >= 12) {
      assert(!rawTraceStrings.some((entry) => entry.includes(body)), 'raw trace must not include a document body');
      assert(!publicTraceStrings.some((entry) => entry.includes(body)), 'public trace must not include a document body');
    }
  }
  for (const [key, value] of Object.entries(process.env)) {
    const environmentValue = String(value || '');
    if (environmentValue.length >= 12) {
      assert(!rawTraceStrings.some((entry) => entry.includes(environmentValue)), `raw trace must not include environment value ${key}`);
      assert(!publicTraceStrings.some((entry) => entry.includes(environmentValue)), `public trace must not include environment value ${key}`);
    }
  }
}

function removeTempRoot(tempRoot) {
  const resolved = path.resolve(tempRoot);
  const tempParent = path.resolve(os.tmpdir());
  assert(path.dirname(resolved) === tempParent, 'isolated temp root must be a direct child of the system temp directory');
  assert(path.basename(resolved).startsWith(TEMP_PREFIX), 'isolated temp root prefix changed');
  fs.rmSync(resolved, { recursive: true, force: true });
  assert(!fs.existsSync(resolved), 'isolated temp root must be removed');
}

function combineFailure(primary, next, phase) {
  const nextError = next instanceof Error ? next : new Error(String(next || phase));
  if (!primary) return nextError;
  const errors = primary instanceof AggregateError ? [...primary.errors, nextError] : [primary, nextError];
  return new AggregateError(errors, `${primary.message}; additional ${phase} failure: ${nextError.message}`);
}

async function main() {
  if (process.argv.includes('--unit')) {
    runUnitChecks();
    console.log(JSON.stringify({ ok: true, mode: 'unit' }));
    return;
  }
  const rawPackageRoot = String(process.env.PRIVATE_AIRGAP_MCP_PACKAGE_ROOT || '').trim();
  assert(rawPackageRoot, 'PRIVATE_AIRGAP_MCP_PACKAGE_ROOT is required');
  assert(path.isAbsolute(rawPackageRoot), 'PRIVATE_AIRGAP_MCP_PACKAGE_ROOT must be absolute');
  const packageRoot = path.resolve(rawPackageRoot);
  const manifestPath = path.join(packageRoot, 'mcp-package.json');
  assert(fs.existsSync(manifestPath), 'mcp-package.json is required');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert(String(manifest.version || '') === PACKAGE_VERSION, `real package version must be ${PACKAGE_VERSION}`);

  const runtimeRoot = path.resolve(resolveDataRoot());
  const packageBefore = snapshotTree(packageRoot, 'MCP package');
  const runtimeBefore = snapshotTree(runtimeRoot, 'Personal Archive runtime');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
  let host = null;
  let failure = null;
  let publicOutput = null;
  try {
    host = createMcpProcessHost();
    const server = resolveServer(manifest, packageRoot, tempRoot);
    const agenticConfig = {
      mcp: {
        enabled: true,
        discoveryTimeoutMs: 5000,
        callTimeoutMs: 8000,
        servers: [server]
      }
    };
    assert(agenticConfig.mcp.servers.length === 1, 'smoke config must contain one MCP server');
    await host.configure(agenticConfig);
    await host.warm();
    const search = () => searchMcpRagHits({
      query: QUERY,
      ragConfig: { mcpSearchEnabled: true, mcpSearchTimeoutMs: 8000, mcpSearchMaxHits: 8 },
      agenticConfig,
      createMcpClient: (options) => host.createClient(options)
    });

    const firstStartedAt = performance.now();
    const result = await search();
    const elapsedMs = Math.round((performance.now() - firstStartedAt) * 100) / 100;
    const firstPublicTrace = assertSearch(result, elapsedMs, 'first');

    const warmStartedAt = performance.now();
    const warmResult = await search();
    const warmElapsedMs = Math.round((performance.now() - warmStartedAt) * 100) / 100;
    const warmPublicTrace = assertSearch(warmResult, warmElapsedMs, 'second');
    assertTraceSafe(result, firstPublicTrace, packageRoot, tempRoot, runtimeRoot);
    assertTraceSafe(warmResult, warmPublicTrace, packageRoot, tempRoot, runtimeRoot);

    publicOutput = {
      ok: true,
      package_version: PACKAGE_VERSION,
      elapsed_ms: elapsedMs,
      warm_elapsed_ms: warmElapsedMs,
      trace: {
        first: firstPublicTrace,
        second: warmPublicTrace
      }
    };
  } catch (err) {
    failure = err;
  }
  try {
    if (host) {
      const closeResult = await host.close();
      assert(closeResult?.ok === true, 'MCP process host close must succeed');
      assert(closeResult?.closed === true, 'MCP process host must close a live worker');
      assert(closeResult?.exited === true, 'MCP process host must exit during close');
      assert(closeResult?.forced !== true, 'MCP process host close must not require force');
    }
  } catch (err) {
    failure = combineFailure(failure, err, 'host close');
  }
  try {
    const packageAfter = snapshotTree(packageRoot, 'MCP package');
    const runtimeAfter = snapshotTree(runtimeRoot, 'Personal Archive runtime');
    assertSnapshotUnchanged(packageBefore, packageAfter, 'MCP package');
    assertSnapshotUnchanged(runtimeBefore, runtimeAfter, 'Personal Archive runtime');
  } catch (err) {
    failure = combineFailure(failure, err, 'tree integrity');
  }
  try {
    removeTempRoot(tempRoot);
  } catch (err) {
    failure = combineFailure(failure, err, 'temp cleanup');
  }
  if (failure) throw failure;
  console.log(JSON.stringify(publicOutput));
}

main().catch((err) => {
  console.error(String(err?.stack || err));
  process.exit(1);
});
