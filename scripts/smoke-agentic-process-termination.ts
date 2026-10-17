/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');

async function main() {
  const filename = path.resolve(__dirname, '../src/agentic/tools/processRegistry.js');
  const localRequire = createRequire(filename);
  const child = new EventEmitter();
  Object.assign(child, { pid: 12345, exitCode: null, signalCode: null });
  let killCompleted = false;
  const fakeSpawn = (command, args, options) => {
    if (command !== 'taskkill.exe' || args.join(' ') !== '/PID 12345 /T /F' || !options.windowsHide) {
      throw new Error('unexpected process-tree kill invocation');
    }
    const killer = new EventEmitter();
    // Emulate Windows tree enumeration taking longer than forceWaitMs.
    setTimeout(() => {
      killCompleted = true;
      killer.emit('close', 0);
      setTimeout(() => {
        child.exitCode = 1;
        child.emit('close', 1, null);
      }, 25);
    }, 200);
    return killer;
  };
  const sandbox: any = {
    module: { exports: {} }, process: { platform: 'win32' },
    setTimeout, clearTimeout,
    require: name => name === 'node:child_process' ? { spawn: fakeSpawn } : localRequire(name)
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
  const result = await sandbox.module.exports.terminateProcessTree(child, { forceWaitMs: 100 });
  if (!killCompleted || result.exited !== true || result.forced !== true || child.exitCode == null) {
    throw new Error('slow taskkill must complete before the child-exit grace period starts');
  }
  console.log(JSON.stringify({ ok: true, suite: 'agentic-process-termination' }));
}

main().catch(err => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exitCode = 1;
});
