const fs = require('node:fs');

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

function fixturePids(readyPath) {
  const { parentPid, childPid } = JSON.parse(fs.readFileSync(readyPath, 'utf8'));
  const pids = [parentPid, childPid];
  if (!pids.every((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid) || parentPid === childPid) {
    throw new Error(`invalid process fixture PIDs: ${readyPath}`);
  }
  return pids;
}

// The signal shim must abort synchronously just before listener registration.
// Wait for the independently running fixture, so even a missing kill cannot
// pass merely because the child has not started writing its ready file yet.
function waitForProcessFixtureSync(readyPath, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  while (Date.now() < deadline) {
    if (fs.existsSync(readyPath)) {
      const pids = fixturePids(readyPath);
      if (!pids.every(processIsAlive)) throw new Error('process fixture exited before the abort race');
      return;
    }
    Atomics.wait(sleeper, 0, 0, 10);
  }
  throw new Error(`timed out starting process fixture: ${readyPath}`);
}

async function assertProcessFixtureStopped(readyPath, label, timeoutMs = 5000) {
  const pids = fixturePids(readyPath);
  const deadline = Date.now() + timeoutMs;
  while (pids.some(processIsAlive) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const survivors = pids.filter(processIsAlive);
  if (!survivors.length) return;
  // Only clean up the PIDs created by this fixture; leave no failed-test orphans.
  for (const pid of survivors.reverse()) {
    try { process.kill(pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  throw new Error(`${label}: processes still alive after termination: ${survivors.join(', ')}`);
}

module.exports = { waitForProcessFixtureSync, assertProcessFixtureStopped };
