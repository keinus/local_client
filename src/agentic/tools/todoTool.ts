const { TASK_FIELDS, taskDetails, taskDetailSchema, validateTaskGraph } = require('../runtime/taskContext');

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
const DEFAULT_INJECTION_MAX_ITEMS = 12;
const DEFAULT_INJECTION_ITEM_CHARS = 240;
const DEFAULT_INJECTION_MAX_CHARS = 4000;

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
    ...taskDetails(item),
    ...(item.requirementsStale === true ? { requirementsStale: true } : {}),
    ...(evidence ? { evidence } : {}),
    updatedAt,
    ...(completedAt ? { completedAt } : {})
  };
}

function redefinesTask(previous, input) {
  return previous && input.content != null && capTodoContent(input.content) !== previous.content;
}

function mergeTaskInput(previous, input) {
  // A reused id must not attach an unrelated task's criteria or progress.
  return { ...(redefinesTask(previous, input) ? {} : previous), ...input };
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
      return JSON.parse(JSON.stringify(todos));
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
          .map((item, index) => normalizeTodoItem(mergeTaskInput(todos.find(row => row.id === item.id), item), index))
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
        ...taskDetails(input),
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
          ...taskDetails(input),
          id: id || `todo_${todos.length + 1}`,
          content,
          status: input.status || 'pending',
          evidence: input.evidence
        });
      }
      if (redefinesTask(item, input)) {
        const replacement = normalizeTodoItem(input, todos.indexOf(item));
        todos.splice(todos.indexOf(item), 1, replacement);
        notify('update');
        return replacement;
      }
      const beforeStatus = item.status;
      Object.assign(item, taskDetails(input));
      if (input.requirementIds != null) delete item.requirementsStale;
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
        input.status != null || TASK_FIELDS.some(key => input[key] != null)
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
    formatForInjection(options: any = {}) {
      const active = api.active();
      if (!active.length) return '';
      const maxItems = Math.max(1, Math.min(
        MAX_TODO_ITEMS,
        Math.floor(Number(options.maxItems || options.max_items || DEFAULT_INJECTION_MAX_ITEMS))
      ));
      const itemChars = Math.max(80, Math.min(
        MAX_TODO_CONTENT_CHARS,
        Math.floor(Number(options.itemChars || options.item_chars || DEFAULT_INJECTION_ITEM_CHARS))
      ));
      const maxChars = Math.max(400, Math.min(
        12000,
        Math.floor(Number(options.maxChars || options.max_chars || DEFAULT_INJECTION_MAX_CHARS))
      ));
      const markers = {
        pending: '[ ]',
        in_progress: '[>]',
        completed: '[x]',
        cancelled: '[~]'
      };
      const prioritized = [...active].sort((left, right) => {
        const rank = (item) => item.status === 'in_progress' ? 0 : 1;
        return rank(left) - rank(right);
      });
      const selected = prioritized.slice(0, maxItems);
      const omitted = Math.max(0, active.length - selected.length);
      const rendered = [
        '[Your active task list was preserved across context compression]',
        ...selected.map((item) => {
          const content = String(item.content || '').trim();
          const compacted = content.length <= itemChars
            ? content
            : `${content.slice(0, Math.max(1, itemChars - 16)).trimEnd()}...[truncated]`;
          return `- ${markers[item.status] || '[ ]'} ${item.id}. ${compacted} (${item.status})`;
        }),
        omitted ? `- ... ${omitted} additional active task(s) omitted; use the todo tool with action="list" for the full list.` : ''
      ].filter(Boolean).join('\n');
      if (rendered.length <= maxChars) return rendered;
      const suffix = '\n[active task injection truncated; use the todo tool with action="list" for the full list]';
      return `${rendered.slice(0, Math.max(1, maxChars - suffix.length)).trimEnd()}${suffix}`;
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
  const validateChange = input => {
    if (input.action === 'list' || input.action === 'clear') return;
    const existing = store.list();
    const contract = options.getTaskContract?.();
    for (const row of input.action === 'set' ? input.items || [] : [input]) {
      const previous = existing.find(item => item.id === row.id);
      if (input.action === 'add' && previous) throw new Error('task_duplicate_id; provide a new task id or use update');
      if (input.action === 'add' && row.parentId && contract?.documentReview?.mode === 'enrich') {
        const contentKey = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
        const pathsKey = value => JSON.stringify((value || []).map(item => String(item).replaceAll('\\', '/').trim()).sort());
        const duplicate = existing.find(item => item.parentId === row.parentId && contentKey(item.content) === contentKey(row.content)
          && pathsKey(item.targetPaths) === pathsKey(row.targetPaths));
        if (duplicate) throw new Error(`task_child_already_exists:${duplicate.id}:${duplicate.status}; use update on that id if work remains, otherwise advance to the next unprocessed unit. Recorded nextAction: ${String(duplicate.nextAction || '').slice(0, 500)}`);
      }
      if (redefinesTask(previous, row) && previous.requirementIds?.length
        && (!row.requirementIds?.length || !row.acceptanceCriteria?.length)) {
        throw new Error('task_redefinition_requires_requirements_and_criteria; list existing tasks, then update progress without changing content or explicitly bind the replacement task');
      }
      if (!previous && contract?.status === 'reviewed' && row.content
        && (!row.requirementIds?.length || !row.acceptanceCriteria?.length)) throw new Error('task_requirements_and_criteria_required');
    }
    let proposed;
    if (input.action === 'set') proposed = (input.items || []).map((row, index) => normalizeTodoItem(mergeTaskInput(existing.find(item => item.id === row.id), row), index));
    else {
      const previous = existing.find(row => row.id === input.id);
      const next = normalizeTodoItem({ ...mergeTaskInput(previous, input), id: input.id || `todo_${existing.length + 1}` }, existing.length);
      if (input.action === 'add' && existing.some(row => row.id === next.id)) throw new Error('task_duplicate_id; provide a new task id or use update');
      proposed = [...existing.filter(row => row.id !== next.id), next];
    }
    validateTaskGraph(proposed, contract, options.sourceStore);
    const changed = proposed.filter(row => input.action === 'set' || row.id === (input.id || `todo_${existing.length + 1}`));
    for (const row of changed) if (['in_progress', 'completed'].includes(row.status)
      && (row.dependsOn || []).some(id => !proposed.some(other => other.id === id && other.status === 'completed'))) {
      throw new Error('task_dependency_incomplete');
    }
  };
  return {
    todo: {
      toolset: 'todo',
      mutates: true,
      spec: toolSpec('todo', 'Manage bounded tasks linked to the fixed requirementIds. Inspect existing ids with list before changing the plan. add/update accept one task; set accepts items. New or redefined tasks require explicit requirementIds and acceptanceCriteria; redefining content resets omitted progress and task details. For complex work record sourceRefs (immutable UTF-16 ranges), targetPaths, dependencies, decisions and nextAction. Split large tasks into children with parentId. Keep one leaf in_progress; reread required source and target text for each edit. Status/evidence are checkpoints, not independent proof of completion.', {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'set', 'add', 'update', 'clear'] },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                ...taskDetailSchema(),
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
          ...taskDetailSchema(),
          content: { type: 'string' },
          evidence: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'cancelled'] }
        },
        required: ['action'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const action = String(input.action || '').trim();
        validateChange(input);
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
