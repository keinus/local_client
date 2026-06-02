const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureAgenticHome } = require('../privateHome');

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

function boardPath(dataRoot) {
  return path.join(ensureAgenticHome(dataRoot).kanbanDir, 'board.json');
}

function readBoard(dataRoot) {
  try {
    const filePath = boardPath(dataRoot);
    if (!fs.existsSync(filePath)) return { tasks: [] };
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return { tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [] };
  } catch {
    return { tasks: [] };
  }
}

function writeBoard(dataRoot, board) {
  const filePath = boardPath(dataRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify({ tasks: Array.isArray(board.tasks) ? board.tasks : [] }, null, 2), 'utf8');
}

function findTask(board, id) {
  const taskId = String(id || '').trim();
  if (!taskId) return board.tasks[0] || null;
  return board.tasks.find((task) => task.id === taskId) || null;
}

function createKanbanTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const workspaceId = String(options.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();
  const mk = (name, description, parameters, execute, extra: any = {}) => ({
    toolset: 'kanban',
    mutates: extra.mutates !== false,
    readOnly: extra.readOnly === true,
    spec: toolSpec(name, description, parameters),
    execute
  });
  const idProp = { id: { type: 'string' } };
  return {
    kanban_show: mk('kanban_show', 'Show a kanban task and comment thread.', {
      type: 'object',
      properties: idProp,
      additionalProperties: false
    }, async (input: any = {}) => {
      const board = readBoard(dataRoot);
      const task = findTask(board, input.id);
      return { task, workspaceId, sessionId };
    }, { readOnly: true, mutates: false }),
    kanban_list: mk('kanban_list', 'List kanban tasks for this workspace.', {
      type: 'object',
      properties: { status: { type: 'string' } },
      additionalProperties: false
    }, async (input: any = {}) => {
      const status = String(input.status || '').trim();
      const board = readBoard(dataRoot);
      return {
        tasks: board.tasks.filter((task) => (!workspaceId || task.workspaceId === workspaceId) && (!status || task.status === status))
      };
    }, { readOnly: true, mutates: false }),
    kanban_create: mk('kanban_create', 'Create a child kanban task.', {
      type: 'object',
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
        assignee: { type: 'string' },
        parents: { type: 'array', items: { type: 'string' } }
      },
      required: ['title'],
      additionalProperties: false
    }, async (input: any = {}) => {
      const board = readBoard(dataRoot);
      const task = {
        id: `kanban_${crypto.randomUUID()}`,
        workspaceId,
        sessionId,
        title: String(input.title || '').trim(),
        body: String(input.body || ''),
        assignee: String(input.assignee || ''),
        parents: Array.isArray(input.parents) ? input.parents.map(String) : [],
        status: 'pending',
        comments: [],
        links: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: '',
        blockedReason: ''
      };
      if (!task.title) throw new Error('kanban_title_required');
      board.tasks.push(task);
      writeBoard(dataRoot, board);
      return { ok: true, task };
    }),
    kanban_comment: mk('kanban_comment', 'Append a kanban task comment.', {
      type: 'object',
      properties: { ...idProp, comment: { type: 'string' } },
      required: ['id', 'comment'],
      additionalProperties: false
    }, async (input: any = {}) => {
      const board = readBoard(dataRoot);
      const task = findTask(board, input.id);
      if (!task) throw new Error('kanban_task_not_found');
      task.comments = Array.isArray(task.comments) ? task.comments : [];
      task.comments.push({ id: `comment_${crypto.randomUUID()}`, body: String(input.comment || ''), createdAt: new Date().toISOString(), sessionId });
      task.updatedAt = new Date().toISOString();
      writeBoard(dataRoot, board);
      return { ok: true, task };
    }),
    kanban_complete: mk('kanban_complete', 'Complete a kanban task with a structured handoff.', {
      type: 'object',
      properties: { ...idProp, summary: { type: 'string' }, metadata: { type: 'object' } },
      required: ['id', 'summary'],
      additionalProperties: false
    }, async (input: any = {}) => {
      const board = readBoard(dataRoot);
      const task = findTask(board, input.id);
      if (!task) throw new Error('kanban_task_not_found');
      task.status = 'completed';
      task.summary = String(input.summary || '');
      task.metadata = input.metadata && typeof input.metadata === 'object' ? input.metadata : {};
      task.completedAt = new Date().toISOString();
      task.updatedAt = task.completedAt;
      writeBoard(dataRoot, board);
      return { ok: true, task };
    }),
    kanban_block: mk('kanban_block', 'Block a kanban task on missing input.', {
      type: 'object',
      properties: { ...idProp, reason: { type: 'string' } },
      required: ['id', 'reason'],
      additionalProperties: false
    }, async (input: any = {}) => {
      const board = readBoard(dataRoot);
      const task = findTask(board, input.id);
      if (!task) throw new Error('kanban_task_not_found');
      task.status = 'blocked';
      task.blockedReason = String(input.reason || '');
      task.updatedAt = new Date().toISOString();
      writeBoard(dataRoot, board);
      return { ok: true, task };
    }),
    kanban_unblock: mk('kanban_unblock', 'Unblock a kanban task.', {
      type: 'object',
      properties: idProp,
      required: ['id'],
      additionalProperties: false
    }, async (input: any = {}) => {
      const board = readBoard(dataRoot);
      const task = findTask(board, input.id);
      if (!task) throw new Error('kanban_task_not_found');
      task.status = 'pending';
      task.blockedReason = '';
      task.updatedAt = new Date().toISOString();
      writeBoard(dataRoot, board);
      return { ok: true, task };
    }),
    kanban_heartbeat: mk('kanban_heartbeat', 'Record progress heartbeat for a kanban task.', {
      type: 'object',
      properties: { ...idProp, note: { type: 'string' } },
      required: ['id'],
      additionalProperties: false
    }, async (input: any = {}) => {
      const board = readBoard(dataRoot);
      const task = findTask(board, input.id);
      if (!task) throw new Error('kanban_task_not_found');
      task.heartbeat = { note: String(input.note || ''), at: new Date().toISOString(), sessionId };
      task.updatedAt = task.heartbeat.at;
      writeBoard(dataRoot, board);
      return { ok: true, heartbeat: task.heartbeat };
    }),
    kanban_link: mk('kanban_link', 'Link two kanban tasks.', {
      type: 'object',
      properties: { id: { type: 'string' }, targetId: { type: 'string' }, relation: { type: 'string' } },
      required: ['id', 'targetId'],
      additionalProperties: false
    }, async (input: any = {}) => {
      const board = readBoard(dataRoot);
      const task = findTask(board, input.id);
      if (!task) throw new Error('kanban_task_not_found');
      task.links = Array.isArray(task.links) ? task.links : [];
      task.links.push({ targetId: String(input.targetId || ''), relation: String(input.relation || 'related') });
      task.updatedAt = new Date().toISOString();
      writeBoard(dataRoot, board);
      return { ok: true, task };
    }),
    kanban_update: mk('kanban_update', 'Legacy alias for changing kanban task status.', {
      type: 'object',
      properties: { id: { type: 'string' }, status: { type: 'string' } },
      required: ['id', 'status'],
      additionalProperties: false
    }, async (input: any = {}) => {
      const board = readBoard(dataRoot);
      const task = findTask(board, input.id);
      if (!task) throw new Error('kanban_task_not_found');
      task.status = String(input.status || 'pending');
      task.updatedAt = new Date().toISOString();
      writeBoard(dataRoot, board);
      return { ok: true, task };
    })
  };
}

module.exports = {
  createKanbanTools
};
