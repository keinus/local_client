const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { downloadVerified } = require('./duckduckgo-mcp-package');
const { extractZipBuffer, writeZipFromDirectory, readZipEntries } = require('./zip-archive');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const RESOURCE_ROOT = path.join(PROJECT_ROOT, 'resources', 'mcp', 'serena');
const CACHE_ROOT = path.join(os.tmpdir(), 'personalarchive-serena-build-cache-v2');

function loadSerenaLock() {
  const lock = JSON.parse(fs.readFileSync(path.join(RESOURCE_ROOT, 'lock-win-x64.json'), 'utf8'));
  if (lock.schemaVersion !== 1 || lock.target !== 'win32-x64-cp313') {
    throw new Error('serena_lock_target_invalid');
  }
  for (const row of [lock.python, lock.node, lock.upstream, ...lock.buildWheels, ...lock.dependencies]) {
    if (!row.filename || path.basename(row.filename) !== row.filename || !/^[a-f0-9]{64}$/.test(row.sha256)) {
      throw new Error('serena_lock_download_invalid');
    }
    const url = new URL(row.url);
    if (url.protocol !== 'https:' || ![
      'www.python.org', 'nodejs.org', 'github.com', 'files.pythonhosted.org'
    ].includes(url.hostname)) {
      throw new Error(`serena_lock_origin_invalid:${url.hostname}`);
    }
  }
  return lock;
}

function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, {
    cwd, env, windowsHide: true, encoding: 'utf8', timeout: 300000, maxBuffer: 16 * 1024 * 1024
  });
  if (result.error || result.status !== 0) {
    throw new Error(`serena_build_command_failed:${path.basename(command)}:${result.error || result.stderr || result.stdout}`);
  }
  return String(result.stdout || '').trim();
}

function configurePython(runtimeRoot) {
  fs.writeFileSync(path.join(runtimeRoot, 'python313._pth'), [
    'python313.zip', '.', 'Lib', 'Lib/site-packages', 'import site', ''
  ].join('\n'));
}

