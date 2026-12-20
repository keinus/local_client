const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const yauzl = require('yauzl');
const { pipeline } = require('node:stream/promises');
const { resolvePython } = require('./pythonRuntime');
const { resolvePortableBaseDir } = require('../paths');

const MAX_MCP_ZIP_ENTRIES = 60000;
const MCP_PACKAGE_MANIFEST = 'mcp-package.json';
const INSTALL_METADATA_FILE = 'mcp-installation.json';

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function normalizeIdentifier(value, fallback = 'mcp_server') {
  const text = String(value || '').trim().slice(0, 64);
  return /^[A-Za-z0-9_-]+$/.test(text) ? text : fallback;
}

function sanitizePathPart(value, fallback = 'package') {
  const text = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return text || fallback;
}

function mcpPackagesRoot(dataRoot) {
  return path.join(dataRoot, 'mcp', 'packages');
}

function pathInside(parent, child) {
  const root = path.resolve(parent);
  const target = path.resolve(child);
  return target === root || target.startsWith(root + path.sep);
}

function ensureInside(parent, child) {
  const target = path.resolve(child);
  if (!pathInside(parent, target)) throw new Error('mcp_package_path_unsafe');
  return target;
}

function safeZipEntryName(name) {
  const raw = String(name || '').replaceAll('\\', '/').replace(/^\/+/, '');
  if (!raw || raw.includes('\0')) throw new Error('mcp_zip_entry_unsafe');
  if (/^[A-Za-z]:/.test(raw)) throw new Error(`mcp_zip_entry_unsafe:${raw}`);
  const normalized = path.posix.normalize(raw);
  if (!normalized || normalized === '.' || normalized.startsWith('../') || normalized === '..') {
    throw new Error(`mcp_zip_entry_unsafe:${raw}`);
  }
  return normalized.replace(/^\/+/, '');
}

const CRC_TABLE = Array.from({ length: 256 }, (_, value) => {
  for (let n = 0; n < 8; n += 1) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : value >>> 1;
  return value >>> 0;
});

async function* checkedZipStream(zip, entry) {
  const stream = await zip.openReadStreamPromise(entry);
  let size = 0;
  let crc = 0xffffffff;
  for await (const bytes of stream) {
    size += bytes.length;
    if (size > entry.uncompressedSize) throw new Error(`mcp_zip_size_mismatch:${entry.fileName}`);
    for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
    yield bytes;
  }
  if (size !== entry.uncompressedSize) throw new Error(`mcp_zip_size_mismatch:${entry.fileName}`);
  if (((crc ^ 0xffffffff) >>> 0) !== entry.crc32) throw new Error(`mcp_zip_crc_mismatch:${entry.fileName}`);
}

async function parseZipEntries(zipPath) {
  const stat = await fs.promises.stat(zipPath);
  if (!stat.isFile()) throw new Error('mcp_zip_file_required');
  if (stat.size <= 0) throw new Error('mcp_zip_empty');
  // Keep only directory metadata in memory. The same descriptor stays open until extraction ends.
  const zip = await yauzl.openPromise(zipPath, {
    lazyEntries: true, autoClose: false, validateEntrySizes: false
  });
  const entries = [];
  const seenNames = new Set();
  try {
    if (zip.entryCount > MAX_MCP_ZIP_ENTRIES) throw new Error('mcp_zip_too_many_entries');
    for await (const entry of zip.eachEntry()) {
      const entryName = safeZipEntryName(entry.fileName);
      const key = packagePathKey(entryName);
      if (seenNames.has(key)) throw new Error(`mcp_zip_entry_duplicate:${entryName}`);
      seenNames.add(key);
      if ((entry.generalPurposeBitFlag & 1) || ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) {
        throw new Error(`mcp_zip_entry_unsafe:${entryName}`);
      }
      if (![0, 8].includes(entry.compressionMethod)) throw new Error(`mcp_zip_method_unsupported:${entry.compressionMethod}`);
      entries.push({
        name: entryName,
        directory: entry.fileName.endsWith('/'),
        uncompressedSize: entry.uncompressedSize,
        stream: () => checkedZipStream(zip, entry),
        // Only JSON metadata needed to identify the package is buffered.
        read: async () => {
          const chunks = [];
          for await (const bytes of checkedZipStream(zip, entry)) chunks.push(bytes);
          return Buffer.concat(chunks);
        }
      });
    }
    return { entries, close: () => zip.close() };
  } catch (err) {
    zip.close();
    if (/invalid relative path|absolute path|invalid characters in fileName/.test(String(err?.message))) {
      throw new Error(`mcp_zip_entry_unsafe:${err.message}`);
    }
    throw err;
  }
}

