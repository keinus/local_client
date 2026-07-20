function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

const VALID_STATUSES = new Set(['pending', 'in_progress', 'completed', 'cancelled']);
const MAX_TODO_ITEMS = 256;
const MAX_TODO_CONTENT_CHARS = 4000;
const MAX_TODO_EVIDENCE_CHARS = 2000;

function normalizeStatus(value) {
  const status = String(value || 'pending').trim().toLowerCase();
  return VALID_STATUSES.has(status) ? status : 'pending';
}

function capTodoContent(value) {
  const text = String(value || '').trim();
  if (text.length <= MAX_TODO_CONTENT_CHARS) return text;
  return `${text.slice(0, MAX_TODO_CONTENT_CHARS - 16).trimEnd()}...[truncated]`;
}

function capTodoEvidence(value) {
  const text = String(value || '').trim();
  if (text.length <= MAX_TODO_EVIDENCE_CHARS) return text;
  return `${text.slice(0, MAX_TODO_EVIDENCE_CHARS - 16).trimEnd()}...[truncated]`;
}

function normalizeIsoTimestamp(value, fallback = '') {
  const text = String(value || '').trim();
  if (!text) return fallback;
  const time = Date.parse(text);
  return Number.isFinite(time) ? new Date(time).toISOString() : fallback;
}

function normalizeTodoItem(item: any = {}, index = 0) {
  const status = normalizeStatus(item.status);
  const updatedAt = normalizeIsoTimestamp(item.updatedAt || item.updated_at, new Date().toISOString());
  const evidence = capTodoEvidence(item.evidence || item.completionEvidence || item.completion_evidence || '');
  const completedAt = status === 'completed'
    ? normalizeIsoTimestamp(item.completedAt || item.completed_at, updatedAt)
    : '';
  return {
    id: String(item.id || `todo_${index + 1}`).trim() || `todo_${index + 1}`,
    content: capTodoContent(item.content),
    status,
    ...(evidence ? { evidence } : {}),
    updatedAt,
    ...(completedAt ? { completedAt } : {})
  };
}

function createTodoStore(options: any = {}) {
  const todos = [];
  const onChange = typeof options.onChange === 'function' ? options.onChange : null;
  const notify = (action) => {
    if (!onChange) return;
    onChange(todos.map((item) => ({ ...item })), { action: String(action || 'update') });
  };
  const api = {
    list() {
      return todos.map((item) => ({ ...item }));
    },
    clear() {
      todos.splice(0, todos.length);
      notify('clear');
      return api.list();
    },
    set(items) {
      todos.splice(
        0,
        todos.length,
        ...(Array.isArray(items) ? items : [])
          .map((item, index) => normalizeTodoItem(item, index))
          .filter((item) => item.content)
          .slice(0, MAX_TODO_ITEMS)
      );
      notify('set');
      return api.list();
    },
    add(input: any = {}) {
      const content = capTodoContent(input.content);
      if (!content) throw new Error('todo_content_required');
      const item = normalizeTodoItem({
        id: input.id || `todo_${todos.length + 1}`,
        content,
        status: input.status || 'pending',
        evidence: input.evidence
      }, todos.length);
      todos.push(item);
      if (todos.length > MAX_TODO_ITEMS) todos.splice(MAX_TODO_ITEMS);
      notify('add');
      return item;
    },
    update(input: any = {}) {
      const id = String(input.id || '').trim();
      const item = todos.find((row) => row.id === id);
      if (!item) {
        const content = capTodoContent(input.content);
        if (!content) {
          return null;
        }
        return api.add({
          id: id || `todo_${todos.length + 1}`,
          content,
          status: input.status || 'pending',
          evidence: input.evidence
        });
      }
      const beforeStatus = item.status;
      if (input.content != null) item.content = capTodoContent(input.content);
      if (input.evidence != null) {
        const evidence = capTodoEvidence(input.evidence);
        if (evidence) item.evidence = evidence;
        else delete item.evidence;
      }
      if (input.status != null) item.status = normalizeStatus(input.status);
      if (
        input.content != null ||
        input.evidence != null ||
        input.status != null
      ) {
        item.updatedAt = new Date().toISOString();
      }
      if (item.status === 'completed' && (beforeStatus !== 'completed' || !item.completedAt)) {
        item.completedAt = item.updatedAt || new Date().toISOString();
      }
      if (item.status !== 'completed' && item.completedAt) {
        delete item.completedAt;
      }
      notify('update');
      return item;
    },
    summary() {
      const rows = api.list();
      return {
        total: rows.length,
        pending: rows.filter((item) => item.status === 'pending').length,
        in_progress: rows.filter((item) => item.status === 'in_progress').length,
        completed: rows.filter((item) => item.status === 'completed').length,
        completed_with_evidence: rows.filter((item) => item.status === 'completed' && item.evidence).length,
        completed_without_evidence: rows.filter((item) => item.status === 'completed' && !item.evidence).length,
        cancelled: rows.filter((item) => item.status === 'cancelled').length
      };
    },
    active() {
      return api.list().filter((item) => item.status === 'pending' || item.status === 'in_progress');
    },
    hasItems() {
      return todos.length > 0;
    },
    formatForInjection() {
      const active = api.active();
      if (!active.length) return '';
      const markers = {
        pending: '[ ]',
        in_progress: '[>]',
        completed: '[x]',
        cancelled: '[~]'
      };
      return [
        '[Your active task list was preserved across context compression]',
        ...active.map((item) => `- ${markers[item.status] || '[ ]'} ${item.id}. ${item.content} (${item.status})`)
      ].join('\n');
    }
  };
  if (Array.isArray(options.initialItems) && options.initialItems.length) {
    todos.push(
      ...options.initialItems
        .map((item, index) => normalizeTodoItem(item, index))
        .filter((item) => item.content)
        .slice(0, MAX_TODO_ITEMS)
    );
  }
  return api;
}

