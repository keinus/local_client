(function () {
  'use strict';

  const validViews = new Set(['chat', 'knowledge', 'agentic']);
  const initialView = validViews.has(location.hash.slice(1)) ? location.hash.slice(1) : 'chat';

  const state = {
    view: initialView,
    navOpen: false,
    contextOpen: false,
    chatThread: 'auth-flow',
    chatRagMode: 'balanced',
    chatSettingsOpen: false,
    chatMessages: [],
    knowledgeTab: 'wiki',
    knowledgeDoc: 'project-overview',
    agenticApproval: 'pending',
    agenticStatus: 'running',
    agenticRun: 'ui-redesign',
    agenticLatestVisible: true
  };

  const chatThreads = [
    { id: 'auth-flow', title: '유저 인증 흐름 설계 참고', preview: '프로젝트의 유저 인증 흐름을 요약해줘', time: '오후 2:30' },
    { id: 'api-errors', title: 'API 에러 코드 규칙', preview: '에러 코드 네이밍과 응답 포맷', time: '오후 1:15' },
    { id: 'release', title: '배포 체크리스트 정리', preview: '배포 전 점검 항목을 정리해줘', time: '오전 10:40' },
    { id: 'billing', title: '결제 모듈 변경 이력', preview: '최근 결제 모듈 변경 이력 요약', time: '어제' },
    { id: 'schema', title: '데이터 스키마 리뷰', preview: '주요 테이블과 컬럼 설명', time: '어제' }
  ];

  const wikiDocs = [
    { id: 'project-overview', group: '01. 프로젝트', title: '프로젝트 개요', updated: '오늘 09:42' },
    { id: 'requirements', group: '01. 프로젝트', title: '요구사항 정의', updated: '어제 18:20' },
    { id: 'architecture', group: '01. 프로젝트', title: '설계 문서', updated: '5월 12일' },
    { id: 'roadmap', group: '02. 제품', title: '제품 로드맵', updated: '5월 11일' },
    { id: 'release-notes', group: '02. 제품', title: '릴리스 노트', updated: '5월 8일' },
    { id: 'operations', group: '03. 운영', title: '운영 가이드', updated: '5월 7일' },
    { id: 'incident', group: '03. 운영', title: '장애 대응 매뉴얼', updated: '5월 6일' }
  ];

  const rawDocs = [
    { id: 'auth-raw', group: 'API 문서', title: '인증 API 명세.md', updated: '오늘 09:40' },
    { id: 'schema-raw', group: '설계 원본', title: 'database-schema.sql', updated: '어제 17:30' },
    { id: 'meeting-raw', group: '회의 기록', title: '제품 회의 2026-07-08.md', updated: '7월 8일' }
  ];

  const runs = [
    { id: 'ui-redesign', title: 'UI 재설계 작업', meta: '지금 · 진행 중' },
    { id: 'settings', title: '설정 저장 기능 추가', meta: '어제 18:42 · 완료' },
    { id: 'task-filter', title: '작업 목록 필터 개선', meta: '어제 14:21 · 완료' },
    { id: 'initial-layout', title: '초기 화면 레이아웃', meta: '5월 8일 · 완료' }
  ];

  const sourceDetails = {
    architecture: {
      title: '인증 아키텍처 개요',
      path: 'wiki://auth/architecture',
      copy: '사용자 인증은 로그인 API, 단기 액세스 토큰, 장기 리프레시 토큰으로 구성됩니다. 액세스 토큰은 요청 헤더로 전달하고, 만료 시 리프레시 토큰으로 갱신합니다.'
    },
    login: {
      title: '로그인 API 명세',
      path: 'wiki://auth/login-api',
      copy: 'POST /auth/login은 이메일과 비밀번호를 검증한 뒤 access_token, refresh_token, expires_in을 반환합니다. 인증 실패는 공통 에러 포맷을 사용합니다.'
    },
    token: {
      title: '토큰 관리 가이드',
      path: 'wiki://auth/token-guide',
      copy: '클라이언트는 액세스 토큰을 메모리 또는 보안 저장소에 보관합니다. 로그아웃 시 로컬 토큰을 제거하고 서버의 리프레시 토큰을 폐기합니다.'
    }
  };

  const root = document.getElementById('viewRoot');
  const primaryNav = document.getElementById('primaryNav');
  const navScrim = document.getElementById('navScrim');
  const mobileMenuButton = document.getElementById('mobileMenuButton');
  const mobileContextButton = document.getElementById('mobileContextButton');
  const detailDialog = document.getElementById('detailDialog');
  const dialogTitle = document.getElementById('dialogTitle');
  const dialogBody = document.getElementById('dialogBody');
  const liveRegion = document.getElementById('liveRegion');
  const mobileMedia = window.matchMedia('(max-width: 760px)');

  function escapeHtml(value) {
    return String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function announce(message) {
    liveRegion.textContent = '';
    window.setTimeout(() => {
      liveRegion.textContent = message;
    }, 20);
  }

  function updateNavigation() {
    document.querySelectorAll('[data-view]').forEach((button) => {
      const active = button.dataset.view === state.view;
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    const contextLabels = { chat: '대화 목록', knowledge: '지식 목록', agentic: '작업 맥락' };
    mobileContextButton.textContent = contextLabels[state.view];
  }

  function syncMobileNavigation() {
    const mobile = mobileMedia.matches;
    primaryNav.classList.toggle('is-open', mobile && state.navOpen);
    mobileMenuButton.setAttribute('aria-expanded', String(mobile && state.navOpen));
    navScrim.hidden = !(mobile && state.navOpen);
    primaryNav.toggleAttribute('inert', mobile && !state.navOpen);
    primaryNav.setAttribute('aria-hidden', String(mobile && !state.navOpen));
  }

  function syncMobileContext() {
    const rail = root.querySelector('.context-rail');
    if (!rail) return;
    const open = mobileMedia.matches && state.contextOpen;
    rail.classList.toggle('is-mobile-open', open);
    mobileContextButton.setAttribute('aria-expanded', String(open));
  }

  function closeMobileNavigation({ restoreFocus = false } = {}) {
    state.navOpen = false;
    syncMobileNavigation();
    if (restoreFocus && mobileMedia.matches) mobileMenuButton.focus();
  }

  function render({ focusHeading = false } = {}) {
    if (state.view === 'knowledge') root.innerHTML = renderKnowledge();
    else if (state.view === 'agentic') root.innerHTML = renderAgentic();
    else root.innerHTML = renderChat();
    updateNavigation();
    syncMobileNavigation();
    syncMobileContext();
    if (focusHeading) {
      const heading = root.querySelector('[data-view-heading]');
      if (heading) heading.focus();
    }
  }

  function renderThreadList() {
    return chatThreads
      .map(
        (thread) => `
          <li>
            <button type="button" data-action="select-thread" data-thread-id="${thread.id}" aria-current="${state.chatThread === thread.id}">
              <span class="list-meta"><strong>${thread.title}</strong><small>${thread.time}</small></span>
              <small>${thread.preview}</small>
            </button>
          </li>`
      )
      .join('');
  }

  function renderAddedChatMessages() {
    return state.chatMessages
      .map(
        (message) => `
          <article class="message-row">
            <div class="message-avatar ${message.role === 'user' ? 'user' : ''}" aria-hidden="true">${message.role === 'user' ? '나' : 'PA'}</div>
            <div class="message-content">
              <div class="message-head"><strong>${message.role === 'user' ? '사용자' : '사유 기록'}</strong><time>방금</time></div>
              <p>${escapeHtml(message.text)}</p>
            </div>
          </article>`
      )
      .join('');
  }

  function renderChat() {
    return `
      <section class="view-screen chat-screen" aria-labelledby="chatHeading">
        <aside class="context-rail" aria-label="대화 목록">
          <div class="rail-header">
            <div class="rail-title-row">
              <h2 id="chatHeading" data-view-heading tabindex="-1">대화</h2>
              <button type="button" class="text-button" data-action="new-chat">새 대화</button>
            </div>
            <label>
              <span class="sr-only">대화 검색</span>
              <input type="search" placeholder="대화 검색" data-action="filter-chat" />
            </label>
          </div>
          <ul class="rail-list" data-chat-list>${renderThreadList()}</ul>
        </aside>

        <div class="main-canvas chat-canvas">
          <div class="context-bar" aria-label="현재 대화 설정">
            <div class="context-control">
              <label for="modelSelect">모델</label>
              <select id="modelSelect">
                <option>local-mvp-model</option>
                <option>qwen3.5-coder</option>
              </select>
            </div>
            <div class="context-control">
              <span class="context-label" id="ragModeLabel">Wiki RAG</span>
              <div class="segmented" role="group" aria-labelledby="ragModeLabel">
                ${['balanced', 'deep', 'fast']
                  .map((mode) => {
                    const labels = { balanced: 'Balanced', deep: 'Deep Wiki', fast: 'Fast' };
                    return `<button type="button" class="segment-button" data-action="chat-rag" data-mode="${mode}" aria-pressed="${state.chatRagMode === mode}">${labels[mode]}</button>`;
                  })
                  .join('')}
              </div>
            </div>
            <button type="button" class="secondary-button" data-action="toggle-chat-settings" aria-expanded="${state.chatSettingsOpen}">세부 설정</button>
            ${
              state.chatSettingsOpen
                ? `<div class="settings-panel">
                    <label>Wiki Top-K <span><input id="topKRange" type="range" min="1" max="50" value="20" /> <output id="topKValue">20</output></span></label>
                    <label>검색 범위 <select><option>승인된 Wiki</option><option>Wiki + Raw source</option></select></label>
                    <label>응답 방식 <select><option>스트리밍</option><option>완료 후 표시</option></select></label>
                  </div>`
                : ''
            }
          </div>

          <div class="conversation-scroll" id="chatScroll">
            <div class="conversation-stream" role="log" aria-label="대화 메시지">
              <article class="message-row">
                <div class="message-avatar user" aria-hidden="true">나</div>
                <div class="message-content">
                  <div class="message-head"><strong>사용자</strong><time>오후 2:30</time></div>
                  <p>우리 프로젝트의 유저 인증 흐름을 요약해줘. 관련 문서 링크도 알려줘.</p>
                </div>
              </article>

              <article class="message-row">
                <div class="message-avatar" aria-hidden="true">PA</div>
                <div class="message-content">
                  <div class="message-head"><strong>사유 기록</strong><time>오후 2:30</time></div>
                  <p>프로젝트의 유저 인증 흐름은 다음과 같습니다.</p>
                  <ol>
                    <li>로그인 화면에서 이메일과 비밀번호를 입력합니다.</li>
                    <li><code>POST /auth/login</code>이 자격 정보를 검증합니다.</li>
                    <li>서버가 액세스 토큰과 리프레시 토큰을 발급합니다.</li>
                    <li>클라이언트는 액세스 토큰을 인증 헤더에 사용합니다.</li>
                    <li>만료 시 리프레시 토큰으로 새 액세스 토큰을 요청합니다.</li>
                  </ol>
                  <p>아래 세 문서를 근거로 답변했습니다.</p>
                  <div class="citation-links" aria-label="인용 근거">
                    <button type="button" class="citation-button" data-action="open-source" data-source="architecture">[D1] 인증 아키텍처</button>
                    <button type="button" class="citation-button" data-action="open-source" data-source="login">[D2] 로그인 API</button>
                    <button type="button" class="citation-button" data-action="open-source" data-source="token">[D3] 토큰 관리</button>
                  </div>
                  <div class="source-strip">
                    <button type="button" class="source-card" data-action="open-source" data-source="architecture"><strong>1. 인증 아키텍처 개요</strong><small>wiki://auth/architecture</small></button>
                    <button type="button" class="source-card" data-action="open-source" data-source="login"><strong>2. 로그인 API 명세</strong><small>wiki://auth/login-api</small></button>
                    <button type="button" class="source-card" data-action="open-source" data-source="token"><strong>3. 토큰 관리 가이드</strong><small>wiki://auth/token-guide</small></button>
                  </div>
                </div>
              </article>
              ${renderAddedChatMessages()}
            </div>
          </div>

          <form class="composer" id="chatForm">
            <div class="composer-box">
              <label for="chatPrompt" class="sr-only">질문 입력</label>
              <textarea id="chatPrompt" name="prompt" placeholder="질문을 입력하세요" required></textarea>
              <div class="composer-actions">
                <div>
                  <button type="button" class="secondary-button" data-action="attach-demo">파일 첨부</button>
                  <button type="button" class="secondary-button" data-action="open-all-sources">출처 3개</button>
                </div>
                <div>
                  <select class="mode-select" aria-label="응답 모드"><option>자동</option><option>간결하게</option><option>자세하게</option></select>
                  <button type="submit">보내기</button>
                </div>
              </div>
            </div>
            <div class="composer-meta-line"><span>Enter 전송 · Shift+Enter 줄바꿈</span><span>Wiki RAG · Top K 20 · 연결됨</span></div>
          </form>
        </div>
      </section>`;
  }

  function documentsForTab() {
    return state.knowledgeTab === 'raw' ? rawDocs : wikiDocs;
  }

  function renderDocumentTree() {
    const docs = documentsForTab();
    let previousGroup = '';
    return docs
      .map((doc) => {
        const group = doc.group !== previousGroup ? `<li class="tree-group">${doc.group}</li>` : '';
        previousGroup = doc.group;
        return `${group}<li><button type="button" class="tree-item" data-action="select-document" data-document-id="${doc.id}" aria-current="${state.knowledgeDoc === doc.id ? 'page' : 'false'}"><strong>${doc.title}</strong><small>${doc.updated}</small></button></li>`;
      })
      .join('');
  }

  function selectedDocument() {
    const docs = [...wikiDocs, ...rawDocs];
    return docs.find((doc) => doc.id === state.knowledgeDoc) || docs[0];
  }

  function renderWikiArticle(doc) {
    const alternate = doc.id !== 'project-overview';
    return `
      <h1 class="document-title">${doc.title}</h1>
      <div class="document-meta"><span>생성일 2026. 04. 12</span><span>수정일 ${doc.updated}</span><span>작성자 나</span><span>출처 ${state.knowledgeTab === 'raw' ? 'Raw source' : 'Wiki'}</span></div>
      <div class="document-layout">
        <nav class="document-outline" aria-label="문서 목차">
          <a href="#purpose">1. 목적</a><a href="#scope">2. 범위</a><a href="#roles">3. 이해관계자</a><a href="#features">4. 주요 기능</a>
        </nav>
        <div class="document-body">
          <section id="purpose"><h2>1. 목적</h2><p>${alternate ? `${doc.title}에서 합의된 기준과 실행 항목을 한곳에서 확인할 수 있도록 정리합니다.` : '본 문서는 사유 기록(Personal Archive) 시스템의 프로젝트 개요를 정의합니다. 프로젝트의 목적, 범위, 주요 기능과 제약사항을 요약하여 이해관계자 간 공통의 이해를 돕는 것을 목표로 합니다.'}</p></section>
          <section id="scope"><h2>2. 범위</h2><p>사유 기록은 개인의 지식과 대화를 체계적으로 수집, 정리, 검색, 활용할 수 있도록 지원하는 로컬 우선 지식 관리 도구입니다. 데스크톱 애플리케이션과 로컬 백엔드 서비스를 포함합니다.</p></section>
          <section id="roles"><h2>3. 이해관계자</h2><table><thead><tr><th>역할</th><th>설명</th></tr></thead><tbody><tr><td>사용자</td><td>개인 지식 관리 및 검색을 수행하는 최종 사용자</td></tr><tr><td>시스템 관리자</td><td>설치, 환경 설정 및 운영을 담당</td></tr><tr><td>개발팀</td><td>기능 개발, 품질 관리, 배포 담당</td></tr></tbody></table></section>
          <section id="features"><h2>4. 주요 기능</h2><ul><li>대화 및 지식 수집(Chat)</li><li>AI 에이전트 기반 자동 작업(Agentic)</li><li>Wiki 기반 지식 관리(Knowledge)</li><li>로컬 우선 데이터 저장 및 검색</li></ul></section>
        </div>
      </div>`;
  }

  function renderRawArticle(doc) {
    return `
      <h1 class="document-title">${doc.title}</h1>
      <div class="document-meta"><span>원본 파일</span><span>수정일 ${doc.updated}</span><span>상태 인덱싱 완료</span></div>
      <div class="document-layout">
        <nav class="document-outline" aria-label="원본 목차"><a href="#raw-meta">메타데이터</a><a href="#raw-preview">미리보기</a><a href="#raw-links">연결 Wiki</a></nav>
        <div class="document-body">
          <section id="raw-meta"><h2>메타데이터</h2><table><tbody><tr><th>경로</th><td>sources/project/${doc.title}</td></tr><tr><th>형식</th><td>Markdown / UTF-8</td></tr><tr><th>청크</th><td>18개 · 벡터 동기화 완료</td></tr></tbody></table></section>
          <section id="raw-preview"><h2>원본 미리보기</h2><p>이 원본은 프로젝트의 인증과 데이터 모델을 설명합니다. Wiki 페이지가 참조하는 사실 단위와 최신 수정 이력을 함께 보존합니다.</p><pre># ${doc.title}\n\n- owner: platform-team\n- status: approved\n- updated: 2026-07-10</pre></section>
          <section id="raw-links"><h2>연결 Wiki</h2><ul><li>프로젝트 개요</li><li>요구사항 정의</li><li>설계 문서</li></ul></section>
        </div>
      </div>`;
  }

  function renderKnowledge() {
    const doc = selectedDocument();
    return `
      <section class="view-screen knowledge-screen" aria-labelledby="knowledgeHeading">
        <aside class="context-rail" aria-label="지식 라이브러리">
          <div class="rail-header">
            <div class="rail-title-row"><h2 id="knowledgeHeading" data-view-heading tabindex="-1">지식 라이브러리</h2><span class="status-tag success">동기화됨</span></div>
            <div class="knowledge-tabs" role="tablist" aria-label="지식 유형">
              <button type="button" class="segment-button" role="tab" data-action="knowledge-tab" data-tab="wiki" aria-selected="${state.knowledgeTab === 'wiki'}">Wiki</button>
              <button type="button" class="segment-button" role="tab" data-action="knowledge-tab" data-tab="raw" aria-selected="${state.knowledgeTab === 'raw'}">Raw</button>
            </div>
            <label><span class="sr-only">지식 검색</span><input type="search" placeholder="제목, 본문, 태그 검색" data-action="filter-documents" /></label>
            <div class="rail-actions">
              <button type="button" class="primary-wide" data-action="new-document">${state.knowledgeTab === 'wiki' ? '새 Wiki' : 'Raw 추가'}</button>
              <button type="button" class="secondary-button" data-action="import-demo">가져오기</button>
              <button type="button" class="secondary-button" data-action="show-related">관련 문서</button>
            </div>
          </div>
          <section class="tree-section">
            <h3>${state.knowledgeTab === 'wiki' ? '모든 Wiki' : '모든 Raw source'} · ${documentsForTab().length}</h3>
            <ul class="document-tree" data-document-list>${renderDocumentTree()}</ul>
          </section>
          <div class="sync-card"><strong>동기화 완료</strong><span class="helper">모든 변경사항이 벡터 검색에 반영되었습니다. · 오늘 09:41</span></div>
          <details class="maintenance-details">
            <summary>라이브러리 관리</summary>
            <div class="maintenance-body"><button type="button" class="secondary-button" data-action="maintenance-demo">Schema 편집</button><button type="button" class="secondary-button" data-action="maintenance-demo">Index 보기</button><button type="button" class="secondary-button" data-action="maintenance-demo">가져오기·내보내기</button></div>
          </details>
        </aside>

        <div class="knowledge-main">
          <header class="document-toolbar">
            <div class="breadcrumb">지식 라이브러리 / ${doc.group} / <strong>${doc.title}</strong></div>
            <div class="toolbar-row"><span class="muted">저장됨 · ${doc.updated}</span><button type="button" class="secondary-button" data-action="import-demo">Markdown 가져오기</button><button type="button" class="quiet-button" data-action="maintenance-demo">더보기</button></div>
          </header>
          <div class="knowledge-workspace">
            <div class="document-scroll">
              <article class="document-shell">${state.knowledgeTab === 'raw' ? renderRawArticle(doc) : renderWikiArticle(doc)}</article>
            </div>
            <aside class="insights-panel" aria-label="문서 인사이트">
              <section class="insight-section"><div class="section-title-row"><h3>관련 문서</h3><button type="button" class="text-button" data-action="show-related">모두 보기</button></div><ul class="related-list"><li><strong>요구사항 정의</strong><small>Wiki · 어제 수정</small></li><li><strong>설계 문서</strong><small>Wiki · 5월 12일 수정</small></li><li><strong>제품 개요 원본</strong><small>Raw · 5월 8일 수정</small></li></ul></section>
              <section class="insight-section"><h3>벡터 동기화</h3><div class="sync-card"><strong>동기화 완료</strong><span class="helper">최신 임베딩 반영됨</span></div><button type="button" class="secondary-button" data-action="sync-demo">지금 동기화</button></section>
              <section class="insight-section"><h3>페이지 상태</h3><dl class="health-list"><div><dt>링크 상태</dt><dd>모두 정상</dd></div><div><dt>깨진 링크</dt><dd>0</dd></div><div><dt>중복 섹션</dt><dd>0</dd></div><div><dt>권장 키워드</dt><dd>4</dd></div></dl></section>
            </aside>
          </div>
        </div>
      </section>`;
  }

  function approvalTag() {
    if (state.agenticApproval === 'approved') return '<span class="status-tag success">승인됨</span>';
    if (state.agenticApproval === 'rejected') return '<span class="status-tag danger">거절됨</span>';
    if (state.agenticApproval === 'running') return '<span class="status-tag success">실행 중</span>';
    return '<span class="status-tag warning">승인 필요</span>';
  }

  function renderApprovalEntry() {
    if (state.agenticApproval === 'rejected') {
      return `<article class="transcript-entry approval"><div class="transcript-mark warning" aria-hidden="true">!</div><div class="transcript-copy"><header><strong>변경이 중단되었습니다</strong><time>10:23</time></header><p>파일 쓰기 승인이 거절되어 실행을 안전하게 종료했습니다.</p></div></article>`;
    }
    if (state.agenticApproval === 'approved') {
      return `<article class="transcript-entry"><div class="transcript-mark tool" aria-hidden="true">도구</div><div class="transcript-copy"><header><strong>파일 쓰기</strong><time>10:24</time></header><p>renderer UI 변경안을 적용했습니다.</p><details class="tool-details"><summary>결과 보기 · 성공</summary><pre>Updated: docs/prototypes/chat-kb-agentic/index.html\nUpdated: docs/prototypes/chat-kb-agentic/styles.css\nUpdated: docs/prototypes/chat-kb-agentic/app.js</pre></details></div></article><article class="transcript-entry final"><div class="transcript-mark" aria-hidden="true">완료</div><div class="transcript-copy"><header><strong>최종 답변</strong><time>10:24</time></header><p>Chat, Knowledge, Agentic 화면을 하나의 정보 구조로 정리한 프로토타입을 완성했습니다. 주요 설정은 보조 영역으로 옮기고, 현재 작업과 상태가 먼저 보이도록 구성했습니다.</p></div></article>`;
    }
    if (state.agenticApproval === 'running') {
      return `<article class="transcript-entry approval"><div class="transcript-mark tool" aria-hidden="true">진행</div><div class="transcript-copy"><header><strong>승인된 변경을 적용하는 중</strong><time>10:24</time></header><p>파일 쓰기와 화면 검증을 순서대로 실행하고 있습니다.</p></div></article>`;
    }
    return `<article class="transcript-entry approval"><div class="transcript-mark warning" aria-hidden="true">승인</div><div class="transcript-copy"><header><strong>승인 필요 · 파일 변경</strong><time>10:23</time></header><p>다음 프로토타입 파일을 수정하려고 합니다.</p><ul><li>docs/prototypes/chat-kb-agentic/index.html</li><li>docs/prototypes/chat-kb-agentic/styles.css</li><li>docs/prototypes/chat-kb-agentic/app.js</li></ul><div class="approval-actions"><button type="button" class="danger-button" data-action="reject-agentic">거절</button><button type="button" data-action="approve-agentic">승인</button></div></div></article>`;
  }

  function renderRunList() {
    return runs
      .map((run) => `<li><button type="button" class="run-item" data-action="select-run" data-run-id="${run.id}" aria-current="${state.agenticRun === run.id}"><strong>${run.title}</strong><small>${run.meta}</small></button></li>`)
      .join('');
  }

  function renderAgentic() {
    return `
      <section class="view-screen agentic-screen" aria-labelledby="agenticHeading">
        <aside class="context-rail" aria-label="Agentic 맥락">
          <div class="rail-header"><div class="rail-title-row"><h2 id="agenticHeading" data-view-heading tabindex="-1">워크스페이스</h2><span class="status-tag success">선택됨</span></div></div>
          <section class="workspace-card"><strong>local_client</strong><span class="helper">D:\\study\\local_client</span><span class="helper">main · 12 files changed</span><div class="policy-line"><span class="mini-tag">읽기</span><span class="mini-tag">쓰기: ask</span><span class="mini-tag">실행: ask</span></div><button type="button" class="secondary-button" data-action="workspace-demo">workspace 변경</button></section>
          <details class="context-details"><summary><span>Git 상태</span><span class="status-tag warning">12 변경</span></summary><div class="maintenance-body"><span class="helper">수정 9 · 신규 3 · staged 0</span><button type="button" class="secondary-button" data-action="workspace-demo">변경 내용 보기</button></div></details>
          <details class="context-details" open><summary><span>작업</span><span class="status-tag success">3 / 5</span></summary><ol class="task-list"><li class="done"><span class="task-index">1</span><span>요구사항 파악 및 계획 수립</span></li><li class="done"><span class="task-index">2</span><span>컴포넌트 구조 설계</span></li><li class="active"><span class="task-index">3</span><span>UI 마크업 및 스타일 구현</span></li><li><span class="task-index">4</span><span>상태 관리 및 이벤트 연결</span></li><li><span class="task-index">5</span><span>검증 및 마무리</span></li></ol></details>
          <details class="context-details" open><summary><span>실행 기록</span><span class="status-tag">4</span></summary><ul class="run-list">${renderRunList()}</ul></details>
        </aside>

        <div class="main-canvas agentic-canvas">
          <header class="run-header">
            <div class="run-title"><strong>실행: UI 재설계 작업</strong><small>3 / 5 단계 · 00:12:48</small></div>
            <div class="run-controls">${approvalTag()}<button type="button" class="secondary-button" data-action="pause-agentic">일시정지</button><button type="button" class="danger-button" data-action="stop-agentic">중지</button></div>
          </header>
          <div class="agentic-transcript" id="agenticTranscript" role="log" aria-label="Agentic 실행 기록">
            <div class="transcript-flow">
              <article class="transcript-entry"><div class="transcript-mark" aria-hidden="true">나</div><div class="transcript-copy"><header><strong>사용자</strong><time>10:21</time></header><p>Agentic 화면을 새롭게 디자인해줘. 진행 상황이 한눈에 보이도록 해줘.</p></div></article>
              <article class="transcript-entry"><div class="transcript-mark" aria-hidden="true">PA</div><div class="transcript-copy"><header><strong>사유 기록</strong><time>10:21</time></header><p>진행 상황을 중심으로 레이아웃을 재설계하고, 상태와 히스토리를 명확히 구성하겠습니다.</p></div></article>
              <article class="transcript-entry"><div class="transcript-mark tool" aria-hidden="true">도구</div><div class="transcript-copy"><header><strong>프로젝트 파일 탐색</strong><time>10:21</time></header><p>렌더러와 스타일 구조를 확인했습니다.</p><details class="tool-details"><summary>명령 및 결과 보기 · 성공</summary><pre>rg --files --hidden --glob '!node_modules/**' --glob '!dist/**'\n\n200개 파일 확인</pre></details></div></article>
              <article class="transcript-entry"><div class="transcript-mark tool" aria-hidden="true">도구</div><div class="transcript-copy"><header><strong>파일 읽기</strong><time>10:22</time></header><p>현재 Agentic 렌더링 구조와 UI 상태를 분석했습니다.</p><details class="tool-details"><summary>결과 보기 · 324줄</summary><pre>Read: renderer/app.ts\nRead: renderer/styles.css\nRead: scripts/smoke-agentic-workspace-ui.ts</pre></details></div></article>
              ${renderApprovalEntry()}
            </div>
            <button type="button" class="latest-button" data-action="agentic-latest" ${state.agenticLatestVisible ? '' : 'hidden'}>최신으로 이동</button>
          </div>
          <form class="composer agentic-composer" id="agenticForm">
            <div class="composer-box"><label for="agenticPrompt" class="sr-only">작업 내용 입력</label><textarea id="agenticPrompt" name="prompt" placeholder="작업 내용을 입력하세요"></textarea><div class="composer-actions"><div><button type="button" class="secondary-button" data-action="attach-demo">컨텍스트</button><button type="button" class="secondary-button" data-action="attach-demo">파일 첨부</button></div><div><span class="helper">Shift+Enter 줄바꿈</span><button type="submit">실행</button></div></div></div>
          </form>
        </div>
      </section>`;
  }

  function openDialog(title, body) {
    dialogTitle.textContent = title;
    dialogBody.innerHTML = body;
    if (!detailDialog.open) detailDialog.showModal();
  }

  function showSource(sourceId) {
    const source = sourceDetails[sourceId];
    if (!source) return;
    openDialog(
      source.title,
      `<h3>${source.title}</h3><p>${source.copy}</p><code>${source.path}</code><p class="helper">이 프로토타입에서는 출처를 별도 대화상자로 보여 주어 읽던 대화 위치를 유지합니다.</p>`
    );
  }

  function selectView(view) {
    if (!validViews.has(view)) return;
    state.view = view;
    state.contextOpen = false;
    history.replaceState(null, '', `#${view}`);
    closeMobileNavigation();
    render({ focusHeading: true });
    primaryNav.scrollTop = 0;
    announce(`${view} 화면으로 이동했습니다.`);
  }

  document.addEventListener('click', (event) => {
    const viewButton = event.target.closest('[data-view]');
    if (viewButton && !viewButton.disabled) {
      selectView(viewButton.dataset.view);
      return;
    }

    const actionButton = event.target.closest('[data-action]');
    if (!actionButton) return;
    const action = actionButton.dataset.action;

    if (action === 'close-dialog') {
      detailDialog.close();
    } else if (action === 'prototype-info') {
      openDialog('프로토타입 안내', '<h3>검토용 독립 프로토타입</h3><p>제품 코드를 수정하지 않고 Chat, Knowledge, Agentic의 개선된 정보 구조와 상호작용을 HTML, CSS, JavaScript로 구현했습니다.</p><ul><li>주요 작업을 가장 넓은 영역에 배치</li><li>설정과 유지보수는 필요할 때만 펼침</li><li>선택·실행·승인 상태를 텍스트로 함께 표현</li><li>모바일 메뉴의 포커스와 비활성 상태 처리</li></ul>');
    } else if (action === 'select-thread') {
      state.chatThread = actionButton.dataset.threadId;
      render();
      announce(`${actionButton.querySelector('strong').textContent} 대화를 선택했습니다.`);
    } else if (action === 'new-chat') {
      state.chatMessages = [];
      announce('새 대화를 시작할 준비가 되었습니다.');
      const prompt = document.getElementById('chatPrompt');
      if (prompt) prompt.focus();
    } else if (action === 'chat-rag') {
      state.chatRagMode = actionButton.dataset.mode;
      render();
      announce(`Wiki RAG 모드를 ${actionButton.textContent}로 변경했습니다.`);
    } else if (action === 'toggle-chat-settings') {
      state.chatSettingsOpen = !state.chatSettingsOpen;
      render();
      const toggle = root.querySelector('[data-action="toggle-chat-settings"]');
      if (toggle) toggle.focus();
    } else if (action === 'open-source') {
      showSource(actionButton.dataset.source);
    } else if (action === 'open-all-sources') {
      openDialog('사용한 출처 3개', Object.values(sourceDetails).map((source) => `<section><h3>${source.title}</h3><p>${source.copy}</p><code>${source.path}</code></section>`).join(''));
    } else if (action === 'attach-demo') {
      announce('프로토타입에서는 파일 선택 대신 첨부 동작만 확인합니다.');
    } else if (action === 'knowledge-tab') {
      state.knowledgeTab = actionButton.dataset.tab;
      state.knowledgeDoc = state.knowledgeTab === 'wiki' ? 'project-overview' : 'auth-raw';
      render();
      const selectedTab = root.querySelector(`[data-tab="${state.knowledgeTab}"]`);
      if (selectedTab) selectedTab.focus();
      announce(`${actionButton.textContent} 라이브러리를 열었습니다.`);
    } else if (action === 'select-document') {
      state.knowledgeDoc = actionButton.dataset.documentId;
      render();
      const heading = root.querySelector('.document-title');
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
      announce(`${selectedDocument().title} 문서를 열었습니다.`);
    } else if (action === 'show-related') {
      openDialog('관련 문서', '<h3>현재 페이지와 연결된 문서</h3><ul><li>요구사항 정의 · 직접 링크 3개</li><li>설계 문서 · 동일 태그 5개</li><li>제품 개요 원본 · 사실 출처 8개</li></ul>');
    } else if (['new-document', 'import-demo', 'maintenance-demo', 'sync-demo', 'workspace-demo'].includes(action)) {
      announce(`${actionButton.textContent.trim()} 동작을 확인했습니다.`);
    } else if (action === 'select-run') {
      state.agenticRun = actionButton.dataset.runId;
      render();
      announce(`${actionButton.querySelector('strong').textContent} 실행 기록을 선택했습니다.`);
    } else if (action === 'approve-agentic') {
      state.agenticApproval = 'running';
      render();
      announce('파일 변경을 승인했습니다. 실행을 시작합니다.');
      window.setTimeout(() => {
        state.agenticApproval = 'approved';
        state.agenticStatus = 'completed';
        render();
        announce('승인된 작업이 완료되었습니다.');
      }, 900);
    } else if (action === 'reject-agentic') {
      state.agenticApproval = 'rejected';
      state.agenticStatus = 'stopped';
      render();
      announce('변경을 거절했습니다. 실행을 중단했습니다.');
    } else if (action === 'pause-agentic') {
      state.agenticStatus = state.agenticStatus === 'paused' ? 'running' : 'paused';
      actionButton.textContent = state.agenticStatus === 'paused' ? '계속' : '일시정지';
      announce(state.agenticStatus === 'paused' ? '실행을 일시정지했습니다.' : '실행을 계속합니다.');
    } else if (action === 'stop-agentic') {
      state.agenticStatus = 'stopped';
      announce('실행을 중지했습니다.');
    } else if (action === 'agentic-latest') {
      const transcript = document.getElementById('agenticTranscript');
      if (transcript) transcript.scrollTo({ top: transcript.scrollHeight, behavior: 'smooth' });
      state.agenticLatestVisible = false;
      actionButton.hidden = true;
      announce('최신 실행 기록으로 이동했습니다.');
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.matches('[data-action="filter-chat"]')) {
      const query = event.target.value.trim().toLowerCase();
      root.querySelectorAll('[data-chat-list] li').forEach((item) => {
        item.hidden = !item.textContent.toLowerCase().includes(query);
      });
    } else if (event.target.matches('[data-action="filter-documents"]')) {
      const query = event.target.value.trim().toLowerCase();
      root.querySelectorAll('[data-document-list] li').forEach((item) => {
        item.hidden = item.classList.contains('tree-group') ? false : !item.textContent.toLowerCase().includes(query);
      });
    } else if (event.target.id === 'topKRange') {
      const output = document.getElementById('topKValue');
      if (output) output.textContent = event.target.value;
    }
  });

  document.addEventListener('submit', (event) => {
    if (event.target.id === 'chatForm') {
      event.preventDefault();
      const prompt = new FormData(event.target).get('prompt').trim();
      if (!prompt) return;
      state.chatMessages.push({ role: 'user', text: prompt });
      state.chatMessages.push({ role: 'assistant', text: '요청을 확인했습니다. 이 프로토타입은 실제 모델 대신 화면 흐름과 메시지 상태를 시뮬레이션합니다.' });
      render();
      const chatScroll = document.getElementById('chatScroll');
      if (chatScroll) chatScroll.scrollTop = chatScroll.scrollHeight;
      announce('새 답변이 도착했습니다.');
    } else if (event.target.id === 'agenticForm') {
      event.preventDefault();
      const prompt = new FormData(event.target).get('prompt').trim();
      announce(prompt ? `새 작업을 시작했습니다: ${prompt}` : '작업 내용을 입력하세요.');
    }
  });

  mobileMenuButton.addEventListener('click', () => {
    state.navOpen = !state.navOpen;
    syncMobileNavigation();
    if (state.navOpen) {
      const active = primaryNav.querySelector('[aria-current="page"]');
      if (active) active.focus();
    }
  });

  mobileContextButton.addEventListener('click', () => {
    state.contextOpen = !state.contextOpen;
    syncMobileContext();
    if (state.contextOpen) {
      const railHeading = root.querySelector('.context-rail h2');
      if (railHeading) {
        railHeading.tabIndex = -1;
        railHeading.focus();
      }
    }
  });

  navScrim.addEventListener('click', () => closeMobileNavigation({ restoreFocus: true }));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.navOpen) closeMobileNavigation({ restoreFocus: true });
  });

  mobileMedia.addEventListener('change', () => {
    if (!mobileMedia.matches) {
      state.navOpen = false;
      state.contextOpen = false;
    }
    syncMobileNavigation();
    syncMobileContext();
  });

  window.addEventListener('hashchange', () => {
    const view = location.hash.slice(1);
    if (validViews.has(view) && view !== state.view) {
      state.view = view;
      render({ focusHeading: true });
    }
  });

  render();
})();
