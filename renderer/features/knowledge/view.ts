const { renderKnowledgeIcon: icon } = require('./icons');

function createKnowledgeView(dependencies: any = {}) {
  const {
    state,
    esc,
    escAttr,
    formatNumber,
    safeDateLabel,
    buildMarkdownCitationMap,
    setNotice
  } = dependencies;
  const tree = dependencies.tree || {};
  const editor = dependencies.editor || {};
  const editorFind = dependencies.editorFind || {};
  const review = dependencies.review || {};
  const imports = dependencies.imports || {};
  const addData = dependencies.addData || {};
  const catalog = dependencies.catalog || {};
  const layout = dependencies.layout || {};
  const library = dependencies.library || {};
  const ragSearch = dependencies.ragSearch;
  const callbacks = dependencies.callbacks || {};
  const WIKI_TAB_DEFS = dependencies.tabDefs || [];
  const WIKI_TABS = dependencies.tabs || new Set(WIKI_TAB_DEFS.map((tab) => tab.id));
  const WIKI_FRESHNESS_META = dependencies.freshnessMeta || {};
  const WIKI_MANAGEMENT_META = dependencies.managementMeta || {};
  const WIKI_SOURCE_FILE_EXTENSION_RE = /\.(?:md|markdown|txt|pdf|docx?|html?|csv|json|ya?ml|xlsx?|pptx?|hwp|hwpx)$/i;
  const queuedDocumentLoads = new Set();

  function ensureSelectedDocumentDetail(doc) {
    const docPath = String(doc?.path || '').trim();
    if (!docPath || state.wikiDocDetails?.[docPath] || state.wikiDocErrorByPath?.[docPath]
      || state.wikiDocLoadingPath === docPath || queuedDocumentLoads.has(docPath)
      || typeof callbacks.loadDocument !== 'function') return;
    const inlineBody = String(doc?.body_markdown || doc?.bodyMarkdown || doc?.body_text || '').trim();
    if (inlineBody) return;
    queuedDocumentLoads.add(docPath);
    state.wikiDocLoadingPath = docPath;
    queueMicrotask(() => {
      void callbacks.loadDocument(docPath)
        .catch(() => null)
        .finally(() => {
          queuedDocumentLoads.delete(docPath);
          renderKnowledgeWorkbench();
        });
    });
  }

  function mountKnowledgeView() {
    const knowledge = document.getElementById('view-knowledge');
    if (!knowledge) return;
    layout.hydrate?.();
    library.hydrate?.();
    knowledge.innerHTML = `
      <section class="panel knowledge-shell-panel">
        <div class="knowledge-shell-header">
          <div class="knowledge-shell-toolbar">
            <div class="knowledge-shell-title"><h1>Knowledge Base</h1></div>
            <div id="knowledgeGlobalSearch" class="knowledge-global-search"></div>
            <div id="knowledgeHeaderMeta" class="knowledge-header-meta" aria-live="polite"></div>
            <div class="knowledge-shell-action-buttons">
              <button type="button" class="secondary knowledge-list-toggle" data-knowledge-open-document-list aria-expanded="false">${icon('list')}<span>지식 탐색</span></button>
              <button type="button" class="secondary knowledge-context-toggle" data-knowledge-open-context aria-expanded="false" aria-controls="knowledgeUtilityRail" aria-label="문맥 열기">${icon('columns-2')}<span>문맥</span></button>
              <button type="button" data-knowledge-add-data aria-label="지식 추가">${icon('plus')}<span>지식 추가</span></button>
              <details class="knowledge-mobile-utility-actions">
                <summary aria-label="Knowledge 관리" title="KB 관리">${icon('ellipsis')}<span>관리</span></summary>
                <div class="knowledge-more-popover">
                  <button type="button" class="secondary" data-kb-export-zip>KB ZIP 내보내기</button>
                  <button type="button" class="secondary" data-knowledge-asset-library>이미지 관리</button>
                  <button type="button" class="secondary" data-wiki-refresh="all">새로고침</button>
                </div>
              </details>
            </div>
          </div>
          <div id="knowledgeOpsBoard" class="knowledge-ops-board"></div>
          <div class="knowledge-stage-summary" id="knowledgeSummary"></div>
        </div>
        <div class="knowledge-stage-body">
          <aside class="knowledge-sidebar">
            <div id="knowledgeSidebar"></div>
          </aside>
          <button type="button" class="wiki-explorer-drawer-backdrop" data-wiki-close-explorer-drawer aria-label="문서 목록 닫기" hidden></button>
          <button
            type="button"
            class="wiki-explorer-resizer knowledge-panel-resizer"
            data-wiki-explorer-resizer
            data-knowledge-resizer="navigation"
            role="separator"
            aria-label="지식 탐색 너비 조절"
            aria-controls="knowledgeSidebar"
            title="드래그 또는 방향키로 너비 조절 · 더블클릭으로 초기화"
            aria-orientation="vertical"
            aria-valuemin="200"
            aria-valuemax="480"
            aria-valuenow="232"
          ></button>
          <section class="knowledge-detail">
            <button type="button" class="secondary wiki-explorer-restore" data-wiki-toggle-explorer="expand" hidden>탐색기 열기</button>
            <div class="knowledge-status-panel hidden" hidden>
              <span id="ingestResultNotice" class="notice neutral" role="status" aria-live="polite"></span>
            </div>
            <div id="knowledgeDetail" class="knowledge-detail-host"></div>
          </section>
          <button type="button" class="knowledge-utility-backdrop" data-knowledge-close-context aria-label="문맥 패널 닫기" hidden></button>
          <aside id="knowledgeUtilityRail" class="knowledge-utility-rail" role="complementary" aria-label="지식 문맥"></aside>
          <button type="button" class="knowledge-panel-resizer" data-knowledge-resizer="context" role="separator" aria-label="우측 문맥 패널 너비 조절" aria-controls="knowledgeUtilityRail" aria-orientation="vertical" aria-valuemin="240" aria-valuemax="560" aria-valuenow="304" title="드래그 또는 방향키로 너비 조절 · 더블클릭으로 초기화" hidden></button>
        </div>
        <div id="knowledgeAddDataLayer"></div>
        <div id="knowledgeOrganizerLayer"></div>
      </section>
    `;
  }

  function syncWikiLayout() {
    const stageBody = document.querySelector('.knowledge-stage-body');
    if (!stageBody) return;
    const collapsed = Boolean(state.wikiExplorerCollapsed);
    stageBody.classList.toggle('wiki-explorer-collapsed', collapsed);
    stageBody.setAttribute('data-knowledge-surface', String(state.knowledgeSurface || 'catalog'));
    const overlayMode = editor.isExplorerDrawerMode?.() || false;
    const stackMode = editor.isStackMode?.() || false;
    if (stackMode && state.wikiExplorerDrawerOpen) {
      state.wikiExplorerDrawerOpen = false;
      editor.setMobilePane?.('detail');
      stageBody.setAttribute('data-mobile-pane', 'detail');
    }
    if (!overlayMode && state.wikiExplorerDrawerOpen) state.wikiExplorerDrawerOpen = false;
    const explorerDrawerOpen = overlayMode && state.wikiExplorerDrawerOpen;
    stageBody.setAttribute('data-explorer-drawer', explorerDrawerOpen ? 'open' : 'closed');
    const explorerBackdrop = stageBody.querySelector('.wiki-explorer-drawer-backdrop');
    if (explorerBackdrop) explorerBackdrop.hidden = !explorerDrawerOpen;
    const listButton = document.querySelector('[data-knowledge-open-document-list]');
    if (listButton) {
      const expanded = stackMode
        ? stageBody.getAttribute('data-mobile-pane') === 'list'
        : overlayMode
          ? explorerDrawerOpen
          : !collapsed;
      listButton.hidden = false;
      listButton.classList.toggle('is-open', expanded);
      listButton.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      listButton.setAttribute('aria-label', expanded ? '문서 목록 닫기' : '문서 목록 열기');
    }
    const restoreButton = stageBody.querySelector('.wiki-explorer-restore');
    if (restoreButton) restoreButton.hidden = !collapsed || overlayMode || stackMode;
    stageBody.setAttribute('data-focused-wiki-editor', String(Boolean(stageBody.querySelector('.wiki-focused-editor'))));
    const utility = document.getElementById('knowledgeUtilityRail');
    const hasContext = Boolean(String(utility?.innerHTML || '').trim());
    stageBody.setAttribute('data-has-context', String(hasContext));
    if (utility) utility.hidden = !hasContext;
    if (!hasContext) state.wikiDocumentInfoDrawerOpen = false;
    const viewportWidth = Number(document.defaultView?.innerWidth || globalThis.innerWidth || 1440);
    const contextDocked = hasContext && viewportWidth >= 1180 && state.knowledgeSurface !== 'catalog';
    stageBody.setAttribute('data-context-layout', contextDocked ? 'docked' : 'drawer');
    const contextOpen = Boolean(state.wikiDocumentInfoDrawerOpen);
    stageBody.setAttribute('data-context-drawer', contextOpen ? 'open' : 'closed');
    if (utility) utility.inert = !contextDocked && !contextOpen;
    const contextBackdrop = stageBody.querySelector('.knowledge-utility-backdrop');
    if (contextBackdrop) contextBackdrop.hidden = !contextOpen;
    const contextButton = document.querySelector('[data-knowledge-open-context]');
    if (contextButton) {
      contextButton.hidden = !hasContext;
      contextButton.setAttribute('aria-expanded', contextDocked || contextOpen ? 'true' : 'false');
      contextButton.setAttribute('aria-label', contextDocked || contextOpen ? '문맥 닫기' : '문맥 열기');
    }
    const widths = layout.panelWidths?.({
      stageWidth: stageBody.getBoundingClientRect?.().width,
      viewportWidth,
      hasContext
    }) || {
      navigation: { width: state.wikiExplorerWidth || 232, min: 200, max: 480 },
      source: { width: state.knowledgeSourceExplorerWidth || 260, min: 220, max: 600 },
      context: { width: state.knowledgeContextWidth || 304, min: 240, max: 560 }
    };
    const variables = { navigation: '--wiki-explorer-width', source: '--knowledge-source-width', context: '--knowledge-context-width' };
    for (const [panel, sizes] of Object.entries(widths)) {
      stageBody.style.setProperty(variables[panel], `${sizes.width}px`);
      const resizer = stageBody.querySelector(`[data-knowledge-resizer="${panel}"]`);
      if (!resizer) continue;
      resizer.setAttribute('aria-valuenow', String(sizes.width));
      resizer.setAttribute('aria-valuemin', String(sizes.min));
      resizer.setAttribute('aria-valuemax', String(sizes.max));
      resizer.setAttribute('aria-valuetext', `${sizes.width}픽셀`);
      resizer.hidden = stackMode || (panel === 'navigation'
        ? overlayMode ? !explorerDrawerOpen : collapsed
        : panel === 'context' ? !hasContext || (!contextDocked && !contextOpen) : state.knowledgeTab !== 'raw');
    }
    stageBody.querySelectorAll('[data-knowledge-catalog-resize]').forEach((resizer) => {
      const width = Math.round(resizer.closest('th').getBoundingClientRect().width);
      if (!width) return;
      resizer.setAttribute('aria-valuenow', String(width));
      resizer.setAttribute('aria-valuetext', `${width}픽셀`);
    });
  }

  function firstWikiDocForTab(tab, rows = null) {
    if (Array.isArray(rows)) return rows[0] || null;
    if (tab === 'raw') return tree.filteredRawDocs()[0] || null;
    if (tab === 'wiki') return tree.filteredPages()[0] || null;
    return null;
  }

  function selectedWikiDocForTab(tab = state.knowledgeTab, rows = null) {
    const layer = tab === 'raw' ? 'raw' : 'wiki';
    const visibleRows = Array.isArray(rows) ? rows : null;
    const candidates = visibleRows || (layer === 'raw' ? tree.filteredRawDocs() : tree.filteredPages());
    const selected = tree.docByPath(state.wikiSelectedPath);
    if (selected?.layer === layer && candidates.some((row) => row.path === selected.path)) {
      ensureSelectedDocumentDetail(selected);
      return selected;
    }
    const fallback = library.preferredDocument?.(candidates, layer) || firstWikiDocForTab(tab, candidates);
    if (fallback) {
      state.wikiSelectedPath = fallback.path;
      library.rememberSelection?.(fallback.path, layer);
      ensureSelectedDocumentDetail(fallback);
    }
    return fallback;
  }

  function showKnowledgeNotice(text, tone = 'neutral') {
    setNotice('ingestResultNotice', text, tone);
  }

  function wikiDateOnlyLabel(value) {
    const parsed = Date.parse(String(value || ''));
    return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : safeDateLabel(value);
  }

  function renderKnowledgeSummary() {
    const el = document.getElementById('knowledgeSummary');
    const opsBoard = document.getElementById('knowledgeOpsBoard');
    const headerMeta = document.getElementById('knowledgeHeaderMeta');
    if (opsBoard) opsBoard.innerHTML = '';
    if (el) el.innerHTML = '';
    if (headerMeta) {
      const wikiCount = editor.statCount?.('byLayer', 'wiki') || tree.docs?.().filter((row) => row?.layer === 'wiki').length || 0;
      const sourceCount = editor.statCount?.('byLayer', 'raw') || tree.docs?.().filter((row) => row?.layer === 'raw').length || 0;
      const latest = (tree.docs?.() || [])
        .filter((row) => row?.layer === 'wiki' && row?.updated_at)
        .sort((left, right) => String(right.updated_at).localeCompare(String(left.updated_at)))[0]?.updated_at;
      headerMeta.innerHTML = `<span><strong>${esc(formatNumber(wikiCount))}</strong> Wiki</span><i aria-hidden="true">·</i><span>Source ${esc(formatNumber(sourceCount))}</span>${latest ? `<i aria-hidden="true">·</i><span>색인 최신 ${esc(wikiDateOnlyLabel(latest))}</span>` : ''}<span class="knowledge-index-dot" aria-label="색인 사용 가능"></span>`;
    }
    callbacks.renderSidebarSummary();
  }


  function wikiTabCount(tabId) {
    if (tabId === 'raw') return editor.statCount('byLayer', 'raw');
    if (tabId === 'wiki') return editor.statCount('byLayer', 'wiki');
    return null;
  }

  function renderWikiTabSwitch() {
    return WIKI_TAB_DEFS.map((tab) => {
      const count = wikiTabCount(tab.id);
      const label = count == null ? tab.label : `${tab.label} ${formatNumber(count)}개`;
      return `
        <button
          type="button"
          class="secondary"
          id="knowledgeTab-${escAttr(tab.id)}"
          role="tab"
          data-knowledge-tab="${escAttr(tab.id)}"
          aria-label="${escAttr(label)}"
          aria-controls="knowledgeSidebar knowledgeDetail"
          aria-selected="false"
          tabindex="-1"
        >
          <span class="knowledge-tab-label">${esc(tab.label)}</span>
        </button>
      `;
    }).join('');
  }

  function wikiSourceTitleComparable(value) {
    return callbacks.pathLeaf(value)
      .replace(WIKI_SOURCE_FILE_EXTENSION_RE, '')
      .toLowerCase()
      .replace(/[^a-z0-9가-힣]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function wikiRawTitleLooksLikeFileName(row) {
    return wikiTitleLooksLikeFileName(row, row?.title);
  }

  function wikiTitleLooksLikeFileName(row, value) {
    const title = String(value || '').trim();
    if (!title) return false;
    const titleLeaf = callbacks.pathLeaf(title);
    if (WIKI_SOURCE_FILE_EXTENSION_RE.test(titleLeaf)) return true;
    if (/[\\/]/.test(title)) return true;
    const titleComparable = wikiSourceTitleComparable(title);
    const sourceComparable = wikiSourceTitleComparable(row?.source_uri || row?.path || '');
    return Boolean(titleComparable && sourceComparable && titleComparable === sourceComparable);
  }

  function wikiPageDisplayTitle(row) {
    const title = String(row?.title || '').trim();
    if (title) return title;
    const headingMatch = String(row?.body_markdown || '').match(/^#{1,3}\s+(.+)$/m);
    const headingTitle = headingMatch ? headingMatch[1].trim() : '';
    const summaryTitle = String(row?.summary || '').trim();
    const firstBodyLine = String(row?.body_markdown || row?.body_text || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+/, '').trim())
      .find(Boolean) || '';
    for (const candidate of [headingTitle, summaryTitle, firstBodyLine]) {
      if (candidate && !wikiTitleLooksLikeFileName(row, candidate)) {
        return wikiMarkdownPreview({ summary: candidate }, 96);
      }
    }
    return '제목 없음';
  }

  function wikiSourceDisplayTitle(row) {
    const title = String(row?.title || '').trim();
    if (title) return title;
    const headingMatch = String(row?.body_markdown || '').match(/^#{1,3}\s+(.+)$/m);
    const headingTitle = headingMatch ? headingMatch[1].trim() : '';
    const summaryTitle = String(row?.summary || '').trim();
    const firstBodyLine = String(row?.body_markdown || row?.body_text || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+/, '').trim())
      .find(Boolean) || '';
    for (const candidate of [headingTitle, summaryTitle, firstBodyLine]) {
      if (candidate && !wikiRawTitleLooksLikeFileName({ ...(row || {}), title: candidate })) {
        return wikiMarkdownPreview({ summary: candidate }, 96);
      }
    }
    return '원본';
  }


  function wikiMarkdownPreview(row, max = 260) {
    const text = String(row?.summary || row?.body_text || row?.body_markdown || '').replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max - 3)}...` : text;
  }

  function wikiExtractLinks(markdown) {
    const rows = [];
    const re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
    let match;
    while ((match = re.exec(String(markdown || '')))) {
      rows.push({ target: String(match[1] || '').trim(), label: String(match[2] || match[1] || '').trim() });
    }
    return rows.filter((row) => row.target);
  }


  function wikiDocOutlinks(doc) {
    return Array.isArray(doc?.links) && doc.links.length
      ? doc.links.map((link) => ({
          target: link.target_path || link.target || '',
          label: link.link_text || link.label || link.target_path || link.target || ''
        })).filter((link) => link.target)
      : wikiExtractLinks(doc?.body_markdown || '');
  }

  function wikiDocBacklinks(doc) {
    if (Array.isArray(doc?.backlinks) && doc.backlinks.length) {
      return doc.backlinks.map((link) => ({
        path: link.from_path || link.path || link.from_doc_id || '',
        title: link.from_title || link.title || link.from_path || link.path || link.from_doc_id || ''
      })).filter((row) => row.path);
    }
    return tree.docs().filter((row) =>
      row.path !== doc?.path && wikiExtractLinks(row.body_markdown || '').some((link) => link.target === doc?.path)
    ).map((row) => ({ path: row.path, title: row.title || row.path }));
  }

  function renderWikiInlineTags(tags, options = {}) {
    const values = Array.isArray(tags) ? tags.filter(Boolean) : [];
    if (!values.length) return '<span class="empty-note compact">태그 없음</span>';
    return values.map((tag) => {
      const text = String(tag || '').trim();
      return options.clickable
        ? `<button type="button" class="pill subtle wiki-tag-button" data-wiki-filter-tag="${escAttr(text)}">#${esc(text)}</button>`
        : `<span class="pill subtle">#${esc(text)}</span>`;
    }).join('');
  }

  function focusInputById(id, options = {}) {
    const input = document.getElementById(id);
    if (!input || typeof input.focus !== 'function') return;
    try {
      input.focus({ preventScroll: true });
    } catch {
      input.focus();
    }
    if (typeof input.setSelectionRange === 'function') {
      const fallback = String(input.value || '').length;
      const start = Number.isFinite(Number(options.start)) ? Number(options.start) : fallback;
      const end = Number.isFinite(Number(options.end)) ? Number(options.end) : start;
      input.setSelectionRange(Math.max(0, start), Math.max(0, end));
    }
  }

  function restoreInputFocusAfterRender(id, options = {}) {
    window.requestAnimationFrame(() => {
      focusInputById(id, options);
      window.requestAnimationFrame(() => focusInputById(id, options));
    });
  }


  function focusWikiFolderDraftName() {
    const focus = () => {
      const input = document.getElementById('wikiFolderDraftName');
      focusInputById('wikiFolderDraftName', { start: input?.value?.length, end: input?.value?.length });
    };
    focus();
    window.requestAnimationFrame(() => {
      focus();
    });
  }

  function unmountWikiMarkdownHosts(root) {
    if (!root || typeof window.ChatMarkdownViewer?.unmountMarkdown !== 'function') return;
    root.querySelectorAll('[data-wiki-markdown-doc], [data-wiki-change-set-preview]').forEach((host) => {
      window.ChatMarkdownViewer.unmountMarkdown(host);
    });
  }

  function normalizeWikiReaderHeading(value) {
    const entities = {
      '&amp;': '&',
      '&lt;': '<',
      '&gt;': '>',
      '&quot;': '"',
      '&#39;': "'"
    };
    return String(value || '')
      .normalize('NFKC')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\\([\\`*_{}\[\]()#+\-.!])/g, '$1')
      .replace(/[`*_~]/g, '')
      .replace(/&(amp|lt|gt|quot|#39);/g, (entity) => entities[entity] || entity)
      .replace(/\s+/g, ' ')
      .trim()
      .toLocaleLowerCase();
  }

  function wikiReaderPresentationMarkdown(doc) {
    const markdown = String(doc?.body_markdown || '');
    const firstH1 = markdown.match(/^[ \t]{0,3}#(?!#)[ \t]+([^\r\n]+)[ \t]*$/m);
    if (!firstH1) return markdown;
    const headingText = String(firstH1[1] || '').replace(/[ \t]+#+[ \t]*$/, '');
    const displayedTitle = wikiPageDisplayTitle(doc);
    if (!normalizeWikiReaderHeading(headingText)
      || normalizeWikiReaderHeading(headingText) !== normalizeWikiReaderHeading(displayedTitle)) {
      return markdown;
    }
    const start = firstH1.index || 0;
    let end = start + firstH1[0].length;
    if (markdown.slice(end, end + 2) === '\r\n') end += 2;
    else if (markdown[end] === '\n') end += 1;
    return `${markdown.slice(0, start)}${markdown.slice(end)}`;
  }


  function renderWikiMarkdownHosts(root) {
    if (!root) return;
    root.querySelectorAll('[data-wiki-markdown-doc]').forEach((host) => {
      const doc = tree.docByPath(host.dataset.wikiMarkdownDoc);
      const markdown = wikiReaderPresentationMarkdown(doc);
      if (window.ChatMarkdownViewer?.renderMarkdown) {
        window.ChatMarkdownViewer.renderMarkdown(host, {
          content: markdown,
          assetOwner: doc?.id ? {docId: doc.id} : null,
          emptyText: '본문이 없습니다.',
          citations: buildMarkdownCitationMap(markdown),
          messageKey: String(doc?.path || host.dataset.wikiMarkdownDoc || 'wiki-doc')
        });
        return;
      }
      host.innerHTML = markdown.trim()
        ? `<pre class="knowledge-code-block wiki-markdown-fallback">${esc(markdown)}</pre>`
        : '<p class="empty-note">본문이 없습니다.</p>';
    });
    root.querySelectorAll('[data-wiki-change-set-preview]').forEach((host) => {
      review.renderChangeSetPreview(host);
    });
  }

  function setKnowledgeDetailHtml(detail, html) {
    if (!detail) return;
    unmountWikiMarkdownHosts(detail);
    detail.innerHTML = html;
    renderWikiMarkdownHosts(detail);
    const reader = detail.querySelector('.wiki-page-detail-layout');
    const path = String(detail.querySelector('[data-wiki-markdown-doc]')?.dataset.wikiMarkdownDoc || '');
    if (reader && path) {
      requestAnimationFrame(() => {
        const scrollTop = library.readerScrollFor(path);
        reader.scrollTop = scrollTop;
        requestAnimationFrame(() => {
          reader.scrollTop = scrollTop;
        });
      });
    }
  }


  function renderWikiPendingChangeSetsPanel() {
    const rows = (Array.isArray(state.wikiChangeSets) ? state.wikiChangeSets : [])
      .filter((row) => ['draft', 'draft_ready', 'conflict', 'pending'].includes(String(row?.status || 'draft').toLowerCase()))
      .slice(0, 8);
    if (!rows.length) return '';
    return `
      <details class="knowledge-rail-panel wiki-pending-change-sets">
        <summary><span>변경 검토</span><span class="wiki-status-badge accent compact">${esc(formatNumber(rows.length))}</span></summary>
        <div class="wiki-pending-change-list">
          ${rows.map((row) => `
            <button type="button" class="wiki-pending-change-link" data-wiki-open-change-set="${escAttr(row.id || '')}">
              <strong>${esc(row.summary || `${row.items?.length || 0}개 Wiki 변경`)}</strong>
              <span>${esc(row.sourcePath || row.items?.[0]?.targetPath || '')}</span>
            </button>
          `).join('')}
        </div>
      </details>
    `;
  }

  function renderWikiSystemMaintenancePanel() {
    const selected = tree.docByPath(state.wikiSelectedPath);
    const lintPath = selected?.layer === 'wiki' ? selected.path : '';
    return `
      <details class="knowledge-rail-panel knowledge-utility-drawer wiki-system-maintenance-panel">
        <summary><span>유지보수</span><span class="pill subtle">system</span></summary>
        <div class="toolbar wrap wiki-system-doc-actions knowledge-utility-actions">
          <button type="button" class="secondary slim-btn" data-wiki-edit-schema="1">Schema 편집</button>
          <button type="button" class="secondary slim-btn" data-wiki-open-system-doc="index.md">Index 보기</button>
          <button type="button" class="secondary slim-btn" data-wiki-open-system-doc="log.md">Log 보기</button>
          <button type="button" class="secondary slim-btn" data-wiki-run-lint="${escAttr(lintPath)}" ${lintPath ? '' : 'disabled'}>선택 Wiki lint</button>
        </div>
      </details>
    `;
  }

  function renderMaterializedDocEditor(materialized, options = {}) {
    const materializing = Boolean(options.materializing);
    if (materializing) {
      return `
        <section class="wiki-materialize-pane is-streaming" data-wiki-materialize-status="running" aria-live="polite" aria-busy="true">
          <div class="wiki-materialize-head">
            <div>
              <p class="eyebrow">LLM Wiki 생성</p>
              <h3>Wiki 구조를 정리하는 중…</h3>
            </div>
            <div class="toolbar wiki-materialize-running-actions">
              <span class="pill warning">실행 중</span>
              ${callbacks.canCancelMaterialize() ? '<button type="button" class="secondary" data-wiki-cancel-materialize="1">취소</button>' : ''}
            </div>
          </div>
          <div class="wiki-materialize-progress" aria-hidden="true"><span></span></div>
          <p class="panel-copy wiki-materialize-copy">기본 설정으로 원본을 Wiki에 맞게 구성하고 있습니다. 완료되면 검토 가능한 초안을 표시합니다.</p>
        </section>
      `;
    }
    const changeSetReview = review.renderChangeSetReview(materialized, { sourcePath: materialized?.document?.sourcePath || '' });
    if (changeSetReview) return changeSetReview;
    if (!materialized?.document) {
      return `
        <section class="wiki-materialize-pane muted">
          <div class="wiki-materialize-head">
            <div>
              <p class="eyebrow">LLM Wiki 생성</p>
              <h3>초안 없음</h3>
            </div>
          </div>
          <p class="panel-copy wiki-materialize-copy">LLM으로 Wiki 생성을 누르면 별도 설정 없이 기본값으로 생성하고, 원본 반영 검사 결과를 여기에 표시합니다.</p>
        </section>
      `;
    }
    const doc = materialized.document || {};
    const draftTitle = String(doc.title || '').trim() || 'Wiki 초안';
    return `
      <section class="wiki-materialize-pane" data-wiki-materialized-doc="${escAttr(doc.sourcePath || '')}">
        <div class="wiki-materialize-head">
          <div>
            <p class="eyebrow">LLM 정리본</p>
            <h3>${esc(draftTitle)}</h3>
          </div>
        </div>
        <section class="wiki-materialize-change">
          <div class="field-grid two">
            <label class="field">
              <span>Wiki Path</span>
              <input class="wiki-materialize-target" value="${escAttr(doc.targetPath || '')}" readonly placeholder="wiki/sources/topic.md" />
            </label>
            <label class="field">
              <span>제목</span>
              <input class="wiki-materialize-title" value="${escAttr(doc.title || '')}" />
            </label>
            <label class="field">
              <span>Type</span>
              <input class="wiki-materialize-type" value="${escAttr(doc.type || editor.typeFromPath(doc.targetPath || ''))}" />
            </label>
            <label class="field">
              <span>Category</span>
              <input class="wiki-materialize-category" value="${escAttr(doc.category || doc.type || editor.typeFromPath(doc.targetPath || ''))}" list="wikiCategoryOptionsList" />
            </label>
            <label class="field">
              <span>태그</span>
              <input class="wiki-materialize-tags" value="${escAttr(Array.isArray(doc.tags) ? doc.tags.join(', ') : '')}" />
            </label>
            <label class="field">
              <span>요약</span>
              <input class="wiki-materialize-summary" value="${escAttr(doc.summary || '')}" />
            </label>
          </div>
          <section class="knowledge-markdown-section wiki-materialize-markdown-section" aria-label="Wiki 정리본">
            <div class="knowledge-markdown-head">
              <span>정리본</span>
              <span class="pill subtle">Editor</span>
            </div>
            <textarea class="wiki-materialize-body-editor" data-wiki-materialized-body="${escAttr(doc.sourcePath || '')}" spellcheck="false">${esc(doc.bodyMarkdown || '')}</textarea>
          </section>
        </section>
        <div class="toolbar wrap wiki-materialize-actions">
          <button type="button" data-wiki-save-materialized-doc="${escAttr(doc.sourcePath || '')}">정리된 내용을 Wiki로 저장</button>
        </div>
      </section>
    `;
  }

  function renderWikiSourceReadHeader(doc) {
    const title = wikiSourceDisplayTitle(doc);
    return `
      <header class="wiki-source-read-header">
        <div class="wiki-source-title-block">
          ${editor.renderMobileBackButton()}
          <div>
            <p class="eyebrow">원본 자료</p>
            <h2>${esc(title)}</h2>
            ${doc.summary ? `<p class="panel-copy">${esc(doc.summary)}</p>` : ''}
          </div>
        </div>
        <div class="toolbar wrap wiki-source-read-meta">
          ${editor.renderFreshnessBadge(doc)}
          ${editor.renderManagementBadge(doc)}
          <span class="pill subtle">${esc(doc.path || '-')}</span>
          <span class="pill subtle">${esc(`버전 ${doc.revision || doc.source_revision || 1}`)}</span>
          <span class="pill subtle">${esc(safeDateLabel(doc.updated_at))}</span>
        </div>
      </header>
    `;
  }

  function renderWikiDocContextSection(title, count, bodyHtml) {
    const countText = count == null ? '' : String(count);
    return `
      <section class="wiki-context-section">
        <div class="wiki-context-section-head">
          <span>${esc(title)}</span>
          ${countText ? `<span class="pill subtle">${esc(countText)}</span>` : ''}
        </div>
        <div class="wiki-context-section-body">
          ${bodyHtml}
        </div>
      </section>
    `;
  }

  function renderWikiDocContextPanel(doc) {
    const sourceLinks = editor.docSourceLinks(doc);
    const outlinks = wikiDocOutlinks(doc);
    const backlinks = wikiDocBacklinks(doc);
    const tags = Array.isArray(doc?.tags) ? doc.tags.filter(Boolean) : [];
    const sourceLinksHtml = sourceLinks.length
      ? `<div class="wiki-inspector-list">${sourceLinks.map((link) => `
          <button type="button" class="wiki-inspector-link" data-wiki-open-source="${escAttr(link.raw_path)}">
            <strong>${esc(link.title || link.raw_path)}</strong>
            <span>${esc([link.raw_path, link.raw_revision ? `rev ${link.raw_revision}` : ''].filter(Boolean).join(' / '))}</span>
            <span class="wiki-inspector-statuses">${editor.renderFreshnessBadge(link.raw || link, { compact: true })}</span>
          </button>
        `).join('')}</div>`
      : '<p class="empty-note compact">No source links</p>';
    const backlinksHtml = backlinks.length
      ? `<div class="wiki-inspector-list">${backlinks.map((row) => `
          <button type="button" class="wiki-inspector-link" data-wiki-select-doc="${escAttr(row.path)}">
            <strong>${esc(row.title || row.path)}</strong>
            <span>${esc(row.path)}</span>
          </button>
        `).join('')}</div>`
      : '<p class="empty-note compact">No backlinks</p>';
    const outlinksHtml = outlinks.length
      ? `<div class="wiki-inspector-list">${outlinks.map((link) => `
          <button type="button" class="wiki-inspector-link" data-wiki-select-doc="${escAttr(link.target)}">
            <strong>${esc(link.label || link.target)}</strong>
            <span>${esc(link.target)}</span>
          </button>
        `).join('')}</div>`
      : '<p class="empty-note compact">No outlinks</p>';
    const tagsHtml = `
      <div class="toolbar wrap wiki-inspector-tags">
        ${renderWikiInlineTags(doc.tags, { clickable: true })}
      </div>
    `;
    const metaHtml = `
      <dl class="wiki-inspector-meta">
        <dt>Path</dt><dd>${esc(doc.path || '-')}</dd>
        <dt>Category</dt><dd>${esc(tree.pageCategory(doc))}</dd>
        <dt>Type</dt><dd>${esc(doc.type || '-')}</dd>
        <dt>Revision</dt><dd>${esc(String(doc.revision || 1))}</dd>
        <dt>Freshness</dt><dd>${esc(WIKI_FRESHNESS_META[editor.docFreshnessStatus(doc)]?.label || editor.docFreshnessStatus(doc))}</dd>
        <dt>Management</dt><dd>${esc(WIKI_MANAGEMENT_META[editor.docManagementMode(doc)]?.label || editor.docManagementMode(doc))}</dd>
        <dt>Updated</dt><dd>${esc(safeDateLabel(doc.updated_at))}</dd>
      </dl>
    `;
    const summaryPills = [
      ['Sources', sourceLinks.length],
      ['Backlinks', backlinks.length],
      ['Outlinks', outlinks.length],
      ['Tags', tags.length]
    ].map(([label, count]) => `<span class="pill subtle">${esc(`${label} ${count}`)}</span>`).join('');
    return `
      <details class="wiki-context-panel">
        <summary>
          <span>Wiki Context</span>
          <span class="wiki-context-summary">${summaryPills}</span>
        </summary>
        <div class="wiki-context-grid">
          ${renderWikiDocContextSection('Source Links', sourceLinks.length, sourceLinksHtml)}
          ${renderWikiDocContextSection('Backlinks', backlinks.length, backlinksHtml)}
          ${renderWikiDocContextSection('Outlinks', outlinks.length, outlinksHtml)}
          ${renderWikiDocContextSection('Tags', tags.length, tagsHtml)}
          ${renderWikiDocContextSection('Page Meta', null, metaHtml)}
        </div>
      </details>
    `;
  }

  function wikiLintSummaryText(result, findings) {
    if (!result) return 'Source 연결, freshness, schema, evidence와 끊어진 링크를 점검합니다.';
    if (typeof result.summary === 'string' && result.summary.trim()) return result.summary.trim();
    if (result.summary && typeof result.summary === 'object') {
      const parts = Object.entries(result.summary)
        .filter(([, value]) => Number(value) > 0)
        .map(([key, value]) => `${key} ${formatNumber(value)}`);
      if (parts.length) return parts.join(' · ');
    }
    return findings.length ? `${findings.length}개 점검 항목` : '문제를 찾지 못했습니다.';
  }

  function renderWikiLintPanel(doc) {
    const pathValue = String(doc?.path || '').trim();
    if (!pathValue) return '';
    const result = state.wikiLintByPath?.[pathValue] || null;
    const findings = callbacks.lintFindings(result);
    const loading = Boolean(state.wikiLintLoadingPaths?.[pathValue]);
    const summary = wikiLintSummaryText(result, findings);
    return `
      <details class="wiki-maintenance-panel wiki-lint-panel" ${result ? 'open' : ''}>
        <summary><span>Wiki lint</span>${result ? `<span class="wiki-status-badge ${findings.length ? 'warning' : 'good'} compact">${esc(findings.length ? `${findings.length} findings` : 'clean')}</span>` : ''}</summary>
        <div class="wiki-maintenance-panel-body">
          <div class="wiki-maintenance-head">
            <p class="panel-copy">${esc(summary)}</p>
            <button type="button" class="secondary slim-btn" data-wiki-run-lint="${escAttr(pathValue)}" ${loading ? 'disabled' : ''}>${loading ? '검사 중' : 'Lint 실행'}</button>
          </div>
          ${findings.length ? `<div class="wiki-lint-findings">${findings.map((finding, index) => {
            const severity = String(finding?.severity || finding?.level || 'warning').toLowerCase();
            const message = String(finding?.message || finding?.title || finding?.code || `Finding ${index + 1}`);
            const detail = String(finding?.detail || finding?.description || finding?.path || '');
            const findingPath = String(finding?.path || finding?.targetPath || finding?.target_path || '').trim();
            return `<article class="wiki-lint-finding ${escAttr(severity)}"><div><strong>${esc(message)}</strong>${detail ? `<span>${esc(detail)}</span>` : ''}</div>${findingPath ? `<button type="button" class="secondary slim-btn" data-wiki-open-lint-finding="${escAttr(findingPath)}">문서 열기</button>` : ''}</article>`;
          }).join('')}</div>` : ''}
        </div>
      </details>
    `;
  }

  function wikiSourceLinkIsStale(link) {
    const linkedRevision = Number(link?.raw_revision || link?.source_revision || 0);
    const currentRevision = Number(link?.current_raw_revision || link?.raw?.source_revision || linkedRevision || 0);
    const linkedHash = String(link?.raw_hash || link?.source_hash || '').trim();
    const currentHash = String(link?.current_raw_hash || link?.raw?.content_hash || linkedHash).trim();
    return (linkedRevision > 0 && currentRevision > 0 && linkedRevision !== currentRevision)
      || Boolean(linkedHash && currentHash && linkedHash !== currentHash);
  }

  function wikiDocumentHeadings(doc) {
    return wikiReaderPresentationMarkdown(doc)
      .split(/\r?\n/)
      .map((line) => line.match(/^(#{1,4})\s+(.+)$/))
      .filter(Boolean)
      .map((match) => ({ depth: match[1].length, label: match[2].replace(/\s+#+\s*$/, '').trim() }));
  }

  function wikiReadingMinutes(doc) {
    const text = String(doc?.body_markdown || doc?.body_text || '').replace(/[#*_`>\[\]()|-]/g, ' ');
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.ceil(wordCount / 250));
  }

  function renderWikiReaderBreadcrumb(doc) {
    const pathParts = String(doc?.path || '')
      .split('/')
      .filter(Boolean)
      .slice(1, -1);
    if (!pathParts.length) return '';
    return `<nav class="wiki-reader-breadcrumb" aria-label="문서 경로">${pathParts.map((part, index) => `
      <span class="wiki-reader-breadcrumb-item${index === pathParts.length - 1 ? ' current' : ''}">${esc(part)}</span>
    `).join('')}</nav>`;
  }

  function renderWikiDocumentInfoDrawer(doc) {
    if (!state.wikiDocumentInfoDrawerOpen) return '';
    const headings = wikiDocumentHeadings(doc);
    return `
      <div class="wiki-drawer-layer is-open" data-wiki-drawer-layer="document-info">
        <button type="button" class="wiki-drawer-backdrop" data-wiki-close-overlays aria-label="문서 정보 닫기"></button>
        <aside class="wiki-context-drawer wiki-document-info-drawer" role="complementary" aria-label="문서 정보">
          <header class="wiki-context-drawer-head">
            <div><p class="eyebrow">DOCUMENT</p><h3>문서 정보</h3></div>
            <button type="button" class="secondary slim-btn" data-wiki-close-overlays>닫기</button>
          </header>
          ${renderWikiDocContextPanel(doc)}
          <section class="wiki-context-section">
            <div class="wiki-context-section-head"><strong>문서 위치</strong></div>
            <dl class="wiki-inspector-meta">
              <div><dt>Path</dt><dd>${esc(doc.path || '')}</dd></div>
              <div><dt>Revision</dt><dd>${esc(String(doc.revision || 1))}</dd></div>
            </dl>
          </section>
          <section class="wiki-context-section">
            <div class="wiki-context-section-head"><strong>목차</strong><span>${esc(String(headings.length))}</span></div>
            <nav class="wiki-outline-list" aria-label="Wiki 문서 목차">
              ${headings.map((heading, index) => `<button type="button" class="wiki-outline-link depth-${escAttr(String(heading.depth))}" data-wiki-scroll-heading="${escAttr(String(index))}">${esc(heading.label)}</button>`).join('') || '<p class="empty-note">표시할 제목이 없습니다.</p>'}
            </nav>
          </section>
          ${renderWikiLintPanel(doc)}
        </aside>
      </div>
    `;
  }

  function renderWikiReaderUtility(doc) {
    const headings = wikiDocumentHeadings(doc);
    const sourceLinks = editor.docSourceLinks(doc);
    const links = wikiDocOutlinks(doc).filter((row) => String(row?.target || '').startsWith('wiki/'));
    const backlinks = wikiDocBacklinks(doc);
    const activeTab = ['outline', 'sources', 'related'].includes(String(state.knowledgeReaderContextTab || ''))
      ? state.knowledgeReaderContextTab
      : 'sources';
    const tabButton = (key, label, count) => `<button type="button" role="tab" id="knowledgeContextTab-${escAttr(key)}" data-knowledge-context-tab="${escAttr(key)}" aria-selected="${activeTab === key ? 'true' : 'false'}" tabindex="${activeTab === key ? '0' : '-1'}">${esc(label)} <span>${esc(formatNumber(count))}</span></button>`;
    let panel = '';
    if (activeTab === 'outline') {
      panel = `<nav class="knowledge-reader-outline" aria-label="Wiki 문서 목차">${headings.map((heading, index) => `<button type="button" class="depth-${escAttr(String(heading.depth))}" data-wiki-scroll-heading="${escAttr(String(index))}">${esc(heading.label)}</button>`).join('') || '<p class="knowledge-utility-empty">표시할 목차가 없습니다.</p>'}</nav>`;
    } else if (activeTab === 'sources') {
      panel = `<div class="knowledge-source-evidence-list">${sourceLinks.map((link, index) => {
        const path = String(link?.raw_path || link?.source_path || '');
        const title = String(link?.title || link?.raw?.title || callbacks.pathLeaf(path) || `Source ${index + 1}`);
        const stale = wikiSourceLinkIsStale(link);
        return `<button type="button" id="knowledgeSource-${index}" data-wiki-open-source="${escAttr(path)}"><span class="knowledge-source-index">S${index + 1}</span><span><strong>${esc(title)}</strong><small>${esc(path || '연결된 Source')}</small><em class="${stale ? 'warning' : 'good'}">${stale ? '갱신 필요' : '최신'}</em></span></button>`;
      }).join('') || '<p class="knowledge-utility-empty">연결된 Source가 없습니다.</p>'}</div>`;
    } else {
      const related = [
        ...links.map((row) => ({ path: row.target, title: row.title || row.target, relation: 'Outlink' })),
        ...backlinks.map((row) => ({ path: row.path, title: row.title || row.path, relation: 'Backlink' }))
      ].filter((row) => row.path);
      panel = `<div class="knowledge-related-wiki-list">${related.map((row) => `<button type="button" data-wiki-open-linked-wiki="${escAttr(row.path)}">${icon('file-text')}<span><strong>${esc(row.title)}</strong><small>${esc(row.relation)}</small></span></button>`).join('') || '<p class="knowledge-utility-empty">연결된 Wiki가 없습니다.</p>'}</div>`;
    }
    return `
      <div class="knowledge-utility-content knowledge-reader-utility">
        <div class="knowledge-context-tabs" role="tablist" aria-label="Wiki 문맥">
          ${tabButton('outline', '목차', headings.length)}
          ${tabButton('sources', '출처', sourceLinks.length)}
          ${tabButton('related', '관련 Wiki', links.length + backlinks.length)}
        </div>
        <section class="knowledge-utility-section knowledge-context-panel" role="tabpanel" aria-labelledby="knowledgeContextTab-${escAttr(activeTab)}">
          ${panel}
        </section>
        ${catalog.askBlock?.('현재 Wiki') || ''}
        <details class="knowledge-reader-maintenance" ${state.wikiLintByPath?.[doc.path] || state.wikiLintLoadingPaths?.[doc.path] ? 'open' : ''}><summary>문서 관리</summary>${renderWikiLintPanel(doc)}</details>
      </div>
    `;
  }

  function renderWikiReadDetail(doc) {
    const sourceLinks = editor.docSourceLinks(doc);
    const canEdit = tree.canEditDoc(doc);
    const canDelete = tree.canDeleteDoc(doc);
    const title = wikiPageDisplayTitle(doc);
    const sourceStale = editor.docFreshnessStatus(doc) === 'needs_refresh' || sourceLinks.some(wikiSourceLinkIsStale);
    const editActionHtml = canEdit
      ? `<button type="button" class="secondary wiki-reader-edit-action" data-wiki-direct-edit="${escAttr(doc.path)}" data-wiki-edit-doc="${escAttr(doc.path)}" aria-label="${escAttr(`${title} 편집`)}">${icon('pencil')}<span>편집</span></button>`
      : '';
    const favorite = library.isFavorite?.(doc.path) || false;
    const favoriteActionHtml = `<button type="button" class="secondary wiki-reader-favorite-action${favorite ? ' active' : ''}" data-wiki-toggle-favorite="${escAttr(doc.path)}" aria-pressed="${favorite ? 'true' : 'false'}">${icon('star')}<span>${favorite ? '즐겨찾기됨' : '즐겨찾기'}</span></button>`;
    const statusHtml = `${editor.renderFreshnessBadge(doc)}${editor.renderManagementBadge(doc)}`;
    const moreActionsHtml = [
      canEdit ? `<button type="button" class="secondary" data-wiki-ai-edit="${escAttr(doc.path)}">AI로 수정</button>` : '',
      `<button type="button" class="secondary" data-wiki-new-page="1">새 Wiki</button>`,
      tree.renderMoveControl(doc),
      `<button type="button" class="secondary" data-wiki-run-lint="${escAttr(doc.path)}">Lint 실행</button>`,
      canDelete ? `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(doc.path)}">삭제</button>` : ''
    ].filter(Boolean).join('');
    const actionsHtml = moreActionsHtml ? `
        <details class="wiki-reader-more-actions">
          <summary>관리</summary>
          <div class="wiki-reader-more-popover">${moreActionsHtml}</div>
        </details>
      ` : '';
    return `
      <article class="knowledge-editor-panel knowledge-editor-canvas knowledge-detail-card wiki-page-detail-card wiki-document-canvas">
        <div class="wiki-page-detail-layout">
          <main class="wiki-page-main">
            <div class="wiki-reader-content">
              <button type="button" class="knowledge-reader-back" data-knowledge-back-catalog><span aria-hidden="true">←</span><span>${ragSearch?.active() ? 'RAG 검색 결과로' : state.knowledgeNavKey === 'collection' ? `${esc(catalog.collectionLabel?.(state.knowledgeActiveCollectionPath, true) || '컬렉션')}으로` : '전체 지식으로'}</span></button>
              ${renderWikiReaderBreadcrumb(doc)}
              <header class="wiki-page-header">
                <div class="wiki-page-title-block">
                  ${editor.renderMobileBackButton()}
                  <div class="wiki-page-title-copy">
                    <div class="wiki-page-title-line">
                      <h2>${esc(title)}</h2>
                    </div>
                    <p class="knowledge-reader-meta"><span>최종 업데이트 ${esc(wikiDateOnlyLabel(doc.updated_at))}</span><i aria-hidden="true">·</i><span>연결된 출처 ${esc(formatNumber(sourceLinks.length))}</span><i aria-hidden="true">·</i><span>읽는 데 ${esc(formatNumber(wikiReadingMinutes(doc)))}분</span></p>
                    ${doc.summary ? `<p class="panel-copy">${esc(doc.summary)}</p>` : ''}
                  </div>
                </div>
                <div class="toolbar wrap wiki-page-header-badges">${statusHtml}${favoriteActionHtml}${editActionHtml}${actionsHtml}</div>
              </header>
              ${sourceStale ? `
                <div class="wiki-source-change-banner" role="status">
                  <span>연결된 Source가 변경되었습니다. Wiki에는 자동 반영되지 않습니다.</span>
                  ${sourceLinks[0]?.raw_path ? `<button type="button" class="secondary slim-btn" data-wiki-direct-page-from-source="${escAttr(sourceLinks[0].raw_path)}">변경 검토</button>` : ''}
                </div>
              ` : ''}
              <section class="knowledge-markdown-section wiki-page-markdown-section" aria-label="Wiki 본문">
                <div class="wiki-markdown-render-host" data-wiki-markdown-doc="${escAttr(doc.path || '')}"></div>
              </section>
              ${state.wikiAiDrafts?.[doc.path] ? review.renderChangeSetReview(state.wikiAiDrafts[doc.path], { sourcePath: sourceLinks[0]?.raw_path || '' }) : ''}
            </div>
          </main>
        </div>
      </article>
    `;
  }

  function renderWikiEditorDetail(doc, options = {}) {
    const createMode = Boolean(options.createMode);
    const path = String(doc.path || '');
    const propertiesOpen = Boolean(state.wikiEditorPropertiesOpen);
    const canEditPath = createMode || (!tree.isGeneratedPath(path) && !tree.isAdminSystemPath(path));
    const category = tree.pageCategory(doc);
    const managementMode = editor.docManagementMode(doc);
    return `
      <article class="knowledge-editor-panel wiki-focused-editor" aria-label="${createMode ? '새 Wiki 작성' : 'Wiki 편집'}" data-properties-open="${propertiesOpen}">
        <header class="wiki-editor-heading">
          <label class="field wiki-editor-title-field">
            <span>${createMode ? '새 Wiki 제목' : 'Wiki 제목'}</span>
            <input id="wikiDetailTitle" value="${escAttr(doc.title || '')}" placeholder="제목을 입력하세요" />
          </label>
          <button type="button" class="secondary" data-wiki-editor-properties-toggle aria-expanded="${propertiesOpen}" aria-controls="wikiEditorProperties">문서 정보</button>
        </header>
        <div class="wiki-editor-workspace">
          ${editor.renderDocBody(doc, { editable: true })}
          <aside id="wikiEditorProperties" class="wiki-editor-properties" aria-label="Wiki 문서 정보" ${propertiesOpen ? '' : 'hidden'}>
            <div class="wiki-editor-properties-heading">
              <h3>문서 정보</h3>
              <button type="button" class="secondary slim-btn" data-wiki-editor-properties-close aria-label="문서 정보 닫기">×</button>
            </div>
            <div class="wiki-editor-properties-fields">
              <label class="field">
                <span>요약</span>
                <input id="wikiDetailSummary" value="${escAttr(doc.summary || '')}" />
              </label>
              <label class="field">
                <span>태그</span>
                <input id="wikiDetailTags" value="${escAttr(Array.isArray(doc.tags) ? doc.tags.join(', ') : '')}" />
              </label>
              <label class="field">
                <span>관리 방식</span>
                <select id="wikiDetailManagementMode">
                  <option value="llm_managed" ${managementMode === 'llm_managed' ? 'selected' : ''}>LLM 관리</option>
                  <option value="human_curated" ${managementMode === 'human_curated' ? 'selected' : ''}>사람 관리</option>
                  <option value="hybrid" ${managementMode === 'hybrid' ? 'selected' : ''}>혼합 관리</option>
                </select>
              </label>
              <label class="field">
                <span>문서 경로</span>
                <input id="wikiDetailPath" value="${escAttr(path)}" ${canEditPath ? '' : 'readonly'} placeholder="${createMode ? '제목으로 자동 생성됩니다' : 'wiki/topic.md'}" />
              </label>
              <label class="field">
                <span>유형</span>
                <input id="wikiDetailType" value="${escAttr(doc.type || editor.typeFromPath(path) || 'source_summary')}" />
              </label>
              <label class="field">
                <span>카테고리</span>
                <input id="wikiDetailCategory" value="${escAttr(category)}" list="wikiCategoryOptionsList" />
                <datalist id="wikiCategoryOptionsList">${tree.renderCategoryOptions(category)}</datalist>
              </label>
              <label class="field">
                <span>목록 순서</span>
                <input id="wikiDetailSortOrder" type="number" min="0" step="1" value="${escAttr(String(tree.sortOrder(doc)))}" />
              </label>
            </div>
            <aside class="wiki-human-edit-notice" data-wiki-human-edit-notice>
              <strong>직접 편집</strong>
              <span>연결된 Source와 근거는 유지됩니다. 사실을 수정했다면 Source도 갱신하고 관리 방식을 확인하세요.</span>
            </aside>
            ${createMode ? '' : renderWikiDocRelations(doc)}
            ${!createMode && tree.canDeleteDoc(doc) ? `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(path)}">Wiki 삭제</button>` : ''}
          </aside>
        </div>
        <footer class="wiki-editor-actions">
          <span class="wiki-editor-location" title="${escAttr(path)}">${esc(path || '새 Wiki 작성')}</span>
          <button type="button" class="secondary" data-wiki-cancel-edit="${escAttr(path || '1')}">취소</button>
          ${createMode
            ? '<button type="button" data-wiki-create-doc="1">Wiki 저장</button>'
            : `<button type="button" data-wiki-save-doc="${escAttr(path)}">저장</button>`}
        </footer>
      </article>`;
  }

  function renderWikiDocDetail(doc, options = {}) {
    const createMode = Boolean(options.createMode);
    const rawCreateMode = Boolean(options.rawCreateMode);
    if (!doc && !createMode) {
      return `
        <div class="knowledge-empty-state">
          <p class="eyebrow">LLM WIKI</p>
          <h2>항목을 선택하세요</h2>
          <p class="panel-copy">${esc(state.knowledgeTab === 'raw' ? 'Source를 선택하거나 새 Source를 추가하세요.' : 'Wiki를 선택하거나 새 Wiki를 직접 작성하세요.')}</p>
          <div class="toolbar wrap">
            ${state.knowledgeTab === 'raw'
              ? '<button type="button" data-wiki-new-raw="1">새 Source</button>'
              : '<button type="button" data-wiki-new-page="1">새 Wiki</button>'}
          </div>
        </div>
      `;
    }
    const docPath = String(doc?.path || '').trim();
    const cachedDoc = docPath ? state.wikiDocDetails?.[docPath] : null;
    const cachedBody = String(cachedDoc?.body_markdown || cachedDoc?.bodyMarkdown || cachedDoc?.body_text || '').trim();
    const docError = docPath ? String(state.wikiDocErrorByPath?.[docPath] || '').trim() : '';
    const inlineBody = String(doc?.body_markdown || doc?.bodyMarkdown || doc?.body_text || '').trim();
    const detailPending = !cachedDoc && !inlineBody;
    if (!createMode && docPath && (state.wikiDocLoadingPath === docPath || detailPending) && !cachedBody) {
      return `
        <section class="wiki-reader-skeleton" aria-busy="true" aria-label="문서 불러오는 중">
          <span></span><span></span><span></span><span></span><span></span>
        </section>
      `;
    }
    if (!createMode && docPath && docError) {
      return `
        <section class="wiki-document-error" role="alert">
          <strong>문서를 불러오지 못했습니다.</strong>
          <p>${esc(docError)}</p>
          <div class="toolbar wrap">
            <button type="button" data-wiki-retry-document="${escAttr(docPath)}">다시 시도</button>
            <button type="button" class="secondary" data-knowledge-open-document-list>문서 목록</button>
          </div>
        </section>
      `;
    }
    const createDraft = createMode && !rawCreateMode && state.wikiCreateDraft && typeof state.wikiCreateDraft === 'object'
      ? state.wikiCreateDraft
      : null;
    let currentDoc = doc || createDraft || {
      layer: rawCreateMode ? 'raw' : 'wiki',
      type: rawCreateMode ? 'source' : 'concept',
      category: rawCreateMode ? '' : state.wikiCategoryFilter !== 'all' ? state.wikiCategoryFilter : 'concept',
      sort_order: rawCreateMode ? 0 : tree.nextSortOrderForCategory(state.wikiCategoryFilter !== 'all' ? state.wikiCategoryFilter : 'concept'),
      path: '',
      title: '',
      summary: '',
      tags: [],
      body_markdown: '',
      revision: 1
    };
    const editorDraft = state.wikiEditorDraftKey === editor.editorSessionKey() && state.wikiEditorDraftPayload
      ? state.wikiEditorDraftPayload
      : null;
    if (editorDraft) {
      currentDoc = {
        ...currentDoc,
        path: editorDraft.path || currentDoc.path,
        title: editorDraft.title,
        type: editorDraft.type || currentDoc.type,
        category: editorDraft.category,
        management_mode: editorDraft.managementMode || currentDoc.management_mode,
        sort_order: editorDraft.sortOrder,
        summary: editorDraft.summary,
        tags: editorDraft.tags,
        body_markdown: editorDraft.bodyMarkdown
      };
    }
    const editable = Boolean(options.editable);
    const raw = currentDoc.layer === 'raw';
    if (!raw && !editable && !createMode) {
      return renderWikiReadDetail(currentDoc);
    }
    if (!raw && editable) return renderWikiEditorDetail(currentDoc, { createMode });
    const canMovePath = editable && currentDoc.layer === 'wiki' && !tree.isGeneratedPath(currentDoc.path) && !tree.isAdminSystemPath(currentDoc.path);
    const canEditPath = createMode || canMovePath;
    const categoryValue = tree.pageCategory(currentDoc);
    const managementModeValue = editor.docManagementMode(currentDoc);
    const currentPath = String(currentDoc.path || '').trim();
    const materializing = raw && !createMode && Boolean(currentPath) && String(state.wikiMaterializingPath || '') === currentPath;
    const materializedDoc = raw && !createMode ? review.activeMaterializedDocForRaw(currentDoc.path) : null;
    const showDocMetaFields = !raw || editable || createMode;
    const detailEyebrow = createMode ? raw ? '' : 'NEW WIKI' : raw ? '' : currentDoc.path === 'schema.md' ? 'SCHEMA' : 'WIKI';
    const detailTitle = createMode ? raw ? '새 원본' : 'Wiki 문서' : raw ? wikiSourceDisplayTitle(currentDoc) : currentDoc.title || currentDoc.path;
    const fieldsHtml = `
      ${showDocMetaFields ? `
        <div class="field-grid two">
          ${raw && createMode ? `
            <label class="field">
              <span>폴더</span>
              <select id="wikiDetailFolder">
                ${tree.renderFolderOptions('raw', state.wikiEditorDraftFolder || tree.parentFolderPathForDoc(currentDoc.path, 'raw') || 'raw')}
              </select>
            </label>
          ` : ''}
          <label class="field">
            <span>제목</span>
            <input id="wikiDetailTitle" value="${escAttr(currentDoc.title || '')}" ${editable ? '' : 'readonly'} />
          </label>
          ${raw ? '' : `
            <label class="field">
              <span>관리 방식</span>
              <select id="wikiDetailManagementMode" ${editable ? '' : 'disabled'}>
                <option value="llm_managed" ${managementModeValue === 'llm_managed' ? 'selected' : ''}>LLM 관리</option>
                <option value="human_curated" ${managementModeValue === 'human_curated' ? 'selected' : ''}>사람 관리</option>
                <option value="hybrid" ${managementModeValue === 'hybrid' ? 'selected' : ''}>혼합 관리</option>
              </select>
            </label>
          `}
          <label class="field">
            <span>태그</span>
            <input id="wikiDetailTags" value="${escAttr(Array.isArray(currentDoc.tags) ? currentDoc.tags.join(', ') : '')}" ${editable ? '' : 'readonly'} />
          </label>
        </div>
        <label class="field">
          <span>요약</span>
          <input id="wikiDetailSummary" value="${escAttr(currentDoc.summary || '')}" ${editable ? '' : 'readonly'} />
        </label>
        ${raw ? '' : `
          <details class="knowledge-advanced-details-panel wiki-editor-management-fields">
            <summary>문서 관리</summary>
            <div class="field-grid two">
              <label class="field">
                <span>Path</span>
                <input id="wikiDetailPath" value="${escAttr(currentDoc.path || '')}" ${canEditPath ? '' : 'readonly'} placeholder="wiki/topic.md" />
              </label>
              <label class="field">
                <span>Type</span>
                <input id="wikiDetailType" value="${escAttr(currentDoc.type || editor.typeFromPath(currentDoc.path) || 'source_summary')}" ${editable ? '' : 'readonly'} />
              </label>
              <label class="field">
                <span>카테고리</span>
                <input id="wikiDetailCategory" value="${escAttr(categoryValue)}" list="wikiCategoryOptionsList" ${editable ? '' : 'readonly'} />
                <datalist id="wikiCategoryOptionsList">
                  ${tree.renderCategoryOptions(categoryValue)}
                </datalist>
              </label>
              <label class="field">
                <span>Sidebar 순서</span>
                <input id="wikiDetailSortOrder" type="number" min="0" step="1" value="${escAttr(String(tree.sortOrder(currentDoc)))}" ${editable ? '' : 'readonly'} />
              </label>
            </div>
          </details>
        `}
      ` : ''}
      ${!raw && editable ? `
        <aside class="wiki-human-edit-notice" data-wiki-human-edit-notice>
          <strong>직접 편집</strong>
          <span>저장된 claim/evidence와 Source 연결은 유지됩니다. 사실을 바꾸는 편집이라면 Source도 함께 갱신하고 관리 방식을 혼합 관리로 두는 것을 권장합니다.</span>
        </aside>
      ` : ''}
      ${editor.renderDocBody(currentDoc, { editable })}
    `;
    const sourceSplit = raw && !createMode && (materializing || materializedDoc);
    const rawReadMode = raw && !editable && !createMode;
    const rawReadLayoutHtml = rawReadMode && !sourceSplit
      ? `
        <div class="wiki-source-body-content">
          ${renderWikiSourceReadHeader(currentDoc)}
          ${editor.renderDocActionStrip(currentDoc, { editable, createMode })}
          ${fieldsHtml}
        </div>
      `
      : '';
    const bodyContentHtml = sourceSplit
      ? `
        <div class="wiki-source-split-editor wiki-materialize-workflow">
          ${renderMaterializedDocEditor(materializedDoc, { materializing })}
          <details class="wiki-source-reference-details">
            <summary>
              <span>
                <strong>원본 보기</strong>
                <small>${esc(wikiSourceDisplayTitle(currentDoc))}</small>
              </span>
              <span class="pill subtle">Source</span>
            </summary>
            <section class="wiki-source-editor-pane">
              ${fieldsHtml}
            </section>
          </details>
        </div>
      `
      : rawReadLayoutHtml || `${fieldsHtml}${createMode || raw ? '' : renderWikiDocRelations(currentDoc)}`;
    const detailBodyHtml = bodyContentHtml;
    return `
      <article class="knowledge-editor-panel knowledge-editor-canvas knowledge-detail-card ${raw ? '' : 'wiki-document-canvas'} ${rawReadMode ? 'wiki-raw-detail-card' : ''} ${sourceSplit ? 'wiki-materialize-detail-card' : ''}">
        <div class="knowledge-detail-frame">
          <div class="knowledge-detail-scroll ${!raw && (editable || createMode) ? 'knowledge-editor-form' : ''}">
            ${rawReadMode ? '' : `<div class="knowledge-detail-topbar">
                ${editor.renderMobileBackButton()}
                ${raw ? '' : `<span class="pill subtle">${esc(currentDoc.type || 'wiki')}</span>`}
                ${raw ? '' : `<span class="pill subtle">${esc(createMode ? 'new page' : currentDoc.path || '')}</span>`}
              </div>`}
            ${
              rawReadMode
                ? ''
                : `
                  <div class="knowledge-editor-head">
                    <div>
                      ${detailEyebrow ? `<p class="eyebrow">${esc(detailEyebrow)}</p>` : ''}
                      <h2>${esc(detailTitle)}</h2>
                    </div>
                  </div>
                `
            }
            ${raw ? '' : `
              <div class="knowledge-detail-meta-row">
                ${editor.renderFreshnessBadge(currentDoc)}
                ${editor.renderManagementBadge(currentDoc)}
                <span class="knowledge-meta-pill">${esc(currentDoc.layer || '-')}</span>
                <span class="knowledge-meta-pill">${esc(currentDoc.type || '-')}</span>
                <span class="knowledge-meta-pill">${esc(categoryValue)}</span>
                <span class="knowledge-meta-pill">${esc(`order ${tree.sortOrder(currentDoc)}`)}</span>
                <span class="knowledge-meta-pill">${esc(`revision ${currentDoc.revision || currentDoc.source_revision || 1}`)}</span>
                <span class="knowledge-meta-pill">${esc(createMode ? 'new' : safeDateLabel(currentDoc.updated_at))}</span>
              </div>
            `}
            ${rawReadMode && !sourceSplit ? '' : !raw && (editable || createMode) ? '' : editor.renderDocActionStrip(currentDoc, { editable, createMode })}
            ${detailBodyHtml}
          </div>
          ${rawReadMode ? '' : `<div class="toolbar wrap knowledge-detail-actions knowledge-sticky-actions ${!raw && editable && !createMode ? 'wiki-editor-sticky-actions' : ''}">
            ${
              createMode
                ? raw
                  ? '<button type="button" data-wiki-create-raw="1">원본 저장</button><button type="button" class="secondary" data-wiki-cancel-edit="1">취소</button>'
                  : '<button type="button" data-wiki-create-doc="1">Wiki 저장</button><button type="button" class="secondary" data-wiki-cancel-edit="1">취소</button>'
                : editable
                  ? `<button type="button" data-wiki-save-doc="${escAttr(currentPath)}">저장</button><button type="button" class="secondary" data-wiki-cancel-edit="${escAttr(currentPath)}">취소</button>`
                  : tree.canEditDoc(currentDoc)
                    ? `<button type="button" data-wiki-edit-doc="${escAttr(currentDoc.path)}">수정</button>`
                    : ''
            }
            ${!createMode && raw && !editable ? `<button type="button" data-wiki-materialize="${escAttr(currentDoc.path)}" ${materializing ? 'disabled' : ''}>${materializing ? 'LLM Wiki 생성 중' : 'LLM으로 Wiki 생성'}</button><button type="button" class="secondary" data-wiki-direct-page-from-source="${escAttr(currentDoc.path)}">Wiki 변경안 만들기</button>` : ''}
            ${!createMode && tree.canDeleteDoc(currentDoc) ? `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(currentDoc.path)}">삭제</button>` : ''}
          </div>`}
        </div>
      </article>
    `;
  }

  function renderWikiDocRelations(doc) {
    const links = Array.isArray(doc?.links) && doc.links.length
      ? doc.links.map((link) => ({ target: link.target_path, label: link.link_text }))
      : wikiExtractLinks(doc?.body_markdown || '');
    const backlinks = Array.isArray(doc?.backlinks) && doc.backlinks.length
      ? doc.backlinks.map((link) => ({ path: link.from_path || link.from_doc_id, title: link.from_title || link.from_path || link.from_doc_id }))
      : tree.docs().filter((row) =>
        wikiExtractLinks(row.body_markdown || '').some((link) => link.target === doc.path)
      );
    if (!links.length && !backlinks.length) return '';
    return `
      <details class="knowledge-advanced-details-panel" open>
        <summary>링크와 백링크</summary>
        <div class="knowledge-advanced-grid">
          <article class="knowledge-advanced-fact">
            <span>Outlinks</span>
            <strong>${esc(String(links.length))}</strong>
          </article>
          <article class="knowledge-advanced-fact">
            <span>Backlinks</span>
            <strong>${esc(String(backlinks.length))}</strong>
          </article>
        </div>
        <div class="toolbar wrap">
          ${links.map((link) => `<span class="pill subtle">[[${esc(link.target)}]]</span>`).join('')}
          ${backlinks.map((row) => `<span class="pill subtle">from ${esc(row.path)}</span>`).join('')}
        </div>
      </details>
    `;
  }

  function renderKnowledgeLibrarySkeleton() {
    return `<div class="wiki-library-skeleton" aria-busy="true" aria-label="Knowledge 목록 불러오는 중">${Array.from({ length: 8 }, (_, index) => `<span style="--skeleton-index:${index}"></span>`).join('')}</div>`;
  }

  function renderWikiSearchResults(rows) {
    const results = library.searchResultRows?.(rows, state.wikiDocSearch) || [];
    if (!results.length) {
      return '<div id="knowledgeWikiSearchResults" class="wiki-search-empty" role="status"><strong>검색 결과가 없습니다.</strong><span>검색어를 바꾸거나 Escape로 문서 트리로 돌아가세요.</span></div>';
    }
    return `
      <div id="knowledgeWikiSearchResults" class="wiki-search-results" role="listbox" aria-label="Wiki 검색 결과">
        ${results.map((result, index) => `
          <button
            type="button"
            id="wikiSearchResult-${index}"
            class="wiki-search-result ${index === state.wikiSearchActiveIndex ? 'active' : ''}"
            role="option"
            aria-selected="${index === state.wikiSearchActiveIndex ? 'true' : 'false'}"
            data-wiki-search-result="${escAttr(result.path)}"
          >
            <strong>${esc(result.title)}</strong>
            <span class="wiki-search-result-path">${esc(result.path)}</span>
            <span class="wiki-search-result-snippet">${esc(result.snippet)}</span>
            <span class="wiki-search-result-tags">${result.tags.map((tag) => `#${esc(tag)}`).join(' ')}</span>
            ${editor.renderFreshnessBadge(result.row, { compact: true })}
          </button>
        `).join('')}
      </div>
    `;
  }

  function renderWikiExplorer(rows, filterActive) {
    const searchActive = Boolean(String(state.wikiDocSearch || '').trim());
    const activeDescendant = state.wikiSearchActiveIndex >= 0 ? `wikiSearchResult-${state.wikiSearchActiveIndex}` : '';
    return `
      <div class="knowledge-library-stack wiki-navigator-stack wiki-explorer ${tree.activeFolderDraft('wiki') || tree.activeFolderMoveDraft('wiki') ? 'has-folder-draft' : ''}">
        ${state.wikiLibraryLoading && !rows.length ? renderKnowledgeLibrarySkeleton() : ''}
        <header class="wiki-explorer-head">
          <div class="wiki-explorer-title-row">
            <strong>문서 목록</strong>
            <button type="button" class="secondary slim-btn wiki-explorer-collapse" data-wiki-toggle-explorer="collapse" aria-label="문서 목록 접기"><span class="wiki-ui-icon" aria-hidden="true">&#xE76B;</span></button>
          </div>
          <div class="wiki-explorer-search-row">
            <label class="wiki-explorer-search-field">
              <span class="wiki-ui-icon wiki-explorer-search-icon" aria-hidden="true">&#xE721;</span>
              <span class="sr-only">문서 검색</span>
              <input
                id="wikiExplorerSearch"
                data-wiki-search-input
                value="${escAttr(state.wikiDocSearchDraft)}"
                placeholder="문서 검색 · Enter로 실행"
                enterkeyhint="search"
                role="combobox"
                aria-autocomplete="none"
                aria-controls="knowledgeWikiSearchResults"
                aria-activedescendant="${activeDescendant}"
                aria-expanded="${String(searchActive)}"
              />
            </label>
            <details class="wiki-explorer-filter-details">
              <summary aria-label="문서 탐색 옵션"><span class="wiki-ui-icon" aria-hidden="true">&#xE71C;</span><span class="sr-only">문서 탐색 옵션${filterActive ? ' · 적용 중' : ''}</span></summary>
              <div class="wiki-explorer-filter-popover">
                ${tree.renderNavigatorFilters(rows)}
                <section class="wiki-explorer-management" aria-label="문서 관리">
                  <div class="wiki-explorer-compact-actions">
                    <button type="button" class="secondary slim-btn" data-wiki-add-folder="wiki" data-wiki-folder-layer="wiki">폴더</button>
                    ${tree.renderSelectionModeToggle('wiki')}
                    <button type="button" class="secondary slim-btn" data-wiki-refresh="all">새로고침</button>
                  </div>
                </section>
                ${renderWikiPendingChangeSetsPanel()}
                ${renderWikiSystemMaintenancePanel()}
              </div>
            </details>
          </div>
        </header>
        ${tree.renderFolderDraftPanel('wiki')}
        ${tree.renderFolderMovePanel('wiki')}
        ${tree.selectionModeEnabled('wiki') ? tree.renderBulkMoveBar('wiki') : ''}
        <section class="knowledge-list-section wiki-navigator-tree-section" aria-label="Wiki 문서 목록">
          ${searchActive
            ? renderWikiSearchResults(rows)
            : `<div class="wiki-structure-list">${tree.renderStructureList(rows, { layer: 'wiki', filterActive })}</div>`}
        </section>
      </div>
    `;
  }

  function renderSourceExplorer(rows, filterActive) {
    return `
      <div class="knowledge-library-stack wiki-source-stack ${tree.activeFolderDraft('raw') || tree.activeFolderMoveDraft('raw') ? 'has-folder-draft' : ''}">
        ${state.wikiLibraryLoading && !rows.length ? renderKnowledgeLibrarySkeleton() : ''}
        <div class="wiki-source-explorer-head">
          ${editor.renderRawToolbar()}
          <button type="button" class="secondary slim-btn" data-wiki-refresh="all">새로고침</button>
        </div>
        <div class="wiki-explorer-compact-actions">${tree.renderSelectionModeToggle('raw')}</div>
        ${tree.renderFolderDraftPanel('raw')}
        ${tree.renderFolderMovePanel('raw')}
        ${tree.selectionModeEnabled('raw') ? tree.renderBulkMoveBar('raw') : ''}
        <section class="knowledge-list-section wiki-source-tree-section" aria-label="Source 목록">
          <div class="wiki-structure-list">${tree.renderStructureList(rows, { layer: 'raw', filterActive })}</div>
        </section>
      </div>
    `;
  }

  function renderWikiKnowledgeWorkbench(sidebar, detail, utility) {
    if (!WIKI_TABS.has(String(state.knowledgeTab || ''))) state.knowledgeTab = 'wiki';
    let activeSelectedDoc = null;
    const globalSearch = document.getElementById('knowledgeGlobalSearch');
    if (globalSearch) {
      const wiki = state.knowledgeTab === 'wiki';
      const rag = wiki && ragSearch?.active();
      const inputId = wiki ? (rag ? 'knowledgeRagQuery' : 'wikiDocSearch') : 'wikiRawSearch';
      // Keep the live input mounted through result loading and other workbench renders.
      if (!globalSearch.querySelector(`#${inputId}`)) {
        globalSearch.innerHTML = wiki
          ? `<label class="field">${icon('search', 'knowledge-global-search-icon')}<span class="sr-only">Knowledge Base 검색</span><input id="wikiDocSearch" data-wiki-search-input placeholder="지식 검색 · 제목, 내용, 태그 · Enter" enterkeyhint="search" role="combobox" aria-autocomplete="none" aria-controls="knowledgeCatalogTable" /></label>`
          : `<label class="field">${icon('search', 'knowledge-global-search-icon')}<span class="sr-only">Source 검색</span><input id="wikiRawSearch" placeholder="원본 검색 · 제목, 내용, 태그 · Enter" enterkeyhint="search" /></label>`;
        if (wiki && ragSearch) {
          if (rag) globalSearch.innerHTML = ragSearch.inputHtml();
          globalSearch.insertAdjacentHTML('beforeend', '<button type="button" class="secondary" data-knowledge-search-clear title="검색을 종료하고 컬렉션 목록으로 돌아가기 (Esc)">검색 종료</button>');
          globalSearch.insertAdjacentHTML('beforeend', ragSearch.optionsHtml());
        }
      }
      const input = globalSearch.querySelector(`#${inputId}`);
      const draft = String((rag ? ragSearch.model().draft : wiki ? state.wikiDocSearchDraft : state.wikiRawSearchDraft) || '');
      if (input.value !== draft) input.value = draft;
      const clearButton = globalSearch.querySelector('[data-knowledge-search-clear]');
      if (clearButton) clearButton.hidden = !rag && !String(state.wikiDocSearch || '').trim() && !draft;
      if (wiki && !rag) {
        input.setAttribute('aria-activedescendant', state.wikiSearchActiveIndex >= 0 ? `wikiSearchResult-${state.wikiSearchActiveIndex}` : '');
        input.setAttribute('aria-expanded', String(Boolean(String(state.wikiDocSearch || '').trim()) && state.knowledgeSurface === 'catalog'));
      }
      globalSearch.classList.remove('hidden');
    }

    sidebar.innerHTML = catalog.navigation?.() || '';
    utility.innerHTML = '';

    if (state.knowledgeTab === 'raw') {
      const filterActive = tree.filterModeActive('raw');
      if (filterActive) callbacks.ensureFilterDocs('raw');
      const rows = tree.filteredRawDocs();
      const selected = state.wikiEditorMode === 'createRaw' ? null : selectedWikiDocForTab('raw', rows);
      activeSelectedDoc = selected;
      state.knowledgeSurface = state.wikiEditorMode === 'createRaw' || state.wikiEditorMode === 'edit' ? 'editor' : 'reader';
      const sourceDetail = state.wikiEditorMode === 'createRaw'
        ? renderWikiDocDetail(null, { editable: true, createMode: true, rawCreateMode: true })
        : renderWikiDocDetail(selected, {
          editable: state.wikiEditorMode === 'edit' && String(state.wikiEditingPath || '') === String(selected?.path || '')
        });
      setKnowledgeDetailHtml(detail, `<div class="knowledge-source-workspace"><aside id="knowledgeSourceExplorer">${renderSourceExplorer(rows, filterActive)}</aside><button type="button" class="knowledge-panel-resizer" data-knowledge-resizer="source" role="separator" aria-label="원본 탐색기 너비 조절" aria-controls="knowledgeSourceExplorer" aria-orientation="vertical" aria-valuemin="220" aria-valuemax="600" aria-valuenow="260" title="드래그 또는 방향키로 너비 조절 · 더블클릭으로 초기화"></button><section>${sourceDetail}</section></div>`);
    } else {
      const filterActive = tree.filterModeActive('wiki');
      if (!ragSearch?.active() && filterActive && !state.wikiLibraryLoading) callbacks.ensureFilterDocs('wiki');
      const rows = tree.filteredPages();
      const systemPath = String(state.wikiEditingPath || state.wikiSelectedPath || '');
      const specialEditingDoc = ['schema.md', 'index.md', 'log.md'].includes(systemPath)
        ? tree.docByPath(systemPath)
        : null;

      if (state.wikiEditorMode === 'import') {
        state.knowledgeSurface = 'editor';
        setKnowledgeDetailHtml(detail, imports.renderImportPanel());
      } else if (state.wikiEditorMode === 'create') {
        state.knowledgeSurface = 'editor';
        setKnowledgeDetailHtml(detail, renderWikiDocDetail(null, { editable: true, createMode: true }));
      } else if (state.wikiEditorMode === 'edit') {
        state.knowledgeSurface = 'editor';
        // A RAG hit can be outside the ordinary query or collection. Edit the
        // explicitly opened document, never a fallback from the filtered list.
        const selected = tree.docByPath(state.wikiEditingPath);
        activeSelectedDoc = selected;
        setKnowledgeDetailHtml(detail, renderWikiDocDetail(selected, { editable: true }));
      } else if (state.knowledgeSurface === 'reader' && state.wikiSelectedPath) {
        const selected = specialEditingDoc || tree.docByPath(state.wikiSelectedPath) || selectedWikiDocForTab('wiki', rows);
        activeSelectedDoc = selected;
        setKnowledgeDetailHtml(detail, renderWikiDocDetail(selected, { editable: false }));
        if (selected) utility.innerHTML = renderWikiReaderUtility(selected);
      } else {
        state.knowledgeSurface = 'catalog';
        setKnowledgeDetailHtml(detail, ragSearch?.active() ? ragSearch.render() : catalog.catalog?.(rows) || '');
        utility.innerHTML = ragSearch?.active() ? '' : catalog.catalogUtility?.() || '';
      }
    }

    if (utility.innerHTML.trim()) {
      utility.innerHTML = '<header class="knowledge-utility-drawer-head"><strong>문맥</strong><button type="button" class="secondary" data-knowledge-close-context>닫기</button></header>' + utility.innerHTML;
    }
    const stageBody = document.querySelector('.knowledge-stage-body');
    if (stageBody) {
      const hasDetail = Boolean(activeSelectedDoc) || state.knowledgeSurface === 'catalog' || state.knowledgeSurface === 'editor';
      stageBody.setAttribute('data-mobile-pane', editor.currentMobilePane(hasDetail));
      stageBody.setAttribute('data-knowledge-surface', String(state.knowledgeSurface || 'catalog'));
    }
  }

  function renderAddDataChangeSetReviews() {
    const ids = state.knowledgeAddData?.changeSetIds || [];
    return ids.map((id) => {
      const changeSet = review.findChangeSet?.(id);
      return changeSet
        ? review.renderChangeSetReview?.(changeSet, { sourcePath: changeSet.sourcePath || '' }) || ''
        : '';
    }).join('');
  }

  function renderAddDataWorkspace() {
    const host = document.getElementById('knowledgeAddDataLayer');
    if (!host) return;
    host.innerHTML = addData.renderWorkspace?.({
      existingSources: tree.filteredRawDocs?.() || [],
      importStatusHtml: imports.renderImportStatusHtml?.(imports.currentImportJob?.()) || '',
      kbStatusHtml: imports.renderKbZipStatusHtml?.(imports.currentKbImportJob?.()) || '',
      reviewHtml: renderAddDataChangeSetReviews()
    }) || '';
  }

  function renderKnowledgeWorkbench() {
    const sidebar = document.getElementById('knowledgeSidebar');
    const detail = document.getElementById('knowledgeDetail');
    const utility = document.getElementById('knowledgeUtilityRail');
    if (!sidebar || !detail || !utility) return;
    editorFind.capture?.();
    const listScrollSnapshot = tree.captureListScroll();
    const catalogScroll = detail.querySelector('.knowledge-catalog-scroll');
    if (catalogScroll && state.knowledgeSurface === 'catalog') {
      state.knowledgeCatalogScrollTop = Math.max(0, Number(catalogScroll.scrollTop || 0));
      state.knowledgeCatalogScrollLeft = Math.max(0, Number(catalogScroll.scrollLeft || 0));
    }
    const reader = detail.querySelector('.wiki-page-detail-layout');
    const readerPath = String(reader?.querySelector('[data-wiki-markdown-doc]')?.dataset.wikiMarkdownDoc || state.wikiSelectedPath || '');
    const existingPane = document.querySelector('.knowledge-stage-body')?.getAttribute('data-mobile-pane');
    if (reader && readerPath && existingPane !== 'list' && getComputedStyle(reader).display !== 'none') {
      library.rememberReaderScroll(readerPath, reader.scrollTop);
    }
    if (!WIKI_TABS.has(String(state.knowledgeTab || ''))) {
      state.knowledgeTab = 'wiki';
    }
    renderWikiKnowledgeWorkbench(sidebar, detail, utility);
    tree.restoreListScroll(listScrollSnapshot);
    syncWikiLayout();
    const nextCatalogScroll = detail.querySelector('.knowledge-catalog-scroll');
    if (nextCatalogScroll && state.knowledgeSurface === 'catalog') {
      const scrollTop = Math.max(0, Number(state.knowledgeCatalogScrollTop || 0));
      const scrollLeft = Math.max(0, Number(state.knowledgeCatalogScrollLeft || 0));
      requestAnimationFrame(() => {
        nextCatalogScroll.scrollTop = scrollTop;
        nextCatalogScroll.scrollLeft = scrollLeft;
      });
    }
    editor.captureEditorBaseline();
    editorFind.sync?.();
    renderAddDataWorkspace();
    const organizerHost = document.getElementById('knowledgeOrganizerLayer');
    if (organizerHost) {
      const html = catalog.organizer?.() || '';
      if (organizerHost.dataset.markup !== html) {
        const focused = document.activeElement;
        const focusKey = focused?.closest?.('[data-knowledge-organizer-dialog]')
          ? [...focused.attributes].find((attribute) => attribute.name.startsWith('data-knowledge-organizer-')) : null;
        organizerHost.querySelector('dialog')?.close();
        organizerHost.innerHTML = html;
        organizerHost.dataset.markup = html;
        const dialog = organizerHost.querySelector('dialog');
        if (dialog) {
          dialog.showModal();
          const nextFocus = focusKey ? [...dialog.querySelectorAll(`[${focusKey.name}]`)].find((element) => element.getAttribute(focusKey.name) === focusKey.value && !element.disabled) : null;
          (nextFocus || dialog.querySelector('[data-knowledge-organizer-target]'))?.focus();
        }
      }
    }
  }

  function renderKnowledgeView() {
    renderKnowledgeSummary();
    renderKnowledgeWorkbench();
  }

  function renderKnowledgeImportStatuses() {
    imports.renderImportStatus();
    imports.renderKbZipStatus();
  }

  return {
    mount: mountKnowledgeView,
    render: renderKnowledgeView,
    showNotice: showKnowledgeNotice,
    renderSummary: renderKnowledgeSummary,
    renderWorkbench: renderKnowledgeWorkbench,
    syncLayout: syncWikiLayout,
    setDetailHtml: setKnowledgeDetailHtml,
    renderMarkdownHosts: renderWikiMarkdownHosts,
    refreshInputFocus: focusWikiFolderDraftName,
    restoreInputFocus: restoreInputFocusAfterRender,
    renderImportStatuses: renderKnowledgeImportStatuses,
    renderAddDataWorkspace,
    sourceDisplayTitle: wikiSourceDisplayTitle
  };
}

module.exports = { createKnowledgeView };
