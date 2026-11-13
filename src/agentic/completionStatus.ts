// Shared by the runtime projection and renderer. Execution termination is not a
// certificate that the user's requested outcomes were achieved.
const { codexGoalIdentity } = require('./codexRunLifecycle');

function completionForRun(run: any = {}) {
  const events = Array.isArray(run.events) ? run.events : [];
  const goalEvent = events.filter(row => row.type === 'codex_goal').at(-1);
  const goal = goalEvent ? goalEvent.output?.goal : run.goal;
  const pursuedGoal = goal && (goalEvent ? events.some(row => row.type === 'codex_goal' && row.output?.goal?.status === 'active'
    && codexGoalIdentity(row.output.goal) === codexGoalIdentity(goal)) : Boolean(run.goal));
  if (pursuedGoal && !(goal.status === 'complete' && ['failed', 'cancelled', 'canceled'].includes(run.status))) return { engine: 'codex', status: run.status || 'running', goal,
    taskStatus: goal.status === 'complete' ? 'complete' : goal.status === 'active' ? 'pending' : 'blocked' };
  if (events.some(row => row.type === 'codex_thread' || row.output?.engine === 'codex')) {
    return { engine: 'codex', status: run.status || events.filter(row => row.type === 'done').at(-1)?.output?.status || 'running', taskStatus: 'unverified' };
  }
  const event = events.filter(row => row.type === 'completion_evidence').at(-1);
  return event?.output || run.completionEvidence || run.stats?.completionEvidence || null;
}

function taskStatusForCompletion(evidence: any) {
  if (!evidence) return 'unverified';
  if (['complete', 'incomplete', 'blocked', 'pending', 'unverified'].includes(evidence.taskStatus)) return evidence.taskStatus;
  if (['implemented', 'implemented_unverified', 'already_satisfied', 'inspected', 'document_organized'].includes(evidence.status)) return 'complete';
  return ['incomplete', 'blocked', 'pending'].includes(evidence.status) ? evidence.status : 'unverified';
}

function completionPresentation(evidence: any) {
  const taskStatus = taskStatusForCompletion(evidence);
  if (evidence?.engine === 'codex') {
    if (evidence.goal) {
      const labels = { active: 'Goal 진행 중', paused: 'Goal 일시 정지', blocked: 'Goal 진행 불가',
        usageLimited: 'Goal 사용량 한도 도달', budgetLimited: 'Goal 토큰 예산 소진', complete: 'Goal 완료 · Codex 판정' };
      const title = labels[evidence.goal.status] || 'Goal 상태 미확인';
      return { taskStatus, title, label: title, tone: evidence.goal.status === 'complete' ? 'good' : 'warning' };
    }
    const title = evidence.status === 'completed' ? 'Codex 응답 완료'
      : evidence.status === 'failed' ? 'Codex 실행 실패' : evidence.status === 'cancelled' ? 'Codex 실행 취소' : 'Codex 실행 중';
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

module.exports = { completionForRun, taskStatusForCompletion, completionPresentation };
