/* eslint-disable no-console */
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = process.argv[2];
if (!script) {
  console.error('usage: node build/scripts/run-electron-node.js <script> [...args]');
  process.exit(1);
}

const rootDir = path.resolve(__dirname, '..', '..');
const electronBin = path.join(
  rootDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron.cmd' : 'electron'
);
const child = spawnSync(electronBin, [script, ...process.argv.slice(3)], {
  cwd: rootDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1'
  }
});

if (child.error) {
  console.error(`SMOKE FAIL: ${child.error.message}`);
  process.exit(1);
}
process.exit(child.status == null ? 1 : child.status);