function commonTopLevel(entries) {
  const names = entries
    .map((entry) => entry.name)
    .filter((name) => name && name !== MCP_PACKAGE_MANIFEST);
  const topLevels = [...new Set(names.map((name) => name.split('/')[0]).filter(Boolean))];
  if (topLevels.length !== 1) return '';
  const top = `${topLevels[0]}/`;
  const hasRootManifest = entries.some((entry) => entry.name === MCP_PACKAGE_MANIFEST);
  return hasRootManifest ? '' : top;
}

function normalizedZipEntries(entries) {
  const stripPrefix = commonTopLevel(entries);
  return entries
    .filter((entry) => !stripPrefix || entry.name.startsWith(stripPrefix))
    .map((entry) => ({ ...entry, name: stripPrefix ? entry.name.slice(stripPrefix.length) : entry.name }))
    .filter((entry) => entry.name);
}

async function extractZipEntries(entries, targetDir) {
  if (!entries.length) throw new Error('mcp_zip_empty');
  fs.mkdirSync(targetDir, { recursive: true });
  let fileCount = 0;
  for (const entry of entries) {
    const name = entry.name;
    const target = ensureInside(targetDir, path.join(targetDir, ...name.split('/')));
    if (entry.directory || name.endsWith('/')) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const output = fs.createWriteStream(target, { flags: 'wx' });
    const closed = new Promise<void>((resolve) => output.once('close', resolve));
    try {
      await pipeline(entry.stream(), output);
    } finally {
      // Windows cannot remove a failed installation while its output handle is still open.
      output.destroy();
      await closed;
    }
    fileCount += 1;
  }
  if (!fileCount) throw new Error('mcp_zip_no_files');
  return { fileCount };
}

async function extractZipTo(zipPath, targetDir) {
  const archive = await parseZipEntries(zipPath);
  try {
    return await extractZipEntries(normalizedZipEntries(archive.entries), targetDir);
  } finally {
    archive.close();
  }
}

function parsePackageJson(text, filePath) {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new Error(`mcp_json_invalid:${path.basename(filePath)}:${err?.message || err}`);
  }
}

function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return parsePackageJson(fs.readFileSync(filePath, 'utf8'), filePath);
}

function parseManifestInput(input) {
  if (typeof input === 'string') {
    try {
      return JSON.parse(input.replace(/^\uFEFF/, ''));
    } catch (err) {
      throw new Error(`mcp_manifest_json_invalid:${err?.message || err}`);
    }
  }
  const raw = asObject(input);
  if (!Object.keys(raw).length) throw new Error('mcp_manifest_required');
  return raw;
}

function findFileByParts(root, parts, depth = 2) {
  const direct = path.join(root, ...parts);
  if (fs.existsSync(direct)) return direct;
  if (depth <= 0) return '';
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return '';
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = findFileByParts(path.join(root, entry.name), parts, depth - 1);
    if (found) return found;
  }
  return '';
}

function resolveNodeCommand() {
  const explicit = String(process.env.npm_node_execpath || '').trim();
  if (explicit && fs.existsSync(explicit) && /^node(?:\.exe)?$/i.test(path.basename(explicit))) return explicit;
  const pathExt = process.platform === 'win32' ? '.exe' : '';
  const candidates = process.platform === 'win32'
    ? [
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'nodejs', 'node.exe')
      ]
    : ['/usr/local/bin/node', '/usr/bin/node'];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(dir, `node${pathExt}`);
    if (fs.existsSync(candidate)) return candidate;
  }
  return process.platform === 'win32' ? 'node.exe' : 'node';
}

