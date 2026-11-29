const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { installElectronMock, waitFor } = require('./smoke-agentic-ipc-local');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');

function userTexts(body) {
  return (body.input || []).filter(row => row.role === 'user')
    .flatMap(row => Array.isArray(row.content) ? row.content.map(part => part.text) : [row.content]);
}

async function main() {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, 'agentic-memory-smoke-'));
  const dataRoot = path.join(root, 'data');
  const electron = installElectronMock();
  const decision = 'Use the lavender release checklist for Windows.';
  const manual = 'MANUAL_WORKSPACE_NOTE_461';
  const externalEdit = 'EDITED_AFTER_FIRST_TURN_523';
  const nativeNote = 'NATIVE_SHARED_NOTE_922';
  const foreground = [];
  const summaries = [];
  let releaseSummary;
  let producedDecision = false;
  const provider = await startCodexResponseServer(async ({ body, res }) => {
    if (body.text?.format?.schema?.properties?.nextSteps || String(body.instructions).includes('workspace_memory_summary')) {
      summaries.push(body);
      const changed = !producedDecision && JSON.stringify(body.input).includes(decision);
      if (changed) {
        producedDecision = true;
        await new Promise(resolve => { releaseSummary = resolve; });
      }
      replyCodexText(res, JSON.stringify({ changed, decisions: changed ? [decision] : [], nextSteps: [] }));
    } else {
      foreground.push(body);
      replyCodexText(res, '작업 기록을 확인했습니다.');
    }
  });
  let lifecycle;
  try {
    const { registerIpc } = require('../src/ipc');
    const { installCodexGeneration } = require('../src/codexGeneration');
    const { createWorkspaceMemoryService } = require('../src/agentic/workspaceMemoryService');
    const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
    const { getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
    const projects = ['alpha', 'beta'].map(name => {
      const dir = path.join(root, name);
      fs.mkdirSync(dir);
      return ensureAgenticWorkspace(dataRoot, dir);
    });
    const [alpha, beta] = projects;
    const memoryFile = path.join(alpha.root, 'memory.md');
    fs.writeFileSync(memoryFile, '# 수동 메모\r\n\r\n' + manual + '\r\n');
    const nativeHome = path.join(dataRoot, 'agentic', 'codex');
    fs.mkdirSync(path.join(nativeHome, 'memories_v2'), { recursive: true });
    fs.writeFileSync(path.join(nativeHome, 'config.toml'), '[features]\nmemories=true\n[memories]\nversion="v2"\n');
    fs.writeFileSync(path.join(nativeHome, 'memories_v2', 'memory_summary.md'), nativeNote);
    installCodexGeneration(dataRoot);
    const memory = createWorkspaceMemoryService(dataRoot);
    const released: string[] = [];
    const offlineSsh = { on() {}, shutdown() {}, async createWorkspaceBackend() { throw new Error('fixture_ssh_offline'); } };
    lifecycle = registerIpc({ dataRoot, logFile: path.join(root, 'test.log'), sshConnectionController: offlineSsh,
      workspaceMemory: { ...memory, release(options) { released.push(options.runId); memory.release(options); } },
      runtimeState: { upstreamToken: '', appliedConfig: {
        upstream: { model: 'local-primary', baseUrl: provider.baseUrl, timeoutMs: 30000 },
        apiPaths: {}, agentic: { rag: { enabled: false } }, rag: { enabledDefault: false }, wiki: {}
      } }, historyStore: { getStoreMode: () => 'memory', getStorePath: () => '', appendMessage() {}, appendTurn() {} } });
    function start(project, threadId, runId, prompt, model = 'local-primary') {
      return electron.handlers.get('agentic:start-run')({}, { workspaceId: project.id, threadId, runId, model, prompt });
    }
    async function done(project, runId) {
      const run = await waitFor(() => {
        const row = getWorkspaceAgenticRun(project.root, runId);
        return row && ['completed', 'failed', 'cancelled'].includes(row.status) && row;
      }, 30000);
      assert.equal(run.status, 'completed', run.error || run.statusDetail);
    }
    const request = prompt => [...foreground].reverse().find(body => userTexts(body).includes(prompt));
    const { ensureSshWorkspace } = require('../src/agentic/ssh/sshWorkspaceRegistry');
    const remote = ensureSshWorkspace(dataRoot, { targetId: 'offline', hostFingerprint: 'test', canonicalRoot: '/test' });
    await assert.rejects(start(remote, 'offline', 'offline-admission', 'unreachable'), /fixture_ssh_offline/);
    assert.deepEqual(released, ['offline-admission'], 'a failed SSH connection must release its reserved cutoff before retrying');
    await start(alpha, 'first', 'initial', decision);
    await done(alpha, 'initial');
    assert.ok(request(decision) && userTexts(request(decision)).some(text => text?.includes(manual)), 'read the project file on the first turn');

    const next = '새 대화에서 다음 작업을 알려줘.';
    await start(alpha, 'second', 'handoff', next, 'local-secondary');
    await waitFor(() => releaseSummary && electron.sentRunEvents.some(row => row.payload?.runId === 'handoff'
      && row.payload.event?.type === 'workspace_memory' && row.payload.event.output?.status === 'waiting'), 20000);
    assert.equal(request(next), undefined, 'first model turn must wait for the captured completed run');
    releaseSummary();
    await done(alpha, 'handoff');
    assert.equal(request(next)?.model, 'local-secondary');
    const written = fs.readFileSync(memoryFile, 'utf8');
    assert.ok(written.startsWith('# 수동 메모\r\n\r\n' + manual + '\r\n'));
    const memoryEvents = electron.sentRunEvents.filter(row => row.payload?.runId === 'handoff' && row.payload.event?.type === 'workspace_memory');
    assert.ok(written.includes(decision), 'expected the decision on disk before first turn; memory events ' + JSON.stringify(memoryEvents.map(row => row.payload.event.output)));
    assert.ok(userTexts(request(next)).some(text => text?.includes('workspace_memory') && text.includes(decision)), 'expected the decision in the next model request');
    assert.equal(summaries[0].model, 'local-primary');

    fs.appendFileSync(memoryFile, '\n' + externalEdit + '\n');
    const followup = '같은 대화를 이어갑니다.';
    await start(alpha, 'second', 'followup', followup, 'local-secondary');
    await done(alpha, 'followup');
    assert.ok(!JSON.stringify(request(followup).input).includes(externalEdit), 'resumed conversation must not receive a second memory block');

    const other = '별개 프로젝트에서 시작합니다.';
    await start(beta, 'other', 'isolated', other);
    await done(beta, 'isolated');
    assert.ok(!JSON.stringify(request(other).input).includes(decision));
    assert.ok(!JSON.stringify(foreground).includes(nativeNote));
    assert.ok(!fs.existsSync(path.join(beta.root, 'memory.md')), 'a fresh workspace with no facts needs no file');

    const betaNote = 'BETA_PROJECT_FIRST_TURN';
    fs.writeFileSync(path.join(beta.root, 'memory.md'), betaNote);
    const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
    const { saveWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
    createAgenticSessionStore(dataRoot).appendRun({ runId: 'legacy-db', workspaceId: alpha.id, threadId: 'shared-legacy-id',
      messages: [{ role: 'user', content: 'ALPHA_SQLITE_PROMPT' }], finalText: 'ALPHA_SQLITE_ANSWER' });
    async function firstInput(project, thread, id) {
      await start(project, thread, id, id);
      await done(project, id);
      return JSON.stringify(request(id).input);
    }
    const fresh = await firstInput(beta, 'shared-legacy-id', 'new-beta-thread');
    assert.ok(fresh.includes(betaNote) && !fresh.includes('ALPHA_SQLITE_'), 'a foreign SQLite thread with the same id must not suppress first-turn memory');
    const resumed = await firstInput(alpha, 'shared-legacy-id', 'resumed-alpha-thread');
    assert.ok(resumed.includes('ALPHA_SQLITE_PROMPT') && resumed.includes('ALPHA_SQLITE_ANSWER') && !resumed.includes(manual),
      'same-workspace legacy SQLite history still resumes');

    const copied = { workspaceId: alpha.id, prompt: 'COPIED_PROJECT_PROMPT', finalText: 'COPIED_PROJECT_ANSWER', model: 'foreign-model' };
    saveWorkspaceAgenticRun(beta.root, { ...copied, threadId: 'copied-folder', runId: 'copied-run' });
    const copiedInput = await firstInput(beta, 'copied-folder', 'fresh-from-copied-folder');
    assert.ok(copiedInput.includes(betaNote) && !copiedInput.includes('COPIED_PROJECT_'), 'a copied .agentic record must not provide history or lock the model');
    saveWorkspaceAgenticRun(beta.root, { threadId: 'folder-legacy', runId: 'legacy-no-workspace-id', completedAt: '2020-01-01T00:00:00Z',
      prompt: 'LOCAL_LEGACY_PROMPT', finalText: 'LOCAL_LEGACY_ANSWER', model: 'local-primary' });
    for (let index = 0; index < 13; index++) {
      saveWorkspaceAgenticRun(beta.root, { ...copied, threadId: 'folder-legacy', runId: 'copied-' + index });
    }
    const folder = await firstInput(beta, 'folder-legacy', 'restored-local-folder');
    assert.ok(folder.includes('LOCAL_LEGACY_PROMPT') && !folder.includes('COPIED_PROJECT_') && !folder.includes(betaNote),
      'filter before the JSON page limit and preserve folder-local history that predates workspace IDs');
    console.log('PASS: Agentic IPC persists a decision before the next first request, shares across models, and isolates resumed threads and other workspaces');
  } finally {
    releaseSummary?.();
    await lifecycle?.beginShutdown('smoke_complete');
    await provider.close();
    electron.restore();
    const dir = fs.realpathSync.native(root);
    if (path.dirname(dir) !== parent || !/^agentic-memory-smoke-[a-zA-Z0-9]{6}$/.test(path.basename(dir))) throw new Error('unexpected_temp_root');
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

if (require.main === module) void main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
