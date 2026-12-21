const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openAgenticWorkspaceHistory, saveWorkspaceAgenticRun, workspaceRunDir } = require('../src/agentic/workspaceHistory');
const { createSshWorkspaceBackend } = require('../src/agentic/ssh/sshWorkspaceBackend');
const { fakeRemote } = require('./smoke-agentic-ssh-workspace-backend');

function deferred() {
  let resolve: (value?: any) => void;
  const promise = new Promise<any>(done => { resolve = done; });
  return { promise, resolve };
}

async function main() {
  let createWorkspaceMemoryService;
  try { ({ createWorkspaceMemoryService } = require('../src/agentic/workspaceMemoryService')); }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
  assert.equal(typeof createWorkspaceMemoryService, 'function', 'a completed run must be queued for the next workspace conversation');
  const memoryFile = require('../src/agentic/workspaceMemoryFile');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-memory-service-'));
  const data = path.join(temp, 'data');
  let service;
  const batches: any[] = [];
  const summary = async (options, text, runs) => {
    batches.push({ ids: runs.map(run => run.runId), model: options.runtime.model, text });
    if (runs.every(run => run.finalText === 'no-change')) return null;
    const decisions = [...text.matchAll(/^- (.+)$/gm)].map(match => match[1]);
    return { decisions: [...decisions, ...runs.map(run => run.finalText)], nextSteps: [] };
  };
  function start(dependencies: any = {}) {
    service?.shutdown();
    service = createWorkspaceMemoryService(data, { summarizeWorkspaceMemory: summary, ...dependencies });
  }
  function workspace(id, policy = 'allow', mode = 'always') {
    const root = path.join(temp, id);
    fs.mkdirSync(root, { recursive: true });
    return { workspaceStorageRoot: root, workspaceContext: { workspaceId: id, workspaceRoot: root, kind: 'local',
      policy: { writeMode: policy, readRoots: ['.'] } }, agenticConfig: { approvals: { executionMode: mode } },
      runtime: { model: 'current-model', timeoutMs: 3000 } };
  }
  function save(options, runId, overrides: any = {}) {
    return saveWorkspaceAgenticRun(options.workspaceStorageRoot, {
      workspaceId: options.workspaceContext.workspaceId, runId, threadId: 'thread-' + runId, status: 'completed',
      prompt: 'Remember the explicit result for ' + runId, finalText: runId, model: 'model-' + runId, ...overrides
    });
  }
  function complete(options, id, overrides = {}) {
    const persisted = save(options, id, overrides);
    service.completed(options, persisted);
    return persisted;
  }
  const filePath = options => path.join(options.workspaceContext.workspaceRoot, 'memory.md');
  try {
    start();
    const a = workspace('a', 'ask');
    const old = save(a, 'before-rollout');
    const floor = service.activate(a);
    assert.equal(typeof floor, 'number');
    service.completed(a, old);
    assert.equal(await service.prepare(a), '', 'rollout must keep pre-existing conversations out of a fresh workspace');
    assert.ok(!fs.existsSync(filePath(a)));
    const first = complete(a, 'Windows ZIP verified');
    service.completed(a, first);
    complete(a, 'SSH reconnect next');
    for (const status of ['running', 'failed', 'cancelled', 'waiting_approval']) complete(a, status, { status });
    complete(a, 'question', { events: [{ type: 'codex_user_input', output: { kind: 'question' } }] });
    complete(a, 'internal', { stats: { agenticInternal: 'workspace_memory' } });
    complete(a, 'goal-clear', { prompt: '/goal clear' });
    complete(a, 'korean-goal-clear', { prompt: '삭제', agenticCommand: { command: 'goal', prompt: '삭제' } });
    const combined = await service.prepare(a);
    assert.match(combined, /Windows ZIP verified/);
    assert.match(combined, /SSH reconnect next/);
    assert.deepEqual(batches.flatMap(batch => batch.ids), ['Windows ZIP verified', 'SSH reconnect next']);
    assert.equal(batches.at(-1).model, 'model-SSH reconnect next', 'batch must use the last completed run model');
    const b = workspace('b');
    assert.equal(await service.prepare(b), '');
    const corrected = combined.replace('Windows ZIP verified', 'Windows ZIP manually corrected');
    fs.writeFileSync(filePath(a), corrected);
    service.completed(a, first);
    assert.equal(await service.prepare(a), corrected, 'duplicate final persist must preserve the user correction');
    complete(a, 'nothing-new', { finalText: 'no-change' });
    assert.equal(await service.prepare(a), corrected);
    assert.equal(await service.prepare(a), corrected);
    assert.equal(batches.filter(batch => batch.ids.includes('nothing-new')).length, 1);

    save(a, 'saved-before-crash');
    start();
    assert.match(await service.prepare(a), /saved-before-crash/, 'a saved run without a queue row must be found on restart');
    assert.ok(!batches.some(batch => batch.ids.includes('before-rollout')));
    fs.unlinkSync(filePath(a));
    complete(a, 'before-deletion-observed');
    assert.equal(await service.prepare(a), '', 'deletion discards the entire previously queued prefix');
    start();
    assert.equal(await service.prepare(a), '');
    complete(a, 'after-deletion');
    assert.match(await service.prepare(a), /after-deletion/);
    assert.doesNotMatch(fs.readFileSync(filePath(a), 'utf8'), /saved-before-crash|before-deletion-observed/);

    const manual = workspace('manual', 'ask', 'manual');
    service.activate(manual);
    complete(manual, 'declined');
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!fs.existsSync(filePath(manual)));
    let prompts = 0;
    const decline = async details => { assert.equal(details.path, 'memory.md'); prompts++; return false; };
    assert.equal(await service.prepare(manual, { approve: decline }), '');
    assert.equal(await service.prepare(manual, { approve: decline }), '');
    assert.equal(prompts, 1, 'declined batch must be consumed once');
    complete(manual, 'approved');
    const approvalOpened = deferred();
    const firstOwner = new AbortController();
    const abandoned = service.prepare(manual, { signal: firstOwner.signal, approve: async (_args, signal) => {
      approvalOpened.resolve();
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      return false;
    } });
    await approvalOpened.promise;
    const newOwner = service.prepare(manual, { approve: async () => true });
    firstOwner.abort();
    await assert.rejects(abandoned, error => error.name === 'AbortError');
    assert.match(await newOwner, /approved/);
    assert.doesNotMatch(fs.readFileSync(filePath(manual), 'utf8'), /declined/);

    const blocked = deferred(), started = deferred(), lateStarted = deferred(), releaseLate = deferred();
    const concurrent = workspace('concurrent');
    start({ summarizeWorkspaceMemory: async (opts, current, runs) => {
      if (runs[0].runId === 'one') { started.resolve(); await blocked.promise; }
      if (runs[0].runId === 'two') { lateStarted.resolve(); await releaseLate.promise; }
      return summary(opts, current, runs);
    } });
    const emptyCutoff = service.activate(concurrent);
    complete(concurrent, 'one');
    await started.promise;
    assert.equal(await service.prepare({ ...concurrent, workspaceMemoryCutoff: emptyCutoff }), '', 'a zero cutoff cannot wait on a later run');
    const cutoff = service.activate(concurrent);
    const controller = new AbortController();
    const waiting = service.prepare({ ...concurrent, workspaceMemoryCutoff: cutoff }, { signal: controller.signal });
    const unaffected = service.prepare({ ...concurrent, workspaceMemoryCutoff: cutoff });
    complete(concurrent, 'two');
    controller.abort();
    await assert.rejects(waiting, error => error.name === 'AbortError');
    blocked.resolve();
    assert.match(await unaffected, /one/, 'earlier cutoff cannot wait on the later batch');
    await lateStarted.promise;
    releaseLate.resolve();
    assert.match(await service.prepare(concurrent), /two/);

    const conflict = workspace('conflict');
    let collisions = 0;
    start({ writeWorkspaceMemory: async (context, before, body, signal) => {
      if (++collisions === 1) fs.writeFileSync(filePath(conflict), 'manual edit\n');
      return memoryFile.writeWorkspaceMemory(context, before, body, signal);
    } });
    service.activate(conflict);
    complete(conflict, 'retried-decision');
    const merged = await service.prepare(conflict);
    assert.match(merged, /^manual edit\n/);
    assert.match(merged, /retried-decision/);
    assert.equal(collisions, 2);

    const ssh: any = workspace('ssh-history');
    const remote = fakeRemote();
    const sshWorkspace = { id: 'ssh-history', kind: 'ssh', root: '/srv/project' };
    const backend = createSshWorkspaceBackend({ workspaceId: sshWorkspace.id, root: sshWorkspace.root,
      session: remote.session, policy: ssh.workspaceContext.policy });
    await backend.ensureReady();
    Object.assign(ssh.workspaceContext, { kind: 'ssh', workspaceRoot: backend.root, backend });
    const history = await openAgenticWorkspaceHistory(sshWorkspace, backend);
    const saveRemote = (store, runId, overrides = {}) => store.save({ runId, threadId: 'thread-' + runId,
      status: 'completed', prompt: 'Remember the confirmed result', finalText: runId, ...overrides });
    start();
    assert.equal(service.activate(ssh), 0, 'SSH admission must be synchronous before an adapter exists');
    service.completed({ ...ssh, workspaceHistory: history }, await saveRemote(history, 'confirmed-on-ssh'));
    assert.match(await service.prepare({ ...ssh, workspaceHistory: history }), /confirmed-on-ssh/);
    Object.assign(remote.nodes.get('/srv/project/memory.md'), { uid: 0, gid: 0, mode: 0o100600 });
    assert.match(await service.prepare({ ...ssh, workspaceHistory: history }), /confirmed-on-ssh/);
    const open = remote.sftp.open;
    try {
      for (const [code, expected] of [[3, 'permission'], [4, 'read']]) {
        remote.sftp.open = (_path, _flags, cb) => cb(Object.assign(new Error('private path'), { code }));
        const notices = [];
        assert.equal(await service.prepare({ ...ssh, workspaceHistory: history },
          { notify: (status, reason) => notices.push([status, reason]) }), '');
        assert.deepEqual(notices, [['failed', expected]]);
      }
    } finally { remote.sftp.open = open; }
    assert.ok(!fs.existsSync(workspaceRunDir(ssh.workspaceStorageRoot)), 'SSH memory reads the original remote transcript');

    const remoteOptions = { ...ssh, workspaceHistory: history };
    const missingRun = await saveRemote(history, 'missing-remote');
    const nextRun = await saveRemote(history, 'after-missing');
    const missingPath = [...remote.nodes.keys()].find(name => name.includes('/runs/missing-remote-'));
    assert.ok(missingPath);
    remote.nodes.delete(missingPath);
    service.completed(remoteOptions, missingRun);
    service.completed(remoteOptions, nextRun);
    const recoveredText = await service.prepare(remoteOptions);
    assert.match(recoveredText, /after-missing/);
    assert.doesNotMatch(recoveredText, /missing-remote/);
    assert.equal(remote.nodes.get('/srv/project/memory.md').mode, 0o100600);

    const damagedRun = await saveRemote(history, 'damaged-remote');
    const damagedNode = remote.nodes.get([...remote.nodes.keys()].find(name => name.includes('/runs/damaged-remote-')));
    const originalContent = damagedNode.content;
    damagedNode.content = Buffer.from('{');
    service.completed(remoteOptions, damagedRun);
    const failures = [];
    const report = { notify: (status, reason) => { if (status === 'failed') failures.push(reason); } };
    await service.prepare(remoteOptions, report);
    damagedNode.content = originalContent;
    const readFile = remote.sftp.readFile;
    try {
      remote.sftp.readFile = (name, cb) => name.includes('/runs/')
        ? cb(Object.assign(new Error('connection lost'), { code: 'ECONNRESET' })) : readFile(name, cb);
      await service.prepare(remoteOptions, report);
    } finally { remote.sftp.readFile = readFile; }
    assert.deepEqual(failures, ['history', 'history']);
    assert.match(await service.prepare(remoteOptions), /damaged-remote/);

    await saveRemote(history, 'saved-before-ssh-crash');
    const foreign = await openAgenticWorkspaceHistory({ ...sshWorkspace, id: 'foreign-ssh-history' }, backend);
    await saveRemote(foreign, 'copied-from-foreign-project');
    await new Promise(resolve => setTimeout(resolve, 2));

    const listing = deferred(), finishListing = deferred(), laterBegan = deferred(), finishLater = deferred();
    start({ summarizeWorkspaceMemory: async (options, current, runs) => {
      if (runs.some(run => run.runId === 'completed-after-ssh-admission')) { laterBegan.resolve(); await finishLater.promise; }
      return summary(options, current, runs);
    } });
    const reopened = await openAgenticWorkspaceHistory(sshWorkspace, backend);
    const reconnecting = { ...ssh, runId: 'first-after-reconnect' };
    reconnecting.workspaceMemoryCutoff = service.activate(reconnecting);
    const preparing = service.prepare({ ...reconnecting, workspaceHistory: { ...reopened, async list(options) {
      listing.resolve();
      await finishListing.promise;
      return reopened.list(options);
    } } });
    await Promise.race([listing.promise, preparing.then(() => assert.fail('reopened memory must scan SSH history'))]);
    service.completed({ ...ssh, workspaceHistory: reopened }, await saveRemote(reopened, 'completed-after-ssh-admission'));
    finishListing.resolve();
    const firstAfterReconnect = await preparing;
    assert.match(firstAfterReconnect, /saved-before-ssh-crash/);
    assert.doesNotMatch(firstAfterReconnect, /completed-after-ssh-admission|copied-from-foreign-project/);
    await laterBegan.promise;
    finishLater.resolve();
    const afterReconnect = await service.prepare({ ...ssh, workspaceHistory: reopened });
    assert.match(afterReconnect, /completed-after-ssh-admission/);
    assert.doesNotMatch(afterReconnect, /copied-from-foreign-project/);
    assert.equal(await reopened.get('copied-from-foreign-project', { workspaceId: sshWorkspace.id }), null);
    assert.equal((await reopened.get('copied-from-foreign-project')).runId, 'copied-from-foreign-project');

    for (const outcome of ['written', 'unwritten', 'edited']) {
      const target: any = workspace(outcome);
      const remote = fakeRemote();
      const backend = createSshWorkspaceBackend({ workspaceId: outcome, root: '/srv/project', session: remote.session,
        policy: target.workspaceContext.policy });
      await backend.ensureReady();
      Object.assign(target.workspaceContext, { kind: 'ssh', workspaceRoot: backend.root, backend });
      target.workspaceHistory = await openAgenticWorkspaceHistory({ id: outcome, kind: 'ssh', root: backend.root }, backend);
      const withSftp = remote.session.withSftp;
      const rename = remote.sftp.rename;
      const lostConnection = () => Object.assign(new Error('secret endpoint diagnostics'), { code: 'ECONNRESET' });
      const statuses = [];
      start();
      service.activate(target);
      const persisted = await saveRemote(target.workspaceHistory, 'journal-' + outcome);
      remote.sftp.rename = (from, to, callback) => {
        if (outcome !== 'unwritten') rename(from, to, assert.ifError);
        remote.session.withSftp = async () => { throw lostConnection(); };
        callback(lostConnection());
      };
      service.completed(target, persisted);
      await service.prepare(target, { notify: (status, reason) => statuses.push([status, reason]) });
      assert.ok(statuses.some(([status, reason]) => status === 'failed' && reason === 'write'));
      assert.doesNotMatch(JSON.stringify(statuses), /secret endpoint/);
      remote.session.withSftp = withSftp;
      remote.sftp.rename = rename;
      if (outcome === 'edited') remote.nodes.get('/srv/project/memory.md').content = Buffer.from('corrected while disconnected');
      const beforeRecovery = batches.length;
      start();
      const recovered = await service.prepare(target);
      if (outcome === 'edited') assert.equal(recovered, 'corrected while disconnected');
      else assert.match(recovered, /journal-/);
      assert.equal(batches.length - beforeRecovery, outcome === 'unwritten' ? 1 : 0,
        'after reconnect the original, target and user-edited hashes have distinct recovery outcomes');
      assert.ok(!fs.existsSync(path.join(target.workspaceStorageRoot, 'memory.md')), 'the local SSH mirror must not receive the project file');
    }

    const crash = workspace('crash-after-replace');
    start({ writeWorkspaceMemory: async (...args) => {
      await memoryFile.writeWorkspaceMemory(...args);
      service.shutdown(); // Close the DB between successful replacement and its acknowledgement.
    } });
    service.activate(crash);
    complete(crash, 'committed-on-disk');
    await service.prepare(crash);
    const priorBatches = batches.length;
    start();
    assert.match(await service.prepare(crash), /committed-on-disk/);
    assert.equal(batches.length, priorBatches, 'restart must acknowledge a successful replacement without replay');

    const backlog = workspace('backlog');
    service.activate(backlog);
    const backlogStart = batches.length;
    const names = Array.from({ length: 11 }, (_, index) => 'queued-' + (index + 1));
    for (const name of names) complete(backlog, name);
    assert.match(await service.prepare(backlog), /queued-11/);
    const backfill = batches.slice(backlogStart);
    assert.ok(backfill.length >= 2 && backfill.every(batch => batch.ids.length <= 8));
    assert.deepEqual(backfill.flatMap(batch => batch.ids), names);

    const resumed = workspace('resumed-admissions', 'ask', 'manual');
    service.activate(resumed);
    for (let index = 0; index < 10; index++) {
      const options = { ...resumed, runId: 'followup-' + index };
      service.activate(options);
      service.release(options); // Runtime already has an accepted native turn.
      complete(options, options.runId);
    }
    const approvals = [];
    await service.prepare(resumed, { approve: async ({ runCount }) => { approvals.push(runCount); return false; } });
    const duplicateOwners = workspace('duplicate-admissions', 'ask', 'manual');
    service.activate(duplicateOwners);
    complete(duplicateOwners, 'earlier');
    const abandonedStart = { ...duplicateOwners, runId: 'same-client-id' };
    const otherStart = { ...abandonedStart };
    service.activate(abandonedStart);
    service.activate(otherStart);
    service.release({ ...abandonedStart }); // An SSH connection failed for this caller.
    service.release(abandonedStart);
    complete(duplicateOwners, 'later');
    const separate = [];
    await service.prepare(duplicateOwners, { approve: async ({ runCount }) => { separate.push(runCount); return false; } });
    service.release(otherStart);
    const expired = workspace('abandoned-admission', 'ask', 'manual');
    service.activate(expired);
    complete(expired, 'before-handshake');
    service.activate({ ...expired, workspaceMemoryDeadline: Date.now() + 12 });
    const canceled = { ...expired };
    const canceledCutoff = service.activate(canceled);
    await assert.rejects(service.prepare({ ...canceled, workspaceMemoryCutoff: canceledCutoff },
      { signal: AbortSignal.abort() }), error => error.name === 'AbortError');
    await new Promise(resolve => setTimeout(resolve, 20));
    complete(expired, 'after-handshake');
    const afterAbandon = [];
    await service.prepare(expired, { approve: async ({ runCount }) => { afterAbandon.push(runCount); return false; } });
    assert.deepEqual(afterAbandon, [2], 'an expired handshake and an already-cancelled send must both release their cutoff');

    const linked = workspace('linked-answers');
    const evidence = [];
    start({ summarizeWorkspaceMemory: async (_opts, _text, runs) => {
      for (const run of runs) evidence.push([run.runId, run.answeredQuestion || '']);
      return null;
    } });
    service.activate(linked);
    const choice = 'Which release package should we verify?\n- A: Windows ZIP\n- B: portable executable';
    for (const [name, kind, threadId, workspaceId] of [
      ['decision', 'question', 'same-thread', 'linked-answers'],
      ['secret', 'secret', 'same-thread', 'linked-answers'],
      ['elicitation', 'elicitation', 'same-thread', 'linked-answers'],
      ['another-thread', 'question', 'other-thread', 'linked-answers'],
      ['another-workspace', 'question', 'same-thread', 'another-workspace']
    ]) {
      save(linked, name, { workspaceId, threadId, finalText: name === 'decision' ? choice : 'private source question ' + name,
        events: [{ type: 'codex_user_input', output: { kind } }] });
      complete(linked, 'answer-' + name, { threadId: 'same-thread', prompt: 'A', finalText: 'Confirmed.',
        events: [{ type: 'codex_user_input_answered', output: { runId: name } }] });
    }
    await service.prepare(linked);
    assert.deepEqual({ approvals, separate, evidence }, { approvals: [8, 2], separate: [1, 1],
      evidence: [['answer-decision', choice], ['answer-another-thread', ''], ['answer-another-workspace', '']] },
      'released admissions must coalesce, a distinct waiting owner keeps its cutoff, and only a linked ordinary question supplies answer context');

    for (const change of ['manual', 'blocked']) {
      const publishing = workspace('policy-at-publish-' + change, 'ask');
      let stricter = false;
      const latest = { ...publishing, refreshWorkspaceMemoryContext: () => ({
        ...publishing.workspaceContext, executionMode: stricter && change === 'manual' ? 'manual' : 'always',
        policy: { ...publishing.workspaceContext.policy, denyPatterns: stricter && change === 'blocked' ? ['memory.md'] : [] }
      }) };
      start({ writeWorkspaceMemory: async (...args) => {
        stricter = true;
        return memoryFile.writeWorkspaceMemory(...args);
      } });
      service.activate(latest);
      complete(latest, 'not-yet-authorized');
      const status = [];
      assert.equal(await service.prepare(latest, { notify: (result, reason) => status.push([result, reason]) }), '',
        'permission changes during file publication must preserve the old file');
      assert.ok(!fs.existsSync(filePath(latest)));
      assert.ok(status.some(([result, reason]) => result === 'failed' && reason === 'permission'));
      if (change === 'manual') {
        let requests = 0;
        assert.match(await service.prepare(latest, { approve: async () => { requests++; return true; } }), /not-yet-authorized/);
        assert.equal(requests, 1);
      }
    }

    const slow = workspace('timeout');
    const release = deferred(), began = deferred();
    fs.writeFileSync(filePath(slow), 'last readable text');
    start({ summarizeWorkspaceMemory: async (...args) => { began.resolve(); await release.promise; return summary(args[0], args[1], args[2]); } });
    service.activate(slow);
    complete(slow, 'slow-work');
    await began.promise;
    const notices = [];
    const fallback = await service.prepare({ ...slow, runtime: { ...slow.runtime, timeoutMs: 40 } },
      { notify: (status, reason) => notices.push([status, reason]) });
    assert.equal(fallback, 'last readable text');
    assert.ok(notices.some(([status, reason]) => status === 'failed' && reason === 'timeout'));
    let mayRead = true;
    const revoked = service.prepare({ ...slow, runtime: { ...slow.runtime, timeoutMs: 60 },
      refreshWorkspaceMemoryContext: () => ({ ...slow.workspaceContext,
        policy: { ...slow.workspaceContext.policy, denyPatterns: mayRead ? [] : ['memory.md'] } }) });
    await new Promise(resolve => setImmediate(resolve));
    mayRead = false;
    assert.equal(await revoked, '', 'a send that times out after permission is revoked must omit the cached text');
    release.resolve();
    assert.match(await service.prepare(slow), /slow-work/);

    const unavailable = workspace('summary-unavailable');
    start({ summarizeWorkspaceMemory: async () => { throw new Error('workspace_memory_summary_failed:503'); } });
    service.activate(unavailable);
    complete(unavailable, 'retry-summary');
    const reasons = [];
    await service.prepare(unavailable, { notify: (status, reason) => { if (status === 'failed') reasons.push(reason); } });
    assert.deepEqual(reasons, ['summary']);
    start();
    assert.match(await service.prepare(unavailable), /retry-summary/);

    const lost = workspace('lost-history');
    service.activate(lost);
    const damaged = complete(lost, 'recover-damaged-history');
    const backup = fs.readFileSync(damaged.filePath);
    fs.writeFileSync(damaged.filePath, '{');
    const lostStatus = [];
    assert.equal(await service.prepare(lost, { notify: status => lostStatus.push(status) }), '');
    assert.ok(lostStatus.includes('failed'), 'the foreground must report a history file that cannot be materialized');
    fs.writeFileSync(damaged.filePath, backup);
    assert.match(await service.prepare(lost), /recover-damaged-history/, 'repairing the file must allow the outstanding batch to retry');
  } finally {
    service?.shutdown();
    const target = path.resolve(temp);
    assert.equal(path.dirname(target), path.resolve(os.tmpdir()), 'cleanup must stay inside the temporary directory');
    await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  console.log('workspace memory service smoke ok');
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
