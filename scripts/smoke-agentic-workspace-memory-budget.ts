import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { openCodexAgenticGateway } = require('../src/codexResponsesGateway');
const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { workspaceMemoryInput } = require('../src/agentic/workspaceMemoryFile');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');

const part = text => ({ type: 'input_text', text });
const user = (...content) => ({ role: 'user', content });

async function testRemoteMemory(provider, root) {
  const { fakeRemote } = require('./smoke-agentic-ssh-workspace-backend');
  const { createSshWorkspaceBackend } = require('../src/agentic/ssh/sshWorkspaceBackend');
  const { openAgenticWorkspaceHistory } = require('../src/agentic/workspaceHistory');
  const { createWorkspaceMemoryService } = require('../src/agentic/workspaceMemoryService');
  const remote = fakeRemote();
  const workspaceId = 'ssh-budget';
  const workspaceRoot = '/srv/project';
  const backend = createSshWorkspaceBackend({ root: workspaceRoot, workspaceId, session: remote.session });
  const workspaceHistory = await openAgenticWorkspaceHistory({ id: workspaceId, root: workspaceRoot, kind: 'ssh' }, backend);
  const dataRoot = path.join(root, 'ssh-data');
  const workspaceMemory = createWorkspaceMemoryService(dataRoot);
  const service = createCodexRunService({ recordEvent() {} });
  try {
    const run = async (id, note, window = 65536) => {
      remote.nodes.set(workspaceRoot + '/memory.md', { type: 'file', uid: 0, gid: 0, mode: 0o100600, content: Buffer.from(note) });
      const result = await service.execute({ dataRoot, workspaceHistory, workspaceMemory, workspaceStorageRoot: workspaceRoot,
        workspaceFiles: workspaceHistory.files, threadId: 'same-thread', runId: id,
        workspaceContext: { kind: 'ssh', workspaceId, workspaceRoot, backend },
        runtime: { model: 'oss-test', baseUrl: provider.baseUrl, contextWindowTokens: window },
        messages: [{ role: 'user', content: id }], signal: AbortSignal.timeout(30000) });
      const input = JSON.stringify(provider.requests.at(-1).body.input);
      assert(input.includes(id));
      return { input, events: result.events };
    };
    assert((await run('remote-first', 'REMOTE_NOTE_ONE')).input.includes('REMOTE_NOTE_ONE'));
    const updated = await run('remote-next', 'REMOTE_NOTE_TWO');
    assert(updated.input.includes('REMOTE_NOTE_TWO') && !updated.input.includes('REMOTE_NOTE_ONE'));
    const long = await run('remote-long', '# Notes\nREMOTE_NOTE_LONG ' + '한글😀 '.repeat(2000));
    assert(long.input.includes('REMOTE_NOTE_LONG') && !long.input.includes('REMOTE_NOTE_TWO'));
    assert(long.input.includes('…') && !long.input.includes('한글😀 '.repeat(2000)));
    const tight = await run('remote-tight', 'REMOTE_NOTE_TIGHT', 1000);
    assert(tight.events.some(event => event.type === 'workspace_memory' && event.output.reason === 'budget'));
  } finally { workspaceMemory.shutdown(); }
}

async function testNative(provider, root) {
  const workspaceRoot = path.join(root, 'workspace');
  fs.mkdirSync(workspaceRoot);
  fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'PROJECT_BUDGET_FIXTURE\n' + 'Use the documented check.\n'.repeat(1100));
  const note = 'The user and the app send this exact value.';
  const original = JSON.stringify({ workspace_memory: note });
  const service = createCodexRunService({ workspaceMemory: { prepare: async () => note } });
  const run = () => service.execute({
    dataRoot: path.join(root, 'data'), threadId: 'native-budget', runId: 'native-budget',
    workspaceContext: { kind: 'local', workspaceId: 'memory_budget_fixture', workspaceRoot },
    runtime: { model: 'oss-test', baseUrl: provider.baseUrl, contextWindowTokens: 7000 },
    messages: [{ role: 'user', content: original }], signal: AbortSignal.timeout(30000)
  });
  await run();
  const request = provider.requests.at(-1).body;
  assert(JSON.stringify(request).includes('PROJECT_BUDGET_FIXTURE'), 'native project instructions must actually reach the provider');
  const latest = request.input.filter(item => item.role === 'user').at(-1);
  assert.deepEqual(latest.content.map(item => item.text), [original],
    'native project instructions exhaust the budget; only the user-authored identical reference must reach the provider');
}

