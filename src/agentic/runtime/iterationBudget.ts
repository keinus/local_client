function createIterationBudget(input: any = {}) {
  const maxSteps = Math.max(1, Math.min(50, Number(input.maxSteps || input.max_steps || 5)));
  const maxToolCalls = Math.max(1, Math.min(200, Number(input.maxToolCalls || input.max_tool_calls || maxSteps * 8)));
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
      return { steps, toolCalls, maxSteps, maxToolCalls };
    }
  };
}

module.exports = {
  createIterationBudget
};
