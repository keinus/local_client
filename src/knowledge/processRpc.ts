const { startUtilityProcess } = require('../utilityProcessLauncher');
const { id, fail } = require('./contracts');
const SAFE_ENV = ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'LANG', 'TZ'];

function createProcessRpc(modulePath, { timeoutMs = 600000, shutdownTimeoutMs = 3000, serviceName = 'Knowledge', env = {}, onConnectionFailure }: any = {}) {
  let child: any = null;
  let ready: Promise<void> | null = null;
  let disposed = false;
  const pending = new Map<string, any>();
  function stop(reason = 'knowledge_process_stopped') {
    const current = child;
    child = null; ready = null;
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error(reason)); }
    pending.clear();
    current?.kill?.();
  }
  function start() {
    if (disposed) fail('knowledge_process_stopped');
    if (ready) return ready;
    child = startUtilityProcess({ modulePath, envAllowlist: SAFE_ENV, env, serviceName });
    const current = child;
    ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('knowledge_process_start_timeout')); stop(); }, 20000);
      current.on('message', (raw) => {
        const message = raw?.data || raw;
        if (message?.type === 'ready') { clearTimeout(timer); resolve(); return; }
        const item = pending.get(message?.id);
        if (!item) return;
        pending.delete(message.id); clearTimeout(item.timer);
        if (message.error) {
          item.reject(Object.assign(new Error(message.error), {code: message.error}));
          if (message.error === 'knowledge_llm_connection_failed' && message.causeCode) {
            onConnectionFailure?.(item.method, message.causeCode);
          }
        } else item.resolve(message.result);
      });
      current.on('exit', () => {
        clearTimeout(timer);
        reject(new Error('knowledge_process_exited'));
        if (current === child) stop('knowledge_process_exited');
      });
      current.on('error', () => { clearTimeout(timer); reject(new Error('knowledge_process_failed')); if (current === child) stop('knowledge_process_failed'); });
    });
    return ready;
  }
  async function call(method, payload, options: any = {}) {
    await start();
    return new Promise<any>((resolve, reject) => {
      const requestId = id('rpc');
      const timer = setTimeout(() => stop('knowledge_process_timeout'), options.timeoutMs || timeoutMs);
      pending.set(requestId, {resolve, reject, timer, method});
      try { child.postMessage({id: requestId, method, payload}); }
      catch { stop('knowledge_process_disconnected'); }
    });
  }
  async function shutdown() {
    if (!child) { disposed = true; return; }
    try { await call('shutdown', {}, {timeoutMs: shutdownTimeoutMs}); } catch {}
    disposed = true; stop();
  }
  return { call, shutdown, kill: () => { disposed = true; stop('knowledge_canceled'); } };
}
function serveProcess(handler) {
  const port = (process as any).parentPort;
  let closing=false;
  const disconnected=()=>{
    if (closing) return;
    closing=true;
    Promise.resolve().then(()=>handler('shutdown',{})).catch(()=>{}).finally(()=>process.exit(0));
  };
  process.on('disconnect', disconnected);
  port?.on?.('close', disconnected);
  const send = (message) => port ? port.postMessage(message) : (process as any).send?.(message);
  const listen = port || process;
  listen.on('message', async (raw) => {
    const message = raw?.data || raw;
    if (!message?.id) return;
    try { send({id: message.id, result: await handler(message.method, message.payload)}); }
    catch (error) {
      const code = String(error?.code || error?.message || '').split(':')[0];
      // Parser/provider errors may contain document text or local paths.
      const causeCode = error?.causeCode;
      send({id: message.id, error: /^knowledge_[a-z0-9_]+$/.test(code) ? code : 'knowledge_operation_failed',
        ...(code === 'knowledge_llm_connection_failed' && typeof causeCode === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(causeCode) ? {causeCode} : {})});
    }
  });
  send({type: 'ready'});
}
module.exports = { createProcessRpc, serveProcess };
