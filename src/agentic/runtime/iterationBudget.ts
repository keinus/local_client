function normalizeStepLimit(value) {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(parsed));
}

function createSharedToolBudget(maxToolCalls = 0, initialUsed = 0) {
  const limit = normalizeStepLimit(maxToolCalls);
  let used = Math.max(0, Number(initialUsed) || 0);
  return {
    reserve(count = 1) {
      if (!Number.isSafeInteger(count) || count < 0 || (limit !== null && used + count > limit)) {
        const error: any = new Error('agentic_tool_budget_exceeded');
        error.code = 'agentic_tool_budget_exceeded';
        throw error;
      }
      used += count;
    },
    snapshot() { return { maxToolCalls: limit, toolCalls: used, remainingToolCalls: limit === null ? Number.MAX_SAFE_INTEGER : Math.max(0, limit - used) }; }
  };
}

function createIterationBudget(input: any = {}) {
  const maxSteps = normalizeStepLimit(input.maxSteps ?? input.max_steps);
  const maxToolCalls = normalizeStepLimit(input.maxToolCalls ?? input.max_tool_calls);
  let steps = 0;
  let toolCalls = 0;
  const shared = input.sharedBudget || createSharedToolBudget(maxToolCalls);
  const reserve = (count = 1) => {
    if (!Number.isSafeInteger(count) || count < 0 || (maxToolCalls !== null && toolCalls + count > maxToolCalls)) {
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
        remainingToolCalls: Math.min(maxToolCalls === null ? Number.MAX_SAFE_INTEGER : Math.max(0, maxToolCalls - toolCalls), shared.snapshot().remainingToolCalls),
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
