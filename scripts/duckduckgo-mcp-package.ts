const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const {
  extractZipBuffer,
  readZipEntries,
  writeZipFromDirectory
} = require('./zip-archive');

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
const ARTIFACT_NAME = 'PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip';
const PACKAGE_RESOURCES_ROOT = path.join(
  PROJECT_ROOT,
  'resources',
  'mcp',
  'duckduckgo'
);
const DOWNLOAD_CACHE_ROOT = path.join(
  os.tmpdir(),
  'personalarchive-duckduckgo-mcp-cache-v1'
);
const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024;
const LICENSE_BASENAME_PATTERN = /^(license|licence|copying|copyright|notice|authors)(?:[._-].*)?$/i;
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
  const upstreamSearchBaseUrl = /^    BASE_URL = "https:\/\/html\.duckduckgo\.com\/html"$/gm;
  if (countMatches(text, upstreamSearchBaseUrl) !== 1) {
    throw new Error('duckduckgo_upstream_shape_changed');
  }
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
    // DuckDuckGo's HTML search form submits POST requests to the trailing-slash path.
    .replace(upstreamSearchBaseUrl, '    BASE_URL = "https://html.duckduckgo.com/html/"')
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

function requestHttpsBuffer(url, redirectCount = 0, deadline = Date.now() + 120000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      reject(new Error(`download_url_invalid:${url}`));
      return;
    }
    if (parsed.protocol !== 'https:') {
      reject(new Error(`download_https_required:${url}`));
      return;
    }
    if (redirectCount > 5) {
      reject(new Error(`download_redirect_limit:${url}`));
      return;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      reject(new Error(`download_timeout:${url}`));
      return;
    }
    const request = https.get(parsed, {
      headers: {
        'User-Agent': 'PersonalArchive-DuckDuckGo-MCP-Builder/0.6.20',
        Accept: 'application/octet-stream'
      }
    }, (response) => {
      const status = Number(response.statusCode || 0);
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        let nextUrl;
        try {
          nextUrl = new URL(response.headers.location, parsed).toString();
        } catch {
          reject(new Error(`download_redirect_invalid:${url}`));
          return;
        }
        requestHttpsBuffer(nextUrl, redirectCount + 1, deadline)
          .then(resolve, reject);
        return;
      }
      if (status < 200 || status >= 300) {
        response.resume();
        reject(new Error(`download_http_status:${status}:${url}`));
        return;
      }
      const chunks = [];
      let bytes = 0;
      response.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX_DOWNLOAD_BYTES) {
          response.destroy(new Error(`download_too_large:${url}`));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', reject);
    });
    request.setTimeout(Math.min(30000, remaining), () => {
      request.destroy(new Error(`download_timeout:${url}`));
    });
    request.on('error', reject);
  });
}

async function downloadVerified(row, cacheRoot = DOWNLOAD_CACHE_ROOT) {
  const targetRoot = path.resolve(cacheRoot);
  fs.mkdirSync(targetRoot, { recursive: true });
  const finalPath = path.join(targetRoot, row.filename);
  const partialPath = `${finalPath}.partial`;
  if (fs.existsSync(finalPath)) {
    const cached = fs.readFileSync(finalPath);
    try {
      assertSha256(cached, row.sha256, row.filename);
      return finalPath;
    } catch {
      fs.rmSync(finalPath, { force: true });
    }
  }
  try {
    const data = await requestHttpsBuffer(row.url);
    fs.writeFileSync(partialPath, data);
    assertSha256(data, row.sha256, row.filename);
    fs.renameSync(partialPath, finalPath);
    return finalPath;
  } catch (err) {
    fs.rmSync(partialPath, { force: true });
    throw err;
  }
}

function parseMetadata(value) {
  const fields: any = {};
  for (const line of String(value || '').split(/\r?\n/)) {
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(fields, key)) {
      fields[key] = line.slice(separator + 1).trim();
    }
  }
  return fields;
}

