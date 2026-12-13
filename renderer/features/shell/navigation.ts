const VIEW_META = {
  workspace: { title: '대화', desc: '대화, 세션 설정, 시스템 상태를 함께 보는 기본 작업 화면입니다.' },
  agentic: { title: '에이전트', desc: 'workspace 폴더를 지정해 Private Agent 방식 작업을 실행합니다.' },
  knowledge: { title: '지식', desc: 'Wiki를 작성하고 검수하며 저장된 지식을 조회합니다.' },
  admin: { title: '관리', desc: '런타임 연결과 기본 정책을 관리합니다.' }
};

const MENU = [
  { key: 'workspace', label: '대화', detail: '대화와 세션' },
  { key: 'agentic', label: '에이전트', detail: 'workspace 기반 자동 작업' },
  { key: 'knowledge', label: '지식', detail: 'LLM Wiki 관리' },
  { key: 'admin', label: '관리', detail: '런타임 설정' }
];

const PROMPT_AUTOSIZE_CHAR_LIMIT = 8 * 1024;

function createShellNavigation({
  state,
  esc,
  formatNumber,
  afterConversationRender,
  getKnowledgeStatCount,
  activeJobCount,
  confirmKnowledgeNavigation,
  showAdminNotice,
  showChatNotice,
  mountChat,
  mountAgentic,
  onAgenticOpen,
  mountKnowledge,
  mountAdmin,
  renderChatSidebar,
  renderChatWorkspaceMode,
  renderAgentic,
  renderKnowledge,
  renderAdmin,
  renderChatConversation,
  syncVisibleConversationFindHighlights
}) {
  function compactMetricHtml(title, value, note, tone = '') {
    return `
      <article class="compact-metric ${tone}">
        <span class="compact-metric-label">${esc(title)}</span>
        <strong class="compact-metric-value">${esc(value)}</strong>
        <span class="compact-metric-note">${esc(note)}</span>
      </article>
    `;
  }

  function showBootstrapWarning(message, tone = 'warning') {
    const text = String(message || '').trim();
    if (!text) return;
    console.warn(`[PrivateArchive renderer] ${text}`);
    showAdminNotice(text, tone);
    showChatNotice(text, tone);
  }

  function syncUiBusyState() {
    const busy = Number(state.uiBusyCount || 0) > 0;
    document.documentElement.classList.toggle('app-busy', busy);
    document.body.classList.toggle('app-busy', busy);
    if (busy) {
      document.body.setAttribute('aria-busy', 'true');
    } else {
      document.body.removeAttribute('aria-busy');
    }
    const knowledgeView = document.getElementById('view-knowledge');
    if (knowledgeView) knowledgeView.inert = busy;
  }

  function beginUiBusy() {
    state.uiBusyCount = Math.max(0, Number(state.uiBusyCount || 0)) + 1;
    syncUiBusyState();
    return () => {
      state.uiBusyCount = Math.max(0, Number(state.uiBusyCount || 0) - 1);
      syncUiBusyState();
    };
  }

  async function withUiBusy(fn) {
    const release = beginUiBusy();
    await nextPaintFrame();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  function resizePromptElement(promptEl, requestedMaxHeight = null) {
    if (!promptEl) return;

    const viewportLimit = Math.round((Number(window.innerHeight || 0) || 0) * 0.42);
    const defaultMaxHeight = Math.max(180, Math.min(400, viewportLimit || 400));
    const requested = Number(requestedMaxHeight);
    const maxHeight = Number.isFinite(requested) && requested > 0 ? requested : defaultMaxHeight;
    if (typeof promptEl.resizeTo === 'function') {
      promptEl.resizeTo(maxHeight, promptEl.dataset?.promptDensity === 'compact' ? 48 : 88);
      return;
    }
    promptEl.style.setProperty('--workspace-prompt-max-height', `${maxHeight}px`);
    const promptLength = typeof promptEl.textLength === 'number'
      ? promptEl.textLength
      : String(promptEl.value || '').length;
    if (promptLength >= PROMPT_AUTOSIZE_CHAR_LIMIT) {
      promptEl.style.height = `${maxHeight}px`;
      promptEl.style.overflowY = 'auto';
      return;
    }

    promptEl.style.height = 'auto';
    const scrollHeight = Number(promptEl.scrollHeight || 0);
    const minimumHeight = promptEl.dataset?.promptDensity === 'compact' ? 48 : 88;
    const nextHeight = Math.max(minimumHeight, Math.min(scrollHeight, maxHeight));
    promptEl.style.height = `${nextHeight}px`;
    promptEl.style.overflowY = scrollHeight > maxHeight ? 'auto' : 'hidden';
  }

  function nextPaintFrame() {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(finish);
      }
      window.setTimeout(finish, 50);
    });
  }

  function setPrimaryNavigationOpen(open) {
    const compact = window.innerWidth <= 760;
    const expanded = compact && Boolean(open);
    const nav = document.getElementById('sideNav');
    const main = document.querySelector('.main-panel');
    const trigger = document.getElementById('openNavBtn');
    const focusInNav = nav?.contains(document.activeElement);
    document.body.classList.toggle('nav-open', expanded);
    trigger?.setAttribute('aria-expanded', String(expanded));
    if (nav) nav.inert = compact && !expanded;
    if (main) main.inert = expanded;
    if (expanded) {
      document.getElementById('closeNavBtn')?.focus({ preventScroll: true });
    } else if (compact && focusInNav) {
      trigger?.focus({ preventScroll: true });
    } else if (!compact && document.activeElement?.id === 'closeNavBtn') {
      nav?.querySelector('[aria-current="page"]')?.focus();
    }
  }

  function setView(view) {
    const nextView = view === 'operations' ? 'admin' : view;
    if (state.view === 'knowledge' && nextView !== 'knowledge' && !confirmKnowledgeNavigation('', { force: true })) {
      return;
    }
    state.view = Object.prototype.hasOwnProperty.call(VIEW_META, nextView) ? nextView : 'workspace';
    setPrimaryNavigationOpen(false);
    render();
    if (state.view === 'agentic') onAgenticOpen?.();
  }

  function renderSidebarSummary() {
    const el = document.getElementById('sidebarSummary');
    if (!el) return;

    const upstreamReady = Boolean(state.status?.upstream?.appliedBaseUrl);
    const tokenReady = Boolean(state.status?.upstream?.appliedTokenConfigured || state.status?.upstream?.storedTokenExists);
    const wikiCount = getKnowledgeStatCount('byLayer', 'wiki');
    const activeJobs = activeJobCount();

    el.innerHTML = [
      compactMetricHtml('Upstream', upstreamReady ? 'Ready' : 'Setup', tokenReady ? '토큰 상태 확인됨' : '토큰 필요', upstreamReady ? 'good' : 'warning'),
      compactMetricHtml('Wiki', `${formatNumber(wikiCount)}`, '저장된 문서', wikiCount ? 'good' : ''),
      compactMetricHtml('Jobs', formatNumber(activeJobs), activeJobs > 0 ? '백그라운드 작업 진행 중' : '현재 대기 중', activeJobs > 0 ? 'warning' : '')
    ].join('');
  }

  function navIconHtml(key) {
    const paths = {
      workspace: `
        <path d="M7.5 18.5 3.75 21v-5.25A8.25 8.25 0 1 1 7.5 18.5Z" />
        <path d="M8 9.25h8M8 13h5.5" />
      `,
      agentic: `
        <rect x="4" y="5" width="16" height="14" rx="4" />
        <path d="M9 12h.01M15 12h.01M9 16h6M12 5V2.5M9.5 2.5h5" />
      `,
      knowledge: `
        <path d="M3.75 5.5A3.5 3.5 0 0 1 7.25 2H11v17.5H7.25a3.5 3.5 0 0 0-3.5 3V5.5Z" />
        <path d="M20.25 5.5A3.5 3.5 0 0 0 16.75 2H13v17.5h3.75a3.5 3.5 0 0 1 3.5 3V5.5Z" />
      `,
      admin: `
        <path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6" />
        <circle cx="14" cy="7" r="2" /><circle cx="6" cy="17" r="2" />
      `
    };
    const body = paths[key] || paths.workspace;
    return `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  }

  function renderMenu() {
    const container = document.getElementById('menu');
    if (!container) return;
    let buttons = Array.from(container.querySelectorAll('.menu-item'));
    if (!buttons.length) {
      container.innerHTML = MENU.map((item) => `
          <button type="button" class="menu-item" data-view="${item.key}" title="${esc(item.label)}">
            <span class="menu-item-icon">${navIconHtml(item.key)}</span>
            <span class="menu-item-copy">
              <span class="menu-item-label">${esc(item.label)}</span>
              <span class="menu-item-detail">${esc(item.detail)}</span>
            </span>
          </button>
        `).join('');
      buttons = Array.from(container.querySelectorAll('.menu-item'));
      buttons.forEach((btn) => {
        btn.addEventListener('click', () => {
          setView(btn.dataset.view);
        });
      });
    }

    buttons.forEach((btn) => {
      const active = state.view === btn.dataset.view;
      btn.classList.toggle('active', active);
      if (active) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });
  }

  function bindNavFooter() {
    const settingsButton = document.querySelector('[data-nav-open-settings]');
    if (settingsButton && !settingsButton.dataset.bound) {
      settingsButton.dataset.bound = 'true';
      settingsButton.addEventListener('click', () => {
        setView('admin');
        if (state.view === 'admin') document.getElementById('adminOpenSearch')?.click();
      });
    }
    const helpButton = document.querySelector('[data-nav-open-help]');
    if (helpButton && !helpButton.dataset.bound) {
      helpButton.dataset.bound = 'true';
      helpButton.addEventListener('click', async () => {
        try {
          await window.appApi?.openHelp?.();
        } catch (err) {
          showBootstrapWarning(`도움말을 열지 못했습니다: ${err?.message || err}`, 'warning');
        }
      });
    }
  }

  function mount() {
    setPrimaryNavigationOpen(false);
    bindNavFooter();
    mountChat();
    mountAgentic();

    mountKnowledge();

    mountAdmin();
  }

  function render() {
    document.body.dataset.activeView = state.view;
    const currentViewLabel = document.querySelector('[data-current-view-label]');
    if (currentViewLabel) currentViewLabel.textContent = VIEW_META[state.view]?.title || VIEW_META.workspace.title;
    Object.keys(VIEW_META).forEach((key) => {
      const el = document.getElementById(`view-${key}`);
      if (!el) return;
      el.classList.toggle('hidden', key !== state.view);
    });

    renderMenu();
    if (state.view === 'workspace') {
      renderChatSidebar();
      renderChatWorkspaceMode();
      renderChatConversation();
      afterConversationRender(() => syncVisibleConversationFindHighlights({ scroll: false }), 2);
    } else if (state.view === 'agentic') {
      renderAgentic();
      afterConversationRender(() => syncVisibleConversationFindHighlights({ scroll: false }), 2);
    } else if (state.view === 'knowledge') {
      renderKnowledge();
    } else if (state.view === 'admin') {
      renderAdmin();
    }
  }

  return {
    mount,
    render,
    setView,
    setPrimaryNavigationOpen,
    renderSidebarSummary,
    showBootstrapWarning,
    withUiBusy,
    nextPaintFrame,
    resizePromptElement
  };
}

module.exports = { createShellNavigation };
