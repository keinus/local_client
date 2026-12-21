const crypto = require('node:crypto');
const { getWorkspaceAgenticRun, listWorkspaceAgenticRunPage } = require('./workspaceHistory');
const { openWorkspaceMemoryState } = require('./workspaceMemoryState');
const { clearsCodexGoal, parseAgenticSlashCommandText } = require('./slashCommand');

function completedUserRun(run, workspaceId) {
  if (!run?.runId || run.workspaceId !== workspaceId || run.status !== 'completed' || run.ok === false) return false;
  if (run.agenticInternal || run.stats?.agenticInternal) return false;
  const terminal = Array.isArray(run.events) && run.events.filter(event => event.type === 'run_terminal').at(-1)?.output;
  return terminal?.ok !== false;
}

function eligible(run, workspaceId) {
  if (!completedUserRun(run, workspaceId)) return false;
  const command = run.agenticCommand;
  if (clearsCodexGoal({ ...command, prompt: command?.prompt ?? run.prompt })
      || clearsCodexGoal(parseAgenticSlashCommandText(run.rawPrompt || run.prompt))) return false;
  const evidence = run.completionEvidence || run.stats?.completionEvidence;
  return !evidence?.userInput && run.taskStatus !== 'needs_reply' && evidence?.taskStatus !== 'needs_reply' && evidence?.goal?.status !== 'paused';
}

function timeoutMs(options) {
  const value = Number(options.runtime?.timeoutMs);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.ceil(value), 2147483647) : 300000;
}

function timedScope(signals, deadline) {
  const timerController = new AbortController();
  const expire = () => timerController.abort(Object.assign(new Error('workspace_memory_timeout'), { name: 'TimeoutError' }));
  const remaining = deadline - Date.now();
  const timer = remaining > 0 ? setTimeout(expire, Math.min(remaining, 2147483647)) : null;
  if (!timer) expire();
  const signal = AbortSignal.any([...signals.filter(Boolean), timerController.signal]);
  return { signal, close() { clearTimeout(timer); } };
}

// A foreground wait can end independently of a write or another conversation.
function waitFor<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    promise.then(value => { signal.removeEventListener('abort', abort); resolve(value); },
      error => { signal.removeEventListener('abort', abort); reject(error); });
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

class MemoryStepError extends Error {
  constructor(readonly stage: string, cause: unknown) {
    super(stage, { cause });
  }
}

function safeReason(error, fallback = 'unavailable') {
  if (error instanceof MemoryStepError) return safeReason(error.cause, error.stage);
  const code = String(error?.code || error?.message || '');
  if (error?.name === 'TimeoutError' || /timeout|timed_out|deadline/i.test(code)) return 'timeout';
  if (code === 'stale_file') return 'conflict';
  if (/path_not_allowed|permission|access|approval_required|EACCES|EPERM/i.test(code)) return 'permission';
  if (code === 'workspace_policy_unavailable') return 'policy';
  if (code === 'workspace_memory_acl_unavailable') return 'acl';
  if (/too_large|size_limit/.test(code)) return 'file_too_large';
  if (/invalid|marker|encoding/.test(code)) return 'invalid';
  return fallback;
}

async function memoryStep<T>(stage: string, action: () => Promise<T>): Promise<T> {
  try { return await action(); }
  catch (error) { throw new MemoryStepError(stage, error); }
}

