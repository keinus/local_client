function createIterationBudget(input: any = {}) {
  const clamp = (value, fallback, max) => {
    const parsed = Number(value);
    const safe = Number.isFinite(parsed) ? parsed : fallback;
    return Math.max(1, Math.min(max, Math.floor(safe)));
  };
  const maxSteps = clamp(input.maxSteps ?? input.max_steps, 5, 90);
  const maxToolCalls = clamp(input.maxToolCalls ?? input.max_tool_calls, maxSteps * 8, 200);
  let steps = 0;
  let toolCalls = 0;
  return {
    nextStep() {
      steps += 1;
      if (steps > maxSteps) throw new Error('agentic_step_budget_exceeded');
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
        remainingSteps: Math.max(0, maxSteps - steps),
        remainingToolCalls: Math.max(0, maxToolCalls - toolCalls)
      };
    }
  };
}

module.exports = {
  createIterationBudget
};
