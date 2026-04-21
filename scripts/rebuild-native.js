const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const rootDir = path.resolve(__dirname, '..');
const binDir = path.join(rootDir, 'node_modules', '.bin');
const electronBin = path.join(binDir, process.platform === 'win32' ? 'electron.cmd' : 'electron');
const builderBin = path.join(binDir, process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder');
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npmCacheDir = path.join(rootDir, '.npm-cache');
const electronGypDir = path.join(rootDir, '.electron-gyp');

function runElectronCheck() {
  const script = `
    try {
      const Database = require('better-sqlite3');
      const db = new Database(':memory:');
      db.exec("CREATE VIRTUAL TABLE smoke_native_fts USING fts5(body); INSERT INTO smoke_native_fts(rowid, body) VALUES (1, 'ok');");
      db.close();
      process.stdout.write('better-sqlite3:ok\\n');
      const ort = require('onnxruntime-node');
      if (!ort || typeof ort !== 'object') {
        throw new Error('onnxruntime-node_load_failed');
      }
      process.stdout.write('onnxruntime-node:ok');
    } catch (err) {
      process.stderr.write(String(err && err.message ? err.message : err || 'native_module_load_failed'));
      process.exit(1);
    }
  `;

  return spawnSync(electronBin, ['-e', script], {
    cwd: rootDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1'
    },
    encoding: 'utf8'
  });
}

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function runNpmRebuild() {
  return spawnSync(npmBin, ['rebuild', 'better-sqlite3', 'onnxruntime-node'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      npm_config_cache: npmCacheDir
    }
  });
}

function runElectronRebuild() {
  return spawnSync(builderBin, ['install-app-deps'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      npm_config_cache: npmCacheDir,
      npm_config_devdir: electronGypDir
    }
  });
}

function main() {
  if (!fs.existsSync(electronBin)) {
    fail('[native-deps] electron binary not found');
  }
  if (!fs.existsSync(builderBin)) {
    fail('[native-deps] electron-builder binary not found');
  }

  const check = runElectronCheck();
  if (check.status === 0) {
    process.stdout.write('[native-deps] better-sqlite3 and onnxruntime-node already match Electron ABI\n');
    return;
  }

  const detail = String(check.stderr || check.stdout || '').trim();
  process.stdout.write('[native-deps] rebuilding native dependencies for Electron\n');
  if (detail) {
    process.stdout.write(`[native-deps] detected mismatch: ${detail}\n`);
  }

  fs.mkdirSync(npmCacheDir, { recursive: true });
  fs.mkdirSync(electronGypDir, { recursive: true });

  process.stdout.write('[native-deps] step 1/2: npm rebuild better-sqlite3 onnxruntime-node\n');
  const npmRebuild = runNpmRebuild();
  if (npmRebuild.status === 0) {
    const recheck = runElectronCheck();
    if (recheck.status === 0) {
      process.stdout.write('[native-deps] Electron native dependencies are ready\n');
      return;
    }
  }

  process.stdout.write('[native-deps] step 2/2: electron-builder install-app-deps\n');
  const rebuild = runElectronRebuild();
  if (rebuild.status !== 0) {
    fail('[native-deps] native rebuild failed. Check network/header availability and rerun `npm run rebuild:native`.');
  }

  const recheck = runElectronCheck();
  if (recheck.status !== 0) {
    const recheckDetail = String(recheck.stderr || recheck.stdout || '').trim();
    fail(
      `[native-deps] rebuild completed but better-sqlite3 still failed under Electron${recheckDetail ? `: ${recheckDetail}` : ''}`
    );
  }

  process.stdout.write('[native-deps] Electron native dependencies are ready\n');
}

main();