function createTodoTools(options: any = {}) {
  const store = options.store && typeof options.store === 'object' ? options.store : createTodoStore();
  const sessionId = String(options.sessionId || '').trim();
  const protectedActiveTodos = () => options.protectActiveTodos === true && typeof store.active === 'function'
    ? store.active().filter((item) => !String(item.id || '').startsWith('runtime_task'))
    : [];
  const protectedResetOutput = (items) => ({
    ok: false,
    error: 'todo_reset_requires_new_conversation',
    preservedIds: items.map((item) => item.id),
    todos: store.list(),
    summary: store.summary(),
    hint: 'Update the existing active todo ids, or start a new conversation before replacing the task list.'
  });
  return {
    todo: {
      toolset: 'todo',
      mutates: true,
      spec: toolSpec('todo', 'Manage the current agent-local todo list with concrete action items, status updates, and verification-oriented wording. Use for complex tasks with 3+ steps or broad analysis/report work; keep only one item in_progress and update it after each meaningful tool result.', {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'set', 'add', 'update', 'clear'] },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                content: { type: 'string' },
                evidence: { type: 'string' },
                status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'cancelled'] }
              },
              required: ['content'],
              additionalProperties: false
            }
          },
          id: { type: 'string' },
          content: { type: 'string' },
          evidence: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'cancelled'] }
        },
        required: ['action'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const action = String(input.action || '').trim();
        if (action === 'list') return { sessionId, todos: store.list(), summary: store.summary() };
        if (action === 'clear') {
          const protectedItems = protectedActiveTodos();
          if (protectedItems.length) return protectedResetOutput(protectedItems);
          return { ok: true, todos: store.clear(), summary: store.summary() };
        }
        if (action === 'set') {
          const protectedItems = protectedActiveTodos();
          const incomingIds = new Set((Array.isArray(input.items) ? input.items : []).map((item) => String(item?.id || '').trim()).filter(Boolean));
          const omitted = protectedItems.filter((item) => !incomingIds.has(item.id));
          if (omitted.length) return protectedResetOutput(omitted);
          return { ok: true, todos: store.set(input.items), summary: store.summary() };
        }
        if (action === 'add') {
          const item = store.add(input);
          return { ok: true, todo: { ...item }, todos: store.list(), summary: store.summary() };
        }
        if (action === 'update') {
          const item = store.update(input);
          if (!item) {
            return {
              ok: false,
              error: 'todo_not_found',
              id: String(input.id || '').trim(),
              todos: store.list(),
              summary: store.summary(),
              hint: 'Call todo with action="list" to inspect current ids, or include content with action="update" to create the missing item.'
            };
          }
          return { ok: true, todo: { ...item }, todos: store.list(), summary: store.summary() };
        }
        throw new Error('invalid_todo_action');
      }
    }
  };
}

module.exports = {
  createTodoStore,
  createTodoTools
};
