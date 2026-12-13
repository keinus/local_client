const path = require('node:path');
const { Worker, MessageChannel } = require('node:worker_threads');

// Independent ports preserve cancellation and shutdown for the two host queues.
// Port refs keep foreground requests alive without keeping an idle app running.
let shared = null;
function openRagPort(service: 'embedding' | 'projection') {
  if (!shared) {
    const worker = new Worker(path.join(__dirname, 'workers', 'ragThread.js'));
    const state = { worker, ports: new Set<any>() };
    shared = state;
    worker.on('error', (error) => {
      if (shared === state) shared = null;
      for (const port of state.ports) port.emit('error', error);
    });
    worker.once('exit', (code) => {
      if (shared === state) shared = null;
      for (const port of state.ports) port.close();
    });
    worker.unref();
  }
  const state = shared;
  const { port1, port2 } = new MessageChannel();
  state.ports.add(port1);
  port1.pid = process.pid;
  port1.threadId = state.worker.threadId;
  port1.kill = () => {
    if (!state.ports.has(port1)) return false;
    if (shared === state) shared = null;
    void state.worker.terminate();
    return true;
  };
  port1.once('close', () => {
    state.ports.delete(port1);
    if (!state.ports.size && shared === state) {
      shared = null;
      state.worker.postMessage({ service: 'close' });
    }
    port1.emit('exit', 0);
  });
  state.worker.postMessage({ service, port: port2 }, [port2]);
  return port1;
}
module.exports = { openRagPort };
