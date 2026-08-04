const STORAGE_KEY_PREFIX = 'personal-archive';
const LEGACY_STORAGE_KEY_PREFIX = 'local-rag';
const LAST_ACTIVE_THREAD_STORAGE_KEY = `${STORAGE_KEY_PREFIX}:last-active-thread-id`;
const LAST_AGENTIC_WORKSPACE_STORAGE_KEY = `${STORAGE_KEY_PREFIX}:last-agentic-workspace-id`;
const LAST_AGENTIC_THREAD_STORAGE_KEY = `${STORAGE_KEY_PREFIX}:last-agentic-thread-id`;
const AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY = `${STORAGE_KEY_PREFIX}:agentic-smoke-render-hook`;
const LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY = `${LEGACY_STORAGE_KEY_PREFIX}:last-active-thread-id`;
const LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY = `${LEGACY_STORAGE_KEY_PREFIX}:last-agentic-workspace-id`;
const LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY = `${LEGACY_STORAGE_KEY_PREFIX}:last-agentic-thread-id`;
const LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY = `${LEGACY_STORAGE_KEY_PREFIX}:agentic-smoke-render-hook`;

function readStoragePreference(primaryKey, legacyKey = '') {
  if (!window.localStorage) return '';
  const current = String(window.localStorage.getItem(primaryKey) || '').trim();
  if (current || !legacyKey) return current;
  const legacy = String(window.localStorage.getItem(legacyKey) || '').trim();
  if (legacy) {
    window.localStorage.setItem(primaryKey, legacy);
  }
  return legacy;
}

function writeStoragePreference(primaryKey, legacyKey, value) {
  if (!window.localStorage) return;
  const normalized = String(value || '').trim();
  if (normalized) {
    window.localStorage.setItem(primaryKey, normalized);
    if (legacyKey) window.localStorage.setItem(legacyKey, normalized);
    return;
  }
  window.localStorage.removeItem(primaryKey);
  if (legacyKey) window.localStorage.removeItem(legacyKey);
}

function saveStoredActiveThreadId(threadId) {
  try {
    writeStoragePreference(LAST_ACTIVE_THREAD_STORAGE_KEY, LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY, threadId);
  } catch {
    // Best-effort UI preference only.
  }
}

function saveStoredAgenticThreadId(threadId) {
  try {
    writeStoragePreference(LAST_AGENTIC_THREAD_STORAGE_KEY, LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY, threadId);
  } catch {
    // Best-effort UI preference only.
  }
}

function saveStoredAgenticWorkspaceId(workspaceId) {
  try {
    writeStoragePreference(LAST_AGENTIC_WORKSPACE_STORAGE_KEY, LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY, workspaceId);
  } catch {
    // Best-effort UI preference only.
  }
}

function loadStoredAgenticThreadId() {
  try {
    return readStoragePreference(LAST_AGENTIC_THREAD_STORAGE_KEY, LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY);
  } catch {
    return '';
  }
}

function loadStoredAgenticWorkspaceId() {
  try {
    return readStoragePreference(LAST_AGENTIC_WORKSPACE_STORAGE_KEY, LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY);
  } catch {
    return '';
  }
}

module.exports = {
  LAST_ACTIVE_THREAD_STORAGE_KEY,
  LAST_AGENTIC_WORKSPACE_STORAGE_KEY,
  LAST_AGENTIC_THREAD_STORAGE_KEY,
  AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY,
  LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY,
  LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY,
  LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  readStoragePreference,
  writeStoragePreference,
  saveStoredActiveThreadId,
  saveStoredAgenticThreadId,
  saveStoredAgenticWorkspaceId,
  loadStoredAgenticThreadId,
  loadStoredAgenticWorkspaceId
};
