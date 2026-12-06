'use strict';

const directions = {
  session: { title: '세션 작업대', start: 'chat' },
  reader: { title: '문서 열람실', start: 'wiki' },
  focus: { title: '집중형 아카이브', start: 'chat' }
};

const searchLimits = { '좁게': 8, '표준': 20, '넓게': 30 };

const documents = {
  notes: {
    title: '검색 설계 노트', section: '부분 결과', date: '2026.12.05',
    intro: '기다리는 시간을 줄이면서 검색의 범위를 어떻게 전달할지 정리한 설계 기록입니다.',
    quote: '시간 예산 안에 찾은 문서는 먼저 보여준다.',
    body: '검색이 오래 걸릴 때는 확보한 자료부터 읽을 수 있게 합니다. 어느 범위까지 확인했는지 답변 가까이에 표시하면, 사용자는 더 기다릴지 지금 읽을지 결정할 수 있습니다.',
    next: '읽는 위치', detail: '인용을 열었다가 돌아오면 같은 문장에서 읽기를 계속합니다. 문서 제목과 해당 구절을 함께 보여주면 근거를 다시 찾는 시간을 줄일 수 있습니다.',
    question: '검색이 늦어지면 어떤 결과를 보여줄까?', short: '찾은 문서부터 보여줍니다.'
  },
  checks: {
    title: '검증 체크리스트', section: '재확인', date: '2026.12.04',
    intro: '부분 결과를 받은 사람이 어디까지 조사했는지 판단할 수 있는지 확인합니다.',
    quote: '확인하지 못한 범위와 다시 검색할 경로를 함께 표시한다.',
    body: '한 단계가 늦어진 경우와 일치하는 문서가 없는 경우를 구분합니다. 확인을 마친 자료만 근거 목록에 올리고, 남은 범위는 따로 설명합니다.',
    next: '확인 항목', detail: '답변의 인용을 눌러 해당 구절을 찾을 수 있는지, 문서를 닫은 뒤 원래 대화로 돌아오는지 확인합니다.',
    question: '누락된 범위는 어떻게 확인할까?', short: '답변 옆에 확인 범위와 재검색 경로를 표시합니다.'
  },
  citations: {
    title: '출처 표시 기준', section: '문장과 인용', date: '2026.12.03',
    intro: '답변을 읽는 사람이 주장과 출처를 한눈에 연결할 수 있도록 하는 표기 원칙입니다.',
    quote: '인용은 해당 문장 바로 뒤에 두고, 원문의 구절로 연결한다.',
    body: '제목만 읽어도 어떤 자료인지 구분할 수 있게 표시합니다. 같은 문서를 여러 번 인용해도 같은 답변 안에서는 번호를 유지합니다.',
    next: '원문 확인', detail: '미리보기에서는 인용한 문장을 강조합니다. 앞뒤 설명까지 필요할 때 전체 Wiki를 열 수 있습니다.',
    question: '출처는 답변의 어디에 둘까?', short: '근거가 필요한 문장 바로 뒤에 둡니다.'
  }
};

const examples = [
  { id: 'budget', title: '검색 시간 예산', doc: 'notes', paragraphs: [
    ['예산 안에 확보한 문서를 먼저 보여주고, 일부 자료만 확인했다는 점을 함께 적습니다.', 'notes'],
    ['빠진 범위가 있으면 어디까지 확인했는지, 무엇을 다시 검색할 수 있는지 알려줍니다.', 'checks']
  ] },
  { id: 'range', title: '누락 범위 점검', doc: 'checks', paragraphs: [
    ['완료한 범위와 확인이 남은 범위를 나누어 적습니다. 근거 목록에는 실제로 읽은 문서만 표시합니다.', 'checks']
  ] },
  { id: 'citations', title: '출처 표시 기준', doc: 'citations', paragraphs: [
    ['문장을 읽은 자리에서 근거를 열 수 있도록 바로 뒤에 번호를 붙입니다.', 'citations']
  ] }
];

const areas = {
  chat: { title: '대화', label: 'Chat', icon: 'message-circle' },
  agent: { title: 'Agentic', label: 'Agentic', icon: 'bot' },
  wiki: { title: '지식 보관함', label: 'Knowledge', icon: 'library' },
  admin: { title: '설정', label: 'Admin', icon: 'settings' }
};