function resolvePythonCommand() {
  const resolved = resolvePython('');
  if (resolved) return resolved;
  return process.platform === 'win32' ? 'python.exe' : 'python3';
}

function templateValue(value, packageRoot) {
  const text = String(value || '');
  return text
    .replaceAll('{packageRoot}', packageRoot)
    .replaceAll('${packageRoot}', packageRoot)
    .replaceAll('{node}', resolveNodeCommand())
    .replaceAll('${node}', resolveNodeCommand())
    .replaceAll('{python}', resolvePythonCommand())
    .replaceAll('${python}', resolvePythonCommand());
}

function templateObjectValues(value, packageRoot) {
  const raw = asObject(value);
  const out = {};
  for (const [key, entry] of Object.entries(raw)) {
    out[key] = templateValue(entry, packageRoot);
  }
  return out;
}

function detectPlaywrightPackage(packageRoot) {
  const cliPath = findFileByParts(packageRoot, ['node_modules', '@playwright', 'mcp', 'cli.js'], 3);
  if (!cliPath) return null;
  const browserRoot = findFileByParts(packageRoot, ['node_modules', 'playwright-core', '.local-browsers'], 3);
  if (!browserRoot || !fs.statSync(browserRoot).isDirectory()) {
    throw new Error('mcp_playwright_browsers_missing');
  }
  const pkg = readJsonFile(path.join(path.dirname(cliPath), 'package.json')) || {};
  return {
    packageId: 'playwright',
    title: 'Playwright MCP',
    version: String(pkg.version || '0.0.0'),
    kind: 'playwright',
    server: {
      id: 'playwright',
      title: 'Playwright MCP',
      enabled: true,
      type: 'stdio',
      command: resolveNodeCommand(),
      args: [cliPath, '--browser', 'chromium', '--headless'],
      cwd: packageRoot,
      env: {
        PLAYWRIGHT_BROWSERS_PATH: '0',
        PLAYWRIGHT_SKIP_BROWSER_GC: '1'
      },
      autoApproveReadOnly: false
    }
  };
}

function detectPrivateAirgapDocsPackage(packageRoot) {
  const serverPath = findFileByParts(packageRoot, ['private_mcp', 'airgap_docs', 'server.py'], 3);
  if (!serverPath) return null;
  const dbPath = findFileByParts(packageRoot, ['private_mcp', 'airgap_docs', 'seed', 'docs.sqlite'], 3)
    || path.join(packageRoot, 'private_mcp', 'airgap_docs', 'seed', 'docs.sqlite');
  return {
    packageId: 'private_airgap_docs',
    title: 'Private Airgap Docs MCP',
    version: '0.5.22',
    kind: 'private-airgap-docs',
    server: {
      id: 'private_airgap_docs',
      title: 'Private Airgap Docs MCP',
      enabled: true,
      type: 'stdio',
      command: resolvePythonCommand(),
      args: ['-m', 'private_mcp.airgap_docs.server'],
      cwd: packageRoot,
      env: {
        PYTHONPATH: packageRoot,
        PRIVATE_AIRGAP_DOCS_DB: dbPath
      },
      envFromHost: ['PATH'],
      allowTools: ['list_libraries', 'resolve_library_id', 'query_docs'],
      autoApproveReadOnly: true
    }
  };
}

function titleFromIdentifier(value) {
  return String(value || '')
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .slice(0, 128);
}

function manifestServerEntries(manifest) {
  const raw = asObject(manifest);
  if (raw.server && typeof raw.server === 'object' && !Array.isArray(raw.server)) {
    return [{
      packageId: raw.id || raw.packageId || raw.server.id,
      packageTitle: raw.title,
      version: raw.version,
      serverId: raw.server.id || raw.id || raw.packageId,
      server: raw.server
    }];
  }
  if (raw.command) {
    return [{
      packageId: raw.id || raw.packageId,
      packageTitle: raw.title,
      version: raw.version,
      serverId: raw.id || raw.packageId,
      server: raw
    }];
  }
  const serverMap = asObject(raw.mcpServers || raw.mcp_servers || raw.servers || raw);
  return Object.entries(serverMap)
    .map(([id, value]) => ({ id, server: asObject(value) }))
    .filter(({ server }) => server.command)
    .map(({ id, server }) => ({
      packageId: raw.id || raw.packageId || id,
      packageTitle: raw.title,
      version: raw.version,
      serverId: id,
      server
    }));
}

