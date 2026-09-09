const code = ['// Readable code stays intact when wrapping.', 'type Result = { title: string; count: number };', 'const result: Result = { title: "가독성 확인", count: 42 };', 'const longValue = "' + 'long_code_value_'.repeat(18) + '";', 'console.log(result, longValue);'].join('\n');
const paragraph = '답변의 핵심을 읽고 필요한 근거를 확인한 뒤 다음 질문을 작성합니다. 긴 문단에서도 한 줄이 지나치게 늘어나지 않고 입력창과 같은 축을 사용해야 합니다.';
const answer = [
  '## 읽기와 작성의 연결', '', paragraph, '',
  '### 검토 기준', '', '- 작성한 질문과 첨부 자료가 대화마다 보존됩니다.\n- 결과를 참고하면서 질문을 이어서 작성할 수 있습니다.', '',
  '| 항목 | 기준 | 상태 |', '| --- | --- | --- |', '| 초안 | 대화별 보존 | 확인 |', '| 긴 내용 | ' + '표_내부에서_읽을_긴_값_'.repeat(14) + ' | 확인 |', '',
  '```typescript', code, '```', '',
  '```python', 'message = "두 번째 코드"\nprint(message)', '```', '',
  ...Array.from({ length: 10 }, (_, index) => '### 검토 메모 ' + (index + 1) + '\n\n' + paragraph)
].join('\n');
const messages = [{ id: 'usability-question', role: 'user', content: '사용성을 평가해줘.', created_at: '2026-09-08T01:00:00Z' }, { id: 'usability-answer', role: 'assistant', content: answer, created_at: '2026-09-08T01:01:00Z' }];
const fixture = { threadId: 'thread-usability-a', messages, threads: [{ threadId: 'thread-usability-a', messages, updatedAt: 2 }, { threadId: 'thread-usability-b', messages: [{ id: 'b-question', role: 'user', content: '다른 대화입니다.' }], updatedAt: 1 }] };
const longDraft = Array.from({ length: 16 }, (_, index) => (String(index + 1) + '. 결과와 첨부를 확인해요.').padEnd(19, ' ')).join('\n').padEnd(327, ' ');
module.exports = { code, answer, fixture, longDraft };