const gallery = document.getElementById('gallery');
const demo = document.getElementById('demo');
const app = document.getElementById('app');
const panel = document.getElementById('panel');
const notice = document.getElementById('notice');
const states = new Map();
let direction = '';
let state;
let panelKind = '';
let noticeTimeout;
let panelOrigin = null;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function icon(name) {
  return '<i aria-hidden="true" class="icon icon-' + name + '"></i>';
}

function button(action, label, glyph = '', value = '', style = 'quiet') {
  return '<button type="button" class="' + style + '" data-action="' + action + '" data-value="' + escapeHtml(value) + '">' +
    (glyph ? icon(glyph) : '') + '<span>' + escapeHtml(label) + '</span></button>';
}

function brand() {
  return '<div class="brand"><span class="brand-icon">' + icon('library') + '</span><div><strong>개인 기록</strong><small lang="en">Private Archive</small></div></div>';
}

function makeState(key) {
  const sessions = examples.map(example => ({
    id: example.id, title: example.title, doc: example.doc, draft: '',
    messages: [{ question: documents[example.doc].question, heading: documents[example.doc].short, paragraphs: example.paragraphs }]
  }));
  return {
    view: directions[key].start, sessions, active: 'budget', nextSession: 1,
    doc: 'notes', source: 'notes', sourcesOpen: true, useKnowledge: true,
    range: '표준', notes: {}, noteDrafts: {}, investigations: {}, agentDoc: 'notes', origin: null,
    offsets: { chat: {}, wiki: {} }
  };
}

function session() {
  return state.sessions.find(item => item.id === state.active);
}

function notify(message) {
  clearTimeout(noticeTimeout);
  notice.textContent = message;
  noticeTimeout = setTimeout(() => { notice.textContent = ''; }, 2600);
}

