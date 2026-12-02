function pendingAgenticUserInput(events) {
  const pending = new Map();
  for (const event of events) {
    const { requestId, questions } = event.output || {};
    if (event.type === 'codex_user_input_requested' && requestId && Array.isArray(questions) && questions.length) {
      pending.set(requestId, event.output);
    } else if (event.type === 'codex_user_input_resolved') {
      pending.delete(requestId);
    }
  }
  return pending.values().next().value || null;
}

function rememberAgenticUserInput(state, field) {
  const form = field.closest('[data-agentic-user-input]');
  if (!form || form.dataset.runId !== state.agenticRunId) return;
  const run = state.agenticRuns.find(row => (row.runId || row.run_id) === form.dataset.runId);
  if (!run || (run.threadId || run.thread_id) !== state.agenticThreadId) return;
  const requestId = form.dataset.requestId;
  if (run.userInputDraft?.requestId !== requestId) run.userInputDraft = { requestId, answers: Object.create(null) };
  run.userInputDraft.answers[field.dataset.questionId] = field.value;
}

function renderAgenticUserInput(request, runId, { esc, escAttr }, draft = null) {
  if (!request) return '';
  const fields = request.questions.map((question, index) => {
    const fieldId = 'agenticUserInputQuestion-' + index;
    const answer = draft?.requestId === request.requestId && Object.hasOwn(draft.answers, question.id) ? draft.answers[question.id] : '';
    const options = question.options.map(option => `<option value="${escAttr(option.label)}"${option.label === answer ? ' selected' : ''}>${esc(option.label)}${option.description ? ` · ${esc(option.description)}` : ''}</option>`).join('');
    const fieldAttrs = `id="${fieldId}" data-question-id="${escAttr(question.id)}" required`;
    const textInput = `<input ${fieldAttrs} autocomplete="off" maxlength="8000" value="${escAttr(answer)}"`;
    const field = !options
      ? `${textInput} />`
      : question.isOther
        ? `${textInput} list="${fieldId}-options" placeholder="선택지 또는 직접 입력" /><datalist id="${fieldId}-options">${options}</datalist>`
        : `<select ${fieldAttrs}><option value="">선택하세요</option>${options}</select>`;
    return `<label class="agentic-user-input-field" for="${fieldId}"><span>${esc(question.question)}</span>${field}</label>`;
  }).join('');
  return `<form class="agentic-user-input" data-agentic-user-input data-request-id="${escAttr(request.requestId)}" data-run-id="${escAttr(runId)}" aria-label="Codex 추가 질문">
    <strong role="status">Codex가 답변을 기다리고 있습니다</strong>
    <div class="agentic-user-input-fields">${fields}</div>
    <div class="agentic-user-input-actions"><span data-agentic-user-input-feedback role="status"></span><button type="submit" class="primary slim-btn">답변 보내기</button></div>
  </form>`;
}

module.exports = { pendingAgenticUserInput, rememberAgenticUserInput, renderAgenticUserInput };
