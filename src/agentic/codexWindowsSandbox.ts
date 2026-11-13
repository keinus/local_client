const fs = require('node:fs');
const { codexSessionPaths } = require('./codexSessionStore');
const { codexProcessOptions } = require('./codexConfig');
const { createCodexClient } = require('./codexClient');
const { spawnCodexProcess, withCodexStartupLock } = require('./codexProcess');

async function requireCodexWindowsSandbox(client) {
  const { status } = await client.request('windowsSandbox/readiness', {});
  if (status !== 'ready') throw new Error('Windows 실행 환경 설정이 필요합니다. 설정 > 에이전트 실행에서 Windows 실행 환경 설정을 눌러주세요.');
}

async function inspectCodexWindowsSandbox(dataRoot, setup = false, dependencies: any = {}) {
  const { home } = codexSessionPaths({ dataRoot });
  return await withCodexStartupLock(home, () => inspectSandbox(dataRoot, setup, dependencies));
}

async function inspectSandbox(dataRoot, setup, dependencies) {
  if ((dependencies.platform || process.platform) !== 'win32') return { status: 'notRequired' };
  const { home } = codexSessionPaths({ dataRoot });
  fs.mkdirSync(home, { recursive: true });
  const options = codexProcessOptions({ runtime: { model: 'diagnostics', baseUrl: 'http://127.0.0.1/v1' },
    workspaceContext: { workspaceRoot: home }, agenticConfig: { approvals: { executionMode: 'manual' } } }, home);
  let resolveSetup;
  let rejectSetup;
  const completed = new Promise((resolve, reject) => { resolveSetup = resolve; rejectSetup = reject; });
  completed.catch(() => {});
  const handlers = { onNotification(message) {
    if (message.method !== 'windowsSandbox/setupCompleted') return;
    if (message.params?.success) resolveSetup();
    else rejectSetup(new Error(message.params?.error || 'codex_windows_sandbox_setup_failed'));
  } };
  let client;
  let removeListener = () => {};
  let timer;
  try {
    client = dependencies.createClient ? dependencies.createClient(options, handlers) : createCodexClient(spawnCodexProcess(options), handlers);
    removeListener = client.onClose(rejectSetup);
    await client.request('initialize', { clientInfo: { name: 'privatearchive-sandbox-setup', version: '1' } });
    client.notify('initialized');
    if (setup) {
      timer = setTimeout(() => rejectSetup(new Error('codex_windows_sandbox_setup_timeout')), 300000);
      await client.request('windowsSandbox/setupStart', { mode: 'elevated', cwd: home });
      await completed;
    }
    return await client.request('windowsSandbox/readiness', {});
  } finally {
    clearTimeout(timer);
    removeListener();
    await client?.close();
  }
}

module.exports = { inspectCodexWindowsSandbox, requireCodexWindowsSandbox };
