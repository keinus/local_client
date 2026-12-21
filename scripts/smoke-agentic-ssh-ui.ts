/* eslint-disable no-console */
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');
const { createAgenticSshConnectionSheet } = loadRendererModule(
  repoRoot,
  'renderer/features/agentic/ssh-connection-sheet.ts'
);

async function main() {
  const state: any = { agenticRunning: false, agenticAttachmentPendingCount: 0, agenticWorkspaceId: '', agenticSshFlow: {} };
  let renders = 0;
  let reconnectRequest = null;
  const api = {
    async manageAgenticSshMcp({ workspaceId, action }) {
      assert.equal(workspaceId, 'ws_recent');
      return { rows: [{ id: 'serena', version: 'test', running: action === 'status' }] };
    },
    async listAgenticSshTargets() {
      return { targets: [{ id: 'dev', label: 'devbox', hostLabel: 'dev.internal', username: 'deploy', port: 22, transport: 'proxy_command' }] };
    },
    async listAgenticWorkspaces() {
      return { workspaces: [{ id: 'ws_recent', kind: 'ssh', displayName: 'project', targetLabel: 'devbox', rootLabel: '/srv/project' }] };
    },
    async cancelAgenticSshConnection() { return { ok: true }; },
    async reconnectAgenticWorkspace(request) {
      reconnectRequest = request;
      return { ok: true, connection: { state: 'connected' } };
    }
  };
  const sheet = createAgenticSshConnectionSheet({
    state,
    getAppApi: () => api,
    workspace: { workspaceHasActiveRun: () => false, applyAgenticWorkspaceSelection() {}, selectAgenticWorkspace() {} },
    refreshApprovals: async () => {},
    refreshRuns: async () => {},
    refreshGit: async () => {},
    render: () => { renders += 1; },
    esc: (value) => String(value).replace(/[&<>]/g, ''),
    escAttr: (value) => String(value).replace(/[&<>"]/g, '')
  });
  await sheet.open();
  let html = sheet.renderHtml();
  assert.match(html, /워크스페이스 선택/);
  assert.match(html, /로컬 폴더 열기/);
  assert.match(html, /원격으로 연결/);
  assert.match(html, /user@host 또는 SSH config 별칭/);
  assert.match(html, /최근 워크스페이스/);
  assert.match(html, /agentic-workspace-entry-list/);
  assert.match(html, /agentic-ssh-refresh-btn/);
  assert.match(html, /devbox/);
  assert.match(html, /proxy_command/);
  assert.match(html, /SSH config/);
  await sheet.handleAction({ getAttribute: (name) => name === 'data-agentic-ssh-action' ? 'recent' : 'ws_recent' });
  assert.equal(reconnectRequest?.workspaceId, 'ws_recent');
  assert.equal(reconnectRequest?.reuseConnection, true, 'opening a recent project must keep its existing SSH connection');
  await sheet.open();
  sheet.handleHostPrompt({
    challengeId: 'host-1',
    connectionAttemptId: 'attempt-1',
    status: 'mismatch',
    host: 'dev.internal',
    port: 22,
    keyType: 'ssh-ed25519',
    fingerprint: `SHA256:${'C'.repeat(43)}`,
    trustedFingerprints: [`SHA256:${'D'.repeat(43)}`]
  });
  html = sheet.renderHtml();
  assert.match(html, /호스트 키가 변경되었습니다/);
  assert.match(html, /변경 확인 및 교체/);
  sheet.handleAuthPrompt({
    challengeId: 'auth-1',
    connectionAttemptId: 'attempt-1',
    kind: 'keyboard_interactive',
    title: '2FA',
    prompts: [{ text: 'Verification code', echo: false }]
  });
  state.agenticSshFlow.hostPrompt = null;
  html = sheet.renderHtml();
  assert.match(html, /Verification code/);
  assert.match(html, /data-agentic-ssh-auth-answer/);
  state.agenticSshFlow.authPrompt = null;
  state.agenticSshFlow.step = 'folders';
  state.agenticSshFlow.path = '/srv/project';
  html = sheet.renderHtml();
  assert.match(html, /agenticSshRemotePath/);
  assert.match(html, /이 폴더를 workspace로 열기/);
  state.agenticWorkspaceId = 'ws_recent';
  await sheet.workspaceAction('mcp');
  assert.match(sheet.renderHtml(), /serena · test · 실행 중/);
  await sheet.handleAction({ getAttribute: name => name === 'data-agentic-ssh-action' ? 'mcp-stop' : 'serena' });
  assert.match(sheet.renderHtml(), /serena · test · 중지됨/);
  assert.doesNotMatch(sheet.renderHtml(), /data-agentic-ssh-action="mcp-stop"/);
  assert.match(sheet.renderHtml(), /data-agentic-ssh-action="mcp-remove" data-mcp-id="serena"/);
  state.agenticSshFlow.rows = [];
  html = sheet.renderHtml();
  assert.match(html, /이 연결에서 시작한 원격 MCP가 없습니다/);
  assert.doesNotMatch(html, /mcp-remove|재시작/);
  assert.ok(renders >= 3, 'SSH flow events should request rerendering');
  console.log(JSON.stringify({ ok: true, renders }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
