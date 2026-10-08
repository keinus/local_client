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
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        // Do not follow directory symlinks, even when the explicit read policy permits them.
        const dir = fs.opendirSync(target.absolutePath);
        try {
          let entry;
          while ((entry = dir.readSync())) {
            if (++entries > 4096 || Date.now() > deadline) { result.complete = false; break; }
            if (entry.isSymbolicLink() || (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name))) continue;
            queue.push(path.join(target.relativePath, entry.name));
          }
        } finally { dir.closeSync(); }
      } else if (stat.isFile()) {
        knownPaths.add(relative);
        if (stat.size > 4 * 1024 * 1024) continue;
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

module.exports = { observeWorkspaceFiles, workspaceObservationChanges };
