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
  const env = { ...process.env, ...(options.env || {}) };
  const utilityProcess = options.utilityProcess || electronUtilityProcess();
  if (utilityProcess && typeof utilityProcess.fork === 'function') {
    return utilityProcess.fork(modulePath, [], {
      cwd,
      env,
      serviceName: String(options.serviceName || 'PersonalArchive Utility'),
      stdio: ['ignore', 'ignore', 'ignore']
    });
  }

  const child = fork(modulePath, [], {
    cwd,
    env,
    windowsHide: true,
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
