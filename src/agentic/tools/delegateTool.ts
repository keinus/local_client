const { resolveToolsetNames } = require('../toolsets');

function snapshotConfig(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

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
  const requested = resolveToolsetNames(Array.isArray(inputToolsets) ? inputToolsets : ['conversation'], { allowDynamicMcp: true });
  if (String(role || 'leaf') !== 'leaf') return requested;
  const blocked = new Set(['delegation', 'clarify', 'code_execution', 'memory']);
  const filtered = requested.filter((name) => !blocked.has(name));
  return filtered;
}

function createDelegateTools(options: any = {}) {
  const delegateTool = {
    toolset: 'delegation',
    mutates: false,
    dynamicSchemaOverrides() {
      return {
        description: 'Run child AIAgents with narrowed toolsets in the same workspace context without a step cap.'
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
          toolsets: { type: 'array', items: { type: 'string' } }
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
        const maxConcurrent = Math.max(1, Math.min(3, Number(options.maxConcurrentChildren || options.agenticConfig?.runtime?.maxConcurrentChildren || 3)));
        const allowedToolNames = typeof options.getParentToolNames === 'function' ? options.getParentToolNames() : [];
        const allEvents = [];
        const results = [];
        let sequence = 0;
        const runChild = async (task, index) => {
          if ((ctx.signal || options.signal)?.aborted) throw new Error('agentic_loop_aborted');
          if (options.sharedToolBudget?.snapshot().remainingToolCalls === 0) throw new Error('agentic_tool_budget_exceeded');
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
            runtime: snapshotConfig(options.runtime),
            modelProfile: snapshotConfig(options.modelProfile),
            agenticConfig: snapshotConfig(options.agenticConfig),
            temperature: options.temperature,
            maxTokens: options.maxTokens,
            extraBody: snapshotConfig(options.extraBody),
            maxParallelToolCalls: options.maxParallelToolCalls,
            maxToolCalls: options.maxToolCalls,
            sharedToolBudget: options.sharedToolBudget,
            maxDelegationDepth,
            allowedToolNames,
            mcpManager: options.mcpManager,
            mcpDiscoveries: snapshotConfig(options.mcpDiscoveries),
            mcpServerScope: snapshotConfig(options.mcpServerScope),
            inheritedMcp: true,
            ragConfig: options.ragConfig,
            createMcpClient: options.createMcpClient,
            dataRoot: options.dataRoot,
            wikiConfig: options.wikiConfig,
            historyStore: options.historyStore,
            threadId: `${options.threadId || 'agentic'}:child:${index}`,
            sessionId: childSessionId,
            parentSessionId: options.sessionId || '',
            workspaceContext: { ...options.workspaceContext, policy: snapshotConfig(options.workspaceContext?.policy) },
            messages: [{ role: 'user', content: childPrompt }],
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
          let result: any;
          try {
            result = await runtime.runConversation();
          } catch (error) {
            result = { finishReason: 'error', error: String(error?.code || error?.message || error), usage: runtime.usageTotals };
          }
          const usageRows = childEvents.filter((event) => event.type === 'model_usage' && event.output?.available);
          const usage = result.usage?.available ? result.usage : usageRows.length ? {
            available: true,
            inputTokens: usageRows.reduce((sum, event) => sum + Number(event.output.inputTokens || 0), 0),
            outputTokens: usageRows.reduce((sum, event) => sum + Number(event.output.outputTokens || 0), 0)
          } : { available: false };
          return {
            index,
            task,
            sessionId: childSessionId,
            finalText: result.finalText || '',
            finishReason: result.finishReason || '',
            steps: result.steps || 0,
            completionEvidence: result.completionEvidence || null,
            ...(result.error ? { error: result.error } : {}),
            usage,
            events: childEvents.slice(0, 80)
          };
        };
        while (sequence < tasks.length) {
          const batch = tasks.slice(sequence, sequence + maxConcurrent);
          const batchResults = await Promise.allSettled(batch.map((task, offset) => runChild(task, sequence + offset)));
          results.push(...batchResults.map((result, offset) => result.status === 'fulfilled' ? result.value : {
            index: sequence + offset, task: batch[offset], finalText: '', finishReason: 'error',
            error: String(result.reason?.code || result.reason?.message || result.reason), steps: 0
          }));
          sequence += batch.length;
        }
        return {
          ok: results.every((row) => row.finishReason === 'stop'),
          role,
          results: results.sort((a, b) => a.index - b.index),
          finalText: results.sort((a, b) => a.index - b.index).map((row) => row.finalText).join('\n\n').trim(),
          finishReason: results.every((row) => row.finishReason === 'stop') ? 'stop' : 'mixed',
          steps: results.reduce((sum, row) => sum + Number(row.steps || 0), 0),
          childUsage: {
            available: results.some((row) => row.usage?.available),
            inputTokens: results.reduce((sum, row) => sum + Number(row.usage?.inputTokens || 0), 0),
            outputTokens: results.reduce((sum, row) => sum + Number(row.usage?.outputTokens || 0), 0),
            cachedInputTokens: results.reduce((sum, row) => sum + Number(row.usage?.cachedInputTokens || 0), 0)
          },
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
          toolsets: { type: 'array', items: { type: 'string' } }
        },
        additionalProperties: false
      })
    }
  };
}

module.exports = {
  createDelegateTools
};
