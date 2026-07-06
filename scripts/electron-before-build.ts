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

const RIPGREP_TARGETS = new Set([
  '@vscode/ripgrep-darwin-arm64',
  '@vscode/ripgrep-darwin-x64',
  '@vscode/ripgrep-linux-arm',
  '@vscode/ripgrep-linux-arm64',
  '@vscode/ripgrep-linux-ia32',
  '@vscode/ripgrep-linux-ppc64',
  '@vscode/ripgrep-linux-riscv64',
  '@vscode/ripgrep-linux-s390x',
  '@vscode/ripgrep-linux-x64',
  '@vscode/ripgrep-win32-arm64',
  '@vscode/ripgrep-win32-ia32',
  '@vscode/ripgrep-win32-x64'
]);

function pickRipgrepPackage(platform, arch) {
  const pkg = `@vscode/ripgrep-${platform}-${arch}`;
  return RIPGREP_TARGETS.has(pkg) ? pkg : null;
}

function ripgrepBinaryName(platform) {
  return platform === 'win32' ? 'rg.exe' : 'rg';
}

function runNpm(args, options) {
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm.cmd', ...args], options);
    return;
  }
  execFileSync('npm', args, options);
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function ripgrepTargetVersion(appDir, rootPkg, pkg) {
  const wrapperPkg = readJson(path.join(appDir, 'node_modules', '@vscode', 'ripgrep', 'package.json'));
  const optionalVersion = wrapperPkg?.optionalDependencies?.[pkg];
  if (optionalVersion) return String(optionalVersion);
  const rawVersion = rootPkg.dependencies && rootPkg.dependencies['@vscode/ripgrep'];
  return String(rawVersion || '').replace(/^[~^]/, '') || 'latest';
}

function ensureTargetRipgrepPackage(appDir, rootPkg, platform, arch) {
  const pkg = pickRipgrepPackage(platform, arch);
  if (!pkg) {
    console.log(`[ripgrep] skip: unsupported target ${platform}/${arch}`);
    return;
  }

  const binaryPath = path.join(appDir, 'node_modules', ...pkg.split('/'), 'bin', ripgrepBinaryName(platform));
  if (fs.existsSync(binaryPath)) {
    console.log(`[ripgrep] target=${platform}/${arch} reuse-installed=${pkg}`);
    return;
  }

  const version = ripgrepTargetVersion(appDir, rootPkg, pkg);
  const targetPkg = `${pkg}@${version}`;
  console.log(`[ripgrep] target=${platform}/${arch} install=${targetPkg}`);
  runNpm(['install', '--no-save', '--ignore-scripts', '--force', targetPkg], { cwd: appDir, stdio: 'inherit' });
}

function ensureTargetLancePackage(appDir, rootPkg, platform, arch) {
  const pkg = pickLanceNativePackage(platform, arch);
  if (!pkg) {
    console.log(`[lancedb] skip: unsupported target ${platform}/${arch}`);
    return;
  }

  const rawVersion = rootPkg.dependencies && rootPkg.dependencies['@lancedb/lancedb'];
  const version = String(rawVersion || '').replace(/^[~^]/, '') || 'latest';
  const targetPkg = `${pkg}@${version}`;
  const installedPkgJson = path.join(appDir, 'node_modules', ...pkg.split('/'), 'package.json');

  if (fs.existsSync(installedPkgJson)) {
    console.log(`[lancedb] target=${platform}/${arch} reuse-installed=${pkg}`);
    return;
  }

  console.log(`[lancedb] target=${platform}/${arch} install=${targetPkg}`);
  runNpm(['install', '--no-save', '--ignore-scripts', '--force', targetPkg], { cwd: appDir, stdio: 'inherit' });
}

module.exports = async function beforeBuild(context) {
  const platform = normalizePlatform(context.platform);
  const arch = normalizeArch(context.arch);
  const appDir = context.appDir || process.cwd();

  runNpm(['run', 'build:renderer'], {
    cwd: appDir,
    stdio: 'inherit'
  });

  const rootPkg = require(path.join(appDir, 'package.json'));
  ensureTargetRipgrepPackage(appDir, rootPkg, platform, arch);
  ensureTargetLancePackage(appDir, rootPkg, platform, arch);

  return true;
};
