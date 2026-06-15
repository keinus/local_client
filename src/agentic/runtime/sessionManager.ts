const crypto = require('node:crypto');
const { PrivateAgentRuntime } = require('./privateAgentRuntime');
const {
  getAgenticThread,
  listAgenticSessionMessages,
  upsertAgenticThread
} = require('../sessionDb');

function normalizedThreadId(options: any = {}) {
  return String(options.threadId || options.thread_id || 'default').trim() || 'default';
}

function normalizedWorkspaceId(options: any = {}) {
  return String(
    options.workspaceId ||
    options.workspace_id ||
    options.workspaceContext?.workspaceId ||
    options.workspaceContext?.workspace_id ||
    ''
  ).trim();
}

function runtimeKey(threadId, workspaceId) {
  return `${workspaceId || 'workspace'}:${threadId || 'default'}`;
}

function createStableSessionId() {
  return `session_${crypto.randomUUID()}`;
}

function normalizeStoredMessage(message: any = {}) {
  const role = String(message.role || '').trim();
  if (!['system', 'user', 'assistant', 'tool'].includes(role)) return null;
  const out: any = {
    role,
    content: typeof message.content === 'string' ? message.content : ''
  };
  if (message.name) out.name = String(message.name || '').trim();
  if (message.tool_call_id) out.tool_call_id = String(message.tool_call_id || '').trim();
  if (Array.isArray(message.tool_calls)) out.tool_calls = message.tool_calls;
  if (message.promptSnapshotHash) out.promptSnapshotHash = String(message.promptSnapshotHash || '');
  return out;
}

class AgenticSessionManager {
  runtimes: Map<string, any>;
  running: Set<string>;

  constructor() {
    this.runtimes = new Map();
    this.running = new Set();
  }

  clear() {
    this.runtimes.clear();
    this.running.clear();
  }

  restoreRuntime(options: any = {}) {
    const threadId = normalizedThreadId(options);
    const workspaceId = normalizedWorkspaceId(options);
    const key = runtimeKey(threadId, workspaceId);
    let thread = null;
    try {
      thread = options.dataRoot && workspaceId
        ? getAgenticThread(options.dataRoot, threadId, workspaceId)
        : null;
    } catch {
      thread = null;
    }
    const activeSessionId = String(thread?.activeSessionId || thread?.active_session_id || '').trim();
    const sessionId = activeSessionId || createStableSessionId();
    const runtime = new PrivateAgentRuntime({
      ...options,
      __longLivedSession: true,
      threadId,
      sessionId
    });
    if (thread) {
      let rows = [];
      try {
        rows = activeSessionId
          ? listAgenticSessionMessages(options.dataRoot, activeSessionId, 1000)
          : [];
      } catch {
        rows = [];
      }
      runtime.restoreSession({
        sessionId,
        messages: rows.map(normalizeStoredMessage).filter(Boolean),
        systemMessage: thread.systemPrompt
          ? {
              role: 'system',
              content: thread.systemPrompt,
              promptSnapshotHash: thread.promptSnapshotHash || thread.prompt_snapshot_hash || ''
            }
          : null,
        persistedIncrementally: true
      });
    }
    this.runtimes.set(key, runtime);
    return runtime;
  }

  persistThread(runtime, options: any = {}, status = 'active') {
    const threadId = normalizedThreadId(options);
    const workspaceId = normalizedWorkspaceId(options);
    if (!options.dataRoot || !threadId || !workspaceId) return;
    const system = runtime.systemMessage || {};
    try {
      upsertAgenticThread(options.dataRoot, {
        threadId,
        workspaceId,
        activeSessionId: runtime.sessionId,
        systemPrompt: system.content || '',
        promptSnapshotHash: system.promptSnapshotHash || '',
        status
      });
    } catch {
      // Thread persistence must not mask the runtime result or original failure.
    }
  }

  async runTurn(options: any = {}) {
    const threadId = normalizedThreadId(options);
    const workspaceId = normalizedWorkspaceId(options);
    if (!workspaceId) {
      return await new PrivateAgentRuntime(options).runConversation(options);
    }
    const key = runtimeKey(threadId, workspaceId);
    if (this.running.has(key)) {
      const err: any = new Error('agentic_thread_busy');
      err.code = 'agentic_thread_busy';
      throw err;
    }
    const runtime = this.runtimes.get(key) || this.restoreRuntime(options);
    const sessionId = String(runtime.sessionId || '').trim() || createStableSessionId();
    runtime.sessionId = sessionId;
    const runOptions = {
      ...options,
      __longLivedSession: true,
      threadId,
      sessionId
    };
    this.running.add(key);
    try {
      const result = await runtime.runConversation(runOptions);
      this.persistThread(runtime, runOptions, 'active');
      return {
        ...result,
        sessionId: runtime.sessionId,
        keepSessionOpen: true,
        longLivedSession: true
      };
    } catch (err) {
      this.persistThread(runtime, runOptions, 'active');
      throw err;
    } finally {
      this.running.delete(key);
    }
  }
}

let defaultManager = null;

function getDefaultAgenticSessionManager() {
  if (!defaultManager) defaultManager = new AgenticSessionManager();
  return defaultManager;
}

module.exports = {
  AgenticSessionManager,
  getDefaultAgenticSessionManager
};
