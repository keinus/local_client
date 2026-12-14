export type Kind = 'code' | 'wiki' | 'note' | 'empty';
export type Phase = 'done' | 'approval' | 'skipped' | 'failed';
export type Tab = 'changes' | 'checks' | 'sources' | 'log' | 'plan';
export type Turn = {
  prompt: string;
  reply?: string;
  time: string;
  attachment?: string;
};

export type Thread = {
  id: string;
  title: string;
  project: string;
  when: string;
  time: string;
  kind: Kind;
  phase: Phase;
  prompt: string;
  note?: string;
  draft: string;
  model: string;
  policy: string;
  firstFile?: string;
  attachment?: string;
  turns: Turn[];
  tab: Tab;
  file: number;
  source: number;
  sourceQuery?: string;
  article: string;
  edited?: string;
  saved?: string;
};

export const files = [
  {
    name: 'controller.ts', path: 'renderer/features/search', line: 42,
    rows: [
      ' function onKey(event: KeyboardEvent) {',
      '-  if (event.key === \'Enter\') {',
      '-    openResult(0);',
      '+  const key = event.key;',
      '+  if (key === \'ArrowDown\') {',
      '+    moveSelection(1);',
      '+  } else if (key === \'ArrowUp\') {',
      '+    moveSelection(-1);',
      '+  } else if (key === \'Enter\') {',
      '+    openResult(selectedIndex);',
      '+  } else {',
      '+    return;',
      '   }',
      '+  event.preventDefault();',
      ' }'
    ]
  },
  {
    name: 'view.ts', path: 'renderer/features/search', line: 86,
    rows: [
      ' function renderResults(items: Item[]) {',
      '-  selectedIndex = 0;',
      '+  const id = results[selectedIndex]?.id;',
      '+  const index = items.findIndex(',
      '+    item => item.id === id',
      '+  );',
      '+  selectedIndex = Math.max(0, index);',
      '   results = items;',
      '   draw(items);',
      '+  highlight(selectedIndex);',
      ' }'
    ]
  },
  {
    name: 'smoke-search.ts', path: 'scripts', line: 18,
    rows: [
      ' await search(\'키보드\');',
      '-await openFirst();',
      '+const ids = await resultIds();',
      '+await press(\'ArrowDown\');',
      '+await refresh();',
      '+assert.deepEqual(await resultIds(), ids);',
      '+await press(\'Enter\');',
      '+assert.equal(await openedId(), ids[1]);',
      '+await press(\'ArrowUp\');',
      '+assert.equal(await selectedId(), ids[0]);'
    ]
  }
];

export function changes(rows: string[]) {
  return {
    plus: rows.filter(row => row.startsWith('+')).length,
    minus: rows.filter(row => row.startsWith('-')).length
  };
}
export const total = changes(files.flatMap(file => file.rows));

export const checks = [
  { name: 'TypeScript 빌드', command: 'npm.cmd run build:node', output: 'tsc -p tsconfig.json\nFound 0 errors.', duration: '4.2초' },
  { name: '검색 회귀 검사', command: 'npm.cmd run smoke:search-benchmark', output: 'PASS  result order\nPASS  restore selection\nPASS  keyboard navigation\n3 passed, 0 failed', duration: '2.8초' }
];

export const sources = [
  {
    name: '검색 사용 가이드', file: '사용자 매뉴얼.md', section: '2.1 검색어 입력', date: '12월 6일',
    text: [
      '지식 화면에서는 등록된 Wiki와 첨부 문서를 함께 찾을 수 있다.',
      '문장 전체를 기억하지 못해도 된다. 제목에 들어간 단어, 본문에서 기억나는 고유명사나 짧은 질문을 입력한다.',
      '예를 들어 휴가 규정을 찾으려면 “연차” 또는 “연차는 어떻게 신청하나요?”를 입력한다. 결과가 많을 때는 부서명이나 문서 종류를 덧붙인다.'
    ]
  },
  {
    name: '키보드 탐색 개선 회의록', file: '제품 회의록.md', section: '결정 사항', date: '12월 11일',
    text: [
      '검색 결과가 많을 때 마우스와 키보드를 오가는 불편을 줄이기로 했다.',
      '결과 목록에서 위아래 방향키로 한 항목씩 이동하고 Enter로 선택한 문서를 연다. 목록을 갱신해도 같은 문서가 남아 있으면 선택을 유지한다.',
      '선택했던 문서가 사라지면 첫 번째 결과로 돌아간다. 결과가 없을 때 Enter를 눌러도 문서를 열지 않는다.'
    ]
  },
  {
    name: '원문 확인과 인용', file: 'Wiki 작성 원칙.md', section: '3. 출처 확인', date: '12월 9일',
    text: [
      '검색 결과에 표시되는 문장은 원문 중 일부에 불과하다.',
      '답변의 출처 번호를 누르면 근거 문단을 볼 수 있다. 인용하기 전에 문단 앞뒤의 조건과 문서의 작성일을 함께 확인한다.',
      '문서 간 내용이 다르면 최신 원문의 적용 범위를 확인하고, 확정되지 않은 내용은 검토 대상으로 표시한다.'
    ]
  }
];

