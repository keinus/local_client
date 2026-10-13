const crypto = require('node:crypto');

// Fixed multi-document questions. The answer requires the procedure and its
// linked exception; unrelated tags and a second-hop appendix are distractors.
const docs = [];
const cases = [];
for (let index = 0; index < 48; index += 1) {
  const korean = index % 12 < 6;
  const code = `OPS-${7300 + index}`;
  const seed = `wiki/graph-eval/rollout-${index}.md`;
  const exception = `wiki/graph-eval/note-${index}.md`;
  const appendix = `wiki/graph-eval/appendix-${index}.md`;
  const tag = `wiki/graph-eval/catalog-${index}.md`;
  const hour = index % 12 + 1;
  docs.push({ path: seed, layer: 'wiki', type: 'guide', tags: ['operations'],
    title: korean ? `${code} 배포 절차` : `${code} rollout procedure`,
    bodyMarkdown: korean
      ? `# ${code} 배포 절차\n\n${code}는 서비스를 중지하고 검증된 스냅샷을 적용한 뒤 상태 점검을 실행합니다. 작업 시간 제한과 예외 승인은 [[${exception}|관련 정책]]을 확인합니다.`
      : `# ${code} rollout procedure\n\nFor ${code}, stop the service, apply the verified snapshot, and run health checks. Consult [[${exception}|the related policy]] for maintenance windows and exception approval.` });
  docs.push({ path: exception, layer: 'wiki', type: 'policy', tags: ['operations'],
    title: korean ? `운영 정책 ${index}` : `Operations policy ${index}`,
    bodyMarkdown: korean
      ? `# 운영 정책 ${index}\n\n## 문서 안내\n\n이 문서는 팀 운영 규칙을 기록합니다.\n\n## 작업 시간과 예외\n\n작업은 오전 ${hour}시에 시작하며 17분 안에 끝내야 합니다. 시간을 초과하면 당직 책임자의 서면 승인이 필요합니다. 기타 기록 양식은 [[${appendix}|부록]]을 참고합니다.`
      : `# Operations policy ${index}\n\n## Introduction\n\nThis page records the team's operating rules.\n\n## Maintenance window and exceptions\n\nStart work at ${hour}:00 and finish within 17 minutes. Exceeding that window requires written approval from the on-call lead. See [[${appendix}|the appendix]] for record templates.` });
  docs.push({ path: appendix, layer: 'wiki', type: 'guide', tags: ['operations'],
    title: `Record template ${index}`, bodyMarkdown: '# Record template\n\nRecord the date and operator name. This form does not define maintenance windows or authorization.' });
  docs.push({ path: tag, layer: 'wiki', type: 'guide', tags: ['operations'],
    title: `Catalog ${index}`, bodyMarkdown: '# Catalog\n\nOffice supply inventory. Shared tags do not imply applicable deployment rules.' });
  const query = korean ? `${code} 배포 절차와 작업 시간 제한, 초과 시 필요한 승인을 알려줘.`
    : `For ${code}, explain the rollout procedure, maintenance time limit, and approval needed if it runs over.`;
  cases.push({ id: `graph-${index}`, slice: korean ? 'graph-ko' : 'graph-en', query,
    expectedPaths: [seed, exception], excludedGraphPaths: [appendix, tag], requireAll: true });
}
const payload = { docs, cases };
module.exports = { ...payload, sha256: crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