function normalizeManifestPackage(manifest, packageRoot) {
  const entries = manifestServerEntries(manifest);
  if (!entries.length) throw new Error('mcp_manifest_server_command_required');
  if (entries.length > 1) throw new Error('mcp_manifest_multiple_servers_unsupported');
  const entry = entries[0];
  const rawServer = asObject(entry.server);
  const packageId = normalizeIdentifier(entry.packageId || entry.serverId || rawServer.id, 'mcp_package');
  const serverId = normalizeIdentifier(rawServer.id || entry.serverId || packageId, packageId);
  const title = String(entry.packageTitle || rawServer.title || titleFromIdentifier(serverId) || serverId).trim().slice(0, 128) || serverId;
  const version = String(entry.version || '0.0.0').trim().slice(0, 64) || '0.0.0';
  const command = templateValue(rawServer.command || '', packageRoot).trim();
  const rawDiscoveryTimeout = rawServer.discoveryTimeoutMs ?? rawServer.discovery_timeout_ms;
  const discoveryTimeout = rawDiscoveryTimeout == null || rawDiscoveryTimeout === ''
    ? 0
    : Math.max(1000, Math.min(60000, Math.floor(Number(rawDiscoveryTimeout))));
  if (rawDiscoveryTimeout != null && rawDiscoveryTimeout !== '' && !Number.isFinite(Number(rawDiscoveryTimeout))) {
    throw new Error('mcp_manifest_discovery_timeout_invalid');
  }
  if (!command) throw new Error('mcp_manifest_server_command_required');
  return {
    packageId,
    title,
    version,
    kind: 'manifest',
    server: {
      id: serverId,
      title: String(rawServer.title || title).trim().slice(0, 128) || title,
      enabled: rawServer.enabled !== false,
      type: 'stdio',
      command,
      args: asArray(rawServer.args).map((arg) => templateValue(arg, packageRoot)),
      cwd: templateValue(rawServer.cwd || packageRoot, packageRoot),
      env: templateObjectValues(rawServer.env, packageRoot),
      envFromHost: asArray(rawServer.envFromHost || rawServer.env_from_host).map(String).filter(Boolean),
      allowTools: asArray(rawServer.allowTools || rawServer.allow_tools).map(String).filter(Boolean),
      denyTools: asArray(rawServer.denyTools || rawServer.deny_tools).map(String).filter(Boolean),
      autoApproveReadOnly: rawServer.autoApproveReadOnly === true || rawServer.auto_approve_read_only === true,
      ragSearchEnabled: rawServer.ragSearchEnabled !== false && rawServer.rag_search_enabled !== false,
      ...(discoveryTimeout ? { discoveryTimeoutMs: discoveryTimeout } : {})
    }
  };
}

function detectMcpPackage(packageRoot) {
  const manifest = readJsonFile(path.join(packageRoot, MCP_PACKAGE_MANIFEST));
  if (manifest) return normalizeManifestPackage(manifest, packageRoot);
  const privateAirgapDocs = detectPrivateAirgapDocsPackage(packageRoot);
  if (privateAirgapDocs) return privateAirgapDocs;
  const playwright = detectPlaywrightPackage(packageRoot);
  if (playwright) return playwright;
  throw new Error('mcp_package_manifest_or_playwright_required');
}

function packagePathKey(name) {
  return process.platform === 'win32' ? name.toLowerCase() : name;
}

