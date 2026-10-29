// Shared by the runtime projection and renderer. Execution termination is not a
// certificate that the user's requested outcomes were achieved.
function completionForRun(run: any = {}) {
  const event = (Array.isArray(run.events) ? run.events : []).filter(row => row.type === 'completion_evidence').at(-1);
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