function activateRoute() {
  const key = location.hash.slice(1);
  const isDemo = Object.hasOwn(directions, key);
  if (direction && state) rememberScroll();
  if (panel.open) panel.close();
  notice.textContent = '';
  gallery.hidden = isDemo;
  demo.hidden = !isDemo;
  document.body.classList.toggle('in-demo', isDemo);
  if (!isDemo) {
    document.title = '개인 기록 · 디자인 비교';
    if (direction) gallery.querySelector('[href="#' + direction + '"]').focus();
    direction = '';
    return;
  }
  direction = key;
  if (!states.has(key)) states.set(key, makeState(key));
  state = states.get(key);
  demo.dataset.theme = key;
  document.title = directions[key].title + ' · 개인 기록';
  for (const link of document.querySelectorAll('.variant-links a')) {
    if (link.hash === location.hash) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  render();
}

function areaNav(mode) {
  const keys = mode === 'reader' ? ['wiki', 'chat', 'agent', 'admin'] : Object.keys(areas);
  return '<nav class="area-nav ' + mode + '-nav" aria-label="제품 영역">' + keys.map(key => {
    const item = areas[key];
    let label = mode === 'focus' ? item.label : item.title;
    if (mode === 'reader' && key === 'wiki') label = '서재';
    return '<button type="button" data-action="view" data-value="' + key + '"' +
      (state.view === key ? ' aria-current="page"' : '') + '>' + icon(item.icon) + '<span>' + label + '</span></button>';
  }).join('') + '</nav>';
}

function sessionRows() {
  return state.sessions.map(item =>
    button('session', item.title, 'message-circle', item.id,
      'list-row' + (state.active === item.id && state.view === 'chat' ? ' selected' : ''))
  ).join('');
}

function documentRows() {
  return Object.entries(documents).map(([id, doc]) =>
    button('document', doc.title, 'file-text', id,
      'list-row' + (state.doc === id && state.view === 'wiki' ? ' selected' : ''))
  ).join('');
}

function sessionSidebar() {
  return '<aside class="session-side">' + brand() +
    button('search', '세션·문서 찾기', 'search', '', 'search-button') +
    '<div class="side-section"><div class="side-heading"><span>' + icon('folder-open') + '검색 품질</span>' +
    button('new-chat', '새 대화', 'plus', '', 'icon-only') + '</div><div class="side-list">' + sessionRows() + '</div></div>' +
    '<div class="side-bottom">' + areaNav('session') + '</div></aside>';
}

function shelf() {
  const isChat = state.view === 'chat';
  const isAdmin = state.view === 'admin';
  const heading = isChat ? '대화 목록' : '자료 목록';
  if (isAdmin) return '';
  return '<aside class="shelf"><h2>' + heading + '</h2>' + (isChat ? sessionRows() : documentRows()) + '</aside>';
}

function topLine() {
  const view = state.view;
  let actions = '';
  if (view === 'chat') {
    if (direction === 'session') {
      actions += button('agent-from-chat', 'Agentic 조사', 'zap') +
        button('toggle-sources', '근거 문서', 'columns-2');
    } else {
      actions += button('history', '대화 목록', 'list') + button('new-chat', '새 대화', 'plus');
    }
  }
  if (view === 'wiki') actions = button('documents', '문서 목록', 'list') +
    (direction === 'reader' ? button('annotations', '이 문서에 질문', 'message-circle', '', 'quiet compact-annotation') : '');
  if (view === 'agent') actions = button('agent-doc', '대상 문서 열기', 'file-text');
  return '<header class="topline"><div class="breadcrumbs">' +
    (direction === 'session' ? button('menu', '메뉴', 'list', '', 'only-narrow quiet') : '') +
    icon(view === 'admin' ? 'settings' : 'folder-open') + '<span>' + (view === 'admin' ? '개인 기록' : '검색 품질') +
    '</span>' + icon('chevron-right') + '<strong>' + areas[view].title + '</strong></div><div class="top-actions">' + actions + '</div></header>';
}

function citation(id, index) {
  return '<button class="citation" type="button" data-action="cite" data-value="' + id +
    '" aria-label="인용 ' + index + ' · ' + documents[id].title + '">[' + index + ']</button>';
}

function documentIds(messages) {
  return [...new Set(messages.flatMap(message => message.paragraphs.map(paragraph => paragraph[1])).filter(Boolean))];
}

function textTurn(message) {
  const ids = documentIds([message]);
  return '<section class="turn"><div class="person">' + icon('circle-user-round') + '나</div>' +
    '<p class="question">' + escapeHtml(message.question) + '</p>' +
    '<div class="person assistant">' + icon('bot') + '개인 기록</div><h2>' + escapeHtml(message.heading) + '</h2>' +
    message.paragraphs.map(([text, id]) => '<p class="answer-line">' + escapeHtml(text) +
      (id ? ' ' + citation(id, ids.indexOf(id) + 1) : '') + '</p>').join('') + '</section>';
}

function knowledgeSwitch(action, label) {
  return '<button type="button" class="switch-control" role="switch" aria-checked="' + state.useKnowledge +
    '" data-action="' + action + '"><span class="switch-track" aria-hidden="true"></span>' + label + '</button>';
}

function composer() {
  return '<div class="composer-wrap"><form class="composer" data-form="chat"><textarea rows="2" name="question" aria-label="질문" placeholder="이어서 질문하기">' +
    escapeHtml(session().draft) + '</textarea><div class="composer-tools"><div class="composer-scope">' + knowledgeSwitch('knowledge', '내 지식 사용') +
    (state.useKnowledge ? '<small>최대 ' + searchLimits[state.range] + '개 문서</small>' : '') + '</div>' +
    '<button class="send" type="submit" aria-label="질문 보내기">' + icon('arrow-up') + '</button></div></form></div>';
}

function chatStage() {
  const thread = session();
  const ids = documentIds(thread.messages);
  let body = '<header class="content-heading"><h1>' + escapeHtml(thread.title) + '</h1></header>';
  if (thread.messages.length) {
    body += thread.messages.map(textTurn).join('');
    if (ids.length) body += '<div class="after-answer">' +
      button('all-sources', '근거 문서 ' + ids.length + '개', 'file-text', '', 'source-link') +
      (direction === 'session' ? '' : button('agent-from-chat', 'Agentic 조사', 'zap')) + '</div>';
  } else {
    body += '<p class="empty-text">자료를 바탕으로 첫 질문을 작성하세요.</p>' +
      button('example', documents[thread.doc].question, 'message-circle', '', 'suggestion');
  }
  return '<section class="stage chat-stage">' + topLine() + '<main class="reading-scroll"><div class="reading chat-reading">' +
    body + '</div></main>' + composer() + '</section>';
}

function sources(inSidebar, requested = state.source) {
  const ids = documentIds(session().messages);
  const selected = ids.includes(requested) ? requested : ids[0];
  const rows = ids.map(id => {
    const doc = documents[id];
    return '<div class="source-item' + (id === selected ? ' current' : '') + '">' +
      '<button type="button" class="source-toggle" data-action="select-source" data-value="' + id + '" aria-expanded="' +
      (id === selected) + '">' + icon('file-text') + '<strong>' + doc.title + '</strong>' + icon(id === selected ? 'chevron-down' : 'chevron-right') + '</button>' +
      (id === selected ? '<div class="source-excerpt"><span>' + doc.section + '</span><blockquote>' + doc.quote +
        '</blockquote>' + button('open-source', 'Wiki 원문 열기', 'file-text', id, 'text-link') + '</div>' : '') + '</div>';
  }).join('');
  if (!inSidebar) return rows || '<p class="muted">이 대화는 아직 문서를 인용하지 않았습니다.</p>';
  return '<aside class="source-pane" aria-label="근거 문서"><div class="pane-heading"><h2>근거 문서</h2>' +
    button('toggle-sources', '근거 문서 접기', 'columns-2', '', 'icon-only') + '</div>' +
    (rows || '<p class="muted">문서를 인용한 답변이 여기에 표시됩니다.</p>') + '</aside>';
}

function noteContent() {
  const id = state.doc;
  const doc = documents[id];
  const entries = [{ question: doc.question, answer: doc.short }, ...(state.notes[id] || [])];
  return '<div class="note-scroll">' + entries.map(entry => '<div class="margin-turn"><div class="person">' +
    icon('circle-user-round') + '나</div><p class="margin-question">' + escapeHtml(entry.question) + '</p>' +
    '<div class="person assistant">' + icon('bot') + '개인 기록</div><p>' + escapeHtml(entry.answer) +
    ' ' + button('passage', '원문 구절 보기', '', '', 'inline-reference') + '</p></div>').join('') +
    button('agent-from-doc', 'Agentic으로 조사', 'zap', '', 'text-link') + '</div>' +
    '<form class="note-compose" data-form="note"><textarea rows="2" name="question" aria-label="문서에 질문" placeholder="이 문서에 대해 질문하기">' +
    escapeHtml(state.noteDrafts[id] || '') + '</textarea><button type="submit" class="send" aria-label="문서 질문 보내기">' + icon('arrow-up') + '</button></form>';
}

function wikiStage() {
  const doc = documents[state.doc];
  const back = state.origin ? button('return-origin', state.origin.view === 'agent' ? '조사로 돌아가기' : '대화로 돌아가기', '', '', 'return-link') : '';
  return '<section class="stage wiki-stage">' + topLine() + '<main class="reading-scroll"><article class="reading wiki-reading">' + back +
    '<div class="document-path">' + icon('library') + '검색 품질 <span>/</span> Wiki</div><h1>' + doc.title +
    '</h1><p class="document-meta">최종 수정 ' + doc.date + '</p><p class="document-intro">' + doc.intro + '</p>' +
    '<h2>' + doc.section + '</h2><p class="quote-line" tabindex="-1"><mark>' + doc.quote + '</mark></p><p>' + doc.body +
    '</p><h2>' + doc.next + '</h2><p>' + doc.detail + '</p><div class="document-actions">' +
    (direction === 'reader' ? '' : button('chat-from-doc', '이 문서에 질문', 'message-circle')) +
    button('agent-from-doc', 'Agentic 조사', 'zap') + '</div></article></main></section>';
}

function agentStage() {
  const doc = documents[state.agentDoc];
  const done = Boolean(state.investigations[state.agentDoc]);
  const steps = [
    ['요청 범위 확인', '조사 대상으로 선택된 Wiki는 ‘' + doc.title + '’입니다.'],
    ['인용 구절 읽기', doc.quote],
    ['원문과 답변 대조', '선택한 구절이 답변의 주장을 뒷받침하는지 확인했습니다.']
  ];
  return '<section class="stage">' + topLine() + '<main class="reading-scroll"><article class="reading agent-reading">' +
    '<div class="document-path">' + icon('bot') + 'Agentic</div><h1>검색 근거 대조</h1><p class="intro-text">‘' + doc.title +
    '’의 인용 구절을 읽고 답변과 대조합니다.</p><div class="run-header"><h2>조사 단계</h2><span>' +
    (done ? '3 / 3 완료' : '실행 전') + '</span></div><div class="steps">' +
    steps.map(([title, detail], index) => '<details class="run-step"><summary><span class="step-mark">' + (done ? '✓' : index + 1) +
      '</span><strong>' + title + '</strong>' + icon('chevron-down') + '</summary><p>' + (done ? detail : '예정 · ' + title) + '</p></details>').join('') +
    '</div>' + (done ? '<div class="run-result"><h3>확인한 근거</h3><blockquote>' + doc.quote + '</blockquote>' +
      button('agent-doc', '대상 Wiki 원문 열기', 'file-text', '', 'text-link') + '</div>' :
      button('run', '예시 조사 실행', 'zap', '', 'primary')) + '</article></main></section>';
}

function adminStage() {
  return '<section class="stage">' + topLine() + '<main class="reading-scroll"><article class="reading settings-reading">' +
    '<div class="document-path">' + icon('settings') + 'Admin</div><h1>대화와 검색 설정</h1>' +
    '<p class="intro-text">이 시안에서 보낼 질문에 적용됩니다.</p><h2>지식 검색</h2>' +
    '<div class="setting-row"><div><strong>내 지식 사용</strong><p>새 질문의 답변에 Wiki 근거를 연결합니다.</p></div>' +
    knowledgeSwitch('knowledge', '내 지식 사용') + '</div><div class="setting-row"><label for="search-range"><strong>검색 범위</strong>' +
    '<span>질문을 보낼 때 사용할 문서 검색 범위입니다.</span></label>' +
    '<select id="search-range"' + (state.useKnowledge ? '' : ' disabled') + '>' +
    Object.entries(searchLimits).map(([option, limit]) => '<option value="' + option + '"' +
      (state.range === option ? ' selected' : '') + '>' + option + ' · 최대 ' + limit + '개</option>').join('') +
    '</select></div><h2>AI 연결</h2><div class="setting-row"><strong>응답 모드</strong><span>예시 데이터</span></div>' +
    '</article></main></section>';
}

function rememberScroll() {
  const scroller = app.querySelector('.reading-scroll');
  if (!scroller || !state.offsets[state.view]) return;
  const id = state.view === 'chat' ? state.active : state.doc;
  state.offsets[state.view][id] = scroller.scrollTop;
}

function render() {
  const stage = { chat: chatStage, wiki: wikiStage, agent: agentStage, admin: adminStage }[state.view]();
  if (direction === 'session') {
    const showSources = state.view === 'chat' && state.sourcesOpen;
    app.innerHTML = '<div class="session-layout ' + (showSources ? 'with-sources' : '') + '">' + sessionSidebar() + stage +
      (showSources ? sources(true) : '') + '</div>';
  } else if (direction === 'reader') {
    const hasNotes = state.view === 'wiki';
    app.innerHTML = '<div class="reader-layout"><header class="masthead">' + brand() + areaNav('reader') +
      button('search', '자료 찾기', 'search', '', 'search-button') + '</header><div class="reader-body ' +
      (hasNotes ? 'with-notes' : '') + (state.view === 'admin' ? ' no-shelf' : '') + '">' + shelf() + stage +
      (hasNotes ? '<aside class="margin-notes" aria-label="이 문서에 질문"><h2>이 문서에 질문</h2>' + noteContent() + '</aside>' : '') + '</div></div>';
  } else {
    app.innerHTML = '<div class="focus-layout"><aside class="focus-side">' + brand() + areaNav('focus') +
      button('search', '찾기', 'search', '', 'focus-find') + '</aside>' + stage + '</div>';
  }
  if (state.offsets[state.view]) {
    const id = state.view === 'chat' ? state.active : state.doc;
    app.querySelector('.reading-scroll').scrollTop = state.offsets[state.view][id] || 0;
  }
}

function changeView(view) {
  rememberScroll();
  state.view = view;
  render();
}

function selectSession(id) {
  if (!state.sessions.some(item => item.id === id)) return;
  rememberScroll();
  state.active = id;
  state.view = 'chat';
  state.source = session().doc;
  state.origin = null;
  render();
}

function openDocument(id, fromOrigin = false) {
  if (!Object.hasOwn(documents, id)) return;
  rememberScroll();
  state.origin = fromOrigin ? { view: state.view, active: state.active, source: state.source } : null;
  state.doc = id;
  state.view = 'wiki';
  render();
}

function investigate(doc) {
  rememberScroll();
  state.agentDoc = doc;
  state.view = 'agent';
  state.origin = null;
  render();
}

function revealPassage() {
  const quote = app.querySelector('.quote-line');
  if (!quote) return;
  quote.focus({ preventScroll: true });
  quote.scrollIntoView({ block: 'nearest' });
}

function searchResults(query) {
  const term = query.toLocaleLowerCase('ko').trim();
  const matched = [
    ...state.sessions.map(item => ({ label: item.title, action: 'session', id: item.id, glyph: 'message-circle', type: '대화' })),
    ...Object.entries(documents).map(([id, doc]) => ({ label: doc.title, action: 'document', id, glyph: 'file-text', type: 'Wiki' }))
  ].filter(row => (row.label + ' ' + row.type).toLocaleLowerCase('ko').includes(term));
  return matched.map(row => '<button class="search-result" type="button" data-action="' + row.action + '" data-value="' + row.id + '">' +
    icon(row.glyph) + '<span>' + escapeHtml(row.label) + '</span><small>' + row.type + '</small></button>').join('') ||
    '<p class="muted">일치하는 대화나 문서가 없습니다.</p>';
}

function openPanel(kind) {
  const titles = { sources: '근거 문서', history: '대화 목록', documents: '문서 목록', search: '세션·문서 찾기', menu: '주요 메뉴', annotations: '이 문서에 질문' };
  const content = {
    sources: () => sources(false), history: sessionRows, documents: documentRows,
    search: () => '<div class="search-field">' + icon('search') + '<input id="query" type="search" placeholder="대화 또는 문서 제목" aria-label="대화 또는 문서 제목"></div><div id="results">' + searchResults('') + '</div>',
    menu: () => areaNav('menu') + button('search', '세션·문서 찾기', 'search') + '<h3>대화 목록</h3>' + sessionRows() + button('new-chat', '새 대화', 'plus'),
    annotations: noteContent
  }[kind]();
  if (!panel.open) panelOrigin = document.activeElement?.closest('button, a') || null;
  panelKind = kind;
  panel.dataset.theme = direction;
  panel.dataset.kind = kind;
  panel.innerHTML = '<header class="panel-header"><h2 id="panel-title">' + titles[kind] + '</h2>' + button('close', '닫기') +
    '</header><div class="panel-body">' + content + '</div>';
  if (!panel.open) panel.showModal();
  if (kind === 'search') panel.querySelector('#query').focus();
}

function showSources(id) {
  if (id) state.source = id;
  if (direction === 'session' && matchMedia('(min-width: 1081px)').matches) {
    rememberScroll();
    state.sourcesOpen = true;
    render();
    app.querySelector('.source-item.current .source-toggle')?.focus({ preventScroll: true });
  } else {
    openPanel('sources');
  }
}

function toggleKnowledge() {
  rememberScroll();
  state.useKnowledge = !state.useKnowledge;
  render();
  app.querySelector('[data-action="knowledge"]')?.focus({ preventScroll: true });
}

function dispatch(action, value) {
  switch (action) {
    case 'view':
      state.origin = null;
      changeView(value);
      break;
    case 'session': selectSession(value); break;
    case 'document': openDocument(value); break;
    case 'open-source': openDocument(value, true); revealPassage(); break;
    case 'agent-doc': openDocument(state.agentDoc, true); break;
    case 'agent-from-chat': investigate(session().doc); break;
    case 'agent-from-doc': investigate(state.doc); break;
    case 'chat-from-doc': {
      const related = state.sessions.find(item => item.doc === state.doc);
      if (related) selectSession(related.id);
      app.querySelector('.composer textarea')?.focus();
      break;
    }
    case 'return-origin': {
      const origin = state.origin;
      state.origin = null;
      if (origin?.view === 'chat') {
        state.active = origin.active;
        state.source = origin.source;
      }
      changeView(origin?.view || 'chat');
      break;
    }
    case 'new-chat': {
      const id = 'local-' + state.nextSession++;
      state.sessions.unshift({ id, title: '새 대화', doc: 'notes', draft: '', messages: [] });
      selectSession(id);
      app.querySelector('.composer textarea').focus();
      break;
    }
    case 'example':
      session().draft = documents[session().doc].question;
      app.querySelector('.composer textarea').value = session().draft;
      app.querySelector('.composer textarea').focus();
      break;
    case 'history': case 'documents': case 'search': case 'menu': case 'annotations': openPanel(action); break;
    case 'all-sources': showSources(); break;
    case 'cite': showSources(value); break;
    case 'select-source':
      state.source = value;
      if (panel.open) openPanel('sources');
      else { rememberScroll(); render(); }
      (panel.open ? panel : app).querySelector('.source-item.current .source-toggle')?.focus({ preventScroll: true });
      break;
    case 'toggle-sources':
      if (matchMedia('(min-width: 1081px)').matches) {
        rememberScroll(); state.sourcesOpen = !state.sourcesOpen; render();
        app.querySelector('.top-actions [data-action="toggle-sources"]')?.focus();
      } else openPanel('sources');
      break;
    case 'passage': revealPassage(); break;
    case 'run':
      state.investigations[state.agentDoc] = true;
      render(); notify('예시 조사 3단계를 완료했습니다.');
      app.querySelector('.run-result .text-link')?.focus();
      break;
    case 'knowledge': toggleKnowledge(); break;
  }
}

function submitQuestion(form) {
  const input = form.elements.question;
  const question = input.value.trim();
  if (!question) { input.focus(); return; }
  if (form.dataset.form === 'note') {
    const id = state.doc;
    (state.notes[id] ||= []).push({ question, answer: '이 문서의 구절입니다. “' + documents[id].quote + '”' });
    state.noteDrafts[id] = '';
    rememberScroll();
    render();
    if (panel.open) openPanel('annotations');
    const container = panel.open ? panel : app;
    const scroller = container.querySelector('.note-scroll');
    scroller.scrollTop = scroller.scrollHeight;
    container.querySelector('.note-compose textarea')?.focus();
  } else {
    const thread = session();
    const matching = examples.find(example => documents[example.doc].question === question);
    const id = matching?.doc || thread.doc;
    const doc = documents[id];
    let message = { question, heading: '질문을 받았습니다.', paragraphs: [['내 지식 사용을 끈 상태에서 보낸 질문입니다. 이 예시 응답에는 문서 인용이 없습니다.']] };
    if (state.useKnowledge) {
      message = matching ? { question, heading: doc.short, paragraphs: matching.paragraphs } :
        { question, heading: '선택한 문서의 구절입니다.', paragraphs: [['“' + doc.quote + '”', id]] };
    }
    if (!thread.messages.length) {
      thread.title = matching?.title || question;
      thread.doc = id;
    }
    thread.messages.push(message);
    thread.draft = '';
    state.source = id;
    render();
    const scroller = app.querySelector('.reading-scroll');
    scroller.scrollTop = scroller.scrollHeight;
    app.querySelector('.composer textarea').focus({ preventScroll: true });
  }
}

document.addEventListener('click', event => {
  if (event.target === panel) {
    const rect = panel.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) panel.close();
    return;
  }
  const control = event.target.closest('[data-action]');
  if (!control || !direction) return;
  const action = control.dataset.action;
  if (action === 'close') { panel.close(); return; }
  if (panel.open && action !== 'select-source' && action !== 'search') panel.close();
  dispatch(action, control.dataset.value);
});