function createWorkspaceMemoryService(dataRoot, dependencies: any = {}) {
  const file = require('./workspaceMemoryFile');
  const summary = require('./workspaceMemorySummary');
  const read = dependencies.readWorkspaceMemory || file.readWorkspaceMemory;
  const write = dependencies.writeWorkspaceMemory || file.writeWorkspaceMemory;
  const writable = dependencies.assertWorkspaceMemoryWritable || file.assertWorkspaceMemoryWritable;
  const summarize = dependencies.summarizeWorkspaceMemory || summary.summarizeWorkspaceMemory;
  const slots = new Map();
  const admissionKey = Symbol('workspaceMemoryAdmission');
  const issued = new WeakMap();
  const lifetime = new AbortController();
  let state;

  function scopeOf(options) {
    const context = options?.workspaceContext;
    const id = context?.workspaceId;
    const kind = context?.kind || 'local';
    const history = options?.workspaceStorageRoot || context?.historyRoot || (kind === 'local' && context?.workspaceRoot);
    if (!id || !context.workspaceRoot || !history) throw new Error('workspace_memory_unavailable');
    return { id, root: context.workspaceRoot, history, kind };
  }

  function slotFor(options, currentRunId = '') {
    lifetime.signal.throwIfAborted();
    const scope = scopeOf(options);
    state ||= openWorkspaceMemoryState(dataRoot);
    let slot = slots.get(scope.id);
    if (!slot) {
      slot = { ...scope, active: null, scheduled: null, background: null, epoch: 0, reservations: new Set() };
      if (scope.kind === 'ssh') {
        slot.restoreBefore = Date.now();
        const { fresh, rollout } = state.initialize(scope.id);
        slot.rollout = rollout;
        if (!fresh) slot.completionsDuringRestore = new Set();
      }
      slots.set(scope.id, slot);
    }
    if (slot.root !== scope.root || slot.kind !== scope.kind || slot.history !== scope.history) throw new Error('workspace_memory_scope_changed');
    if (scope.kind !== 'ssh' && !slot.reconciled) {
      const { fresh, rollout } = state.initialize(scope.id);
      slot.rollout = rollout;
      // Once per activation after startup. Ordinary completions insert their own row
      // immediately after the history save and never enumerate the directory.
      const saved = listWorkspaceAgenticRunPage(scope.history, { historyIndex: true }).runs;
      const recent = saved.filter(run => run.runId !== currentRunId && eligible(run, scope.id)
        && Date.parse(run.completedAt) >= rollout).reverse();
      state.restore(scope.id, recent, fresh);
      slot.reconciled = true;
    }
    return slot;
  }

  function restoreRemoteHistory(slot, options) {
    if (slot.restoring) return slot.restoring;
    const pending = slot.completionsDuringRestore;
    const scope = timedScope([lifetime.signal], Date.now() + timeoutMs(options));
    const page = Promise.resolve().then(() => {
      scope.signal.throwIfAborted();
      if (!options.workspaceHistory) throw new Error('workspace_memory_history_unavailable');
      return options.workspaceHistory.list({ workspaceId: slot.id, historyIndex: true });
    });
    slot.restoring = waitFor<any>(page, scope.signal).then(({ runs }) => {
      scope.signal.throwIfAborted();
      const recovered = runs.filter(run => {
        const time = Date.parse(run.completedAt);
        return !pending.has(run.runId) && time >= slot.rollout && time < slot.restoreBefore && eligible(run, slot.id);
      }).reverse();
      state.restore(slot.id, recovered, false);
      // Recovered records precede this activation's completions. Translate each
      // admission to the durable prefix it captured before the SSH connection.
      const cutoffs = [state.high(slot.id)];
      for (const runId of pending) {
        state.enqueue(slot.id, runId);
        cutoffs.push(state.high(slot.id));
      }
      for (const reservation of slot.reservations) {
        if (reservation.restorePrefix !== undefined) reservation.cutoff = cutoffs[reservation.restorePrefix];
      }
      slot.completionsDuringRestore = null;
      schedule(slot);
    }).finally(() => { scope.close(); slot.restoring = null; });
    return slot.restoring;
  }

  function discard(slot, reservation) {
    if (slot?.reservations.delete(reservation)) {
      clearTimeout(reservation.timer);
      reservation.timer = null;
    }
  }

  function reserve(slot, cutoff, deadline, restorePrefix?) {
    const remaining = Math.min(2147483647, deadline - Date.now());
    if (!(remaining > 0)) return null;
    const reservation = { cutoff, originalCutoff: cutoff, restorePrefix, timer: null };
    // Admission can precede SSH setup. An abandoned setup has the same deadline
    // as its foreground send, even if it never enters the runtime.
    reservation.timer = setTimeout(() => discard(slot, reservation), remaining);
    reservation.timer.unref();
    slot.reservations.add(reservation);
    return reservation;
  }

  function release(options) {
    if (!options) return;
    const slot = slots.get(options.workspaceContext?.workspaceId);
    discard(slot, ticket(options));
  }

  function ticket(options) {
    return issued.has(options) ? issued.get(options) : options[admissionKey];
  }

  function activate(options) {
    try {
      const slot = slotFor(options);
      const cutoff = state.high(slot.id);
      discard(slot, issued.get(options));
      const restorePrefix = slot.completionsDuringRestore?.size;
      const reservation = restorePrefix !== undefined || (cutoff && state.pending(slot.id, cutoff).length)
        ? reserve(slot, cutoff, options.workspaceMemoryDeadline ?? Date.now() + timeoutMs(options), restorePrefix) : null;
      issued.set(options, reservation);
      // Desktop and HTTP both spread options on the way to the native runtime.
      // Each activation gets its own ticket even if callers use the same run ID.
      if (Object.isExtensible(options)) options[admissionKey] = reservation;
      return cutoff;
    } catch { return undefined; }
  }

  function checkedContext(options, context) {
    const original = options.workspaceContext;
    if (!context || context.workspaceId !== original.workspaceId || context.workspaceRoot !== original.workspaceRoot
        || (context.kind || 'local') !== (original.kind || 'local')) throw new Error('workspace_memory_scope_changed');
    return { ...context, backend: original.backend, memoryWriteApproved: false };
  }

  async function currentContext(options, signal) {
    signal.throwIfAborted();
    const context = options.refreshWorkspaceMemoryContext
      ? await waitFor(Promise.resolve(options.refreshWorkspaceMemoryContext()), signal) : options.workspaceContext;
    return checkedContext(options, context);
  }

  async function snapshot(options, signal) {
    const context = await currentContext(options, signal);
    signal.throwIfAborted();
    return await waitFor<any>(Promise.resolve(read(context, signal)), signal);
  }

  function memoryOptions(options) {
    const { runtime, agenticConfig, modelProfile, workspaceContext, workspaceStorageRoot, workspaceHistory, refreshWorkspaceMemoryContext } = options;
    return { dataRoot, runtime, agenticConfig, modelProfile, workspaceContext, workspaceStorageRoot, workspaceHistory, refreshWorkspaceMemoryContext };
  }

  function schedule(slot) {
    if (!slot.background || slot.scheduled || slot.active || lifetime.signal.aborted) return;
    slot.scheduled = setImmediate(() => {
      slot.scheduled = null;
      if (slot.active || lifetime.signal.aborted) return;
      try {
        const cutoff = state.high(slot.id);
        if (state.pending(slot.id, cutoff).length) startBatch(slot, slot.background, cutoff);
        else slot.background = null;
      } catch { slot.reconciled = false; }
    });
  }

  function completed(options, run) {
    if (options?.runId && options.runId === run?.runId) release(options);
    if (!eligible(run, options?.workspaceContext?.workspaceId) || lifetime.signal.aborted) return;
    try {
      const slot = slotFor(options, run.runId);
      if (Date.parse(run.completedAt) < slot.rollout) return;
      if (slot.completionsDuringRestore) {
        slot.completionsDuringRestore.add(run.runId);
        slot.background = memoryOptions(options);
        void restoreRemoteHistory(slot, slot.background).catch(() => {});
        return;
      }
      if (!state.enqueue(slot.id, run.runId)) return;
      slot.background = memoryOptions(options);
      schedule(slot);
    } catch {
      const slot = slots.get(options?.workspaceContext?.workspaceId);
      if (slot) slot.reconciled = false;
    }
  }

  async function runForSummary(slot, row, options, signal) {
    async function getRun(id, threadId = '') {
      signal.throwIfAborted();
      if (options.workspaceHistory) {
        const requireFile = slot.kind === 'ssh' && !threadId;
        return await waitFor<any>(options.workspaceHistory.get(id, { threadId, workspaceId: slot.id, requireFile }), signal);
      }
      if (slot.kind === 'ssh') throw new Error('workspace_memory_history_unavailable');
      return getWorkspaceAgenticRun(slot.history, id, { threadId });
    }
    let run;
    try { run = await getRun(row.run_id); }
    catch (error) {
      // Only SSH_FX_NO_SUCH_FILE confirms a missing transcript. A null record
      // may be damaged or belong to another workspace and must remain retryable.
      if (slot.kind === 'ssh' && error?.code === 2) return null;
      throw error;
    }
    if (!run || run.runId !== row.run_id || run.workspaceId !== slot.id) throw new Error('workspace_memory_history_unavailable');
    if (!eligible(run, slot.id)) return null;
    const id = run.completionEvidence?.answeredRunId;
    if (!run.threadId || typeof id !== 'string' || !id || id === run.runId) return run;
    const question = await getRun(id, run.threadId);
    if (!completedUserRun(question, slot.id) || question.runId !== id || question.threadId !== run.threadId) return run;
    const kind = question.completionEvidence?.userInput?.kind;
    if (!kind) return run;
    // A reply to a credential/elicitation handoff can be an opaque secret in
    // both the user's message and the assistant's echo. Exclude the whole reply.
    if (kind !== 'question') return null;
    const text = summary.sanitizeWorkspaceMemoryText(question.finalText, options.runtime?.token || options.runtime?.apiKey || '');
    return { ...run, answeredQuestion: text.slice(0, 2000) };
  }

  async function performBatch(slot, options, cutoff, owner, signal) {
    let granted = false;
    let end = cutoff;
    const manualMode = context => (context.executionMode ?? context.agenticConfig?.approvals?.executionMode
      ?? options.agenticConfig?.approvals?.executionMode) === 'manual';
    async function permission(context, before, count) {
      const writeMode = await waitFor(Promise.resolve(writable(context, signal)), signal);
      const manual = manualMode(context);
      if (!granted && ((writeMode === 'ask' && manual) || owner?.requireApproval)) {
        if (!owner?.approve) return 'approval';
        const reviewSignal = AbortSignal.any([signal, owner.signal]);
        try {
          reviewSignal.throwIfAborted();
          const decision = await waitFor(Promise.resolve(owner.approve({ path: 'memory.md', workspaceId: slot.id, runCount: count }, reviewSignal)), reviewSignal);
          reviewSignal.throwIfAborted();
          if (decision !== true) {
            state.finish(slot.id, end, before.hash);
            return 'done';
          }
          granted = true;
        } catch (error) {
          if (owner.signal.aborted && !signal.aborted) return 'owner_gone';
          throw error;
        }
      }
      context.memoryWriteApproved = !manual || granted;
      return null;
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const before = await snapshot(options, signal);
      signal.throwIfAborted();
      state.observe(slot.id, before.hash);
      const rows = state.pending(slot.id, end, summary.WORKSPACE_MEMORY_BATCH_LIMIT);
      if (!rows.length) return 'done';
      end = rows.at(-1).seq;
      const runs = (await memoryStep('history', () => Promise.all(rows.map(row => runForSummary(slot, row, options, signal))))).filter(Boolean);
      if (!runs.length) {
        state.finish(slot.id, end, before.hash);
        return 'done';
      }
      const initial = await currentContext(options, signal);
      const permissionResult = await permission(initial, before, runs.length);
      if (permissionResult) return permissionResult;
      const selected = { ...options, workspaceContext: initial,
        runtime: { ...options.runtime, model: runs.at(-1).model || options.runtime?.model } };
      const update = await memoryStep('summary', () => waitFor<any>(Promise.resolve(summarize(selected, before.text, runs, signal)), signal));
      signal.throwIfAborted();
      const text = update === null ? before.text : file.renderWorkspaceMemory(before.text, update);
      if (text === before.text) {
        const latest = await snapshot(options, signal);
        signal.throwIfAborted();
        if (latest.hash !== before.hash) {
          state.observe(slot.id, latest.hash);
          continue;
        }
        state.finish(slot.id, end, before.hash);
        return 'done';
      }
      const context = await currentContext(options, signal);
      const finalPermission = await permission(context, before, runs.length);
      if (finalPermission) return finalPermission;
      context.beforeMemoryCommit = (mode, policyModeFor) => {
        signal.throwIfAborted();
        let latest = context;
        let asynchronous = false;
        if (options.refreshWorkspaceMemoryContext) {
          const fresh = options.refreshWorkspaceMemoryContext();
          if (fresh && typeof fresh.then === 'function') {
            // A conditional rename cannot suspend here. The asynchronous policy
            // was checked above, and an ask-mode commit needs explicit approval.
            Promise.resolve(fresh).catch(() => {});
            asynchronous = true;
          } else {
            latest = checkedContext(options, fresh);
            const freshMode = policyModeFor(latest);
            if (freshMode === 'ask') mode = 'ask';
          }
        }
        if (mode === 'ask' && !granted && (asynchronous || manualMode(latest))) throw new Error('workspace_memory_approval_required');
      };
      signal.throwIfAborted();
      const after = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
      state.beginWrite(slot.id, end, before.hash, after);
      try {
        // Keep the workspace lock until replacement settles, even if this caller
        // times out. A disconnect or shutdown leaves the journal for the next read.
        await write(context, before, text, signal);
      } catch (error) {
        signal.throwIfAborted();
        const code = error?.code || error?.message;
        if (!['stale_file', 'workspace_memory_approval_required', 'path_not_allowed'].includes(code)) throw new MemoryStepError('write', error);
        state.cancelWrite(slot.id);
        if (code === 'workspace_memory_approval_required') return 'approval';
        if (code === 'path_not_allowed') throw error;
        continue;
      }
      signal.throwIfAborted();
      state.finish(slot.id, end, after);
      return 'done';
    }
    throw new Error('stale_file');
  }

  function startBatch(slot, options, cutoff, owner: any = null) {
    if (slot.active) return slot.active;
    const first = state.pending(slot.id, cutoff)[0];
    if (!first) return Promise.resolve({ status: 'done' });
    for (const reservation of slot.reservations) {
      if (reservation.cutoff < first.seq) discard(slot, reservation);
      else cutoff = Math.min(cutoff, reservation.cutoff);
    }
    slot.epoch++;
    const background = slot.background;
    const scope = timedScope([lifetime.signal], Date.now() + timeoutMs(options));
    slot.active = performBatch(slot, memoryOptions(options), cutoff, owner, scope.signal)
      .then(status => ({ status }), error => ({ status: 'failed', reason: safeReason(error) }))
      .then(result => {
        scope.close();
        slot.active = null;
        if (result.status !== 'done' && slot.background === background) slot.background = null;
        schedule(slot);
        return result;
      });
    return slot.active;
  }

  async function prepare(options, controls: any = {}) {
    const userSignal = controls.signal || options.signal;
    const deadline = controls.deadline ?? options.workspaceMemoryDeadline ?? Date.now() + timeoutMs(options);
    const scope = timedScope([lifetime.signal, userSignal], deadline);
    const notify = (status, reason?) => { try { controls.notify?.(status, reason); } catch { /* UI is best effort. */ } };
    let fallback = '';
    let reading = false;
    let slot;
    let reservation;
    let admission = ticket(options);
    // A read can overlap an active later batch. Only an idle, uninterrupted read
    // can reconcile the journal, since a writer may already be replacing its file.
    async function readCurrent() {
      const epoch = slot?.epoch;
      const idle = slot && !slot.active && !slot.completionsDuringRestore;
      reading = true;
      const value = await snapshot(options, scope.signal);
      reading = false;
      scope.signal.throwIfAborted();
      fallback = value.text;
      if (idle && !slot.active && slot.epoch === epoch) state.observe(slot.id, value.hash);
    }
    try {
      scope.signal.throwIfAborted();
      if (controls.readOnly) {
        await readCurrent();
        return fallback;
      }
      const requestedCutoff = controls.cutoff ?? options.workspaceMemoryCutoff;
      try {
        slot = slotFor(options);
        if (slot.completionsDuringRestore) {
          if (requestedCutoff == null && !admission) {
            admission = reserve(slot, state.high(slot.id), deadline, slot.completionsDuringRestore.size);
          }
          await waitFor(restoreRemoteHistory(slot, options), scope.signal);
        }
      }
      catch (error) {
        await readCurrent();
        throw error;
      }
      const restoredAdmission = admission?.restorePrefix !== undefined
        && (requestedCutoff == null || requestedCutoff === admission.originalCutoff);
      const cutoff = restoredAdmission ? admission.cutoff : requestedCutoff ?? state.high(slot.id);
      const pending = state.pending(slot.id, cutoff).length > 0;
      if (pending) {
        reservation = reserve(slot, cutoff, deadline);
        notify('waiting');
      }
      discard(slot, admission);
      await readCurrent();
      if (!pending) return fallback;
      let requireApproval = false;
      while (state.pending(slot.id, cutoff).length) {
        scope.signal.throwIfAborted();
        const job = startBatch(slot, options, cutoff, { signal: scope.signal, approve: controls.approve, requireApproval });
        const result = await waitFor<any>(job, scope.signal);
        if (result.status === 'failed') { notify('failed', result.reason === 'unavailable' ? 'update' : result.reason); break; }
        if (result.status === 'approval' && !controls.approve) { notify('failed', 'permission'); break; }
        requireApproval = result.status === 'approval';
      }
      // Fresh permissions and user edits also apply when a merge failed.
      fallback = '';
      await readCurrent();
      return fallback;
    } catch (error) {
      userSignal?.throwIfAborted();
      const reason = safeReason(error);
      notify('failed', reading && reason === 'unavailable' ? 'read' : reason);
      if (reason === 'timeout' && fallback) {
        // An SSH permission/path check needs a round trip. A local workspace can
        // still be read under its current registry and filesystem policy at the deadline.
        if (options.workspaceContext?.kind === 'ssh' || lifetime.signal.aborted) return '';
        try {
          const fresh = options.refreshWorkspaceMemoryContext ? options.refreshWorkspaceMemoryContext() : options.workspaceContext;
          if (fresh && typeof fresh.then === 'function') { Promise.resolve(fresh).catch(() => {}); return ''; }
          return file.readLocalWorkspaceMemory(checkedContext(options, fresh)).text;
        } catch { return ''; }
      }
      return fallback;
    } finally {
      discard(slot, reservation);
      discard(slots.get(options.workspaceContext?.workspaceId), admission);
      scope.close();
    }
  }

  function shutdown() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    for (const slot of slots.values()) {
      if (slot.scheduled) clearImmediate(slot.scheduled);
      for (const reservation of slot.reservations) discard(slot, reservation);
    }
    slots.clear();
    state?.close();
  }

  const readCurrent = (options, controls) => prepare(options, { ...controls, readOnly: true });
  return { activate, completed, prepare, readCurrent, release, shutdown };
}

module.exports = { createWorkspaceMemoryService };
