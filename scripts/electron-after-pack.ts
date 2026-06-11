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

function pruneOnnxRuntimeBinaries(appOutDir, platform, arch) {
  const napiDir = path.join(
    appOutDir,
    'resources',
    'app.asar.unpacked',
    'node_modules',
    'onnxruntime-node',
    'bin',
    'napi-v3'
  );
  if (!fs.existsSync(napiDir)) return;

  for (const platformEntry of fs.readdirSync(napiDir, { withFileTypes: true })) {
    if (!platformEntry.isDirectory()) continue;
    const platformDir = path.join(napiDir, platformEntry.name);
    if (platformEntry.name !== platform) {
      fs.rmSync(platformDir, { recursive: true, force: true });
      continue;
    }

    for (const archEntry of fs.readdirSync(platformDir, { withFileTypes: true })) {
      if (!archEntry.isDirectory()) continue;
      if (archEntry.name === arch) continue;
      fs.rmSync(path.join(platformDir, archEntry.name), { recursive: true, force: true });
    }
  }

  const keepDir = path.join(napiDir, platform, arch);
  if (!fs.existsSync(keepDir)) {
    throw new Error(`[onnxruntime] required native directory missing in artifact: ${platform}/${arch}`);
  }
  const hasNodeBinary = fs.readdirSync(keepDir).some((name) => name.endsWith('.node'));
  if (!hasNodeBinary) {
    throw new Error(`[onnxruntime] native binding missing in artifact: ${platform}/${arch}`);
  }
  console.log(`[onnxruntime] afterPack kept ${platform}/${arch}`);
}

function verifyBgeM3EmbeddingModel(appOutDir) {
  const modelDir = path.join(
    appOutDir,
    'resources',
    'models',
    'transformers',
    'Xenova',
    'bge-m3'
  );
  const required = [
    path.join(modelDir, 'config.json'),
    path.join(modelDir, 'tokenizer.json'),
    path.join(modelDir, 'tokenizer_config.json'),
    path.join(modelDir, 'onnx', 'model_quantized.onnx')
  ];
  const missing = required.filter((filePath) => !fs.existsSync(filePath));
  if (missing.length) {
    throw new Error(`[bge-m3] required embedding model files missing: ${missing.map((filePath) => path.relative(modelDir, filePath)).join(', ')}`);
  }
  console.log('[bge-m3] afterPack verified bundled embedding model');
}

function verifyEmbeddingGemmaModel(appOutDir) {
  const modelDir = path.join(
    appOutDir,
    'resources',
    'models',
    'transformers',
    'onnx-community',
    'embeddinggemma-300m-ONNX'
  );
  const required = [
    path.join(modelDir, 'config.json'),
    path.join(modelDir, 'tokenizer.json'),
    path.join(modelDir, 'tokenizer_config.json'),
    path.join(modelDir, 'onnx', 'model_quantized.onnx'),
    path.join(modelDir, 'onnx', 'model_quantized.onnx_data')
  ];
  const missing = required.filter((filePath) => !fs.existsSync(filePath));
  if (missing.length) {
    throw new Error(`[embeddinggemma] required embedding model files missing: ${missing.map((filePath) => path.relative(modelDir, filePath)).join(', ')}`);
  }
  console.log('[embeddinggemma] afterPack verified bundled embedding model');
}

function verifyAsarRuntimeFile(appOutDir, packagePath) {
  const archivePath = path.join(appOutDir, 'resources', 'app.asar');
  if (!fs.existsSync(archivePath)) return;
  let asar;
  try {
    // eslint-disable-next-line global-require, import/no-extraneous-dependencies
    asar = require('@electron/asar');
  } catch {
    return;
  }
  const files = new Set(asar.listPackage(archivePath).map((entry) => String(entry || '').replace(/\\/g, '/')));
  const normalized = `/${String(packagePath || '').replace(/\\/g, '/')}`;
  if (!files.has(normalized)) {
    throw new Error(`[packaging] required runtime file missing in app.asar: ${packagePath}`);
  }
}

function verifyLanceDbRuntimeDeps(appOutDir) {
  verifyAsarRuntimeFile(appOutDir, 'node_modules/@lancedb/lancedb/dist/arrow.js');
  verifyAsarRuntimeFile(appOutDir, 'node_modules/apache-arrow/Arrow.node.js');
  verifyAsarRuntimeFile(appOutDir, 'node_modules/flatbuffers/js/flatbuffers.js');
  console.log('[lancedb] afterPack verified apache-arrow runtime deps');
}

module.exports = async function afterPack(context) {
  const platform = normalizePlatform(context.platform, context.electronPlatformName);
  const arch = normalizeArch(context.arch);
  pruneOnnxRuntimeBinaries(context.appOutDir, platform, arch);
  verifyEmbeddingGemmaModel(context.appOutDir);
  verifyBgeM3EmbeddingModel(context.appOutDir);
  verifyLanceDbRuntimeDeps(context.appOutDir);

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
