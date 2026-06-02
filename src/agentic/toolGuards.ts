const path = require('node:path');
const { isPathAllowedByPolicy } = require('./workspacePolicy');

function normalizeWorkspacePath(workspaceRoot, targetPath) {
  const root = path.resolve(String(workspaceRoot || ''));
  const target = path.resolve(root, String(targetPath || ''));
  const rel = path.relative(root, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('workspace_path_escape');
  return {
    root,
    absolutePath: target,
    relativePath: rel || '.'
  };
}

function assertPathAllowed(workspaceRoot, targetPath, policy, operation = 'read') {
  const normalized = normalizeWorkspacePath(workspaceRoot, targetPath);
  if (!isPathAllowedByPolicy(normalized.root, normalized.relativePath, policy, operation)) {
    throw new Error(`path_not_allowed:${operation}`);
  }
  return normalized;
}

module.exports = {
  normalizeWorkspacePath,
  assertPathAllowed
};
