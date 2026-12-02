const { openAgenticSessionDb } = require('./sessionDb');
const { CHAT_ATTACHMENT_MAX_BYTES, sanitizeChatAttachmentMetadata } = require('../attachmentStore');
const { asString } = require('../ipc/payload');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { agenticStateDbPath } = require('./privateHome');

function draftAttachments(rows) {
  if (!Array.isArray(rows) || rows.length > 4) throw new Error('invalid_draft:attachments');
  return rows.map((row) => {
    const metadata = sanitizeChatAttachmentMetadata(row);
    const clientId = asString(row, 'clientId', '', 160) || metadata.id;
    if (metadata.kind === 'text' && typeof row.text === 'string' && row.text.trim()) {
      return { ...metadata, clientId, text: row.text };
    }
    const dataUrl = row.dataUrl;
    if (metadata.kind !== 'image' || typeof dataUrl !== 'string' || dataUrl.length > Math.ceil(CHAT_ATTACHMENT_MAX_BYTES / 3) * 4 + 64
      || !/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(dataUrl)) throw new Error('invalid_draft:attachment_content');
    return { ...metadata, clientId, dataUrl };
  });
}

function readSqliteDrafts(db, workspaceId) {
  const selection = db.prepare('SELECT thread_id FROM agentic_draft_selection WHERE workspace_id = ?').get(workspaceId);
  // Selecting d.* also allows read-only migration from databases created before the model column.
  const rows = db.prepare(`SELECT d.*, a.payload FROM agentic_drafts d LEFT JOIN agentic_draft_attachments a USING (workspace_id, thread_id)
    WHERE d.workspace_id = ? ORDER BY d.updated_at DESC`).all(workspaceId);
  return {
    activeThreadId: selection?.thread_id || '',
    drafts: rows.map(row => ({ threadId: row.thread_id, token: row.token, text: row.prompt, model: row.model || '',
      updatedAt: row.updated_at, attachments: row.payload ? JSON.parse(row.payload) : [] }))
  };
}

