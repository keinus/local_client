const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function main() {
  const { inspectCodexWindowsSandbox, requireCodexWindowsSandbox } = require('../src/agentic/codexWindowsSandbox');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-windows-'));
  const calls = [];
  let status = 'notConfigured';
  let success = true;
  let closed = 0;
  const dependencies = { platform: 'win32', createClient: (options, handlers) => {
    assert(!options.args.includes('default_permissions=":danger-full-access"'), 'sandbox diagnostics must inspect the restricted execution environment');
    return {
    request: async (method) => {
      calls.push(method);
      if (method === 'windowsSandbox/readiness') return { status };
      if (method === 'windowsSandbox/setupStart') {
        if (success) status = 'ready';
        handlers.onNotification({ method: 'windowsSandbox/setupCompleted', params: { success, error: success ? null : 'setup declined' } });
      }
      return {};
    }, notify: () => {}, onClose: () => () => {}, close: async () => { closed++; }
    };
  } };
  try {
    assert.equal((await inspectCodexWindowsSandbox(root, false, dependencies)).status, 'notConfigured');
    assert(!calls.includes('windowsSandbox/setupStart'), 'read-only diagnostics must not initiate elevation');
    await assert.rejects(requireCodexWindowsSandbox({ request: async () => ({ status: 'notConfigured' }) }), /설정.*에이전트 실행/);
    assert.equal((await inspectCodexWindowsSandbox(root, true, dependencies)).status, 'ready');
    success = false;
    status = 'updateRequired';
    await assert.rejects(inspectCodexWindowsSandbox(root, true, dependencies), /setup declined/);
    assert.equal(closed, 3);
    console.log('PASS: Windows sandbox diagnostics stay read-only; explicit setup handles success and rejection');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

void main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
