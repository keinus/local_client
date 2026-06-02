function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters
    }
  };
}

function stubResult(name) {
  return {
    ok: false,
    tool: name,
    reason: 'extension_pending'
  };
}

function createExtensionStubTools() {
  const emptyParams = { type: 'object', properties: {}, additionalProperties: false };
  return {
    cron_list: {
      spec: toolSpec('cron_list', 'List scheduled agentic runs. Extension point stub.', emptyParams),
      async execute() {
        return { ok: true, jobs: [], extension: 'cron' };
      }
    },
    cron_create: {
      spec: toolSpec('cron_create', 'Create a scheduled agentic run. Extension point stub.', {
        type: 'object',
        properties: { schedule: { type: 'string' }, prompt: { type: 'string' } },
        required: ['schedule', 'prompt'],
        additionalProperties: false
      }),
      async execute() {
        return stubResult('cron_create');
      }
    },
    cron_update: {
      spec: toolSpec('cron_update', 'Update a scheduled agentic run. Extension point stub.', {
        type: 'object',
        properties: { id: { type: 'string' }, enabled: { type: 'boolean' } },
        required: ['id'],
        additionalProperties: false
      }),
      async execute() {
        return stubResult('cron_update');
      }
    },
    kanban_list: {
      spec: toolSpec('kanban_list', 'List dispatcher board tasks. Extension point stub.', emptyParams),
      async execute() {
        return { ok: true, tasks: [], extension: 'kanban' };
      }
    },
    kanban_update: {
      spec: toolSpec('kanban_update', 'Update dispatcher board task state. Extension point stub.', {
        type: 'object',
        properties: { id: { type: 'string' }, status: { type: 'string' } },
        required: ['id', 'status'],
        additionalProperties: false
      }),
      async execute() {
        return stubResult('kanban_update');
      }
    }
  };
}

module.exports = {
  createExtensionStubTools
};
