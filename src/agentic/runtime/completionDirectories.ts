const path = require('node:path');
const { resolveWorkspaceBackend } = require('../workspaceBackend');
const { assertPathAllowed } = require('../toolGuards');
const { assertRemotePolicy } = require('../ssh/sshWorkspaceBackend');
const { pathKey } = require('../toolResultClassification');

// A directory version describes names and entry types. File contents have
// their own observations. Never follow links or infer absence from a partial walk.
async function directorySnapshot(backend, target, signal) {
  const stat = await backend.lstat(target);
  if (stat === null) return { type: 'missing' };
  if (typeof stat?.isDirectory !== 'boolean') throw new Error('workspace_stat_unavailable');
  if (!stat.isDirectory || stat.isSymbolicLink) return { type: 'other' };
  const pending = [stat.path];
  const entries = [];
  for (let index = 0; index < pending.length; index++) {
    signal?.throwIfAborted();
    if (index >= 64) throw new Error('directory_listing_limit');
    for (const entry of await backend.readdir(pending[index])) {
      if (entry.name === '.agentic' || entry.name === '.' || entry.name === '..') continue;
      try {
        if (backend.kind === 'ssh') assertRemotePolicy(backend.canonicalRoot || backend.root, entry.path, backend.policy, 'read');
        else assertPathAllowed(backend.root, entry.path, backend.policy, 'read');
      } catch { continue; }
      if (entries.length >= 512) throw new Error('directory_listing_limit');
      entries.push({ path: path.posix.relative(stat.path, entry.path), type: entry.type });
      if (entry.isDirectory && !entry.isSymbolicLink) pending.push(entry.path);
    }
  }
  entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { type: 'directory', content: JSON.stringify(entries) };
}

async function observeCompletionDirectories(options, requirements) {
  const paths = new Set<string>(requirements.filter(row => row.path && (row.pathType === 'directory'
    || !row.pathType && row.kind === 'change')).map(row => row.path));
  const result = new Map();
  if (!paths.size) return result;
  const backend = resolveWorkspaceBackend(options);
  // All targets belong to this workspace. A failed connection is unknown,
  // including at baseline, and must never be treated as a missing directory.
  try {
    if (!backend || options.workspaceContext?.kind === 'ssh' && backend.kind !== 'ssh') throw new Error('workspace_backend_unavailable');
    await backend.ensureReady(options.signal);
  } catch (error) {
    options.signal?.throwIfAborted();
    for (const target of paths) result.set(target, { type: 'unknown', error: String(error.message || error) });
    return result;
  }
  for (const target of paths) {
    try {
      result.set(target, await directorySnapshot(backend, target, options.signal));
    } catch (error) {
      options.signal?.throwIfAborted();
      result.set(target, { type: 'unknown', error: String(error.code || error.message || error) });
    }
  }
  return result;
}

function fileArtifactTargets(contract) {
  return (contract?.requirements || []).filter(row => row.kind === 'artifact' && row.path && row.pathType !== 'directory')
    .map(row => ({ path: row.path, key: pathKey(row.path) }));
}

module.exports = { observeCompletionDirectories, fileArtifactTargets };
