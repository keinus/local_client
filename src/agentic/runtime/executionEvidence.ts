const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { assertPathAllowed } = require('../toolGuards');
const { commandTextFromInput } = require('../shellInvocation');
const { verificationCommandInfo, verificationDiagnostics, isNativeCodePath, nativeVerificationGuidance, nativeBuildOutputPath, nativeBuildInputPaths, nativeExecutionTarget, isVerificationCommand } = require('./verificationPolicy');
const { observeWorkspaceFiles, observeRemoteWorkspaceFiles, workspaceObservationChanges } = require('./workspaceObservation');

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
  const remote = workspace.kind === 'ssh' || workspace.backend?.kind === 'ssh';
  const workspacePath = remote ? path.posix : path;
  let remoteState: any = { files: new Map(), knownPaths: new Set(), contents: new Map(), complete: false };
  const remoteExtraFiles = new Map();
  const watchedRemotePaths = new Set<string>();
  const observe = () => remote ? remoteState : observeWorkspaceFiles(workspace);
  const relativeRemotePath = file => {
    const relative = path.posix.isAbsolute(file) ? path.posix.relative(root, file) : path.posix.normalize(file);
    return relative === '..' || relative.startsWith('../') ? null : relative;
  };
  const tracked = new Map();
  const baselines = new Map();
  const processes = new Map();
  const nativeExecutables = new Map();
  const processObservations = new Map();
  const observations = new WeakMap();
  const executionStarts = new WeakMap();
  let inputStateCache = null;
  const verificationInputs = (command, state = inputStateCache?.state || observe()) => {
    // Known code checks use code/config/assets and any documents referenced by
    // those inputs. Unknown commands keep the full workspace fingerprint.
    const codeCheck = isVerificationCommand(command);
    const documents = /\.(?:md|txt|rst|adoc)$/i;
    const documentPaths = [...state.files.keys()].filter(file => documents.test(file));
    const cached = inputStateCache?.state === state ? inputStateCache : null;
    const referenced = new Set<string>(cached?.referenced || []);
    if (!cached && documentPaths.length) {
      for (const file of state.files.keys()) {
        if (documents.test(file)) continue;
        try {
          const text = remote ? state.contents.get(file).toString('utf8')
            : fs.readFileSync(assertPathAllowed(root, file, workspace.policy || {}, 'read').absolutePath, 'utf8');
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
    if (!root) return null;
    if (remote) {
      const relative = relativeRemotePath(String(file));
      if (relative === null) return null;
      if (remoteExtraFiles.has(relative)) return remoteExtraFiles.get(relative);
      if (remoteState.files.has(relative)) return { path: relative, digest: remoteState.files.get(relative), ...remoteState.metadata?.get(relative) };
      return remoteState.complete && !remoteState.knownPaths.has(relative) ? { path: relative, digest: null } : null;
    }
    try {
      const target = assertPathAllowed(root, file, workspace.policy || {}, 'read');
      const relativePath = target.relativePath.replaceAll('\\', '/');
      if (!fs.existsSync(target.absolutePath)) return { path: relativePath, digest: null };
      const stat = fs.statSync(target.absolutePath);
      if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return null;
      return { path: relativePath, digest: crypto.createHash('sha256').update(fs.readFileSync(target.absolutePath)).digest('hex'),
        mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
    } catch { return null; }
  };
  const nativeInputsCurrent = (command, original, outputPath) => {
    const current = verificationInputs(command);
    if (!original.complete || !current.complete) return false;
    const inputs = original.files.filter(file => file.path !== outputPath);
    const inputPaths = new Set(inputs.map(file => file.path));
    // A later build can add an independent output. Keep files already present
    // in the earlier inputs, even if a subsequent build overwrote them.
    const currentInputs = current.files.filter(file => file.path !== outputPath
      && (inputPaths.has(file.path) || !nativeExecutables.has(file.path)));
    return JSON.stringify(currentInputs) === JSON.stringify(inputs);
  };
  const currentNativeBuild = (current) => {
    const built = current?.digest && nativeExecutables.get(current.path);
    return built && current.digest === built.digest && nativeInputsCurrent(built.command, built.inputSnapshot, built.path) ? built : null;
  };
  const nativeBuildForExecution = (command, cwd) => {
    const target = nativeExecutionTarget(command);
    return target ? currentNativeBuild(snapshot(workspacePath.resolve(root, cwd, target))) : null;
  };
  const buildInputsObserved = (command, cwd, original) => {
    const key = file => !remote && process.platform === 'win32' ? file.toLowerCase() : file;
    const observed = new Set(original.files.map(file => key(file.path)));
    const inputs = nativeBuildInputPaths(command);
    return inputs.length > 0 && inputs.every(file => {
      const relative = workspacePath.relative(root, workspacePath.resolve(cwd, file));
      return observed.has(key(remote ? relative : relative.replaceAll('\\', '/')));
    });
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
    serial: remote,
    nativeBuildForExecution,
    async refreshRemote(call: any = {}, signal?: AbortSignal) {
      if (!remote) return;
      const full = !call.name || ['terminal', 'process', 'execute_code', 'delegate', 'delegate_task', 'verification_plan', 'write_file', 'patch', 'patch_file'].includes(call.name)
        || call.name.startsWith('mcp__');
      if (!full && call.name !== 'read_file') return;
      const backend = workspace.backend || workspace.workspaceBackend || workspace.workspace_backend;
      if (!backend) return;
      const observationSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000);
      const collect = async () => {
        observationSignal.throwIfAborted();
        const observed = full ? await observeRemoteWorkspaceFiles(workspace, observationSignal) : remoteState;
        const state = { ...observed, files: new Map(observed.files), knownPaths: new Set(observed.knownPaths),
          contents: new Map(observed.contents), metadata: new Map(observed.metadata || []) };
        const extras = full ? new Map() : new Map(remoteExtraFiles);
        const candidates = new Set<string>();
        if (call.arguments?.path) candidates.add(call.arguments.path);
        const command = String(call.arguments?.command || '').trim() ? commandTextFromInput(call.arguments) : '';
        for (const output of [nativeBuildOutputPath(command), nativeExecutionTarget(command)]) {
          if (output) candidates.add(path.posix.resolve(root, call.arguments?.workdir || call.arguments?.cwd || '.', output));
        }
        if (full) for (const file of [...nativeExecutables.keys(), ...watchedRemotePaths, ...tracked.keys()]) candidates.add(file);
        if (candidates.size > 160) state.complete = false;
        for (const file of [...candidates].slice(0, 160)) {
          observationSignal.throwIfAborted();
          const relative = relativeRemotePath(String(file));
          if (relative === null || (full && state.files.has(relative))) continue;
          extras.set(relative, null);
          try {
            const stat = await backend.lstat(file);
            observationSignal.throwIfAborted();
            if (!stat) {
              extras.set(relative, { path: relative, digest: null });
              state.files.delete(relative);
              state.contents.delete(relative);
              state.knownPaths.delete(relative);
            }
            else if (stat.isFile && !stat.isSymbolicLink && stat.size <= 4 * 1024 * 1024) {
              const content = await backend.readFile(file, { maxBytes: 4 * 1024 * 1024, signal: observationSignal });
              extras.set(relative, { path: relative, digest: crypto.createHash('sha256').update(content).digest('hex'),
                mtimeMs: stat.mtimeMs, size: content.length });
              state.files.set(relative, extras.get(relative).digest);
              state.contents.set(relative, content);
              state.knownPaths.add(relative);
              state.metadata.set(relative, { mtimeMs: stat.mtimeMs, size: content.length });
            }
          } catch (error) { if (observationSignal.aborted) throw error; }
          if (!extras.get(relative)) state.complete = false;
        }
        observationSignal.throwIfAborted();
        return { state, extras };
      };
      let onAbort;
      try {
        const aborted = new Promise<never>((_resolve, reject) => {
          onAbort = () => reject(observationSignal.reason);
          observationSignal.addEventListener('abort', onAbort, { once: true });
          if (observationSignal.aborted) onAbort();
        });
        const observed = await Promise.race([collect(), aborted]);
        remoteState = observed.state;
        remoteExtraFiles.clear();
        for (const [file, value] of observed.extras) remoteExtraFiles.set(file, value);
      } catch (error) {
        remoteState = { files: new Map(), knownPaths: new Set(), contents: new Map(), complete: false };
        remoteExtraFiles.clear();
        if (signal?.aborted) throw error;
      } finally {
        inputStateCache = null;
        observationSignal.removeEventListener('abort', onAbort);
      }
    },
    watch(paths: string[] = []) { for (const file of paths.slice(0, 128)) if (file) {
      if (remote && watchedRemotePaths.size < 128) watchedRemotePaths.add(file);
      remember(file);
    } },
    refresh,
    fileCurrent(file, digest) { return snapshot(file)?.digest === digest; },
    checkCurrent(check) {
      if (check.stale) return false;
      if (check.nativeExecutable && snapshot(check.nativeExecutable.path)?.digest !== check.nativeExecutable.digest) return false;
      if (!check.inputSnapshot?.complete) return !remote && check.workspaceRevision === revision;
      if (check.nativeExecutable) return nativeInputsCurrent(check.command, check.inputSnapshot, check.nativeExecutable.path);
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
      if (remote && ['terminal', 'process'].includes(call.name)) return resultDigest('remote-inputs', verificationInputs(commandTextFromInput(call.arguments)));
      return state ? `${state.path}:${state.digest}` : `workspace:${revision}`;
    },
    before(call, entry: any = {}) {
      refresh();
      if (call.arguments?.path && ['read_file', 'write_file', 'patch', 'patch_file'].includes(call.name)) remember(call.arguments.path);
      if (['terminal', 'process', 'delegate_task', 'delegate'].includes(call.name)) for (const file of tracked.keys()) remember(file);
      const before = new Map(tracked);
      if (['terminal', 'process', 'execute_code'].includes(call.name) || (call.name.startsWith('mcp__') && entry.readOnly !== true)) {
        observations.set(before, observe());
      }
      if (call.name === 'terminal' && String(call.arguments?.command || '').trim()) {
        const command = commandTextFromInput(call.arguments);
        const cwd = workspacePath.resolve(root, call.arguments?.workdir || call.arguments?.cwd || '.');
        const output = nativeBuildOutputPath(command);
        executionStarts.set(before, { command, cwd, startedAt: Date.now(), inputs: verificationInputs(command, observations.get(before)),
          output: output ? snapshot(workspacePath.resolve(cwd, output)) : null,
          nativeBuild: nativeBuildForExecution(command, cwd) });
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
        const after = afterObservation = observe();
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
        processes.set(value.processId, { command: String(value.command || commandTextFromInput(call.arguments)),
          cwd: workspacePath.resolve(root, value.cwd || call.arguments?.workdir || call.arguments?.cwd || '.'), start: executionStarts.get(before) });
        if (afterObservation) processObservations.set(value.processId, afterObservation);
        if (processes.size > 128) {
          const oldest = processes.keys().next().value;
          processes.delete(oldest);
          processObservations.delete(oldest);
        }
      }
      const launched = process && processes.get(process.id);
      const start = launched?.start || executionStarts.get(before);
      if (launched && process.status === 'exited' && Number.isInteger(process.exitCode)) evidence.verification = {
        command: launched.command, cwd: launched.cwd, startedAt: start?.startedAt, workspaceRevision: revision,
        processId: process.id, exitCode: process.exitCode, completed: !process.signal
      };
      if (process?.status === 'exited') processObservations.delete(process.id);
      const exitCode = value?.exitCode ?? value?.exit_code;
      if (call.name === 'terminal' && !skipped && !value?.background && Number.isInteger(exitCode)) evidence.verification = {
        command: String(value.command || start?.command || call.arguments?.command || ''),
        cwd: workspacePath.resolve(root, value.cwd || call.arguments?.workdir || call.arguments?.cwd || '.'),
        exitCode,
        startedAt: start?.startedAt,
        completed: !value.timedOut && !value.aborted && !value.cancelled && !value.signal,
        workspaceRevision: revision
      };
      if (evidence.verification) {
        Object.assign(evidence.verification, verificationCommandInfo(evidence.verification.command));
        const check = evidence.verification;
        const matchingStart = start?.command === check.command && start.cwd === check.cwd;
        if (check.completed) {
          const inputs = verificationInputs(check.command, afterObservation || undefined);
          const oldOutput = matchingStart && start.output;
          const output = oldOutput && check.exitCode === 0 && snapshot(oldOutput.path);
          const emitted = output?.digest && (output.digest !== oldOutput.digest || output.mtimeMs !== oldOutput.mtimeMs
            || output.ctimeMs !== oldOutput.ctimeMs);
          const existing = output?.digest && currentNativeBuild(output);
          const outputPath = (emitted || existing) && !isNativeCodePath(output.path) ? output.path : '';
          const withoutOutput = files => outputPath ? files.filter(file => file.path !== outputPath) : files;
          const changedInputs = !matchingStart || JSON.stringify(withoutOutput(start.inputs.files)) !== JSON.stringify(withoutOutput(inputs.files));
          check.inputSnapshot = { ...inputs, complete: matchingStart && start.inputs.complete && inputs.complete && !changedInputs };
          if (check.exitCode === 0 && changedInputs) check.stale = true;
          if (outputPath && check.inputSnapshot.complete) {
            const binary = { path: output.path, digest: output.digest };
            check.nativeExecutable = binary;
            if (emitted && !process && buildInputsObserved(check.command, check.cwd, start.inputs)) {
              nativeExecutables.set(output.path, { ...binary, command: check.command, inputSnapshot: check.inputSnapshot });
            }
            if (nativeExecutables.size > 32) nativeExecutables.delete(nativeExecutables.keys().next().value);
          }
        }
        const built = !check.accepted && matchingStart && start.nativeBuild && nativeBuildForExecution(check.command, check.cwd);
        if (built && built === start.nativeBuild) {
          Object.assign(check, { accepted: true, kind: 'native-execution', buildCommand: built.command,
            nativeExecutable: { path: built.path, digest: built.digest } });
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
