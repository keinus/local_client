// Shared by the runtime projection and renderer. Execution termination is not a
// certificate that the user's requested outcomes were achieved.
const { codexGoalIdentity } = require('./codexRunLifecycle');

function legacyCodexUserInput(text) {
  if (typeof text !== 'string') return null;
  if (/^Codex 확인 요청\r?\n\r?\n/.test(text)) {
    if (text.trimEnd().endsWith('비밀 값은 해당 서비스의 자격 증명 설정에 입력하고, 후속 지시에는 설정 완료 여부를 알려 주세요.')) return { kind: 'secret' };
    if (text.trimEnd().endsWith('후속 지시 칸에 답변을 보내면 같은 Codex 대화에서 이어서 진행합니다.')) return { kind: 'question' };
  }
  if (text.startsWith('MCP 추가 입력 요청: ') && text.trimEnd().endsWith('해당 서비스에서 필요한 설정을 완료한 뒤 후속 지시로 알려 주세요.')) return { kind: 'elicitation' };
  return null;
}

function completionForRun(run: any = {}) {
  const records = run.events || run.agenticEvents || run.agentic_events;
  const events = Array.isArray(records) ? records : [];
  const stored = run.completionEvidence || run.stats?.completionEvidence;
  const done = events.filter(row => row.type === 'done').at(-1)?.output;
  const status = run.status || done?.status || stored?.status || 'running';
  const goalEvent = events.filter(row => row.type === 'codex_goal').at(-1);
  // The run service also records goals activated by RPC without an active notification.
  const runGoal = run.goal || done?.goal || (stored?.engine === 'codex' && stored.goal);
  const goal = goalEvent ? goalEvent.output?.goal : runGoal;
  const pursuedGoal = goal && (!goalEvent || (runGoal && codexGoalIdentity(runGoal) === codexGoalIdentity(goal))
    || events.some(row => row.type === 'codex_goal' && row.output?.goal?.status === 'active'
    && codexGoalIdentity(row.output.goal) === codexGoalIdentity(goal)));
  const userInput = status === 'completed' && (events.filter(row => row.type === 'codex_user_input').at(-1)?.output
    || stored?.userInput || legacyCodexUserInput(run.finalText || run.final_text));
  const answeredRunId = events.find(row => row.type === 'codex_user_input_answered')?.output?.runId || stored?.answeredRunId;
  if (pursuedGoal || userInput || answeredRunId || stored?.engine === 'codex'
      || events.some(row => row.type === 'codex_thread' || row.output?.engine === 'codex')) {
    const goalVisible = pursuedGoal && !(goal.status === 'complete' && ['failed', 'cancelled', 'canceled'].includes(status));
    const goalTaskStatus = goalVisible ? ({ active: 'pending', complete: 'complete' }[goal.status] || 'blocked') : 'unverified';
    return { engine: 'codex', status, ...(goalVisible ? { goal } : {}),
      ...(userInput ? { userInput: { kind: userInput.kind } } : {}), ...(answeredRunId ? { answeredRunId } : {}),
      taskStatus: userInput ? 'needs_reply' : goalTaskStatus };
  }
  const event = events.filter(row => row.type === 'completion_evidence').at(-1);
  return event?.output || stored || null;
}

function taskStatusForCompletion(evidence: any) {
  if (!evidence) return 'unverified';
  if (['complete', 'incomplete', 'blocked', 'pending', 'unverified', 'needs_reply'].includes(evidence.taskStatus)) return evidence.taskStatus;
  if (['implemented', 'implemented_unverified', 'already_satisfied', 'inspected', 'document_organized'].includes(evidence.status)) return 'complete';
  return ['incomplete', 'blocked', 'pending'].includes(evidence.status) ? evidence.status : 'unverified';
}

function completionPresentation(evidence: any) {
  const taskStatus = taskStatusForCompletion(evidence);
  if (evidence?.engine === 'codex') {
    if (taskStatus === 'needs_reply') return { taskStatus, title: '답변 필요', label: '답변 필요', tone: 'warning' };
    if (evidence.userInputAnswered) return { taskStatus, title: '답변 보냄', label: '답변 보냄', tone: '' };
    if (evidence.goal) {
      const labels = { active: 'Goal 진행 중', paused: 'Goal 일시 정지', blocked: 'Goal 진행 불가',
        usageLimited: 'Goal 사용량 한도 도달', budgetLimited: 'Goal 토큰 예산 소진', complete: 'Goal 완료 · Codex 판정' };
      const title = labels[evidence.goal.status] || 'Goal 상태 미확인';
      return { taskStatus, title, label: title, tone: evidence.goal.status === 'complete' ? 'good' : 'warning' };
    }
    if (evidence.status === 'completed') return { taskStatus, title: '완료', label: '완료', tone: '', showNotice: false };
    const title = evidence.status === 'failed' ? 'Codex 실행 실패' : evidence.status === 'cancelled' ? 'Codex 실행 취소' : 'Codex 실행 중';
    return { taskStatus, title, label: title, tone: '' };
  }
  if (taskStatus !== 'complete') {
    const labels = { incomplete: '작업 미완료', blocked: '진행 불가', pending: '완료 판정 대기', unverified: '완료 판정 미확인' };
    const label = taskStatus === 'incomplete' && evidence?.checks?.some(row => row.exitCode !== 0)
      ? '작업 미완료 · 검증 실패' : labels[taskStatus];
    return { taskStatus, title: labels[taskStatus], label, tone: taskStatus === 'incomplete' ? 'danger' : 'warning' };
  }
  const label = evidence.status === 'document_organized' ? '문서 정리 · 원문 대응 및 저장 검증 완료'
    : evidence.status === 'already_satisfied' ? '이미 충족 · 검증 완료'
      : evidence.status === 'inspected' ? '요청 처리 완료'
        : evidence.verified ? '구현 및 검증 완료' : '구현됨 · 검증 미확인';
  return { taskStatus, title: '작업 완료', label, tone: 'good' };
}

module.exports = { completionForRun, taskStatusForCompletion, completionPresentation, legacyCodexUserInput };