export const firstArticle = [
  '# 지식 검색 빠른 시작',
  '## 기억나는 단어로 찾기',
  '지식 화면에서 제목의 일부나 짧은 질문을 입력하세요. 예를 들어 휴가 규정을 찾을 때는 “연차는 어떻게 신청하나요?”로 검색할 수 있습니다. [1]',
  '## 키보드로 결과 탐색하기',
  '위아래 방향키로 결과를 이동하고 Enter로 문서를 엽니다. 목록을 새로 불러와도 선택한 문서가 남아 있으면 선택이 유지됩니다. [2]',
  '## 원문 확인하기',
  '출처 번호를 눌러 근거 문단을 엽니다. 인용 전에는 앞뒤 조건과 작성일을 함께 확인하세요. [3]'
].join('\n\n');

export const models = ['GPT-5.4', 'GPT-5.4 mini', 'Qwen3-Coder'];
export const policies = ['승인 요청', '읽기 전용', '항상 승인'];

export function example(id: string, title: string, when: string, kind: Kind, prompt: string,
  phase: Phase = 'done', note?: string, project = 'local_client'): Thread {
  return {
    id, title, project, when, time: when.includes(':') ? when : '10:24', kind, phase, prompt, note,
    draft: '', model: models[0], policy: policies[0], turns: [],
    tab: kind === 'wiki' ? 'sources' : kind === 'code' ? phase === 'done' ? 'changes' : 'checks' : 'plan',
    file: 0, source: 0, article: firstArticle
  };
}

export const initial: Thread[] = [
  example('keys', '검색 결과 키보드 탐색 개선', '14:32', 'code',
    '검색 결과를 방향키로 이동하고 Enter로 열 수 있게 해줘. 목록을 새로 불러와도 정렬 순서와 선택한 문서를 유지해 줘.'),
  example('guide', '검색 사용법 Wiki 작성', '13:05', 'wiki',
    '검색 관련 문서와 회의록을 찾아서 처음 쓰는 사람을 위한 Wiki를 작성해 줘. 문단마다 출처도 달아 줘.'),
  example('approval', '검색 회귀 검사 실행', '11:48', 'code',
    '키보드 탐색 변경분을 빌드하고 회귀 검사까지 돌려 줘.', 'approval'),
  example('index', '인덱싱 지연 원인 분석', '어제', 'note',
    '인덱싱이 느려지는 구간을 알려 줘.', 'done', '첨부 문서를 다시 읽는 구간에서 대기 시간이 길었습니다. 수정 시각이 같은 파일은 재처리를 건너뛰는 방식부터 확인해 보세요.'),
  example('boundary', '검색 선택 복원 테스트', '어제', 'code',
    '결과를 새로 불러온 뒤 선택 항목이 유지되는지 확인해 줘.', 'failed'),
  example('offline', '오프라인 설치 가이드', '12. 10', 'note',
    '인터넷이 없는 환경에서 설치할 때 필요한 항목을 정리해 줘.', 'done', '실행 파일과 모델을 같은 버전으로 준비하고, 설치 전에 파일 목록과 체크섬을 확인하세요. 설치 후에는 샘플 문서를 열어 로컬 검색이 되는지 확인합니다.', 'airgap_mcp'),
  example('sync', '문서 동기화 정책 검토', '12. 09', 'note',
    '로컬에만 있는 문서는 어떻게 처리해야 할까?', 'done', '새 문서는 로컬 초안으로 남겨 두세요. 같은 제목의 문서가 발견되면 원문을 나란히 대조한 뒤 반영할 버전을 선택하는 편이 안전합니다.', 'airgap_mcp')
];

export const tasks = {
  code: ['키보드 이벤트 처리 확인', '키보드 탐색과 선택 복원 구현', '빌드 및 검색 회귀 검사'],
  wiki: ['검색 관련 문서와 회의록 찾기', '검색 방법과 키보드 동작 대조', '문단별 출처가 있는 Wiki 초안 작성'],
  note: ['요청 범위 확인', '관련 내용 검토', '결과 정리'],
  empty: []
};

export function clock() {
  return new Date().toLocaleTimeString('ko-KR', { hour12: false, hour: '2-digit', minute: '2-digit' });
}
