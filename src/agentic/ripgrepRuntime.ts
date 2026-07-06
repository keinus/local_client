const fs = require('node:fs');
const path = require('node:path');

function ripgrepBinaryName(platform: any = process.platform) {
  return platform === 'win32' ? 'rg.exe' : 'rg';
}

function ripgrepPackageName(platform: any = process.platform, arch: any = process.arch) {
  return `@vscode/ripgrep-${platform}-${arch}`;
}

function asarUnpackedPath(filePath) {
  return String(filePath || '').replace(/([/\\])app\.asar([/\\])/g, '$1app.asar.unpacked$2');
}

function resolveBundledRipgrepPath(options: any = {}) {
  const platform = String(options.platform || process.platform);
  const arch = String(options.arch || process.arch);
  const packageName = ripgrepPackageName(platform, arch);
  const binaryName = ripgrepBinaryName(platform);
  let resolved = '';
  try {
    resolved = require.resolve(`${packageName}/bin/${binaryName}`);
  } catch {
    return '';
  }
  const runnable = asarUnpackedPath(resolved);
  if (runnable !== resolved) return runnable;
  return fs.existsSync(resolved) ? resolved : '';
}

function resolveRipgrepExecutable() {
  return resolveBundledRipgrepPath() || 'rg';
}

function resolveBundledRipgrepBinDir(options: any = {}) {
  const executable = resolveBundledRipgrepPath(options);
  return executable ? path.dirname(executable) : '';
}

function pathEnvKey(env: any = process.env) {
  return Object.keys(env || {}).find((key) => key.toLowerCase() === 'path') || 'PATH';
}

function withBundledRipgrepOnPath(env: any = process.env) {
  const nextEnv = { ...(env || {}) };
  const binDir = resolveBundledRipgrepBinDir();
  if (!binDir) return nextEnv;

  const key = pathEnvKey(nextEnv);
  const existing = String(nextEnv[key] || '');
  const parts = existing.split(path.delimiter).filter(Boolean);
  const hasBinDir = parts.some((part) => {
    const left = path.resolve(part);
    const right = path.resolve(binDir);
    return process.platform === 'win32'
      ? left.toLowerCase() === right.toLowerCase()
      : left === right;
  });
  nextEnv[key] = hasBinDir
    ? existing
    : [binDir, existing].filter(Boolean).join(path.delimiter);
  return nextEnv;
}

module.exports = {
  ripgrepBinaryName,
  ripgrepPackageName,
  resolveBundledRipgrepPath,
  resolveRipgrepExecutable,
  resolveBundledRipgrepBinDir,
  withBundledRipgrepOnPath
};
