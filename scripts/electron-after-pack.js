const fs = require('node:fs');
const path = require('node:path');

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

function normalizePlatform(raw, fallback) {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw.nodeName === 'string') return raw.nodeName;
  if (raw && typeof raw.buildConfigurationKey === 'string') return raw.buildConfigurationKey;
  return fallback || process.platform;
}

function pickLanceNativePackage(platform, arch) {
  if (platform === 'win32' && arch === 'x64') return '@lancedb/lancedb-win32-x64-msvc';
  if (platform === 'win32' && arch === 'arm64') return '@lancedb/lancedb-win32-arm64-msvc';
  if (platform === 'linux' && arch === 'x64') return '@lancedb/lancedb-linux-x64-gnu';
  if (platform === 'linux' && arch === 'arm64') return '@lancedb/lancedb-linux-arm64-gnu';
  return null;
}

module.exports = async function afterPack(context) {
  const platform = normalizePlatform(context.platform, context.electronPlatformName);
  const arch = normalizeArch(context.arch);
  const keepPkg = pickLanceNativePackage(platform, arch);
  if (!keepPkg) {
    console.log(`[lancedb] afterPack skip: unsupported target ${platform}/${arch}`);
    return;
  }

  const scopeDir = path.join(
    context.appOutDir,
    'resources',
    'app.asar.unpacked',
    'node_modules',
    '@lancedb'
  );
  if (!fs.existsSync(scopeDir)) return;

  for (const entry of fs.readdirSync(scopeDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith('lancedb-')) continue;
    const pkgName = `@lancedb/${entry.name}`;
    if (pkgName === keepPkg) continue;
    fs.rmSync(path.join(scopeDir, entry.name), { recursive: true, force: true });
  }
  const keepDirName = keepPkg.split('/')[1];
  const keepDir = path.join(scopeDir, keepDirName);
  if (!fs.existsSync(keepDir)) {
    throw new Error(`[lancedb] required native package missing in artifact: ${keepPkg}`);
  }
  const hasNodeBinary = fs.readdirSync(keepDir).some((name) => name.endsWith('.node'));
  if (!hasNodeBinary) {
    throw new Error(`[lancedb] native binary missing in artifact: ${keepPkg}`);
  }
  console.log(`[lancedb] afterPack kept ${keepPkg}`);
};
