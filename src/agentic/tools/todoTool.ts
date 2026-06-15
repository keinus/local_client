function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

function createTodoTools(options: any = {}) {
  const todos = [];
  const sessionId = String(options.sessionId || '').trim();
  return {
    todo: {
      toolset: 'todo',
      mutates: true,
      spec: toolSpec('todo', 'Manage the current agent-local todo list with concrete action items, status updates, and verification-oriented wording.', {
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
                status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] }
              },
              required: ['content'],
              additionalProperties: false
            }
          },
          id: { type: 'string' },
          content: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] }
        },
        required: ['action'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const action = String(input.action || '').trim();
        if (action === 'list') return { sessionId, todos: todos.slice() };
        if (action === 'clear') {
          todos.splice(0, todos.length);
          return { ok: true, todos: [] };
        }
        if (action === 'set') {
          todos.splice(0, todos.length, ...(Array.isArray(input.items) ? input.items : []).map((item, index) => ({
            id: String(item.id || `todo_${index + 1}`),
            content: String(item.content || '').trim(),
            status: String(item.status || 'pending')
          })).filter((item) => item.content));
          return { ok: true, todos: todos.slice() };
        }
        if (action === 'add') {
          const content = String(input.content || '').trim();
          if (!content) throw new Error('todo_content_required');
          const item = {
            id: String(input.id || `todo_${todos.length + 1}`),
            content,
            status: String(input.status || 'pending')
          };
          todos.push(item);
          return { ok: true, todo: item, todos: todos.slice() };
        }
        if (action === 'update') {
          const id = String(input.id || '').trim();
          const item = todos.find((row) => row.id === id);
          if (!item) throw new Error('todo_not_found');
          if (input.content != null) item.content = String(input.content || '').trim();
          if (input.status != null) item.status = String(input.status || 'pending');
          return { ok: true, todo: item, todos: todos.slice() };
        }
        throw new Error('invalid_todo_action');
      }
    }
  };
}

module.exports = {
  createTodoTools
};
