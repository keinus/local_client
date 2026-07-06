const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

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

function findOnnxRuntimePackageDirs(rootDir) {
  const out = [];
  if (!fs.existsSync(rootDir)) return out;
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.name === 'onnxruntime-node' && fs.existsSync(path.join(fullPath, 'bin'))) {
        out.push(fullPath);
        continue;
      }
      if (entry.name.startsWith('@') || entry.name === 'node_modules') {
        visit(fullPath);
      } else if (fs.existsSync(path.join(fullPath, 'node_modules'))) {
        visit(path.join(fullPath, 'node_modules'));
      }
    }
  };
  visit(rootDir);
  return out;
}

function pruneOnnxRuntimePackage(packageDir, platform, arch) {
  const binDir = path.join(packageDir, 'bin');
  const napiEntries = fs.readdirSync(binDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('napi-'));
  if (!napiEntries.length) {
    throw new Error(`[onnxruntime] napi directory missing in artifact: ${packageDir}`);
  }

  for (const napiEntry of napiEntries) {
    const napiDir = path.join(binDir, napiEntry.name);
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
    const names = new Set<string>(fs.readdirSync(keepDir));
    if (![...names].some((name) => name.endsWith('.node'))) {
      throw new Error(`[onnxruntime] native binding missing in artifact: ${platform}/${arch}`);
    }
    if (platform === 'win32') {
      for (const required of ['onnxruntime.dll', 'dxcompiler.dll', 'dxil.dll']) {
        if (!names.has(required)) {
          throw new Error(`[onnxruntime] ${required} missing in artifact: ${platform}/${arch}`);
        }
      }
    }
  }
}

function pruneOnnxRuntimeBinaries(appOutDir, platform, arch) {
  const unpackedNodeModules = path.join(appOutDir, 'resources', 'app.asar.unpacked', 'node_modules');
  const packageDirs = findOnnxRuntimePackageDirs(unpackedNodeModules);
  if (!packageDirs.length) return;
  for (const packageDir of packageDirs) {
    pruneOnnxRuntimePackage(packageDir, platform, arch);
  }
  console.log(`[onnxruntime] afterPack kept ${packageDirs.length} package(s) for ${platform}/${arch}`);
}

function verifyE5EmbeddingModel(appOutDir) {
  const modelDir = path.join(
    appOutDir,
    'resources',
    'models',
    'transformers',
    'intfloat',
    'multilingual-e5-small'
  );
  const required = [
    path.join(modelDir, 'config.json'),
    path.join(modelDir, 'tokenizer.json'),
    path.join(modelDir, 'tokenizer_config.json'),
    path.join(modelDir, 'special_tokens_map.json'),
    path.join(modelDir, 'onnx', 'model.onnx'),
    path.join(modelDir, 'onnx', 'model_quantized.onnx')
  ];
  const missing = required.filter((filePath) => !fs.existsSync(filePath));
  if (missing.length) {
    throw new Error(`[e5-embedding] required embedding model files missing: ${missing.map((filePath) => path.relative(modelDir, filePath)).join(', ')}`);
  }
  console.log('[e5-embedding] afterPack verified bundled embedding model');
}

function verifyGteRerankerModel(appOutDir) {
  const modelDir = path.join(
    appOutDir,
    'resources',
    'models',
    'transformers',
    'onnx-community',
    'gte-multilingual-reranker-base'
  );
  const required = [
    path.join(modelDir, 'config.json'),
    path.join(modelDir, 'tokenizer.json'),
    path.join(modelDir, 'tokenizer_config.json'),
    path.join(modelDir, 'special_tokens_map.json'),
    path.join(modelDir, 'onnx', 'model_quantized.onnx')
  ];
  const missing = required.filter((filePath) => !fs.existsSync(filePath));
  if (missing.length) {
    throw new Error(`[gte-reranker] required reranker model files missing: ${missing.map((filePath) => path.relative(modelDir, filePath)).join(', ')}`);
  }
  console.log('[gte-reranker] afterPack verified bundled reranker model');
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

function verifyBundledRipgrep(appOutDir, platform, arch) {
  const pkg = pickRipgrepPackage(platform, arch);
  if (!pkg) {
    console.log(`[ripgrep] afterPack skip: unsupported target ${platform}/${arch}`);
    return;
  }

  const binaryPath = path.join(
    appOutDir,
    'resources',
    'app.asar.unpacked',
    'node_modules',
    ...pkg.split('/'),
    'bin',
    ripgrepBinaryName(platform)
  );
  if (!fs.existsSync(binaryPath)) {
    throw new Error(`[ripgrep] bundled executable missing in artifact: ${path.relative(appOutDir, binaryPath)}`);
  }

  if (platform === process.platform && arch === process.arch) {
    const result = spawnSync(binaryPath, ['--version'], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) {
      throw new Error(`[ripgrep] bundled executable failed: ${String(result.stderr || result.error?.message || '').trim()}`);
    }
    const firstLine = String(result.stdout || '').split(/\r?\n/).find(Boolean) || 'ripgrep';
    console.log(`[ripgrep] afterPack verified bundled executable: ${firstLine}`);
    return;
  }

  console.log(`[ripgrep] afterPack verified bundled executable exists for ${platform}/${arch}`);
}

module.exports = async function afterPack(context) {
  const platform = normalizePlatform(context.platform, context.electronPlatformName);
  const arch = normalizeArch(context.arch);
  pruneOnnxRuntimeBinaries(context.appOutDir, platform, arch);
  verifyE5EmbeddingModel(context.appOutDir);
  verifyGteRerankerModel(context.appOutDir);
  verifyLanceDbRuntimeDeps(context.appOutDir);
  verifyBundledRipgrep(context.appOutDir, platform, arch);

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