async function testGateway(provider) {
  const markdown = 'First complete item ' + 'a'.repeat(520) + '\nSecond complete item ' + 'b'.repeat(520);
  const text = workspaceMemoryInput(markdown);
  const reference = { text, matchingParts: 1, fit: maxTokens => workspaceMemoryInput(markdown, { maxTokens }) };
  const controller = new AbortController();
  const gateway = await openCodexAgenticGateway({ model: 'oss-test', baseUrl: provider.baseUrl, contextWindowTokens: 8000 },
    controller.signal, undefined, { getWorkspaceMemoryReference: (thread, turn) => thread === 'active' && turn === 'first' ? reference : undefined });
  try {
    const send = async (input, params: any = {}, thread = 'active', kind = 'turn') => {
      const response = await fetch(gateway.runtime.baseUrl + '/responses', { method: 'POST',
        headers: { Authorization: 'Bearer ' + gateway.runtime.token, thread_id: thread,
          'x-codex-turn-metadata': JSON.stringify({ turn_id: 'first', request_kind: kind }) },
        body: JSON.stringify({ model: 'oss-test', input, ...params }) });
      assert.equal(response.status, 200);
      await response.text();
      return provider.requests.at(-1).body.input;
    };
    const original = part('Preserve my prompt.');
    const added = part(text);
    const input = [user(original, added)];
    const tools = [{ type: 'function', name: 'native_mcp', description: 's'.repeat(4800), parameters: { type: 'object' } }];
    const native = { tools, instructions: 'i'.repeat(10200) };
    const partial = (await send(input, native))[0].content;
    assert.deepEqual(partial[0], original);
    assert.deepEqual(JSON.parse(partial[1].text).workspace_memory.split('\n'), [markdown.split('\n')[0]],
      'the native instructions and MCP schema should leave room for one complete note');
    const full = { instructions: 'i'.repeat(20000) };
    reference.matchingParts = 2;
    assert.deepEqual(await send([user(added, added)], full), [user(added)], 'keep identical user-authored parts');
    assert.deepEqual(await send([user(original, added)], full), [user(original, added)],
      'if the app-added part is missing, retain the same literal text within a multipart user message');
    reference.matchingParts = 1;
    assert.deepEqual(await send([user(added)], full), [user(added)], 'a plain user message is never app memory');
    assert.deepEqual(await send([user(original, added), user(original)], full),
      [user(original, added), user(original)], 'preserve historical user input');
    assert.deepEqual(await send(input, full, 'other-thread'), input);
    assert.deepEqual(await send(input, full, 'active', 'compaction'), input);
    const image = { type: 'input_image', image_url: 'data:image/png;base64,' + 'A'.repeat(100000) };
    const multimodal = [user(original, image, added)];
    assert.deepEqual(await send(multimodal), multimodal, 'image byte size must not displace memory');
    assert.deepEqual(await send(multimodal, { instructions: 'i'.repeat(10600) }), [user(original, image)],
      'reserve the normal image tokens before adding notes');
  } finally { await gateway.close(); }
}

async function main() {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, 'memory-budget-'));
  const provider = await startCodexResponseServer(({ res }) => replyCodexText(res, 'Done.'));
  try {
    await testNative(provider, root);
    await testGateway(provider);
    await testRemoteMemory(provider, root);
    console.log('SMOKE PASS: actual provider budget preserves Agentic user input, images and native history');
  } finally {
    await shutdownCodexRuns();
    await provider.close();
    const target = fs.realpathSync.native(root);
    if (path.dirname(target) !== parent || !/^memory-budget-[a-z\d]{6}$/i.test(path.basename(target))) throw new Error('unexpected_temp_root');
    await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
