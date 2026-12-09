const { extractImageArtifactCandidates, inspectAgenticImageArtifact, publicAgenticImageArtifact } = require('./imageArtifacts');

function createCodexEventProjection(emit, context: any = {}) {
  const messages = new Map<string, any>();
  const steps = new Map<string, number>();
  const artifacts = new Set<string>();
  let usage = null;
  let contextWindow = null;
  let reviewText = '';
  function step(id) {
    if (!steps.has(id)) steps.set(id, steps.size + 1);
    return steps.get(id);
  }
  function toolName(item) {
    if (item.type === 'dynamicToolCall' && typeof item.tool === 'string') return item.tool.trim() || item.type;
    return item.type === 'commandExecution' ? 'terminal' : item.type === 'fileChange' ? 'patch'
      : item.type === 'mcpToolCall' ? `${item.server}/${item.tool}` : item.type;
  }
  return {
    stepForItem: step,
    accept(method, params: any = {}) {
      const item = params.item || {};
      const callId = item.id || params.itemId || '';
      if (method === 'item/completed' && context.workspaceRoot && context.kind !== 'ssh') {
        for (const candidate of extractImageArtifactCandidates({ output: item, outputOnly: true })) {
          try {
            const artifact = publicAgenticImageArtifact(inspectAgenticImageArtifact({ ...context, path: candidate.path }));
            if (!artifacts.has(artifact.id)) {
              artifacts.add(artifact.id);
              emit({ type: 'artifact_created', callId, output: { artifact } });
            }
          } catch { /* Referenced paths may be missing, outside scope, or not image files. */ }
        }
      }
      if (method === 'item/agentMessage/delta' || method === 'item/plan/delta') {
        const row = messages.get(callId) || { text: '' };
        if (row.completed) return;
        row.text += String(params.delta || '');
        messages.set(callId, row);
        emit({ type: 'text_delta', text: String(params.delta || ''), callId });
      } else if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
        emit({ type: 'reasoning_delta', reasoning: String(params.delta || ''), callId });
      } else if (method === 'item/completed' && ['agentMessage', 'plan', 'exitedReviewMode'].includes(item.type)) {
        const previous = messages.get(callId);
        const text = String(item.text ?? item.review ?? previous?.text ?? '');
        if (item.type === 'agentMessage' && reviewText && text === reviewText) return;
        const phase = item.type === 'agentMessage' ? item.phase : 'final_answer';
        if (item.type === 'exitedReviewMode') reviewText = text;
        if (!previous?.text && text) emit({ type: 'text_delta', text, callId });
        messages.set(callId, { text, phase, completed: true });
        if (callId) emit({ type: 'final_text', callId, text, output: { phase } });
      } else if (['item/started', 'item/completed'].includes(method)
        && ['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch', 'collabAgentToolCall', 'dynamicToolCall', 'imageGeneration', 'imageView'].includes(item.type)) {
        const number = step(callId);
        if (method === 'item/started') {
          emit({ type: 'step_start', step: number });
          emit({ type: 'tool_start', tool: toolName(item), callId, step: number,
            input: item.type === 'commandExecution' ? { command: item.command, cwd: item.cwd } : item.arguments || item.changes || item });
        } else emit({ type: 'tool_result', tool: toolName(item), callId, step: number,
          output: { ...item, ok: !['failed', 'declined'].includes(item.status) && !item.error && item.success !== false
            && (item.type !== 'commandExecution' || item.exitCode == null || item.exitCode === 0),
            ...(item.aggregatedOutput != null ? { stdout: item.aggregatedOutput } : {}) } });
      } else if (method === 'item/commandExecution/outputDelta') {
        emit({ type: 'tool_delta', tool: 'terminal', callId, step: step(callId), text: params.delta, output: { delta: params.delta } });
      } else if (method === 'turn/plan/updated') {
        emit({ type: 'todo_snapshot', tool: 'todo', output: { ok: true, engine: 'codex',
          todos: (params.plan || []).map((row, index) => ({ id: `codex-plan-${index}`, content: row.step,
            status: row.status === 'inProgress' ? 'in_progress' : row.status, engine: 'codex' })) } });
      } else if (method === 'turn/diff/updated') {
        emit({ type: 'git_diff', output: { diff: params.diff } });
      } else if (method === 'thread/goal/updated' || method === 'thread/goal/cleared') {
        emit({ type: 'codex_goal', output: { engine: 'codex', goal: params.goal || null } });
      } else if (method === 'thread/tokenUsage/updated') {
        const tokenUsage = params.tokenUsage;
        usage = tokenUsage?.last || null;
        const usedTokens = usage?.totalTokens;
        const reportedWindow = tokenUsage?.modelContextWindow;
        const contextWindowTokens = Number.isSafeInteger(reportedWindow) && reportedWindow > 0 ? reportedWindow : null;
        if (Number.isSafeInteger(usedTokens) && usedTokens >= 0 &&
          (contextWindow?.usedTokens !== usedTokens || contextWindow?.contextWindowTokens !== contextWindowTokens)) {
          contextWindow = { usedTokens, contextWindowTokens };
          emit({ type: 'context_window', output: contextWindow });
        }
      } else if (item.type === 'contextCompaction' && ['item/started', 'item/completed'].includes(method)) {
        const phase = method === 'item/completed' ? 'completed' : 'started';
        emit({ type: 'context_compression', output: { phase, status: phase, engine: 'codex' } });
      }
    },
    finish() {
      if (usage) emit({ type: 'model_usage', output: { available: true,
        inputTokens: usage.inputTokens || 0, outputTokens: usage.outputTokens || 0,
        cachedInputTokens: usage.cachedInputTokens || 0 } });
      const rows = [...messages.values()];
      return reviewText || rows.filter((row) => row.phase === 'final_answer').map((row) => row.text).join('\n\n')
        || rows.at(-1)?.text || '';
    }
  };
}

module.exports = { createCodexEventProjection };