async function identifyZipPackage(entries, packageRoot) {
  if (!entries.length) throw new Error('mcp_zip_empty');
  const files = new Map<string, any>(entries.filter((entry) => !entry.directory).map((entry) => [packagePathKey(entry.name), entry]));
  const manifest = files.get(MCP_PACKAGE_MANIFEST);
  if (manifest) {
    const parsed = parsePackageJson((await manifest.read()).toString('utf8'), manifest.name);
    if (parsed) return normalizeManifestPackage(parsed, packageRoot);
  }

  // Preserve legacy packages without a manifest, including their three-level search limit.
  const names = [...files.keys()].sort();
  const findFile = (suffix) => files.get(suffix) || files.get(names.find((name) => {
    if (!name.endsWith(`/${suffix}`)) return false;
    return name.slice(0, -(suffix.length + 1)).split('/').length <= 3;
  }));
  if (findFile('private_mcp/airgap_docs/server.py')) {
    return { packageId: 'private_airgap_docs', version: '0.5.22' };
  }
  const playwright = findFile('node_modules/@playwright/mcp/cli.js');
  if (playwright) {
    const packageJson = files.get(packagePathKey(path.posix.join(path.posix.dirname(playwright.name), 'package.json')));
    const pkg = packageJson ? parsePackageJson((await packageJson.read()).toString('utf8'), packageJson.name) : {};
    return { packageId: 'playwright', version: String(pkg?.version || '0.0.0') };
  }
  throw new Error('mcp_package_manifest_or_playwright_required');
}

function createMcpPackageRoot(packagesRoot, detected, hash) {
  const finalName = [
    sanitizePathPart(detected.packageId, 'mcp'),
    sanitizePathPart(detected.version, '0.0.0'),
    hash
  ].join('-');
  const finalRoot = ensureInside(packagesRoot, path.join(packagesRoot, finalName));
  try {
    fs.mkdirSync(finalRoot);
    return finalRoot;
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
    // A running MCP may hold this directory or its executable open on Windows.
    // Reserve a new final path atomically and leave every existing installation intact.
    return fs.mkdtempSync(`${finalRoot}-`);
  }
}