function createAgenticDraftStore(dataRoot) {
  let connection = null;

  function database() {
    if (connection) return connection;
    const db = openAgenticSessionDb(dataRoot);
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agentic_draft_selection (
          workspace_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS agentic_drafts (
          workspace_id TEXT NOT NULL, thread_id TEXT NOT NULL, token TEXT NOT NULL, prompt TEXT NOT NULL,
          model TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, PRIMARY KEY (workspace_id, thread_id)
        );
        CREATE TABLE IF NOT EXISTS agentic_draft_attachments (
          workspace_id TEXT NOT NULL, thread_id TEXT NOT NULL, payload TEXT NOT NULL,
          PRIMARY KEY (workspace_id, thread_id),
          FOREIGN KEY (workspace_id, thread_id) REFERENCES agentic_drafts(workspace_id, thread_id) ON DELETE CASCADE
        );
      `);
      if (!db.pragma('table_info(agentic_drafts)').some(column => column.name === 'model')) {
        db.exec("ALTER TABLE agentic_drafts ADD COLUMN model TEXT NOT NULL DEFAULT ''");
      }
      connection = db;
      return connection;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  function read(workspaceId) {
    workspaceId = asString({ workspaceId }, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    return readSqliteDrafts(database(), workspaceId);
  }

  function save(input) {
    const workspaceId = asString(input, 'workspaceId', '', 160).trim();
    const threadId = asString(input, 'threadId', '', 256).trim();
    if (!workspaceId || !threadId) throw new Error('invalid_draft:context');
    const db = database();
    if (input.active === true) {
      db.prepare(`INSERT INTO agentic_draft_selection (workspace_id, thread_id) VALUES (?, ?)
        ON CONFLICT (workspace_id) DO UPDATE SET thread_id = excluded.thread_id`).run(workspaceId, threadId);
      return;
    }
    if (input.empty === true) {
      db.prepare('DELETE FROM agentic_drafts WHERE workspace_id = ? AND thread_id = ?').run(workspaceId, threadId);
      return;
    }
    const token = asString(input, 'token', '', 160);
    if (!token || typeof input.text !== 'string') throw new Error('invalid_draft:content');
    const model = input.model === undefined ? null : asString(input, 'model', '', 256).trim();
    const attachments = input.attachments === undefined ? undefined : draftAttachments(input.attachments);
    db.transaction(() => {
      db.prepare(`INSERT INTO agentic_drafts (workspace_id, thread_id, token, prompt, model, updated_at)
        VALUES (@workspaceId, @threadId, @token, @text, COALESCE(@model, ''), @updatedAt)
        ON CONFLICT (workspace_id, thread_id) DO UPDATE SET token = excluded.token, prompt = excluded.prompt,
          model = COALESCE(@model, agentic_drafts.model), updated_at = excluded.updated_at`)
        .run({ workspaceId, threadId, token, text: input.text, model, updatedAt: Date.now() });
      if (!attachments) return;
      if (attachments.length) {
        db.prepare(`INSERT INTO agentic_draft_attachments (workspace_id, thread_id, payload) VALUES (?, ?, ?)
          ON CONFLICT (workspace_id, thread_id) DO UPDATE SET payload = excluded.payload`).run(workspaceId, threadId, JSON.stringify(attachments));
      } else {
        db.prepare('DELETE FROM agentic_draft_attachments WHERE workspace_id = ? AND thread_id = ?').run(workspaceId, threadId);
      }
    })();
  }

  function accept(workspaceId, threadId, token, savedToken = '') {
    if (!token) return;
    const firstWriterRevision = token.replace(/\/\d{16}$/, '/');
    database().prepare(`DELETE FROM agentic_drafts WHERE workspace_id = ? AND thread_id = ?
      AND (token BETWEEN ? AND ? OR token = ?)`).run(workspaceId, threadId, firstWriterRevision, token, savedToken);
  }

  function close() {
    connection?.close();
    connection = null;
  }

  return { read, save, accept, close };
}

function createWorkspaceAgenticDraftStore(dataRoot, openHistory) {
  const pendingByWorkspace = new Map();
  const fileName = 'drafts.json';
  const attachmentFile = key => `draft-attachments/${key}.json`;
  const validAttachmentKey = key => typeof key === 'string' && /^[a-f0-9-]{36}$/.test(key);

  async function saveAttachments(files, attachments) {
    if (!attachments.length) return '';
    const key = crypto.randomUUID();
    await files.ensureGitignore();
    await files.writeJson(attachmentFile(key), attachments);
    return key;
  }

  function readLegacy(workspaceId) {
    const file = agenticStateDbPath(dataRoot);
    if (!fs.existsSync(file)) return null;
    const Database = require('better-sqlite3');
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'agentic_drafts'").get()) return null;
      const state = readSqliteDrafts(db, workspaceId);
      return state.activeThreadId || state.drafts.length ? state : null;
    } finally {
      db.close();
    }
  }

  async function update(workspaceId, edit = null) {
    if (!workspaceId) throw new Error('workspace_required');
    const task = (pendingByWorkspace.get(workspaceId) || Promise.resolve()).catch(() => {}).then(async () => {
      const { files } = await openHistory(workspaceId);
      const saved = await files.readJson(fileName);
      const legacy = saved ? null : readLegacy(workspaceId);
      const state = saved || legacy || { activeThreadId: '', drafts: [] };
      if (legacy) {
        for (const draft of legacy.drafts) {
          draft.attachmentKey = await saveAttachments(files, draft.attachments);
          delete draft.attachments;
        }
      }
      const previousKeys = new Set(state.drafts.map(draft => draft.attachmentKey).filter(validAttachmentKey));
      if (await edit?.(state, files) || legacy) {
        await files.ensureGitignore();
        await files.writeJson(fileName, state);
        for (const draft of state.drafts) previousKeys.delete(draft.attachmentKey);
        await Promise.allSettled([...previousKeys].map(key => files.remove(attachmentFile(key))));
      }
      if (!edit) {
        const drafts = await Promise.all(state.drafts.map(async ({ attachmentKey, ...draft }) => ({
          ...draft, attachments: validAttachmentKey(attachmentKey) ? await files.readJson(attachmentFile(attachmentKey)) || [] : []
        })));
        return { activeThreadId: state.activeThreadId, drafts };
      }
    });
    pendingByWorkspace.set(workspaceId, task);
    try {
      return await task;
    } finally {
      if (pendingByWorkspace.get(workspaceId) === task) pendingByWorkspace.delete(workspaceId);
    }
  }

  return {
    read: workspaceId => update(workspaceId),
    drain: () => Promise.allSettled([...pendingByWorkspace.values()]),
    async save(input) {
      const workspaceId = asString(input, 'workspaceId', '', 160).trim();
      const threadId = asString(input, 'threadId', '', 256).trim();
      if (!workspaceId || !threadId) throw new Error('invalid_draft:context');
      await update(workspaceId, async (state, files) => {
        if (input.active === true) {
          if (state.activeThreadId === threadId) return false;
          state.activeThreadId = threadId;
          return true;
        }
        const previous = state.drafts.find(draft => draft.threadId === threadId);
        const drafts = state.drafts.filter(draft => draft.threadId !== threadId);
        if (input.empty !== true) {
          const token = asString(input, 'token', '', 160);
          if (!token || typeof input.text !== 'string') throw new Error('invalid_draft:content');
          const model = asString(input, 'model', previous?.model || '', 256).trim();
          const attachmentKey = input.attachments === undefined ? previous?.attachmentKey || ''
            : await saveAttachments(files, draftAttachments(input.attachments));
          drafts.unshift({ threadId, token, text: input.text, model, attachmentKey, updatedAt: Date.now() });
        }
        state.drafts = drafts;
        return Boolean(previous) || input.empty !== true;
      });
    },
    async accept(workspaceId, threadId, token, savedToken = '') {
      if (!token) return;
      const firstWriterRevision = token.replace(/\/\d{16}$/, '/');
      await update(workspaceId, state => {
        const current = state.drafts.find(row => row.threadId === threadId);
        if (!current || !(current.token === savedToken || (current.token >= firstWriterRevision && current.token <= token))) return false;
        state.drafts = state.drafts.filter(row => row !== current);
        return true;
      });
    }
  };
}

module.exports = { createAgenticDraftStore, createWorkspaceAgenticDraftStore, draftAttachments };
