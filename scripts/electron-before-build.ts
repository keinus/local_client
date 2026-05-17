const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const ARCH_BY_CODE = {
  0: 'ia32',
  1: 'x64',
  2: 'armv7l',
  3: 'arm64',
  4: 'universal'
};

function normalizeArch(raw) {
  if (typeof raw === 'number') return ARCH_BY_CODE[raw] || 'unknown';
  if (typeof raw === 'string') return raw;
  return 'unknown';
}

function normalizePlatform(raw) {
  if (!raw) return process.platform;
  if (typeof raw === 'string') return raw;
  if (typeof raw.nodeName === 'string') return raw.nodeName;
  if (typeof raw.buildConfigurationKey === 'string') return raw.buildConfigurationKey;
  return process.platform;
}

function pickLanceNativePackage(platform, arch) {
  if (platform === 'win32' && arch === 'x64') return '@lancedb/lancedb-win32-x64-msvc';
  if (platform === 'win32' && arch === 'arm64') return '@lancedb/lancedb-win32-arm64-msvc';
  if (platform === 'linux' && arch === 'x64') return '@lancedb/lancedb-linux-x64-gnu';
  if (platform === 'linux' && arch === 'arm64') return '@lancedb/lancedb-linux-arm64-gnu';
  return null;
}

function runNpm(args, options) {
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm.cmd', ...args], options);
    return;
  }
  execFileSync('npm', args, options);
}

module.exports = async function beforeBuild(context) {
  const platform = normalizePlatform(context.platform);
  const arch = normalizeArch(context.arch);
  const appDir = context.appDir || process.cwd();

  runNpm(['run', 'build:renderer'], {
    cwd: appDir,
    stdio: 'inherit'
  });

  const pkg = pickLanceNativePackage(platform, arch);
  if (!pkg) {
    console.log(`[lancedb] skip: unsupported target ${platform}/${arch}`);
    return true;
  }

  const rootPkg = require(path.join(appDir, 'package.json'));
  const rawVersion = rootPkg.dependencies && rootPkg.dependencies['@lancedb/lancedb'];
  const version = String(rawVersion || '').replace(/^[~^]/, '') || 'latest';
  const targetPkg = `${pkg}@${version}`;
  const installedPkgJson = path.join(appDir, 'node_modules', ...pkg.split('/'), 'package.json');

  if (fs.existsSync(installedPkgJson)) {
    console.log(`[lancedb] target=${platform}/${arch} reuse-installed=${pkg}`);
    return true;
  }

  console.log(`[lancedb] target=${platform}/${arch} install=${targetPkg}`);

  runNpm(['install', '--no-save', '--ignore-scripts', '--force', targetPkg], { cwd: appDir, stdio: 'inherit' });

  return true;
};
