const { fork } = require('node:child_process');

function electronUtilityProcess() {
  try {
    const electron = require('electron');
    return electron && typeof electron === 'object' ? electron.utilityProcess : null;
  } catch {
    return null;
  }
}

function startUtilityProcess(options: any = {}) {
  const modulePath = String(options.modulePath || '');
  if (!modulePath) throw new Error('utility_process_module_required');
  const cwd = String(options.cwd || process.cwd());
  const inherited = Array.isArray(options.envAllowlist)
    ? Object.fromEntries(options.envAllowlist.filter((key) => process.env[key] != null).map((key) => [key, process.env[key]]))
    : process.env;
  const env = { ...inherited, ...(options.env || {}) };
  const utilityProcess = options.utilityProcess || electronUtilityProcess();
  if (utilityProcess && typeof utilityProcess.fork === 'function') {
    return utilityProcess.fork(modulePath, [], {
      cwd,
      env,
      serviceName: String(options.serviceName || 'PrivateArchive Utility'),
      stdio: ['ignore', 'ignore', 'ignore']
    });
  }

  const child = fork(modulePath, [], {
    cwd,
    env: { ...env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
    windowsHide: true,
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });
  (child as any).postMessage = (message) => {
    if (!child.connected) throw new Error('utility_process_disconnected');
    child.send(message);
  };
  return child;
}

module.exports = {
  startUtilityProcess
};
