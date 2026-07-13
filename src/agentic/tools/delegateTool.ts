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

function normalizeTasks(input: any = {}) {
  const tasks = Array.isArray(input.tasks)
    ? input.tasks.map((task) => String(task || '').trim()).filter(Boolean)
    : [];
  const legacyTask = String(input.task || '').trim();
  if (!tasks.length && legacyTask) tasks.push(legacyTask);
  if (!tasks.length) throw new Error('delegate_task_required');
  return tasks.slice(0, 12);
}

function normalizeToolsets(inputToolsets, role) {
  const requested = Array.isArray(inputToolsets) && inputToolsets.length
    ? inputToolsets.map((item) => String(item || '').trim()).filter(Boolean)
    : ['conversation'];
  if (String(role || 'leaf') !== 'leaf') return requested;
  const blocked = new Set(['delegation', 'clarify', 'code_execution', 'memory']);
  const filtered = requested.filter((name) => !blocked.has(name));
  return filtered.length ? filtered : ['conversation'];
}

function createDelegateTools(options: any = {}) {
  const delegateTool = {
    toolset: 'delegation',
    mutates: false,
    dynamicSchemaOverrides() {
      const maxSteps = Math.max(1, Math.min(8, Number(options.maxSteps || 3)));
      return {
        description: `Run child AIAgents with narrowed toolsets in the same workspace context. Default maxSteps=${maxSteps}.`
      };
    },
    spec: toolSpec('delegate_task', 'Run one or more child AIAgents with narrowed toolsets in the same workspace context.', {
        type: 'object',
        properties: {
          task: { type: 'string' },
          goal: { type: 'string' },
          context: { type: 'string' },
          tasks: { type: 'array', items: { type: 'string' } },
          role: { type: 'string', enum: ['leaf', 'orchestrator'] },
          toolsets: { type: 'array', items: { type: 'string' } },
          maxSteps: { type: 'integer', minimum: 1, maximum: 8 },
          max_iterations: { type: 'integer', minimum: 1, maximum: 8 }
        },
        additionalProperties: false
    }),
    async execute(input: any = {}, ctx: any = {}) {
        const delegationDepth = Math.max(0, Number(options.delegationDepth || 0));
        const maxDelegationDepth = Math.max(1, Math.min(4, Number(options.maxDelegationDepth || 1)));
        if (delegationDepth >= maxDelegationDepth) {
          return { ok: false, reason: 'delegation_depth_exceeded', delegationDepth, maxDelegationDepth };
        }
        const tasks = normalizeTasks(input);
        if (!options.runtime?.baseUrl || !options.runtime?.model) {
          return { ok: false, reason: 'delegation_runtime_unavailable' };
        }
        const { PrivateAgentRuntime } = require('../runtime/privateAgentRuntime');
        const role = String(input.role || 'leaf').trim() || 'leaf';
        const maxSteps = Math.max(1, Math.min(8, Number(input.maxSteps || input.max_iterations || 3)));
        const maxConcurrent = Math.max(1, Math.min(3, Number(input.maxConcurrentChildren || input.max_concurrent_children || 3)));
        const allEvents = [];
        const results = [];
        let sequence = 0;
        const runChild = async (task, index) => {
          const childEvents = [];
          const goal = String(input.goal || '').trim();
          const context = String(input.context || '').trim();
          const childPrompt = [
            goal ? `Goal: ${goal}` : '',
            context ? `Context: ${context}` : '',
            `Task: ${task}`
          ].filter(Boolean).join('\n\n');
          const childSessionId = `${options.sessionId || options.threadId || 'agentic'}:child:${Date.now()}:${index}`;
          const runtime = new PrivateAgentRuntime({
            runtime: options.runtime,
            modelProfile: options.modelProfile,
            ragConfig: options.ragConfig,
            dataRoot: options.dataRoot,
            wikiConfig: options.wikiConfig,
            historyStore: options.historyStore,
            threadId: `${options.threadId || 'agentic'}:child:${index}`,
            sessionId: childSessionId,
            parentSessionId: options.sessionId || '',
            workspaceContext: options.workspaceContext,
            messages: [{ role: 'user', content: childPrompt }],
            maxSteps,
            toolsets: normalizeToolsets(input.toolsets, role),
            toolTimeoutMs: options.toolTimeoutMs,
            toolOutputMaxChars: options.toolOutputMaxChars,
            fetchImpl: options.fetchImpl,
            signal: ctx.signal || options.signal,
            delegationDepth: delegationDepth + 1,
            onEvent: (event) => {
              const wrapped = { ...event, delegateIndex: index, delegateSessionId: childSessionId };
              childEvents.push(wrapped);
              allEvents.push(wrapped);
              options.onEvent?.({ type: 'delegate_child_event', output: wrapped });
            }
          });
          const result = await runtime.runConversation();
          return {
            index,
            task,
            sessionId: childSessionId,
            finalText: result.finalText || '',
            finishReason: result.finishReason || '',
            steps: result.steps || 0,
            events: childEvents.slice(0, 80)
          };
        };
        while (sequence < tasks.length) {
          const batch = tasks.slice(sequence, sequence + maxConcurrent);
          const batchResults = await Promise.all(batch.map((task, offset) => runChild(task, sequence + offset)));
          results.push(...batchResults);
          sequence += batch.length;
        }
        return {
          ok: true,
          role,
          results: results.sort((a, b) => a.index - b.index),
          finalText: results.sort((a, b) => a.index - b.index).map((row) => row.finalText).join('\n\n').trim(),
          finishReason: results.every((row) => row.finishReason === 'stop') ? 'stop' : 'mixed',
          steps: results.reduce((sum, row) => sum + Number(row.steps || 0), 0),
          events: allEvents.slice(0, 160)
        };
      }
  };

  return {
    delegate_task: delegateTool,
    delegate: {
      ...delegateTool,
      spec: toolSpec('delegate', 'Legacy alias for delegate_task.', {
        type: 'object',
        properties: {
          task: { type: 'string' },
          goal: { type: 'string' },
          context: { type: 'string' },
          tasks: { type: 'array', items: { type: 'string' } },
          role: { type: 'string', enum: ['leaf', 'orchestrator'] },
          toolsets: { type: 'array', items: { type: 'string' } },
          maxSteps: { type: 'integer', minimum: 1, maximum: 8 },
          max_iterations: { type: 'integer', minimum: 1, maximum: 8 }
        },
        additionalProperties: false
      })
    }
  };
}

module.exports = {
  createDelegateTools
};
