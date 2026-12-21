type CodexQuestion = {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  options: Array<{ label: string; description: string }>;
};

function createCodexUserInput(emit) {
  const pending = new Map<string, { id: string | number; questions: CodexQuestion[]; replies?: Array<{ label: string; answer: string }> }>();

  function resolve(id: string | number, acknowledged = true) {
    const requestId = JSON.stringify(id);
    const request = pending.get(requestId);
    if (!request) return;
    pending.delete(requestId);
    const result = acknowledged && request.replies ? { replies: request.replies } : { expired: true };
    emit({ type: 'codex_user_input_resolved', output: { requestId, ...result } });
  }

  return {
    get waiting() { return pending.size > 0; },
    request(id, value) {
      const requestId = JSON.stringify(id);
      if (!Array.isArray(value) || !value.length || pending.has(requestId)) return false;
      const questions: CodexQuestion[] = [];
      for (const row of value) {
        if (!row || typeof row.id !== 'string' || !row.id || typeof row.question !== 'string' || !row.question.trim()
          || questions.some(question => question.id === row.id)) return false;
        const options = (Array.isArray(row.options) ? row.options : [])
          .filter(option => typeof option?.label === 'string' && option.label.trim() && option.label.trim() !== '직접 입력')
          .slice(0, 3)
          .map(option => ({ label: option.label, description: typeof option.description === 'string' ? option.description : '' }));
        questions.push({
          id: row.id,
          header: typeof row.header === 'string' ? row.header : '',
          question: row.question,
          isOther: true,
          options
        });
      }
      pending.set(requestId, { id, questions });
      emit({ type: 'codex_user_input_requested', output: { requestId, questions } });
      return true;
    },
    answer({ requestId, answers }, respond) {
      const request = pending.get(requestId);
      if (!request || request.replies) throw new Error('agentic_user_input_expired');
      if (!answers || typeof answers !== 'object' || Array.isArray(answers)
        || Object.keys(answers).length !== request.questions.length) throw new Error('agentic_user_input_invalid');
      const rows = request.questions.map(question => {
        const answer = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined;
        if (typeof answer !== 'string' || !answer.trim() || answer.length > 8000) {
          throw new Error('agentic_user_input_invalid');
        }
        return [question.id, { answers: [answer] }];
      });
      // A response can synchronously deliver serverRequest/resolved.
      request.replies = request.questions.map(question => ({ label: question.header.trim() || question.question, answer: answers[question.id] }));
      try {
        respond(request.id, { answers: Object.fromEntries(rows) });
      } catch (error) {
        delete request.replies;
        throw error;
      }
    },
    resolve,
    clear() {
      for (const { id } of pending.values()) resolve(id, false);
    }
  };
}

module.exports = { createCodexUserInput };
