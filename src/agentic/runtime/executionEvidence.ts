const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { assertPathAllowed } = require('../toolGuards');
const { verificationCommandInfo, verificationDiagnostics, isNativeCodePath, nativeVerificationGuidance, nativeBuildOutputPath, nativeExecutionTarget, isVerificationCommand } = require('./verificationPolicy');
const { observeWorkspaceFiles, workspaceObservationChanges } = require('./workspaceObservation');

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
    // Recovery receipts describe evidence availability, not a new tool effect.
    delete value.originalSources;
    delete value.writtenSources;
    delete value.snapshotErrors;
    delete value.sourceReviewPending;
    if (['terminal', 'process'].includes(tool)) for (const key of ['durationMs', 'elapsedMs', 'updatedAt', 'lastActivityAt']) delete value[key];
  }
  return crypto.createHash('sha256').update(JSON.stringify(stableValue(value)) ?? '').digest('hex');
}

function createExecutionEvidenceTracker(workspace: any = {}) {
  const root = String(workspace.workspaceRoot || workspace.root || '');
  const tracked = new Map();
  const baselines = new Map();
  const processes = new Map();
  const nativeExecutables = new Map();
  const processObservations = new Map();
  const observations = new WeakMap();
  const executionStarts = new WeakMap();
  let inputStateCache = null;
  const verificationInputs = (command) => {
    const state = inputStateCache?.state || observeWorkspaceFiles(workspace);
    // Known code checks use code/config/assets and any documents referenced by
    // those inputs. Unknown commands keep the full workspace fingerprint.
    const codeCheck = isVerificationCommand(command);
    const documents = /\.(?:md|txt|rst|adoc)$/i;
    const documentPaths = [...state.files.keys()].filter(file => documents.test(file));
    const referenced = new Set<string>(inputStateCache?.referenced || []);
    if (!inputStateCache && documentPaths.length) {
      for (const file of state.files.keys()) {
        if (documents.test(file)) continue;
        try {
          const text = fs.readFileSync(assertPathAllowed(root, file, workspace.policy || {}, 'read').absolutePath, 'utf8');
          for (const doc of documentPaths) if (text.includes(doc) || text.includes(path.basename(doc))) referenced.add(doc);
          // Dynamic file discovery can consume any document: retain all inputs.
          if (/readdir|glob\s*\(|globSync|walk\s*\(|rglob\s*\(|(?:readFile(?:Sync)?|read_text|read_bytes|open|fopen|ifstream)\s*\(\s*[^'"\s]/.test(text)) {
            for (const doc of documentPaths) referenced.add(doc);
          }
        } catch { state.complete = false; }
      }
    }
    inputStateCache = { state, referenced: [...referenced] };
    for (const doc of documentPaths) if (String(command).includes(doc) || String(command).includes(path.basename(doc))) referenced.add(doc);
    const files = [...state.files].filter(([file]) => !codeCheck || !documents.test(file) || referenced.has(file));
    return { complete: state.complete, files: files.sort(([a], [b]) => a.localeCompare(b)).map(([path, digest]) => ({ path, digest })) };
  };
  let revision = 0;
  const snapshot = (file) => {
    if (!root || workspace.kind === 'ssh' || workspace.backend?.kind === 'ssh') return null;
    try {
      const target = assertPathAllowed(root, file, workspace.policy || {}, 'read');
      const relativePath = target.relativePath.replaceAll('\\', '/');
      if (!fs.existsSync(target.absolutePath)) return { path: relativePath, digest: null };
      const stat = fs.statSync(target.absolutePath);
      if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return null;
      return { path: relativePath, digest: crypto.createHash('sha256').update(fs.readFileSync(target.absolutePath)).digest('hex') };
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
    inputStateCache = null;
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
    watch(paths: string[] = []) { for (const file of paths.slice(0, 128)) if (file) remember(file); },
    refresh,
    fileCurrent(file, digest) { return snapshot(file)?.digest === digest; },
    checkCurrent(check) {
      if (check.stale) return false;
      if (!check.inputSnapshot?.complete) return check.workspaceRevision === revision;
      const current = verificationInputs(check.command);
      return current.complete && JSON.stringify(current.files) === JSON.stringify(check.inputSnapshot.files);
    },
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
    invalidate(previous = 0, preserveRevision = false) { revision = Math.max(revision, previous) + (preserveRevision ? 0 : 1); tracked.clear(); baselines.clear(); processes.clear(); processObservations.clear(); nativeExecutables.clear(); },
    stateFor(call) {
      refresh();
      const file = ['read_file', 'write_file', 'patch', 'patch_file'].includes(call.name) ? call.arguments?.path : null;
      const state = file ? snapshot(file) : null;
      return state ? `${state.path}:${state.digest}` : `workspace:${revision}`;
    },
    before(call, entry: any = {}) {
      refresh();
      if (call.arguments?.path && ['read_file', 'write_file', 'patch', 'patch_file'].includes(call.name)) remember(call.arguments.path);
      if (['terminal', 'process', 'delegate_task', 'delegate'].includes(call.name)) for (const file of tracked.keys()) remember(file);
      const before = new Map(tracked);
      executionStarts.set(before, Date.now());
      if (['terminal', 'process', 'execute_code'].includes(call.name) || (call.name.startsWith('mcp__') && entry.readOnly !== true)) {
        observations.set(before, observeWorkspaceFiles(workspace));
      }
      return before;
    },
    after(call, output: any = {}, before = new Map()) {
      inputStateCache = null;
      const value = output?.result && typeof output.result === 'object' ? output.result : output;
      const skipped = value?.skipped || value?.approval_required || value?.clarification_required;
      const process = call.name === 'process' && ['wait', 'get'].includes(call.arguments?.operation) ? value?.process : null;
      const ownFileEffect = ['write_file', 'patch', 'patch_file'].includes(call.name) && !skipped ? value?.executionEvidence : null;
      const changed = new Set<string>(ownFileEffect?.effect === 'observed-change' ? ownFileEffect.changedPaths || [] : []);
      // Background mutations can happen between launch and the first wait/get.
      const observation = (process && processObservations.get(process.id)) || observations.get(before);
      let coverage = null;
      let afterObservation = null;
      if (observation && !skipped) {
        const after = afterObservation = observeWorkspaceFiles(workspace);
        coverage = { beforeComplete: observation.complete, afterComplete: after.complete };
        for (const [file, baseline] of workspaceObservationChanges(observation, after)) {
          if (!baselines.has(file) && baselines.size < 128) baselines.set(file, baseline);
          changed.add(file);
        }
        if (process && processObservations.has(process.id)) processObservations.set(process.id, after);
      }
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
      if (coverage) evidence.workspaceObservation = coverage;
      const nativeChanges = [...changed].filter(isNativeCodePath);
      if (nativeChanges.length) evidence.verificationGuidance = nativeVerificationGuidance(nativeChanges);
      evidence.childChecks = children.flatMap((child) => {
        const childEvidence = child.completionEvidence;
        const digests = childEvidence.fileDigests || [];
        const current = digests.length > 0 && digests.every((row) => snapshot(row.path)?.digest === row.digest);
        return current ? (childEvidence.checks || []).map((check) => ({ ...check, workspaceRevision: revision, childSessionId: child.sessionId })) : [];
      });
      if (call.name === 'terminal' && !skipped && value?.background && value.processId) {
        processes.set(value.processId, { command: String(value.command || call.arguments?.command || ''), cwd: String(value.cwd || call.arguments?.workdir || root), workspaceRevision: revision,
          startedAt: executionStarts.get(before) });
        if (afterObservation) processObservations.set(value.processId, afterObservation);
        if (processes.size > 128) {
          const oldest = processes.keys().next().value;
          processes.delete(oldest);
          processObservations.delete(oldest);
        }
      }
      const launched = process && processes.get(process.id);
      if (launched && process.status === 'exited' && Number.isInteger(process.exitCode)) evidence.verification = {
        ...launched, processId: process.id, exitCode: process.exitCode, completed: !process.signal
      };
      if (process?.status === 'exited') processObservations.delete(process.id);
      const exitCode = value?.exitCode ?? value?.exit_code;
      if (call.name === 'terminal' && !skipped && !value?.background && Number.isInteger(exitCode)) evidence.verification = {
        command: String(value.command || call.arguments?.command || ''),
        cwd: String(value.cwd || call.arguments?.workdir || root),
        exitCode,
        startedAt: executionStarts.get(before),
        completed: !value.timedOut && !value.aborted && !value.cancelled && !value.signal,
        workspaceRevision: revision
      };
      if (evidence.verification) {
        Object.assign(evidence.verification, verificationCommandInfo(evidence.verification.command));
        const check = evidence.verification;
        if (check.completed) check.inputSnapshot = verificationInputs(check.command);
        const outputPath = nativeBuildOutputPath(check.command);
        if (outputPath && check.completed && check.exitCode === 0) {
          const built = snapshot(path.resolve(check.cwd, outputPath));
          if (built?.digest) nativeExecutables.set(built.path, { ...built, command: check.command, workspaceRevision: check.workspaceRevision });
          if (nativeExecutables.size > 32) nativeExecutables.delete(nativeExecutables.keys().next().value);
        }
        const executable = nativeExecutionTarget(check.command);
        const current = executable ? snapshot(path.resolve(check.cwd, executable)) : null;
        const built = current && nativeExecutables.get(current.path);
        if (!check.accepted && built && current.digest === built.digest) {
          Object.assign(check, { accepted: true, kind: 'native-execution', buildCommand: built.command, workspaceRevision: built.workspaceRevision });
          delete check.reason;
        }
        if (evidence.verification.accepted && evidence.verification.exitCode !== 0) {
          evidence.verification.diagnostics = verificationDiagnostics(process || value);
        }
      }
      return evidence;
    }
  };
}

module.exports = { createExecutionEvidenceTracker, resultDigest };
