/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { createMcpProcessHost } = require('../src/mcpProcessHost');
const { searchMcpRagHits } = require('../src/mcpRagSearch');

const PACKAGE_VERSION = '0.5.24';
const SERVER_ID = 'private_airgap_docs';
const QUERY = 'C# LINQ GroupBy projection';
const TEMP_PREFIX = 'personal-archive-mcp-rag-airgap-';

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
      XDG_CACHE_HOME: tempRoot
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

function serverTrace(result) {
  const trace = result?.trace?.servers?.find((row) => row.id === SERVER_ID);
  assert(trace, `trace must contain ${SERVER_ID}`);
  return trace;
}

function assertSearch(result, elapsedMs, label) {
  assert(elapsedMs < 2500, `${label} real Private Docs fast search exceeded guard: ${elapsedMs}ms`);
  assert(result.hits.length > 0, `${label} real package should return C# LINQ evidence`);
  const trace = serverTrace(result);
  assert(trace.tool === 'search_docs', `${label} real package should use the new capability`);
  assert(trace.airgap?.selected?.some((row) => row.scope_id === 'linq'), `${label} real package should route to linq`);
  assert(trace.airgap.documents_read <= 64, `${label} real package must honor the shared hydrate cap`);
  assert(trace.airgap.timing_ms?.total < 2500, `${label} server timing must finish before the app guard`);
  assert(trace.restart_count === 0, `${label} real package must not restart the MCP server`);
  return trace;
}

function assertTraceSafe(result, packageRoot) {
  const traceText = JSON.stringify(result.trace);
  assert(!traceText.includes(QUERY), 'trace must not include the user query');
  assert(!traceText.includes(packageRoot), 'trace must not include the absolute package path');
  assert(!/[A-Za-z]:[\\/]/.test(traceText), 'trace must not include an absolute Windows path');
  for (const hit of result.hits) {
    const body = String(hit.content || '');
    if (body.length >= 12) assert(!traceText.includes(body), 'trace must not include a document body');
  }
  for (const [key, value] of Object.entries(process.env)) {
    const environmentValue = String(value || '');
    if (environmentValue.length >= 12) {
      assert(!traceText.includes(environmentValue), `trace must not include environment value ${key}`);
    }
  }
}

function removeTempRoot(tempRoot) {
  const resolved = path.resolve(tempRoot);
  const tempParent = path.resolve(os.tmpdir());
  assert(path.dirname(resolved) === tempParent, 'isolated temp root must be a direct child of the system temp directory');
  assert(path.basename(resolved).startsWith(TEMP_PREFIX), 'isolated temp root prefix changed');
  fs.rmSync(resolved, { recursive: true, force: true });
}

async function main() {
  const rawPackageRoot = String(process.env.PRIVATE_AIRGAP_MCP_PACKAGE_ROOT || '').trim();
  assert(rawPackageRoot, 'PRIVATE_AIRGAP_MCP_PACKAGE_ROOT is required');
  assert(path.isAbsolute(rawPackageRoot), 'PRIVATE_AIRGAP_MCP_PACKAGE_ROOT must be absolute');
  const packageRoot = path.resolve(rawPackageRoot);
  const manifestPath = path.join(packageRoot, 'mcp-package.json');
  assert(fs.existsSync(manifestPath), 'mcp-package.json is required');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert(String(manifest.version || '') === PACKAGE_VERSION, `real package version must be ${PACKAGE_VERSION}`);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
  const host = createMcpProcessHost();
  try {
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
    const firstTrace = assertSearch(result, elapsedMs, 'first');

    const warmStartedAt = performance.now();
    const warmResult = await search();
    const warmElapsedMs = Math.round((performance.now() - warmStartedAt) * 100) / 100;
    const warmTrace = assertSearch(warmResult, warmElapsedMs, 'second');
    assert(warmTrace.connection_reused === true, 'second trace must report connection_reused true');
    assert(warmTrace.discovery_ms === 0, 'second trace must report discovery_ms 0');
    assert(warmTrace.restart_count === firstTrace.restart_count, 'second search must not start another MCP server');
    assertTraceSafe(result, packageRoot);
    assertTraceSafe(warmResult, packageRoot);

    console.log(JSON.stringify({
      ok: true,
      package_version: PACKAGE_VERSION,
      elapsed_ms: elapsedMs,
      warm_elapsed_ms: warmElapsedMs,
      trace: {
        first: firstTrace,
        second: warmTrace
      }
    }));
  } finally {
    await host.close().catch(() => {});
    removeTempRoot(tempRoot);
  }
}

main().catch((err) => {
  console.error(String(err?.stack || err));
  process.exit(1);
});