panel.addEventListener('close', () => {
  panelKind = '';
  if (panelOrigin?.isConnected && document.activeElement === document.body) panelOrigin.focus({ preventScroll: true });
  panelOrigin = null;
});

document.addEventListener('input', event => {
  if (!direction) return;
  const input = event.target;
  if (input.id === 'query') panel.querySelector('#results').innerHTML = searchResults(input.value);
  else if (input.form?.dataset.form === 'chat') session().draft = input.value;
  else if (input.form?.dataset.form === 'note') state.noteDrafts[state.doc] = input.value;
});

document.addEventListener('change', event => {
  if (event.target.id === 'search-range') {
    state.range = event.target.value;
    notify('예시 검색 범위를 ' + state.range + '로 설정했습니다.');
  }
});

document.addEventListener('submit', event => {
  if (!event.target.matches('form[data-form]')) return;
  event.preventDefault();
  submitQuestion(event.target);
});

document.addEventListener('keydown', event => {
  if (!direction || event.isComposing || event.keyCode === 229) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault(); openPanel('search'); return;
  }
  if (event.key !== 'Enter' || event.shiftKey) return;
  if (event.target.matches('textarea[name="question"]')) {
    event.preventDefault(); event.target.form.requestSubmit();
  } else if (panelKind === 'search' && event.target.id === 'query') {
    panel.querySelector('.search-result')?.click();
  }
});

window.addEventListener('hashchange', activateRoute);
activateRoute();
