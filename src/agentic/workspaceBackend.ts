function normalizeBackendKind(value) {
  const kind = String(value || '').trim().toLowerCase();
  return kind === 'local' || kind === 'ssh' ? kind : '';
}

function isWorkspaceBackend(value) {
  if (!value || typeof value !== 'object') return false;
  if (!normalizeBackendKind(value.kind)) return false;
  if (!String(value.workspaceId || '').trim()) return false;
  return typeof value.ensureReady === 'function'
    && typeof value.readdir === 'function'
    && typeof value.lstat === 'function'
    && typeof value.readFile === 'function'
    && typeof value.writeFileAtomic === 'function'
    && typeof value.search === 'function'
    && typeof value.exec === 'function';
}

function assertWorkspaceBackend(value) {
  if (!isWorkspaceBackend(value)) throw new Error('workspace_backend_invalid');
  return value;
}

function resolveWorkspaceBackend(options: any = {}) {
  const workspaceContext = options.workspaceContext && typeof options.workspaceContext === 'object'
    ? options.workspaceContext
    : {};
  const supplied = options.workspaceBackend
    || options.workspace_backend
    || workspaceContext.backend
    || workspaceContext.workspaceBackend
    || workspaceContext.workspace_backend
    || null;
  if (supplied) return assertWorkspaceBackend(supplied);

  const workspaceId = String(
    workspaceContext.workspaceId
    || workspaceContext.workspace_id
    || options.workspaceId
    || options.workspace_id
    || ''
  ).trim();
  const workspaceRoot = String(
    workspaceContext.workspaceRoot
    || workspaceContext.workspace_root
    || workspaceContext.root
    || options.workspaceRoot
    || options.workspace_root
    || ''
  ).trim();
  if (!workspaceId || !workspaceRoot) return null;

  const { createLocalWorkspaceBackend } = require('./localWorkspaceBackend');
  return createLocalWorkspaceBackend({
    workspaceId,
    workspaceRoot,
    rootLabel: workspaceContext.rootLabel || workspaceContext.root_label || '',
    policy: workspaceContext.policy || options.policy || {}
  });
}

module.exports = {
  normalizeBackendKind,
  isWorkspaceBackend,
  assertWorkspaceBackend,
  resolveWorkspaceBackend
};
