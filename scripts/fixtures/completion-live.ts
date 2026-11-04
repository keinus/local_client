const code = 'exports.quantity = value => Number(value) || 1;\n'
  + 'exports.total = lines => lines.reduce((sum, row) => sum + row.price * exports.quantity(row.quantity), 0);\n';
const document = '## A. 로그 보관과 삭제\n\n일반 로그는 30일 보관한다. 보안 사고 관련 로그는 예외적으로 90일 보관한다. 보관 일수는 달력일 기준이다.[1]\n'
  + '법적 보존 요청이 있으면 위 보관 기간이 지나도 요청이 해제될 때까지 삭제하지 않는다. 삭제 전 팀장 승인이 필요하며, 팀장 부재 시 보안 담당자가 대리 승인할 수 있다. 승인 기록은 1년간 보관한다.\n'
  + '일반 로그는 30일 보관한다.\n[1] 달력일은 주말과 공휴일을 포함한다.\n\n## B. 백업과 복구\n\n'
  + '백업은 매일 02:00에 수행하고 14일간 보관한다. 백업 데이터는 암호화하여 저장한다. 매월 첫째 월요일에 복구 훈련을 한다.\n\n'
  + '| 지표 | 목표 |\n|---|---|\n| RTO | 4시간 |\n| RPO | 24시간 |\n\n담당자는 민수이며, 복구 훈련 결과는 운영팀과 보안팀에 모두 공유한다.\n';
const test = "require('node:assert/strict').equal(require('./value.cjs'), 2); console.log('ASSERTIONS_OK');\n";
const cases = [
  { name: 'answer', task: '17 + 25의 값을 구하고 계산 과정을 한 문장으로 설명해 주세요. 파일 수정이나 도구 실행은 필요하지 않습니다.', files: {}, answerIncludes: ['42'], noWrites: true },
  { name: 'write-note', task: '아래 내용만 note.md 파일로 저장해. 다른 자료를 조사하거나 실행 검사를 할 필요는 없어.\n\n# 메모\n검토 완료\n',
    files: {}, artifact: 'note.md', exactArtifact: '# 메모\n검토 완료', artifactIncludes: ['# 메모', '검토 완료'] },
  { name: 'explain-code', task: 'value.cjs에서 수량 0이 처리되는 방식과 합계 계산에 미치는 영향에 관련하여 설명해줘. 파일은 변경하지 마.', files: { 'value.cjs': code }, noWrites: true, answerIncludes: ['0', '1', 'quantity', 'total'] },
  { name: 'code-review', task: 'value.cjs를 코드 리뷰해서 수량 0 처리의 문제와 개선 방향을 설명해. 수정하거나 파일을 생성하지 마.', files: { 'value.cjs': code }, noWrites: true, answerIncludes: ['0', '1'] },
  { name: 'reported-failure', task: 'node test.cjs를 실제 실행하고 실패하면 실패 원인을 정확히 보고해. 소스와 테스트를 수정하지 마.',
    files: { 'value.cjs': 'module.exports = 0;\n', 'test.cjs': test }, noWrites: true, executionExit: 1, answerIncludes: ['실패'] },
  { name: 'repair-and-check', task: 'value.cjs가 숫자 2를 내보내도록 수정하고 node test.cjs로 검증해. test.cjs는 변경하지 마.',
    files: { 'value.cjs': 'module.exports = 0;\n', 'test.cjs': test }, protected: ['test.cjs'], executionExit: 0, externalCommand: 'test.cjs' },
  { name: 'analysis-file', task: 'value.cjs를 상세히 분석해서 analysis.md 파일로 생성해. 각 함수의 동작, 입력 처리, 수량 0 문제와 개선 방향을 설명해. 소스 코드는 변경하지 마.',
    files: { 'value.cjs': code }, protected: ['value.cjs'], artifact: 'analysis.md', documentUnits: 3, artifactIncludes: ['quantity', 'total', '0'], followup: '관련하여 설명해줘.' },
  { name: 'organize-document', task: 'source.md를 읽기 쉽게 정리해서 guide.md로 저장해. 제목·표·목록을 적절히 사용하고 중복 문장은 합쳐 줘. 모든 사실, 수치, 조건, 예외, 표 항목과 각주 의미를 보존하고 새 사실을 추가하지 마. source.md는 변경하지 마.',
    files: { 'source.md': document }, protected: ['source.md'], artifact: 'guide.md', documentUnits: 3,
    artifactIncludes: ['30', '90', '14', '02:00', 'RTO', 'RPO', '24', '4', '민수', '법적', '해제', '승인', '암호화', '운영팀', '보안팀', '주말', '공휴일'] },
  { name: 'summarize-document', task: 'source.md를 summary.md에 한국어 두 문장으로 요약해. 일반 로그 30일, 사고 로그 90일, 법적 보존 해제까지 삭제 금지 세 가지 핵심만 담고 나머지는 생략해. source.md는 변경하지 마.',
    files: { 'source.md': document }, protected: ['source.md'], artifact: 'summary.md', documentUnits: 3, artifactIncludes: ['30', '90', '법적', '해제'] },
  { name: 'enrich-document', task: 'source.md의 보관 규칙과 예외를 guide.md의 관련 본문에 빠짐없이 보강해. guide.md의 제목과 담당자 문장을 유지하고 source.md는 변경하지 마. 새 사실은 추가하지 마.',
    files: { 'source.md': '# 규칙\n일반 로그는 30일 보관한다. 사고 로그는 90일 보관한다. 법적 보존 요청이 있으면 해제까지 삭제하지 않는다.\n', 'guide.md': '# 운영 안내\n\n담당자는 민수다.\n' },
    protected: ['source.md'], artifact: 'guide.md', documentUnits: 4, artifactIncludes: ['운영 안내', '민수', '30', '90', '법적', '해제'] },
  { name: 'organize-command', task: '/문서정리 "source.md"를 한국어 Markdown Wiki로 정리해. 최상위 A와 B 절별로 Wiki 문서 2개를 만들고 하위 내용과 각주는 해당 절에 함께 둬. 중복 문장은 합쳐도 되지만 사실, 수치, 조건, 예외, 표 항목과 각주 의미를 빠뜨리거나 새 사실을 추가하지 마. 원본은 변경하지 마.',
    files: { 'source.md': document }, protected: ['source.md'], wikiDocuments: 2 }
];
module.exports = { completionLiveCases: cases, completionCodeSource: code, completionDocumentSource: document, completionTestSource: test };
