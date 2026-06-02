function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

function createClarifyTools() {
  return {
    clarify: {
      toolset: 'clarify',
      interactive: true,
      spec: toolSpec('clarify', 'Ask for a human clarification when the task cannot safely continue.', {
        type: 'object',
        properties: {
          question: { type: 'string' },
          choices: { type: 'array', items: { type: 'string' } }
        },
        required: ['question'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const question = String(input.question || '').trim();
        if (!question) throw new Error('clarify_question_required');
        return {
          ok: false,
          clarification_required: true,
          question,
          choices: Array.isArray(input.choices) ? input.choices.map(String).filter(Boolean).slice(0, 6) : []
        };
      }
    }
  };
}

module.exports = {
  createClarifyTools
};