function relativeFileKeys(root) {
  const keys = new Set();
  if (!fs.existsSync(root)) return keys;
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) {
        keys.add(path.relative(root, fullPath).split(path.sep).join('/').toLowerCase());
      }
    }
  };
  visit(root);
  return keys;
}

function wheelTargetName(entryName) {
  const dataMatch = String(entryName).match(
    /^[^/]+\.data\/(purelib|platlib)\/(.+)$/i
  );
  if (dataMatch) return dataMatch[2];
  if (/^[^/]+\.data\/scripts\//i.test(String(entryName))) {
    return null;
  }
  if (/^[^/]+\.data\/(headers|data)\//i.test(String(entryName))) {
    throw new Error(`wheel_install_scheme_unsupported:${entryName}`);
  }
  return String(entryName);
}

function installWheel(wheelPath, sitePackages) {
  const entries = readZipEntries(fs.readFileSync(wheelPath));
  const metadataEntries = entries.filter(
    (entry) => !entry.directory && /\.dist-info\/METADATA$/i.test(entry.name)
  );
  if (metadataEntries.length !== 1) {
    throw new Error(`wheel_metadata_invalid:${path.basename(wheelPath)}`);
  }
  const metadata = parseMetadata(metadataEntries[0].data.toString('utf8'));
  const name = String(metadata.name || '').trim();
  const version = String(metadata.version || '').trim();
  if (!name || !version) {
    throw new Error(`wheel_metadata_invalid:${path.basename(wheelPath)}`);
  }
  const distInfoRoot = metadataEntries[0].name.slice(
    0,
    metadataEntries[0].name.length - 'METADATA'.length
  );
  const existingKeys = relativeFileKeys(sitePackages);
  const files = [];
  const licenseFiles = [];
  for (const entry of entries) {
    if (entry.directory || entry.name.endsWith('/')) continue;
    const targetName = wheelTargetName(entry.name);
    if (!targetName) continue;
    const normalizedTarget = path.posix.normalize(targetName);
    if (
      !normalizedTarget
      || normalizedTarget === '..'
      || normalizedTarget.startsWith('../')
      || normalizedTarget.startsWith('/')
      || /^[A-Za-z]:/.test(normalizedTarget)
    ) {
      throw new Error(`wheel_path_unsafe:${entry.name}`);
    }
    const key = normalizedTarget.toLowerCase();
    if (existingKeys.has(key)) throw new Error(`wheel_target_duplicate:${normalizedTarget}`);
    existingKeys.add(key);
    const targetPath = path.resolve(
      sitePackages,
      ...normalizedTarget.split('/')
    );
    const siteRoot = path.resolve(sitePackages);
    if (!targetPath.startsWith(siteRoot + path.sep)) {
      throw new Error(`wheel_path_unsafe:${entry.name}`);
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, entry.data);
    files.push(normalizedTarget);
    if (
      entry.name.startsWith(distInfoRoot)
      && LICENSE_BASENAME_PATTERN.test(path.posix.basename(entry.name))
      && entry.data.length > 0
    ) {
      licenseFiles.push(normalizedTarget);
    }
  }
  if (!licenseFiles.length) throw new Error(`wheel_license_missing:${name}`);
  return { name, version, files, licenseFiles };
}

function copyPackageResource(filename, packageRoot) {
  const source = path.join(PACKAGE_RESOURCES_ROOT, filename);
  if (!fs.existsSync(source)) throw new Error(`duckduckgo_resource_missing:${filename}`);
  fs.copyFileSync(source, path.join(packageRoot, filename));
}

function safeLicenseDirectoryName(name, version) {
  return `${normalizeDistributionName(name)}-${String(version || '').replace(/[^A-Za-z0-9._-]+/g, '-')}`;
}

