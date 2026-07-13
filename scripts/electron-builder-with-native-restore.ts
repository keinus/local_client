/* eslint-disable no-console */
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const rootDir = path.resolve(__dirname, '..', '..');
const isWin = process.platform === 'win32';
const electronBuilderBin = isWin ? process.execPath : path.join(rootDir, 'node_modules', '.bin', 'electron-builder');
const electronBuilderArgsPrefix = isWin ? [path.join(rootDir, 'node_modules', 'electron-builder', 'cli.js')] : [];

function argsTargetOtherPlatform(args) {
  const values = new Set(args.map((arg) => String(arg || '').trim()));
  if (values.has('--win') || values.has('-w') || values.has('win') || values.has('nsis') || values.has('portable')) {
    return process.platform !== 'win32';
  }
  if (values.has('--linux') || values.has('-l') || values.has('linux') || values.has('AppImage') || values.has('deb') || values.has('rpm')) {
    return process.platform !== 'linux';
  }
  if (values.has('--mac') || values.has('-m') || values.has('mac') || values.has('dmg')) {
    return process.platform !== 'darwin';
  }
  return false;
}

function run(cmd, args) {
  return spawnSync(cmd, args, {
    cwd: rootDir,
    stdio: 'inherit',
    env: process.env
  });
}

function main() {
  const args = process.argv.slice(2);
  const builder = run(electronBuilderBin, [...electronBuilderArgsPrefix, ...args]);
  const builderStatus = builder.status == null ? 1 : builder.status;
  const shouldRestore = argsTargetOtherPlatform(args);

  if (shouldRestore) {
    console.log('[native-deps] restoring host native dependencies after cross-platform packaging');
    const restore = run(process.execPath, [path.join(__dirname, 'rebuild-native.js')]);
    if (restore.status !== 0 && builderStatus === 0) {
      process.exit(restore.status || 1);
    }
  }

  process.exit(builderStatus);
}

main();
