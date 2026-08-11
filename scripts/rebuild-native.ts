const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { invalidateBetterSqliteElectronRebuildMetadata } = require('./native-rebuild-metadata');

const rootDir = path.resolve(__dirname, '..', '..');
const binDir = path.join(rootDir, 'node_modules', '.bin');
const isWin = process.platform === 'win32';
const electronBin = isWin
  ? path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe')
  : path.join(binDir, 'electron');
const builderBin = path.join(binDir, process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder');
const builderCli = path.join(rootDir, 'node_modules', 'electron-builder', 'cli.js');
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npmCacheDir = path.join(rootDir, '.npm-cache');
const electronGypDir = path.join(rootDir, '.electron-gyp');

function runNpm(args, options) {
  const npmExecPath = process.env.npm_execpath;
  if (isWin && npmExecPath && fs.existsSync(npmExecPath)) {
    return spawnSync(process.execPath, [npmExecPath, ...args], options);
  }

  return spawnSync(npmBin, args, {
    ...options,
    shell: isWin
  });
}

function runElectronCheck() {
  const script = `
    try {
      const Database = require('better-sqlite3');
      const db = new Database(':memory:');
      db.exec("CREATE VIRTUAL TABLE smoke_native_fts USING fts5(body); INSERT INTO smoke_native_fts(rowid, body) VALUES (1, 'ok');");
      db.close();
      process.stdout.write('better-sqlite3:ok\\n');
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
  return runNpm(['rebuild', 'better-sqlite3'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      npm_config_cache: npmCacheDir
    }
  });
}

function runElectronRebuild() {
  const command = isWin ? process.execPath : builderBin;
  const args = isWin ? [builderCli, 'install-app-deps'] : ['install-app-deps'];
  return spawnSync(command, args, {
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
  if (!fs.existsSync(isWin ? builderCli : builderBin)) {
    fail('[native-deps] electron-builder binary not found');
  }

  const check = runElectronCheck();
  if (check.status === 0) {
    process.stdout.write('[native-deps] better-sqlite3 already matches Electron ABI\n');
    return;
  }

  const detail = String(check.stderr || check.stdout || '').trim();
  process.stdout.write('[native-deps] rebuilding native dependencies for Electron\n');
  if (detail) {
    process.stdout.write(`[native-deps] detected mismatch: ${detail}\n`);
  }

  fs.mkdirSync(npmCacheDir, { recursive: true });
  fs.mkdirSync(electronGypDir, { recursive: true });

  process.stdout.write('[native-deps] step 1/2: npm rebuild better-sqlite3\n');
  const npmRebuild = runNpmRebuild();
  if (npmRebuild.status === 0) {
    const recheck = runElectronCheck();
    if (recheck.status === 0) {
      process.stdout.write('[native-deps] Electron native dependencies are ready\n');
      return;
    }
  }

  process.stdout.write('[native-deps] step 2/2: electron-builder install-app-deps\n');
  invalidateBetterSqliteElectronRebuildMetadata(rootDir);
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