function copyWheelLicenses(
  row,
  installResult,
  sitePackages,
  licensePackagesRoot
) {
  const directoryName = safeLicenseDirectoryName(row.name, row.version);
  const targetRoot = path.join(licensePackagesRoot, directoryName);
  fs.mkdirSync(targetRoot, { recursive: true });
  const copied = [];
  const usedNames = new Set();
  for (const relativePath of installResult.licenseFiles) {
    const sourcePath = path.join(sitePackages, ...relativePath.split('/'));
    let filename = path.basename(relativePath);
    let counter = 2;
    while (usedNames.has(filename.toLowerCase())) {
      const extension = path.extname(filename);
      const stem = path.basename(filename, extension);
      filename = `${stem}-${counter}${extension}`;
      counter += 1;
    }
    usedNames.add(filename.toLowerCase());
    fs.copyFileSync(sourcePath, path.join(targetRoot, filename));
    copied.push(`python-packages/${directoryName}/${filename}`);
  }
  return copied;
}

function writeThirdPartyNotices(lock, licenseRows, targetPath) {
  const lines = [
    'PersonalArchive DuckDuckGo MCP - Third-Party Notices',
    '',
    'Python dependencies are installed from the locked wheels below. The installed',
    'DuckDuckGo MCP server includes the search URL and tool annotation adjustments',
    'documented in the package README.',
    ''
  ];
  for (const row of lock.wheels) {
    const copied = licenseRows.get(row.filename) || [];
    lines.push(
      `Package: ${row.name}`,
      `Version: ${row.version}`,
      `Wheel: ${row.filename}`,
      `SHA-256: ${row.sha256}`,
      `Source: ${row.url}`,
      'License files:'
    );
    for (const licensePath of copied) lines.push(`- ${licensePath}`);
    lines.push('');
  }
  fs.writeFileSync(targetPath, `${lines.join('\n')}\n`, 'utf8');
}

function assertStagedPython(packageRoot) {
  const pythonExe = path.join(packageRoot, 'python', 'python.exe');
  const script = [
    'import sys',
    'import curl_cffi',
    'import duckduckgo_mcp_server',
    'import mcp',
    'print(sys.version)'
  ].join('; ');
  const result = spawnSync(pythonExe, ['-I', '-B', '-c', script], {
    cwd: packageRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8'
    },
    timeout: 120000,
    windowsHide: true
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      `embedded_python_import_failed:${String(result.error?.message || result.stderr || result.stdout || result.status)}`
    );
  }
  if (!String(result.stdout || '').trim().startsWith('3.13.14')) {
    throw new Error(`embedded_python_version_invalid:${String(result.stdout || '').trim()}`);
  }
}

