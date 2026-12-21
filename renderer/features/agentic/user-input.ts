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

function questionDraft(state, form) {
  if (!form || form.dataset.runId !== state.agenticRunId) return null;
  const run = state.agenticRuns.find(row => (row.runId || row.run_id) === form.dataset.runId);
  if (!run || (run.threadId || run.thread_id) !== state.agenticThreadId) return null;
  const requestId = form.dataset.requestId;
  if (run.userInputDraft?.requestId !== requestId) {
    run.userInputDraft = { requestId, page: 0, fields: Object.create(null) };
  }
  return run.userInputDraft;
}

function rememberAgenticUserInput(state, form) {
  const draft = questionDraft(state, form);
  if (!draft || draft.status === 'sending' || draft.status === 'expired') return null;
  const choice = form.querySelector('input[type="radio"]:checked');
  const other = Boolean(choice?.hasAttribute('data-question-other'));
  const textBox = form.querySelector('textarea');
  if (textBox) {
    const hidden = form.hasAttribute('data-has-options') && !other;
    textBox.hidden = hidden;
    textBox.disabled = hidden;
    textBox.setCustomValidity('');
  }
  draft.fields[form.dataset.questionId] = { choice: choice?.value || '', other, text: textBox?.value || '' };
  return draft;
}

function handleAgenticQuestionStep(state, form, actions, back = false) {
  const draft = rememberAgenticUserInput(state, form);
  if (!draft) return;
  const textBox = form.querySelector('textarea:enabled');
  if (!back && textBox && !textBox.value.trim()) {
    textBox.setCustomValidity('답변을 입력해 주세요.');
    textBox.reportValidity();
    return;
  }
  if (back || draft.page + 1 < Number(form.dataset.count)) {
    draft.page += back ? -1 : 1;
    draft.status = '';
    draft.feedback = '';
    actions.render({ preserveMessages: true });
    document.getElementById('agenticQuestionText')?.focus({ preventScroll: true });
    return;
  }
  const answers = Object.fromEntries(Object.entries(draft.fields).map(([id, field]: [string, any]) =>
    [id, field.other || !field.choice ? field.text : field.choice]));
  void actions.answerUserInput(form.dataset.runId, draft, answers);
}

function renderAgenticUserInput(request, runId, { esc, escAttr }, savedDraft = null) {
  if (!request) return '';
  const draft = savedDraft?.requestId === request.requestId ? savedDraft : null;
  const page = draft?.page || 0;
  const { questions } = request;
  const question = questions[page];
  const options = question.options || [];
  const field = draft?.fields?.[question.id];
  const status = draft?.status || '';
  const locked = status === 'sending' || status === 'expired';
  const last = page === questions.length - 1;
  const choices = options.map(option => `<label class="agentic-question-option">
    <input type="radio" name="agentic-question-choice" value="${escAttr(option.label)}" required${!field?.other && field?.choice === option.label ? ' checked' : ''}>
    <span><strong>${esc(option.label)}</strong>${option.description ? `<small>${esc(option.description)}</small>` : ''}</span>
  </label>`).join('');
  const other = options.length > 0;
  const textHidden = other && !field?.other;
  const buttonLabel = status === 'sending' ? '보내는 중…' : status === 'retry' ? '다시 보내기' : last ? '답변 보내기' : '다음 질문';
  return `<form class="agentic-user-input" data-agentic-user-input data-request-id="${escAttr(request.requestId)}" data-run-id="${escAttr(runId)}"
    data-question-id="${escAttr(question.id)}" data-page="${page}" data-count="${questions.length}" data-status="${escAttr(status)}"${options.length ? ' data-has-options' : ''} aria-label="모델 질문">
    <div class="agentic-question-meta"><strong role="status">${status === 'expired' ? '질문 종료' : '답변 필요'}</strong>${questions.length > 1 ? `<span>질문 ${page + 1} / ${questions.length}</span>` : ''}</div>
    <div class="agentic-question-body">
      <div id="agenticQuestionText" class="markdown-viewer" tabindex="-1">${esc(question.question)}</div>
      <fieldset aria-labelledby="agenticQuestionText"${locked ? ' disabled' : ''}>
        ${other ? `<div class="agentic-question-choices">${choices}</div>` : ''}
        ${other ? `<label class="agentic-question-option"><input type="radio" name="agentic-question-choice" data-question-other required${field?.other ? ' checked' : ''}><span>직접 입력</span></label>` : ''}
        <textarea rows="2" aria-label="${escAttr(question.question)}" placeholder="답변을 입력하세요" maxlength="8000" required${textHidden ? ' hidden disabled' : ''}>${'\n' + esc(field?.text || '')}</textarea>
      </fieldset>
    </div>
    <div class="agentic-user-input-actions"><span role="status">${esc(draft?.feedback || '')}</span>
      ${page ? `<button type="button" class="secondary slim-btn" data-question-previous${locked ? ' disabled' : ''}>이전</button>` : ''}
      ${status === 'expired' ? '' : `<button type="submit" class="primary slim-btn"${locked ? ' disabled' : ''}>${buttonLabel}</button>`}
    </div>
  </form>`;
}

module.exports = { pendingAgenticUserInput, rememberAgenticUserInput, handleAgenticQuestionStep, renderAgenticUserInput };
