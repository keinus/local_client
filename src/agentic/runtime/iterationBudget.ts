function normalizeStepLimit(value) {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(parsed));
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
  return {
    nextStep() {
      steps += 1;
      if (maxSteps !== null && steps > maxSteps) throw new Error('agentic_step_budget_exceeded');
      return steps;
    },
    nextToolCall() {
      toolCalls += 1;
      if (toolCalls > maxToolCalls) throw new Error('agentic_tool_budget_exceeded');
      return toolCalls;
    },
    snapshot() {
      return {
        steps,
        toolCalls,
        maxSteps,
        maxToolCalls,
        remainingSteps: maxSteps === null ? null : Math.max(0, maxSteps - steps),
        remainingToolCalls: Math.max(0, maxToolCalls - toolCalls)
      };
    }
  };
}

module.exports = {
  createIterationBudget,
  normalizeStepLimit
};