async function buildDuckDuckGoMcpPackage(options: any = {}) {
  if (
    !options.allowCrossBuild
    && (process.platform !== 'win32' || process.arch !== 'x64')
  ) {
    throw new Error(`duckduckgo_mcp_platform_required:${process.platform}-${process.arch}`);
  }
  const lock = loadDuckDuckGoLock(options.lockPath);
  const cacheRoot = path.resolve(options.cacheRoot || DOWNLOAD_CACHE_ROOT);
  const outputPath = path.resolve(
    options.outputPath || path.join(PROJECT_ROOT, 'dist', ARTIFACT_NAME)
  );
  if (options.clean === true) fs.rmSync(outputPath, { force: true });
  const stageRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), 'personalarchive-ddg-mcp-build-')
  );
  const packageRoot = path.join(stageRoot, 'duckduckgo-mcp');
  try {
    fs.mkdirSync(packageRoot, { recursive: true });
    const pythonArchive = await downloadVerified(lock.python, cacheRoot);
    const wheelPaths = [];
    for (const row of lock.wheels) {
      wheelPaths.push(await downloadVerified(row, cacheRoot));
    }

    const pythonRoot = path.join(packageRoot, 'python');
    extractZipBuffer(fs.readFileSync(pythonArchive), pythonRoot);
    for (const required of [
      'python.exe',
      'python313.dll',
      'python313.zip',
      'python313._pth',
      'LICENSE.txt'
    ]) {
      if (!fs.existsSync(path.join(pythonRoot, required))) {
        throw new Error(`embedded_python_file_missing:${required}`);
      }
    }
    fs.writeFileSync(
      path.join(pythonRoot, 'python313._pth'),
      [
        'python313.zip',
        '.',
        'Lib',
        'Lib\\site-packages',
        'import site',
        ''
      ].join('\n'),
      'utf8'
    );

    const sitePackages = path.join(pythonRoot, 'Lib', 'site-packages');
    fs.mkdirSync(sitePackages, { recursive: true });
    const installResults = new Map();
    for (let index = 0; index < lock.wheels.length; index += 1) {
      const row = lock.wheels[index];
      const installed = installWheel(wheelPaths[index], sitePackages);
      if (
        normalizeDistributionName(installed.name)
          !== normalizeDistributionName(row.name)
        || installed.version !== row.version
      ) {
        throw new Error(`wheel_metadata_lock_mismatch:${row.filename}`);
      }
      installResults.set(row.filename, installed);
    }

    const serverPath = path.join(
      sitePackages,
      'duckduckgo_mcp_server',
      'server.py'
    );
    if (!fs.existsSync(serverPath)) throw new Error('duckduckgo_server_source_missing');
    fs.writeFileSync(
      serverPath,
      patchDuckDuckGoServer(fs.readFileSync(serverPath, 'utf8')),
      'utf8'
    );

    copyPackageResource('mcp-package.json', packageRoot);
    copyPackageResource('launcher.py', packageRoot);
    copyPackageResource('README.md', packageRoot);

    const licensesRoot = path.join(packageRoot, 'licenses');
    const licensePackagesRoot = path.join(licensesRoot, 'python-packages');
    fs.mkdirSync(licensePackagesRoot, { recursive: true });
    fs.copyFileSync(
      path.join(pythonRoot, 'LICENSE.txt'),
      path.join(licensesRoot, 'Python-LICENSE.txt')
    );
    const licenseRows = new Map();
    for (const row of lock.wheels) {
      licenseRows.set(
        row.filename,
        copyWheelLicenses(
          row,
          installResults.get(row.filename),
          sitePackages,
          licensePackagesRoot
        )
      );
    }
    const upstream = lock.wheels.find(
      (row) => normalizeDistributionName(row.name) === 'duckduckgo-mcp-server'
    );
    const upstreamLicenses = licenseRows.get(upstream.filename) || [];
    if (!upstreamLicenses.length) {
      throw new Error('wheel_license_missing:duckduckgo-mcp-server');
    }
    fs.copyFileSync(
      path.join(
        licensesRoot,
        ...upstreamLicenses[0].split('/')
      ),
      path.join(licensesRoot, 'duckduckgo-mcp-server-LICENSE.txt')
    );
    writeThirdPartyNotices(
      lock,
      licenseRows,
      path.join(licensesRoot, 'THIRD-PARTY-NOTICES.txt')
    );

    assertStagedPython(packageRoot);
    writeZipFromDirectory(packageRoot, outputPath, 'duckduckgo-mcp');
    const stat = fs.statSync(outputPath);
    if (stat.size >= 256 * 1024 * 1024) {
      throw new Error('duckduckgo_mcp_zip_too_large');
    }
    const sha256 = crypto
      .createHash('sha256')
      .update(fs.readFileSync(outputPath))
      .digest('hex');
    return {
      artifactPath: outputPath,
      bytes: stat.size,
      sha256,
      pythonVersion: '3.13.14',
      serverVersion: '0.5.0',
      wheelCount: 42
    };
  } finally {
    fs.rmSync(stageRoot, { recursive: true, force: true });
  }
}

module.exports = {
  assertSha256,
  buildDuckDuckGoMcpPackage,
  downloadVerified,
  installWheel,
  loadDuckDuckGoLock,
  normalizeDistributionName,
  patchDuckDuckGoServer
};
