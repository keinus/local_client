const fs = require('node:fs');
const crypto = require('node:crypto');
const { assertPathAllowed } = require('../toolGuards');
const { verificationCommandInfo } = require('./verificationPolicy');

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
}

function resultDigest(tool, output) {
  if (output?.storedToolResult && output.resultDigest) return output.resultDigest;
  const value = output && typeof output === 'object' ? { ...output } : output;
  if (value && typeof value === 'object') {
    delete value.executionEvidence;
    delete value.errorDetails;
    if (['terminal', 'process'].includes(tool)) for (const key of ['durationMs', 'elapsedMs', 'updatedAt', 'lastActivityAt']) delete value[key];
  }
  return crypto.createHash('sha256').update(JSON.stringify(stableValue(value)) ?? '').digest('hex');
}

function createExecutionEvidenceTracker(workspace: any = {}) {
  const root = String(workspace.workspaceRoot || workspace.root || '');
  const tracked = new Map();
  const baselines = new Map();
  const processes = new Map();
  let revision = 0;
  const snapshot = (file) => {
    if (!root || workspace.kind === 'ssh' || workspace.backend?.kind === 'ssh') return null;
    try {
      const target = assertPathAllowed(root, file, workspace.policy || {}, 'read');
      if (!fs.existsSync(target.absolutePath)) return { path: target.relativePath, digest: null };
      const stat = fs.statSync(target.absolutePath);
      if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return null;
      return { path: target.relativePath, digest: crypto.createHash('sha256').update(fs.readFileSync(target.absolutePath)).digest('hex') };
    } catch { return null; }
  };
  const remember = (file, establishBaseline = true) => {
    const state = snapshot(file);
    if (state) {
      // Keep the first observation across tracking eviction. When the bounded
      // baseline cache fills, unknown baselines stay conservative.
      if (!baselines.has(state.path) && baselines.size < 128) baselines.set(state.path, establishBaseline ? state.digest : undefined);
      tracked.set(state.path, state.digest);
    }
    while (tracked.size > 128) {
      const oldest = tracked.keys().next().value;
      tracked.delete(oldest);
    }
    return state;
  };
  const refresh = () => {
    let changed = false;
    for (const [file, digest] of tracked) {
      const next = snapshot(file);
      if (!next || next.digest !== digest) changed = true;
      if (next) tracked.set(file, next.digest);
      else tracked.delete(file);
    }
    if (changed) revision += 1;
  };
  return {
    get revision() { return revision; },
    refresh,
    snapshot() { return [...tracked].map(([file, digest]) => ({ path: file, digest,
      ...(baselines.has(file) ? { baselineDigest: baselines.get(file) } : {}) })); },
    netChangedPaths(paths: string[] = []) {
      return paths.filter((file) => {
        const current = snapshot(file);
        // Missing/remote/legacy baselines cannot prove that a change was undone.
        return !current || !baselines.has(current.path) || current.digest !== baselines.get(current.path);
      });
    },
    restore(rows: any[] = []) {
      const matching = new Set();
      for (const row of rows.slice(0, 128)) {
        const current = remember(row.path);
        if (current) {
          if (Object.prototype.hasOwnProperty.call(row, 'baselineDigest')) baselines.set(current.path, row.baselineDigest);
          else baselines.set(current.path, undefined);
        }
        if (current && current.digest === row.digest) matching.add(current.path);
      }
      return matching;
    },
    invalidate(previous = 0) { revision = Math.max(revision, previous) + 1; tracked.clear(); baselines.clear(); processes.clear(); },
    stateFor(call) {
      refresh();
      const file = ['read_file', 'write_file', 'patch', 'patch_file'].includes(call.name) ? call.arguments?.path : null;
      const state = file ? snapshot(file) : null;
      return state ? `${state.path}:${state.digest}` : `workspace:${revision}`;
    },
    before(call) {
      refresh();
      if (call.arguments?.path && ['read_file', 'write_file', 'patch', 'patch_file'].includes(call.name)) remember(call.arguments.path);
      if (['terminal', 'process', 'delegate_task', 'delegate'].includes(call.name)) for (const file of tracked.keys()) remember(file);
      return new Map(tracked);
    },
    after(call, output: any = {}, before = new Map()) {
      const value = output?.result && typeof output.result === 'object' ? output.result : output;
      const skipped = value?.skipped || value?.approval_required || value?.clarification_required;
      const ownFileEffect = ['write_file', 'patch', 'patch_file'].includes(call.name) && !skipped ? value?.executionEvidence : null;
      const changed = new Set<string>(ownFileEffect?.effect === 'observed-change' ? ownFileEffect.changedPaths || [] : []);
      const children = ['delegate', 'delegate_task'].includes(call.name) ? (value.results || []).filter((child) => child.finishReason === 'stop' && child.completionEvidence) : [];
      for (const child of children) {
        const childEvidence = child.completionEvidence;
        for (const file of childEvidence.changedPaths || []) {
          const digest = (childEvidence.fileDigests || []).find((row) => row.path === file);
          if (digest && snapshot(file)?.digest === digest.digest) changed.add(file);
        }
      }
      for (const [file, digest] of before) {
        const next = remember(file, false);
        if (next && next.digest !== digest) changed.add(file);
      }
      if (call.name === 'read_file' && value?.path) remember(value.path);
      // A delegated/otherwise unseen mutation is not a pre-change observation.
      for (const file of changed) remember(file, false);
      if (changed.size) revision += 1;
      const evidence: any = {
        effect: changed.size ? 'observed-change' : ownFileEffect?.effect === 'observed-no-change' ? 'observed-no-change' : 'unknown',
        changedPaths: [...changed],
        workspaceRevision: revision,
        resultDigest: resultDigest(call.name, output)
      };
      evidence.childChecks = children.flatMap((child) => {
        const childEvidence = child.completionEvidence;
        const digests = childEvidence.fileDigests || [];
        const current = digests.length > 0 && digests.every((row) => snapshot(row.path)?.digest === row.digest);
        return current ? (childEvidence.checks || []).map((check) => ({ ...check, workspaceRevision: revision, childSessionId: child.sessionId })) : [];
      });
      if (call.name === 'terminal' && !skipped && value?.background && value.processId) {
        processes.set(value.processId, { command: String(value.command || call.arguments?.command || ''), cwd: String(value.cwd || call.arguments?.workdir || root), workspaceRevision: revision });
        if (processes.size > 128) processes.delete(processes.keys().next().value);
      }
      const process = call.name === 'process' && ['wait', 'get'].includes(call.arguments?.operation) ? value?.process : null;
      const launched = process && processes.get(process.id);
      if (launched && process.status === 'exited' && Number.isInteger(process.exitCode)) evidence.verification = {
        ...launched, processId: process.id, exitCode: process.exitCode, completed: !process.signal
      };
      const exitCode = value?.exitCode ?? value?.exit_code;
      if (call.name === 'terminal' && !skipped && !value?.background && Number.isInteger(exitCode)) evidence.verification = {
        command: String(value.command || call.arguments?.command || ''),
        cwd: String(value.cwd || call.arguments?.workdir || root),
        exitCode,
        completed: !value.timedOut && !value.aborted && !value.cancelled,
        workspaceRevision: revision
      };
      if (evidence.verification) Object.assign(evidence.verification, verificationCommandInfo(evidence.verification.command));
      return evidence;
    }
  };
}

module.exports = { createExecutionEvidenceTracker, resultDigest };
