function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

const VALID_STATUSES = new Set(['pending', 'in_progress', 'completed', 'cancelled']);
const MAX_TODO_ITEMS = 256;
const MAX_TODO_CONTENT_CHARS = 4000;

function normalizeStatus(value) {
  const status = String(value || 'pending').trim().toLowerCase();
  return VALID_STATUSES.has(status) ? status : 'pending';
}

function capTodoContent(value) {
  const text = String(value || '').trim();
  if (text.length <= MAX_TODO_CONTENT_CHARS) return text;
  return `${text.slice(0, MAX_TODO_CONTENT_CHARS - 16).trimEnd()}...[truncated]`;
}

function normalizeTodoItem(item: any = {}, index = 0) {
  return {
    id: String(item.id || `todo_${index + 1}`).trim() || `todo_${index + 1}`,
    content: capTodoContent(item.content),
    status: normalizeStatus(item.status)
  };
}

function createTodoStore() {
  const todos = [];
  const api = {
    list() {
      return todos.map((item) => ({ ...item }));
    },
    clear() {
      todos.splice(0, todos.length);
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
      return api.list();
    },
    add(input: any = {}) {
      const content = capTodoContent(input.content);
      if (!content) throw new Error('todo_content_required');
      const item = normalizeTodoItem({
        id: input.id || `todo_${todos.length + 1}`,
        content,
        status: input.status || 'pending'
      }, todos.length);
      todos.push(item);
      if (todos.length > MAX_TODO_ITEMS) todos.splice(MAX_TODO_ITEMS);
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
          status: input.status || 'pending'
        });
      }
      if (input.content != null) item.content = capTodoContent(input.content);
      if (input.status != null) item.status = normalizeStatus(input.status);
      return item;
    },
    summary() {
      const rows = api.list();
      return {
        total: rows.length,
        pending: rows.filter((item) => item.status === 'pending').length,
        in_progress: rows.filter((item) => item.status === 'in_progress').length,
        completed: rows.filter((item) => item.status === 'completed').length,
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
  return api;
}

function createTodoTools(options: any = {}) {
  const store = options.store && typeof options.store === 'object' ? options.store : createTodoStore();
  const sessionId = String(options.sessionId || '').trim();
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
                status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'cancelled'] }
              },
              required: ['content'],
              additionalProperties: false
            }
          },
          id: { type: 'string' },
          content: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'cancelled'] }
        },
        required: ['action'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const action = String(input.action || '').trim();
        if (action === 'list') return { sessionId, todos: store.list(), summary: store.summary() };
        if (action === 'clear') {
          return { ok: true, todos: store.clear(), summary: store.summary() };
        }
        if (action === 'set') {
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
