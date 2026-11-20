const { openAgenticSessionDb } = require('./sessionDb');
const { CHAT_ATTACHMENT_MAX_BYTES, sanitizeChatAttachmentMetadata } = require('../attachmentStore');
const { asString } = require('../ipc/payload');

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
          updated_at INTEGER NOT NULL, PRIMARY KEY (workspace_id, thread_id)
        );
        CREATE TABLE IF NOT EXISTS agentic_draft_attachments (
          workspace_id TEXT NOT NULL, thread_id TEXT NOT NULL, payload TEXT NOT NULL,
          PRIMARY KEY (workspace_id, thread_id),
          FOREIGN KEY (workspace_id, thread_id) REFERENCES agentic_drafts(workspace_id, thread_id) ON DELETE CASCADE
        );
      `);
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
    const db = database();
    const selection = db.prepare('SELECT thread_id FROM agentic_draft_selection WHERE workspace_id = ?').get(workspaceId);
    const rows = db.prepare(`SELECT d.thread_id AS threadId, d.token, d.prompt AS text, d.updated_at AS updatedAt, a.payload
      FROM agentic_drafts d LEFT JOIN agentic_draft_attachments a USING (workspace_id, thread_id)
      WHERE d.workspace_id = ? ORDER BY d.updated_at DESC`).all(workspaceId);
    return {
      activeThreadId: selection?.thread_id || '',
      drafts: rows.map(({ payload, ...draft }) => ({ ...draft, attachments: payload ? JSON.parse(payload) : [] }))
    };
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
    const attachments = input.attachments === undefined ? undefined : draftAttachments(input.attachments);
    db.transaction(() => {
      db.prepare(`INSERT INTO agentic_drafts (workspace_id, thread_id, token, prompt, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (workspace_id, thread_id) DO UPDATE SET token = excluded.token, prompt = excluded.prompt,
          updated_at = excluded.updated_at`).run(workspaceId, threadId, token, input.text, Date.now());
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

module.exports = { createAgenticDraftStore };
