const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { assertPathAllowed } = require('../toolGuards');

const IGNORED_DIRECTORIES = new Set(['.git', '.agentic', 'node_modules', 'build', 'dist', 'output', '.venv', 'venv', '__pycache__', '.next', 'coverage', 'target', 'bin', 'obj']);

// Bounded, local observations only. A partial scan cannot prove absence.
function observeWorkspaceFiles(workspace: any = {}, limits: any = {}) {
  const files = new Map<string, string>();
  const knownPaths = new Set<string>();
  const result = { files, knownPaths, complete: true };
  const root = String(workspace.workspaceRoot || workspace.root || '');
  if (!root || workspace.kind === 'ssh' || workspace.backend?.kind === 'ssh') return { ...result, complete: false };
  const maxFiles = limits.maxFiles ?? 512;
  const maxBytes = limits.maxBytes ?? 16 * 1024 * 1024;
  const deadline = Date.now() + (limits.maxMs ?? 150);
  let bytes = 0;
  let entries = 0;
  const queue = [...(workspace.policy?.readRoots || workspace.policy?.read_roots || ['.'])];
  const visited = new Set();
  while (queue.length) {
    if (files.size >= maxFiles || entries >= 4096 || Date.now() > deadline) { result.complete = false; break; }
    const candidate = queue.shift();
    let target;
    try { target = assertPathAllowed(root, candidate, workspace.policy || {}, 'read'); } catch { continue; }
    const relative = target.relativePath.replaceAll('\\', '/');
    if (visited.has(relative)) continue;
    visited.add(relative);
    if (relative.split('/').some((part) => IGNORED_DIRECTORIES.has(part))) continue;
    try {
      const stat = fs.lstatSync(target.absolutePath);
      if (stat.isSymbolicLink()) { result.complete = false; continue; }
      if (stat.isDirectory()) {
        // Do not follow directory symlinks, even when the explicit read policy permits them.
        const dir = fs.opendirSync(target.absolutePath);
        try {
          let entry;
          while ((entry = dir.readSync())) {
            if (++entries > 4096 || Date.now() > deadline) { result.complete = false; break; }
            if (entry.isSymbolicLink()) { result.complete = false; continue; }
            if (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name)) continue;
            queue.push(path.join(target.relativePath, entry.name));
          }
        } finally { dir.closeSync(); }
      } else if (stat.isFile()) {
        knownPaths.add(relative);
        if (stat.size > 4 * 1024 * 1024) { result.complete = false; continue; }
        if (bytes + stat.size > maxBytes) { result.complete = false; continue; }
        const content = fs.readFileSync(target.absolutePath);
        bytes += content.length;
        files.set(relative, crypto.createHash('sha256').update(content).digest('hex'));
      }
    } catch { result.complete = false; }
  }
  return result;
}

function workspaceObservationChanges(before, after) {
  const changes = new Map<string, string | null>();
  for (const [file, digest] of after.files) {
    if (before.files.has(file) && before.files.get(file) !== digest) changes.set(file, before.files.get(file));
    else if (before.complete && !before.knownPaths.has(file)) changes.set(file, null);
  }
  if (after.complete) for (const [file, digest] of before.files) {
    if (!after.knownPaths.has(file)) changes.set(file, digest);
  }
  return changes;
}

async function observeRemoteWorkspaceFiles(workspace: any = {}, signal?: AbortSignal) {
  const backend = workspace.backend || workspace.workspaceBackend || workspace.workspace_backend;
  const files = new Map<string, string>();
  const contents = new Map<string, Buffer>();
  const metadata = new Map();
  const knownPaths = new Set<string>();
  const result = { files, contents, metadata, knownPaths, complete: false };
  if (!backend || backend.kind !== 'ssh') return result;
  const root = String(workspace.workspaceRoot || workspace.root || backend.root);
  const queue = [...(workspace.policy?.readRoots || workspace.policy?.read_roots || ['.'])];
  const visited = new Set<string>();
  const deadline = Date.now() + 5000;
  let bytes = 0;
  let entries = 0;
  try {
    await backend.ensureReady(signal);
    result.complete = true;
    while (queue.length) {
      if (signal?.aborted) throw signal.reason || new Error('aborted');
      if (files.size >= 512 || entries >= 4096 || Date.now() > deadline) { result.complete = false; break; }
      const candidate = String(queue.shift());
      const relative = path.posix.isAbsolute(candidate) ? path.posix.relative(root, candidate) : path.posix.normalize(candidate);
      if (visited.has(relative) || relative.split('/').some(part => IGNORED_DIRECTORIES.has(part))) continue;
      visited.add(relative);
      try {
        const stat = await backend.lstat(candidate);
        if (!stat) continue;
        if (stat.isSymbolicLink) { result.complete = false; continue; }
        if (stat.isDirectory) {
          for (const entry of await backend.readdir(candidate)) {
            if (++entries > 4096) { result.complete = false; break; }
            if (entry.isSymbolicLink) { result.complete = false; continue; }
            if (entry.isDirectory && IGNORED_DIRECTORIES.has(entry.name)) continue;
            queue.push(entry.path);
          }
        } else if (stat.isFile) {
          knownPaths.add(relative);
          if (stat.size > 4 * 1024 * 1024 || bytes + stat.size > 16 * 1024 * 1024) { result.complete = false; continue; }
          const content = await backend.readFile(candidate, { maxBytes: 4 * 1024 * 1024, signal });
          bytes += content.length;
          files.set(relative, crypto.createHash('sha256').update(content).digest('hex'));
          contents.set(relative, content);
          metadata.set(relative, { mtimeMs: stat.mtimeMs, size: content.length });
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        if (!String(error?.message || '').startsWith('path_not_allowed:')) result.complete = false;
      }
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    result.complete = false;
  }
  return result;
}

module.exports = { observeWorkspaceFiles, observeRemoteWorkspaceFiles, workspaceObservationChanges };
