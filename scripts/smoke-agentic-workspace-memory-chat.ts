import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createChatService } = require('../src/chatService');
const { installCodexGeneration, shutdownCodexGeneration } = require('../src/codexGeneration');
const { defaultConfig } = require('../src/config');
const { ensureDataLayout } = require('../src/paths');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { createHistoryStore } = require('../src/historyStore');
const { shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { ensureSshWorkspace } = require('../src/agentic/ssh/sshWorkspaceRegistry');
const { createSshWorkspaceBackend } = require('../src/agentic/ssh/sshWorkspaceBackend');
const { getWorkspaceAgenticRun, saveWorkspaceAgenticRun, workspaceRunDir } = require('../src/agentic/workspaceHistory');
const { saveWorkspacePolicy } = require('../src/agentic/workspacePolicy');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');
const { fakeRemote } = require('./smoke-agentic-ssh-workspace-backend');

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-memory-chat-'));
  const dataRoot = path.join(temp, 'data');
  const workspaceRoot = path.join(temp, 'project');
  const events: string[] = [];
  const logs: string[] = [];
  const marker = 'The fixture uses ZIP for Windows verification.';
  const token = 'fixture-upstream-credential';
  const privateError = 'fixture-sensitive-memory-error';
  const provider = await startCodexResponseServer(({ res }) => {
    events.push('model');
    replyCodexText(res, 'User-visible answer.');
  });
  let service;
  try {
    ensureDataLayout(dataRoot);
    fs.mkdirSync(workspaceRoot);
    const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
    const config = defaultConfig();
    Object.assign(config.upstream, { baseUrl: provider.baseUrl, model: 'default-model', timeoutMs: 30000 });
    config.rag.enabledDefault = false;
    installCodexGeneration(dataRoot);
    const ssh = ensureSshWorkspace(dataRoot, { targetId: 'smoke-peer', hostFingerprint: 'fixture-peer-key', canonicalRoot: '/srv/project' });
    const remoteFixture = fakeRemote();
    const backend = createSshWorkspaceBackend({ workspaceId: ssh.id, root: ssh.canonicalRoot, session: remoteFixture.session, policy: ssh.policy });
    const completions = [];
    const admissions = new Set();
    let failure = '';
    const workspaceMemory = {
      activate(options) {
        events.push('activate');
        if (failure === 'activate') throw new Error(privateError);
        admissions.add(options.runId);
        return 0;
      },
      release(options) { admissions.delete(options.runId); },
      async prepare() { return marker; },
      completed(options, saved) {
        events.push('completed');
        const persisted = options.workspaceHistory.get(saved.runId, { workspaceId: saved.workspaceId });
        completions.push({ options, saved, persisted });
        if (failure === 'completed') throw new Error(privateError);
      }
    };
    const historyStore = createHistoryStore(dataRoot, config);
    service = createChatService({ dataRoot, workspaceMemory, historyStore,
      resolveAgenticWorkspaceBackend: async () => {
        events.push('ssh-connect');
        if (failure === 'ssh') throw new Error('ssh_connection_failed');
        return { workspaceBackend: backend };
      },
      onLog: line => {
        logs.push(line);
        if (failure === 'completed' && /workspace_memory_.*_failed/.test(line)) throw new Error(privateError);
      },
      getRuntimeState: () => ({ appliedConfig: config, upstreamToken: token }) });
    const agenticRequest = async (id, prompt = id, workspaceId = workspace.id, metadata = {}) => {
      const response = await service.request({ model: 'selected-agentic-model', messages: [{ role: 'user', content: prompt }],
        metadata: { thread_id: id, client_request_id: id, agentic: { enabled: true, workspace_id: workspaceId, ...metadata }, rag: { enabled: false } }
      }, { signal: AbortSignal.timeout(30000) });
      assert.equal(response.status, 200);
      const stream = await response.text();
      assert.match(stream, /User-visible answer\./);
      assert.match(stream, /data: \[DONE\]/);
    };

    const ordinary = await service.request({ model: 'ordinary-model', messages: [{ role: 'user', content: 'Normal chat' }],
      metadata: { thread_id: 'successful-run', rag: { enabled: false }, agentic: { workspace_id: workspace.id } } }, { signal: AbortSignal.timeout(30000) });
    const ordinaryBody = await ordinary.json();
    assert.equal(ordinary.status, 200, JSON.stringify(ordinaryBody));
    assert.equal(ordinaryBody.choices[0].message.content, 'User-visible answer.');
    assert.deepEqual(events, ['model'], 'ordinary Chat must never activate or write workspace memory');
    assert(!JSON.stringify(provider.requests[0].body.input).includes(marker));
    const ordinaryHistory = historyStore.listRecentMessages('successful-run');
    assert.equal(ordinaryHistory.length, 2, 'ordinary Chat must still persist its turn');

    const prompt = 'Confirm the next check.\n\n<attached_file name="test.txt" mime="text/plain">\nATTACHMENT_FIXTURE\n</attached_file>';
    const submitted = Date.now();
    await agenticRequest('successful-run', prompt, workspace.id, { include_chat_history: true });
    assert.deepEqual(historyStore.listRecentMessages('successful-run'), ordinaryHistory,
      'a legacy Agentic flag must not add workspace content to an ordinary Chat thread');
    assert.deepEqual(events, ['model', 'activate', 'model', 'completed'], 'activate before the model and register the saved run afterward');
    const { options, saved, persisted } = completions[0];
    const disk = await persisted;
    assert.equal(options.workspaceMemory, workspaceMemory);
    assert.equal(options.workspaceMemoryCutoff, 0, 'zero is a valid first-request cutoff');
    assert(options.workspaceMemoryDeadline >= submitted + config.upstream.timeoutMs && options.workspaceMemoryDeadline <= Date.now() + config.upstream.timeoutMs);
    assert.equal(options.runtime.model, 'selected-agentic-model');
    assert.equal(options.workspaceContext.workspaceId, workspace.id);
    assert.equal(options.dataRoot, dataRoot);
    assert.equal(options.workspaceStorageRoot, workspaceRoot);
    assert.equal(disk.runId, saved.runId);
    assert.equal(disk.prompt, prompt, 'the original workspace history retains the user prompt and inline attachment');
    assert.equal(disk.finalText, 'User-visible answer.');
    assert(!JSON.stringify(disk).includes(token), 'the runtime credential must stay out of workspace history');

    const beforeSsh = events.length;
    await agenticRequest('ssh-run', 'Check the remote project.', ssh.id, { includeChatHistory: true });
    assert.equal(historyStore.listRecentMessages('ssh-run').length, 0,
      'a legacy Agentic flag must not copy SSH workspace history into ordinary Chat');
    assert.deepEqual(events.slice(beforeSsh), ['activate', 'ssh-connect', 'model', 'completed'], 'capture the cutoff before the SSH handshake');
    const remote = completions.at(-1);
    assert.equal(remote.options.workspaceContext.workspaceRoot, ssh.canonicalRoot);
    assert.equal(remote.options.workspaceStorageRoot, path.join(dataRoot, 'agentic', 'workspaces', ssh.id, 'runtime'));
    assert.equal(remote.options.refreshWorkspaceMemoryContext().backend, backend);
    assert.equal(remote.options.workspaceHistory.files.remote, true);
    assert.equal((await remote.persisted).workspaceId, ssh.id);
    assert.equal((await remote.persisted).prompt, 'Check the remote project.');
    assert.ok(!fs.existsSync(workspaceRunDir(remote.options.workspaceStorageRoot)), 'SSH runs must remain in remote history');
    failure = 'ssh';
    const disconnected = await service.request({ model: 'selected-agentic-model', messages: [{ role: 'user', content: 'Reconnect' }],
      metadata: { thread_id: 'new-ssh-thread', client_request_id: 'disconnected', agentic: { enabled: true, workspace_id: ssh.id } } });
    assert.equal(disconnected.status, 503);
    assert(!admissions.has('disconnected'), 'release the captured cutoff if the SSH handshake fails before native execution');

    const previousPolicy = workspace.policy;
    const previousAgentic = config.agentic;
    try {
      saveWorkspacePolicy(workspaceRoot, { ...previousPolicy, writeMode: 'deny' });
      config.agentic = { ...previousAgentic, approvals: { ...previousAgentic.approvals, executionMode: 'manual' } };
      assert.equal(options.refreshWorkspaceMemoryContext().policy.writeMode, 'deny', 'an in-flight memory operation must see a policy change');
      assert.equal(options.refreshWorkspaceMemoryContext().executionMode, 'manual');
    } finally {
      saveWorkspacePolicy(workspaceRoot, previousPolicy);
      config.agentic = previousAgentic;
    }
    for (const phase of ['activate', 'completed']) {
      failure = phase;
      const id = `memory-error-${phase}`;
      const beforeRequest = events.length;
      await agenticRequest(id);
      assert.equal(getWorkspaceAgenticRun(workspaceRoot, id).status, 'completed');
      assert.equal(events.slice(beforeRequest).filter(event => event === 'activate').length, 1, 'an activation failure must not move the submission cutoff');
      assert(!logs.some(line => line.includes(privateError)), 'memory diagnostics must not expose exception details');
    }

    const blocked = saveWorkspaceAgenticRun(workspaceRoot, { runId: 'history-error' }).filePath;
    fs.unlinkSync(blocked);
    fs.mkdirSync(blocked);
    failure = '';
    const registered = completions.length;
    await agenticRequest('history-error');
    assert.equal(completions.length, registered, 'only a successfully persisted workspace run may enter memory');
    assert(JSON.stringify(provider.requests[1].body.input).includes(marker), 'the native first turn receives the memory service');
    console.log('PASS: Agentic Chat memory lifecycle, live policy, ordinary Chat isolation and metadata/store failures');
  } finally {
    await service?.closeAsync();
    await shutdownCodexRuns();
    await shutdownCodexGeneration();
    await provider.close();
    closeAllAppDbs();
    assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()));
    await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

void main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