async function buildSerenaMcpPackage(options: any = {}) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('serena_build_requires_windows_x64');
  const lock = loadSerenaLock();
  const version = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8')).version;
  const artifactPath = path.join(PROJECT_ROOT, 'dist', `PersonalArchive-${version}-serena-mcp-win-x64.zip`);
  // All disposable directories belong to this unique build, never to a user installation.
  const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'personalarchive-serena-build-'));
  const packageRoot = path.join(stageRoot, 'serena-mcp');
  fs.mkdirSync(packageRoot);
  try {
    const downloads = new Map();
    const rows = [lock.python, lock.node, lock.upstream, ...lock.buildWheels, ...lock.dependencies];
    for (const row of rows) {
      downloads.set(row.filename, await downloadVerified(row, options.cacheRoot || CACHE_ROOT));
    }
    console.log(`[serena] verified ${rows.length} source/runtime archives`);
    const pythonArchive = fs.readFileSync(downloads.get(lock.python.filename));
    const runtimeRoot = path.join(packageRoot, 'runtime');
    const buildRuntime = path.join(stageRoot, 'build-python');
    for (const root of [runtimeRoot, buildRuntime]) {
      extractZipBuffer(pythonArchive, root);
      configurePython(root);
    }
    const buildSite = path.join(buildRuntime, 'Lib', 'site-packages');
    fs.mkdirSync(buildSite, { recursive: true });
    // These locked build tools are pure Python wheels, including vendored metadata.
    for (const row of lock.buildWheels) {
      if (!row.filename.endsWith('-py3-none-any.whl')) throw new Error('serena_build_wheel_not_pure');
      extractZipBuffer(fs.readFileSync(downloads.get(row.filename)), buildSite);
    }
    const python = path.join(buildRuntime, 'python.exe');
    const wheelRoot = path.join(stageRoot, 'wheels');
    fs.mkdirSync(wheelRoot);
    const sourceRoot = path.join(stageRoot, 'upstream');
    extractZipBuffer(fs.readFileSync(downloads.get(lock.upstream.filename)), sourceRoot);
    const upstreamRoot = path.join(sourceRoot, `serena-${lock.upstream.commit}`);
    const buildEnv = { ...process.env, PIP_DISABLE_PIP_VERSION_CHECK: '1', SOURCE_DATE_EPOCH: '1784246400' };
    const sources = [upstreamRoot, ...lock.dependencies.filter((row) => !row.filename.endsWith('.whl')).map((row) => downloads.get(row.filename))];
    run(python, ['-I', '-B', '-m', 'pip', 'wheel', '--no-deps', '--no-build-isolation', '--no-index', '--wheel-dir', wheelRoot, ...sources], stageRoot, buildEnv);
    const wheels = [
      ...lock.dependencies.filter((row) => row.filename.endsWith('.whl')).map((row) => downloads.get(row.filename)),
      ...fs.readdirSync(wheelRoot).filter((name) => name.endsWith('.whl')).map((name) => path.join(wheelRoot, name))
    ];
    const sitePackages = path.join(runtimeRoot, 'Lib', 'site-packages');
    run(python, ['-I', '-B', '-m', 'pip', 'install', '--no-deps', '--no-index', '--no-compile', '--no-warn-script-location', '--target', sitePackages, ...wheels], stageRoot, buildEnv);
    // Entry-point .exe files generated by pip contain the temporary build Python path.
    // Our relocatable launcher invokes the bundled modules directly instead.
    for (const name of ['bin', 'Scripts']) {
      const target = path.resolve(sitePackages, name);
      if (!target.startsWith(path.resolve(packageRoot) + path.sep)) throw new Error('serena_cleanup_path_invalid');
      fs.rmSync(target, { recursive: true, force: true });
    }
    for (const entry of fs.readdirSync(sitePackages)) {
      if (entry.endsWith('.dist-info')) fs.rmSync(path.join(sitePackages, entry, 'direct_url.json'), { force: true });
    }
    const nodeStage = path.join(stageRoot, 'node-extract');
    extractZipBuffer(fs.readFileSync(downloads.get(lock.node.filename)), nodeStage);
    fs.cpSync(path.join(nodeStage, `node-v${lock.node.version}-win-x64`), path.join(packageRoot, 'node'), { recursive: true });
    const lspRoot = path.join(packageRoot, 'lsp');
    fs.mkdirSync(lspRoot);
    for (const filename of ['package.json', 'package-lock.json']) {
      fs.copyFileSync(path.join(RESOURCE_ROOT, 'lsp', filename), path.join(lspRoot, filename));
    }
    const node = path.join(packageRoot, 'node', 'node.exe');
    const npm = path.join(packageRoot, 'node', 'node_modules', 'npm', 'bin', 'npm-cli.js');
    run(node, [npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=optional', '--cache', path.join(options.cacheRoot || CACHE_ROOT, 'npm')], lspRoot);
    for (const filename of ['mcp-package.json', 'run_serena.py', 'README.md', 'lock-win-x64.json']) {
      fs.copyFileSync(path.join(RESOURCE_ROOT, filename), path.join(packageRoot, filename));
    }
    fs.copyFileSync(path.join(upstreamRoot, 'LICENSE'), path.join(packageRoot, 'LICENSE-Serena.txt'));
    const notices = [
      'Serena portable MCP third-party notices',
      `Serena: ${lock.upstream.url} (MIT; LICENSE-Serena.txt)`,
      `CPython: ${lock.python.version} (runtime/LICENSE.txt)`,
      `Node.js: ${lock.node.version} (node/LICENSE)`,
      '',
      'Python package licenses and metadata are preserved in runtime/Lib/site-packages/*.dist-info.',
      'JavaScript package licenses are preserved in lsp/node_modules and node/node_modules.',
      'Source URLs and SHA-256 digests are recorded in lock-win-x64.json.',
      'npm package URLs and integrity digests are recorded in lsp/package-lock.json.',
      '',
      ...lock.dependencies.map((row) => `${row.name} ${row.version}: ${row.url}`),
      ''
    ];
    fs.writeFileSync(path.join(packageRoot, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n'));
    run(path.join(runtimeRoot, 'python.exe'), ['-I', '-B', '-X', 'utf8', '-c', 'import serena.cli, mcp.server.stdio, win32api, win32job; print("runtime imports passed")'], packageRoot);
    console.log(`[serena] built Serena and ${wheels.length - 1} Python dependencies; bundled Node and language servers`);
    // Verify the exact archive through the app installer in smoke-serena-mcp-package.
    writeZipFromDirectory(packageRoot, artifactPath, 'serena-mcp');
    const data = fs.readFileSync(artifactPath);
    const entries = readZipEntries(data);
    if (entries.some((entry) => /(?:^|\/)(?:state|__pycache__)(?:\/|$)|\.pyc$/i.test(entry.name))) {
      throw new Error('serena_archive_contains_runtime_state');
    }
    const result = {
      artifactPath, bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'),
      pythonVersion: lock.python.version, nodeVersion: lock.node.version,
      upstreamCommit: lock.upstream.commit, pythonPackages: wheels.length, files: entries.length
    };
    fs.mkdirSync(path.join(PROJECT_ROOT, 'output', 'serena-build'), { recursive: true });
    fs.writeFileSync(path.join(PROJECT_ROOT, 'output', 'serena-build', 'build-result.json'), JSON.stringify(result, null, 2));
    return result;
  } finally {
    const resolvedStage = path.resolve(stageRoot);
    if (path.dirname(resolvedStage) !== path.resolve(os.tmpdir()) || !path.basename(resolvedStage).startsWith('personalarchive-serena-build-')) {
      throw new Error('serena_cleanup_path_invalid');
    }
    fs.rmSync(resolvedStage, { recursive: true, force: true });
  }
}

module.exports = { buildSerenaMcpPackage, loadSerenaLock };
