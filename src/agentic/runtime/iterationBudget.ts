function normalizeStepLimit(value) {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(parsed));
}

function createSharedToolBudget(maxToolCalls = 200) {
  const limit = Math.max(1, Math.min(200, Math.floor(Number(maxToolCalls) || 200)));
  let used = 0;
  return {
    reserve(count = 1) {
      if (!Number.isSafeInteger(count) || count < 0 || used + count > limit) {
        const error: any = new Error('agentic_tool_budget_exceeded');
        error.code = 'agentic_tool_budget_exceeded';
        throw error;
      }
      used += count;
    },
    snapshot() { return { maxToolCalls: limit, toolCalls: used, remainingToolCalls: limit - used }; }
  };
}

function createIterationBudget(input: any = {}) {
  const clamp = (value, fallback, max) => {
    const parsed = Number(value);
    const safe = Number.isFinite(parsed) ? parsed : fallback;
    return Math.max(1, Math.min(max, Math.floor(safe)));
  };
  const maxSteps = normalizeStepLimit(input.maxSteps ?? input.max_steps);
  const maxToolCalls = clamp(
    input.maxToolCalls ?? input.max_tool_calls,
    maxSteps === null ? 200 : Math.min(200, maxSteps * 8),
    200
  );
  let steps = 0;
  let toolCalls = 0;
  const shared = input.sharedBudget || createSharedToolBudget(maxToolCalls);
  const reserve = (count = 1) => {
    if (!Number.isSafeInteger(count) || count < 0 || toolCalls + count > maxToolCalls) {
      const error: any = new Error('agentic_tool_budget_exceeded');
      error.code = 'agentic_tool_budget_exceeded';
      throw error;
    }
    shared.reserve(count);
    toolCalls += count;
    return toolCalls;
  };
  return {
    nextStep() {
      steps += 1;
      if (maxSteps !== null && steps > maxSteps) throw new Error('agentic_step_budget_exceeded');
      return steps;
    },
    nextToolCall: () => reserve(1),
    nextToolCalls: reserve,
    snapshot() {
      return {
        steps,
        toolCalls,
        maxSteps,
        maxToolCalls,
        remainingSteps: maxSteps === null ? null : Math.max(0, maxSteps - steps),
        remainingToolCalls: Math.min(Math.max(0, maxToolCalls - toolCalls), shared.snapshot().remainingToolCalls),
        shared: shared.snapshot()
      };
    }
  };
}

module.exports = {
  createIterationBudget,
  createSharedToolBudget,
  normalizeStepLimit
};