function cleanupIncompletePackage(packagesRoot, packageRoot) {
  if (path.dirname(path.resolve(packageRoot)) !== path.resolve(packagesRoot)) return;
  try {
    fs.rmSync(packageRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // A failed cleanup must not hide the installation error or affect an older package.
  }
}

function cloneConfig(config) {
  return JSON.parse(JSON.stringify(config || {}));
}

function normalizedMcpConfig(config) {
  const next = cloneConfig(config);
  next.agentic = asObject(next.agentic);
  const current = asObject(next.agentic.mcp);
  next.agentic.mcp = {
    ...current,
    enabled: current.enabled === true,
    discoveryTimeoutMs: Number(current.discoveryTimeoutMs || current.discovery_timeout_ms || 5000),
    callTimeoutMs: Number(current.callTimeoutMs || current.call_timeout_ms || 300000),
    cacheTtlMs: Number(current.cacheTtlMs || current.cache_ttl_ms || 30000),
    servers: asArray(current.servers)
  };
  return next;
}

function upsertMcpServerConfig(config, server) {
  const next = normalizedMcpConfig(config);
  next.agentic.mcp.enabled = true;
  const id = String(server?.id || '').trim();
  if (!id) throw new Error('mcp_server_id_required');
  next.agentic.mcp.servers = [
    ...asArray(next.agentic.mcp.servers).filter((row) => String(row?.id || row?.name || '').trim() !== id),
    server
  ];
  return next;
}

function setMcpEnabledConfig(config, enabled) {
  const next = normalizedMcpConfig(config);
  next.agentic.mcp.enabled = enabled === true;
  return next;
}

function setMcpServerEnabledConfig(config, serverId, enabled, ssh = false) {
  const id = String(serverId || '').trim();
  if (!id) throw new Error('mcp_server_id_required');
  const next = normalizedMcpConfig(config);
  let found = false;
  next.agentic.mcp.servers = asArray(next.agentic.mcp.servers).map((server) => {
    if (String(server?.id || server?.name || '').trim() !== id) return server;
    found = true;
    if (ssh) {
      if (!['crowbett', 'serena'].includes(id)) throw new Error('ssh_mcp_unknown');
      return { ...server, sshEnabled: enabled === true };
    }
    return { ...server, enabled: enabled === true };
  });
  if (!found) throw new Error(`mcp_server_not_found:${id}`);
  return next;
}

function setMcpServerRagSearchEnabledConfig(config, serverId, enabled) {
  const id = String(serverId || '').trim();
  if (!id) throw new Error('mcp_server_id_required');
  const next = normalizedMcpConfig(config);
  let found = false;
  next.agentic.mcp.servers = asArray(next.agentic.mcp.servers).map((server) => {
    if (String(server?.id || server?.name || '').trim() !== id) return server;
    found = true;
    return { ...server, ragSearchEnabled: enabled === true };
  });
  if (!found) throw new Error(`mcp_server_not_found:${id}`);
  return next;
}

function removeMcpServerConfig(dataRoot, config, serverId) {
  const id = String(serverId || '').trim();
  if (!id) throw new Error('mcp_server_id_required');
  const next = normalizedMcpConfig(config);
  const previous = asArray(next.agentic.mcp.servers)
    .find((server) => String(server?.id || server?.name || '').trim() === id) || null;
  next.agentic.mcp.servers = asArray(next.agentic.mcp.servers)
    .filter((server) => String(server?.id || server?.name || '').trim() !== id);
  const previousPackageRoot = packageRootFromServer(dataRoot, previous);
  const packageStillReferenced = previousPackageRoot && asArray(next.agentic.mcp.servers)
    .some((server) => packageRootFromServer(dataRoot, server) === previousPackageRoot);
  const packageDir = previousPackageRoot && !packageStillReferenced ? previousPackageRoot : '';
  return { config: next, packageDir };
}

function packageRootFromServer(dataRoot, server) {
  const cwd = String(server?.cwd || '').trim();
  if (!cwd) return '';
  const packagesRoot = mcpPackagesRoot(dataRoot);
  const resolvedRoot = path.resolve(packagesRoot);
  const resolvedCwd = path.resolve(resolvePortableBaseDir(), cwd);
  if (resolvedCwd === resolvedRoot || !pathInside(resolvedRoot, resolvedCwd)) return '';
  const relative = path.relative(resolvedRoot, resolvedCwd);
  const firstPart = relative.split(path.sep).filter(Boolean)[0];
  if (!firstPart) return '';
  const packageRoot = path.join(resolvedRoot, firstPart);
  return fs.existsSync(path.join(packageRoot, INSTALL_METADATA_FILE)) ? packageRoot : '';
}

function readInstallMetadata(dir) {
  try {
    return readJsonFile(path.join(dir, INSTALL_METADATA_FILE)) || null;
  } catch {
    return null;
  }
}

function listManagedPackages(dataRoot) {
  const root = mcpPackagesRoot(dataRoot);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.tmp-'))
    .flatMap((entry) => {
      const dir = path.join(root, entry.name);
      const metadata = readInstallMetadata(dir);
      if (!metadata) return [];
      return [{
        id: metadata.packageId || entry.name,
        title: metadata.title || metadata.packageId || entry.name,
        version: metadata.version || '',
        kind: metadata.kind || '',
        serverId: metadata.serverId || '',
        dir,
        installedAt: metadata.installedAt || '',
        sourceZip: metadata.sourceZip || ''
      }];
    });
}

function listMcpInstallations(dataRoot, config) {
  const mcp = asObject(asObject(config).agentic?.mcp);
  const servers = asArray(mcp.servers);
  const packages = listManagedPackages(dataRoot);
  const installed = servers.map((server) => {
    const packageRoot = packageRootFromServer(dataRoot, server);
    const metadata = packageRoot ? readInstallMetadata(packageRoot) : null;
    return {
      id: String(server?.id || server?.name || ''),
      title: String(server?.title || server?.id || ''),
      enabled: server?.enabled === true,
      type: String(server?.type || 'stdio'),
      command: String(server?.command || ''),
      args: asArray(server?.args).map(String),
      cwd: String(server?.cwd || ''),
      envFromHost: asArray(server?.envFromHost || server?.env_from_host).map(String),
      autoApproveReadOnly: server?.autoApproveReadOnly === true || server?.auto_approve_read_only === true,
      ragSearchEnabled: server?.ragSearchEnabled !== false && server?.rag_search_enabled !== false,
      discoveryTimeoutMs: Number(server?.discoveryTimeoutMs || server?.discovery_timeout_ms || 0),
      managed: Boolean(packageRoot),
      packageId: metadata?.packageId || '',
      packageVersion: metadata?.version || '',
      packageRoot
    };
  });
  return {
    ok: true,
    enabled: mcp.enabled === true,
    installed,
    packages
  };
}

async function installMcpZipPackage(dataRoot, config, zipPath) {
  const sourceZip = String(zipPath || '').trim();
  if (!sourceZip) throw new Error('mcp_zip_path_required');
  if (!fs.existsSync(sourceZip)) throw new Error('mcp_zip_not_found');
  const packagesRoot = mcpPackagesRoot(dataRoot);
  fs.mkdirSync(packagesRoot, { recursive: true });
  const archive = await parseZipEntries(sourceZip);
  let finalRoot = '';
  try {
    const hasher = crypto.createHash('sha256');
    await pipeline(fs.createReadStream(sourceZip), hasher);
    const hash = hasher.digest('hex').slice(0, 12);
    const entries = normalizedZipEntries(archive.entries);
    const preflight = await identifyZipPackage(entries, packagesRoot);
    finalRoot = createMcpPackageRoot(packagesRoot, preflight, hash);
    // Only this installer may publish the completion marker after all files validate.
    const extracted = await extractZipEntries(entries.filter((entry) => packagePathKey(entry.name) !== INSTALL_METADATA_FILE), finalRoot);
    const detected = detectMcpPackage(finalRoot);
    const metadata = {
      packageId: detected.packageId,
      title: detected.title,
      version: detected.version,
      kind: detected.kind,
      serverId: detected.server.id,
      installedAt: new Date().toISOString(),
      sourceZip,
      hash,
      files: extracted.fileCount
    };
    fs.writeFileSync(path.join(finalRoot, INSTALL_METADATA_FILE), JSON.stringify(metadata, null, 2), 'utf8');
    return {
      ok: true,
      config: upsertMcpServerConfig(config, detected.server),
      installation: {
        ...metadata,
        dir: finalRoot
      },
      server: detected.server
    };
  } catch (err) {
    if (finalRoot) cleanupIncompletePackage(packagesRoot, finalRoot);
    throw err;
  } finally {
    archive.close();
  }
}

function installMcpManifestPackage(dataRoot, config, manifestInput) {
  const manifest = parseManifestInput(manifestInput);
  const manifestText = JSON.stringify(manifest, null, 2);
  const packagesRoot = mcpPackagesRoot(dataRoot);
  fs.mkdirSync(packagesRoot, { recursive: true });
  const hash = crypto.createHash('sha256').update(manifestText).digest('hex').slice(0, 12);
  const preflight = normalizeManifestPackage(manifest, packagesRoot);
  const finalRoot = createMcpPackageRoot(packagesRoot, preflight, hash);
  try {
    fs.writeFileSync(path.join(finalRoot, MCP_PACKAGE_MANIFEST), manifestText, 'utf8');
    const detected = normalizeManifestPackage(manifest, finalRoot);
    const metadata = {
      packageId: detected.packageId,
      title: detected.title,
      version: detected.version,
      kind: 'manifest',
      serverId: detected.server.id,
      installedAt: new Date().toISOString(),
      source: 'manifest',
      sourceZip: '',
      hash,
      files: 1
    };
    fs.writeFileSync(path.join(finalRoot, INSTALL_METADATA_FILE), JSON.stringify(metadata, null, 2), 'utf8');
    return {
      ok: true,
      config: upsertMcpServerConfig(config, detected.server),
      installation: {
        ...metadata,
        dir: finalRoot
      },
      server: detected.server
    };
  } catch (err) {
    cleanupIncompletePackage(packagesRoot, finalRoot);
    throw err;
  }
}

module.exports = {
  extractZipTo,
  installMcpManifestPackage,
  installMcpZipPackage,
  listMcpInstallations,
  removeMcpServerConfig,
  setMcpEnabledConfig,
  setMcpServerEnabledConfig,
  setMcpServerRagSearchEnabledConfig,
  upsertMcpServerConfig,
  __test: {
    detectMcpPackage,
    installMcpManifestPackage,
    normalizeManifestPackage,
    extractZipTo,
    parseZipEntries,
    safeZipEntryName
  }
};
