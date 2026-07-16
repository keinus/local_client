const path = require('node:path');
const { fork } = require('node:child_process');

function electronUtilityProcess() {
  try {
    const electron = require('electron');
    return electron && typeof electron === 'object' ? electron.utilityProcess : null;
  } catch {
    return null;
  }
}

function startEmbeddingProcess(options: any = {}) {
  const modulePath = String(
    options.modulePath || path.join(__dirname, 'workers', 'embeddingProcess.js')
  );
  const utilityProcess = options.utilityProcess || electronUtilityProcess();
  if (utilityProcess && typeof utilityProcess.fork === 'function') {
    return utilityProcess.fork(modulePath, [], {
      cwd: process.cwd(),
      env: { ...process.env },
      serviceName: 'PersonalArchive Embedding',
      stdio: ['ignore', 'ignore', 'ignore']
    });
  }

  const child = fork(modulePath, [], {
    cwd: process.cwd(),
    env: { ...process.env },
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });
  (child as any).postMessage = (message) => {
    if (!child.connected) throw new Error('embedding_process_disconnected');
    child.send(message);
  };
  return child;
}

module.exports = {
  startEmbeddingProcess
};
