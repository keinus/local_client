function createKnowledgeEditor(dependencies: any = {}) {
  const {
    state,
    esc,
    escAttr,
    formatNumber,
    parseTags,
    parseDelimitedValues,
    slugifyClient,
    freshnessMeta: editorFreshnessMeta,
    managementMeta: editorManagementMeta,
    hasDirtyMaterializeDrafts: reviewHasDirtyDrafts,
    clearDirtyMaterializeDrafts: reviewClearDirtyDrafts,
    docByPath: editorDocByPath,
    canEditDoc: editorCanEditDoc,
    canDeleteDoc: editorCanDeleteDoc,
    renderMoveControl: editorRenderMoveControl
  } = dependencies;
  const callbacks = dependencies.callbacks || {};
  const editorFind = dependencies.editorFind;
  const editorSourceDisplayTitle = (...args) => callbacks.sourceDisplayTitle(...args);

  const DEFAULT_WIKI_MAX_RAW_SOURCE_CHARS = 40000;

  function wikiStatCount(group, key) {
    const stats = state.wikiStats && typeof state.wikiStats === 'object' ? state.wikiStats : {};
    const rows = Array.isArray(stats[group]) ? stats[group] : [];
    const keyField = group === 'byType' ? 'type' : group === 'byLayer' ? 'layer' : 'key';
    const target = String(key || '').trim();
    const row = rows.find((item) => String(item?.[keyField] || '').trim() === target);
    const count = Number(row?.count || 0);
    return Number.isFinite(count) ? count : 0;
  }

  function wikiRawSourceLimitChars() {
    const candidates = [
      state.configSnapshot?.applied?.wiki?.maxRawSourceChars,
      state.configSnapshot?.saved?.wiki?.maxRawSourceChars,
      state.configSnapshot?.defaults?.wiki?.maxRawSourceChars
    ];
    const configured = candidates
      .map((value) => Number(value))
      .find((value) => Number.isFinite(value) && value > 0);
    return Math.floor(configured || DEFAULT_WIKI_MAX_RAW_SOURCE_CHARS);
  }

  function renderWikiRawBodySizeMeter(bodyMarkdown) {
    const currentChars = String(bodyMarkdown || '').length;
    const limitChars = wikiRawSourceLimitChars();
    const overBy = Math.max(0, currentChars - limitChars);
    const remaining = Math.max(0, limitChars - currentChars);
    const statusClass = overBy > 0 ? 'danger' : 'good';
    const statusText = overBy > 0
      ? `초과 ${formatNumber(overBy)} chars`
      : `남음 ${formatNumber(remaining)} chars`;
    return `
      <div class="wiki-body-size-meter ${statusClass}" data-wiki-raw-body-size-meter>
        <span class="wiki-body-size-label">원본 본문 크기</span>
        <strong>${esc(`${formatNumber(currentChars)} / ${formatNumber(limitChars)} chars`)}</strong>
        <span class="pill ${statusClass}">${esc(statusText)}</span>
        <span class="wiki-body-size-config">${esc('wiki.maxRawSourceChars')}</span>
      </div>
    `;
  }

  function updateWikiRawBodySizeMeter(textarea) {
    if (!textarea) return;
    const container = textarea.closest('.knowledge-body-field, .wiki-raw-editor-section');
    const meter = container?.querySelector('[data-wiki-raw-body-size-meter]');
    if (!meter) return;
    meter.outerHTML = renderWikiRawBodySizeMeter(textarea.value || '');
  }

  function wikiDocFreshnessStatus(doc) {
    const value = String(doc?.freshness_status || doc?.freshnessStatus || '').trim().toLowerCase();
    if (value === 'current' || value === 'synced') return 'current';
    if (Object.prototype.hasOwnProperty.call(editorFreshnessMeta, value)) return value;
    if (doc?.has_conflict || doc?.conflict) return 'conflict';
    if (doc?.draft_ready || doc?.pending_change_set_id || doc?.pendingChangeSetId) return 'draft_ready';
    if (doc?.needs_refresh || doc?.stale) return 'needs_refresh';
    return 'current';
  }

  function wikiDocManagementMode(doc) {
    const value = String(doc?.management_mode || doc?.managementMode || '').trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(editorManagementMeta, value)) return value;
    if (doc?.layer === 'raw') return 'source';
    return Number(doc?.source_link_count || doc?.linked_raw_paths?.length || doc?.source_links?.length || 0) > 0
      ? 'llm_managed'
      : 'human_curated';
  }

  function renderWikiFreshnessBadge(doc, options = {}) {
    if (!doc) return '';
    const status = wikiDocFreshnessStatus(doc);
    const meta = editorFreshnessMeta[status] || editorFreshnessMeta.current;
    const compact = options.compact ? ' compact' : '';
    return `<span class="wiki-status-badge freshness ${escAttr(meta.tone)}${compact}" data-wiki-freshness="${escAttr(status)}">${esc(meta.label)}</span>`;
  }

  function renderWikiManagementBadge(doc, options = {}) {
    if (!doc) return '';
    const mode = wikiDocManagementMode(doc);
    const meta = editorManagementMeta[mode] || editorManagementMeta.human_curated;
    const compact = options.compact ? ' compact' : '';
    return `<span class="wiki-status-badge management ${escAttr(meta.tone)}${compact}" data-wiki-management-mode="${escAttr(mode)}">${esc(meta.label)}</span>`;
  }

  function wikiSourceDraftState(rawPath) {
    const key = String(rawPath || '').trim();
    if (!key || !state.wikiSourceDrafts || typeof state.wikiSourceDrafts !== 'object') return null;
    return state.wikiSourceDrafts[key] || null;
  }

  function wikiSourceDraftValue(doc) {
    const draft = wikiSourceDraftState(doc?.path);
    return draft ? String(draft.value || '') : String(doc?.body_markdown || doc?.bodyMarkdown || '');
  }

  function wikiSourceDraftIsDirty(rawPath) {
    return Boolean(wikiSourceDraftState(rawPath)?.dirty);
  }

  function hasDirtyWikiSourceDrafts() {
    return Object.values(state.wikiSourceDrafts || {}).some((draft) => Boolean(draft?.dirty));
  }

  function wikiEditorSessionKey() {
    const mode = String(state.wikiEditorMode || 'view');
    if (!['edit', 'create', 'createRaw'].includes(mode)) return '';
    return `${mode}:${String(state.wikiEditingPath || state.wikiSelectedPath || 'new')}`;
  }

  function serializedWikiEditorPayload(payload) {
    const row = payload && typeof payload === 'object' ? payload : {};
    return JSON.stringify({
      path: String(row.path || ''),
      title: String(row.title || ''),
      type: String(row.type || ''),
      category: String(row.category || ''),
      managementMode: String(row.managementMode || ''),
      sortOrder: Number(row.sortOrder || 0),
      summary: String(row.summary || ''),
      tags: Array.isArray(row.tags) ? row.tags.map((tag) => String(tag || '')) : [],
      bodyMarkdown: String(row.bodyMarkdown || '')
    });
  }

  function captureWikiEditorBaseline() {
    const key = wikiEditorSessionKey();
    if (!key || state.wikiEditorBaselineKey === key || !document.getElementById('wikiDetailBody')) return;
    state.wikiEditorBaselineKey = key;
    state.wikiEditorBaselinePayload = serializedWikiEditorPayload(wikiDetailFormPayload());
  }

  function wikiEditorFormIsDirty() {
    const key = wikiEditorSessionKey();
    if (!key || state.wikiEditorBaselineKey !== key || !document.getElementById('wikiDetailBody')) return false;
    return serializedWikiEditorPayload(wikiDetailFormPayload()) !== String(state.wikiEditorBaselinePayload || '');
  }

  function rememberWikiEditorDraftFromForm() {
    const key = wikiEditorSessionKey();
    if (!key || !document.getElementById('wikiDetailBody')) return;
    state.wikiEditorDraftKey = key;
    state.wikiEditorDraftPayload = wikiDetailFormPayload();
    state.wikiEditorDraftFolder = document.getElementById('wikiDetailFolder')?.value?.trim() || '';
  }

  function clearWikiEditorBaseline() {
    state.wikiEditorBaselineKey = '';
    state.wikiEditorBaselinePayload = '';
    state.wikiEditorDraftKey = '';
    state.wikiEditorDraftPayload = null;
    state.wikiEditorDraftFolder = '';
    state.wikiEditorPropertiesOpen = false;
  }

  function rememberWikiSourceDraft(rawPath, value) {
    const key = String(rawPath || '').trim();
    if (!key) return null;
    const doc = editorDocByPath(key);
    const existing = wikiSourceDraftState(key);
    const baseline = existing ? String(existing.baseline || '') : String(doc?.body_markdown || doc?.bodyMarkdown || '');
    const next = {
      baseline,
      value: String(value || ''),
      dirty: String(value || '') !== baseline,
      updatedAt: Date.now()
    };
    state.wikiSourceDrafts = { ...(state.wikiSourceDrafts || {}), [key]: next };
    return next;
  }

  function clearWikiSourceDraft(rawPath) {
    const key = String(rawPath || '').trim();
    if (!key || !state.wikiSourceDrafts || typeof state.wikiSourceDrafts !== 'object') return;
    delete state.wikiSourceDrafts[key];
  }

  function syncWikiSourceDirtyUi(rawPath) {
    const key = String(rawPath || '').trim();
    if (!key) return;
    const dirty = wikiSourceDraftIsDirty(key);
    Array.from(document.querySelectorAll('[data-wiki-source-dirty]')).filter((badge) => String(badge.dataset.wikiSourceDirty || '') === key).forEach((badge) => {
      badge.hidden = !dirty;
      badge.classList.toggle('hidden', !dirty);
    });
    Array.from(document.querySelectorAll('[data-wiki-save-source-body]')).filter((button) => String(button.dataset.wikiSaveSourceBody || '') === key).forEach((button) => {
      button.disabled = !dirty;
    });
    Array.from(document.querySelectorAll('[data-wiki-save-and-materialize]')).filter((button) => String(button.dataset.wikiSaveAndMaterialize || '') === key).forEach((button) => {
      const doc = editorDocByPath(key);
      const linkCount = Number(doc?.wiki_link_count || doc?.linked_wiki_paths?.length || 0);
      button.textContent = linkCount > 0 ? '저장하고 연결 Wiki 갱신' : '저장하고 Wiki 초안 만들기';
    });
  }

  function discardWikiSourceDraft(rawPath) {
    clearWikiSourceDraft(rawPath);
    syncWikiSourceDirtyUi(rawPath);
  }

  function confirmWikiSourceNavigation(nextPath = '', options = {}) {
    const currentPath = String(options.path || state.wikiSelectedPath || '').trim();
    const samePath = String(nextPath || '').trim() === currentPath && !options.force;
    const sourceDirty = options.beforeUnload
      ? hasDirtyWikiSourceDrafts()
      : Boolean(currentPath && wikiSourceDraftIsDirty(currentPath) && !(samePath && state.wikiEditorMode === 'view'));
    const editorDirty = Boolean(wikiEditorFormIsDirty());
    const materializeDirty = reviewHasDirtyDrafts(state.wikiMaterializeDraftsById);
    if (options.beforeUnload) return !sourceDirty && !editorDirty && !materializeDirty;
    if (!sourceDirty && !editorDirty && !materializeDirty) return true;
    const dirtyLabels = [
      sourceDirty ? 'Source' : '',
      editorDirty ? 'Wiki 편집 폼' : '',
      materializeDirty ? 'Wiki 초안' : ''
    ].filter(Boolean);
    const label = dirtyLabels.join('와 ');
    const ok = window.confirm(`저장하지 않은 ${label} 내용이 있습니다. 변경을 버리고 이동할까요?`);
    if (ok && sourceDirty) discardWikiSourceDraft(currentPath);
    if (ok && editorDirty) clearWikiEditorBaseline();
    if (ok && materializeDirty) {
      state.wikiMaterializeDraftsById = reviewClearDirtyDrafts(state.wikiMaterializeDraftsById);
    }
    return ok;
  }

  function isKnowledgeStackMode() {
    try {
      return Boolean(globalThis.matchMedia?.('(max-width: 760px)').matches);
    } catch {
      return false;
    }
  }

  function isExplorerDrawerMode() {
    const wikiEditing = state.knowledgeTab !== 'raw' && ['edit', 'create'].includes(state.wikiEditorMode);
    const query = wikiEditing
      ? '(min-width: 761px) and (max-width: 1179px)'
      : '(min-width: 761px) and (max-width: 899px)';
    return Boolean(globalThis.matchMedia?.(query).matches);
  }

  function setKnowledgeMobilePane(pane) {
    state.knowledgeMobilePane = pane === 'detail' ? 'detail' : 'list';
  }

  function currentKnowledgeMobilePane(hasSelection) {
    if (!isKnowledgeStackMode()) return 'split';
    if (!hasSelection) return 'list';
    return state.knowledgeMobilePane === 'detail' ? 'detail' : 'list';
  }

  function chipFieldKindForId(id) {
    const value = String(id || '');
    return value.toLowerCase().includes('tag') ? 'tag' : 'symbol';
  }

  function chipFieldPrefix(kind) {
    return kind === 'tag' ? '#' : '';
  }

  function chipFieldLimitForId(id) {
    return chipFieldKindForId(id) === 'tag' ? 32 : 48;
  }

  function chipFieldValuesFromId(id, value) {
    return parseDelimitedValues(value, chipFieldLimitForId(id));
  }

  function renderChipItemsHtml(targetId, values, options = {}) {
    const rows = chipFieldValuesFromId(targetId, values);
    const kind = options.kind || chipFieldKindForId(targetId);
    const emptyText = String(options.emptyText || (kind === 'tag' ? '태그를 추가하세요' : '심볼을 추가하세요')).trim();
    if (!rows.length) {
      return `<span class="knowledge-chip-placeholder">${esc(emptyText)}</span>`;
    }
    const prefix = chipFieldPrefix(kind);
    return rows
      .map((value) => `
        <button type="button" class="knowledge-chip" data-chip-remove="${escAttr(targetId)}" data-chip-value="${escAttr(value)}">
          <span>${esc(`${prefix}${value}`)}</span>
          <span aria-hidden="true">×</span>
        </button>
      `)
      .join('');
  }

  function renderKnowledgeMobileBackButton() {
    return `
      <button type="button" class="secondary slim-btn knowledge-mobile-back" data-knowledge-mobile-back>
        목록으로
      </button>
    `;
  }

  function clearWikiEditorMode() {
    editorFind?.reset();
    state.wikiEditorMode = 'view';
    state.wikiEditingPath = '';
    state.wikiCreateDraft = null;
    clearWikiEditorBaseline();
  }

  function wikiDocSourceLinks(doc) {
    const rows = Array.isArray(doc?.source_links) && doc.source_links.length
      ? doc.source_links
      : Array.isArray(doc?.linked_raw_paths)
        ? doc.linked_raw_paths.map((rawPath) => ({ raw_path: rawPath }))
        : [];
    return rows
      .map((row) => {
        const rawPath = String(row.raw_path || row.source_path || row.path || '').trim();
        const raw = editorDocByPath(rawPath);
        return {
          ...row,
          raw_path: rawPath,
          title: editorSourceDisplayTitle(raw || { path: rawPath, title: rawPath }),
          raw
        };
      })
      .filter((row) => row.raw_path);
  }

  function renderWikiRawToolbar() {
    return `
      <section class="knowledge-rail-panel knowledge-library-panel wiki-raw-composer">
        <div class="panel-head compact knowledge-section-head">
          <div>
            <p class="eyebrow">SOURCES</p>
            <h3>원본 탐색기</h3>
          </div>
          <div class="toolbar wrap">
            <button type="button" class="secondary" data-wiki-add-folder="raw" data-wiki-folder-layer="raw">새 폴더</button>
            <button type="button" data-wiki-new-raw="1">새 Source</button>
          </div>
        </div>
      </section>
    `;
  }

  function wikiEditButtonHtml(doc, options = {}) {
    if (!doc || (options.requirePermission !== false && !editorCanEditDoc(doc))) return '';
    const classAttr = options.className ? ` class="${escAttr(options.className)}"` : '';
    return `<button type="button"${classAttr} data-wiki-edit-doc="${escAttr(doc.path)}">수정</button>`;
  }

  function wikiDeleteButtonHtml(doc) {
    if (!editorCanDeleteDoc(doc)) return '';
    return `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(doc.path)}">삭제</button>`;
  }

  function wikiSaveCancelButtonsHtml(doc, options = {}) {
    const createMode = Boolean(options.createMode);
    const raw = Boolean(options.raw);
    const saveButton = createMode
      ? raw
        ? '<button type="button" data-wiki-create-raw="1">원본 저장</button>'
        : '<button type="button" data-wiki-create-doc="1">Wiki 저장</button>'
      : `<button type="button" data-wiki-save-doc="${escAttr(doc.path)}">저장</button>`;
    return `
      ${saveButton}
      <button type="button" class="secondary" data-wiki-cancel-edit="${escAttr(doc.path || '1')}">취소</button>
      ${!createMode ? wikiDeleteButtonHtml(doc) : ''}
    `;
  }

  function renderWikiDocActionStrip(doc, options = {}) {
    if (!doc) return '';
    const raw = doc.layer === 'raw';
    const editable = Boolean(options.editable);
    const createMode = Boolean(options.createMode);
    if (editable || createMode) {
      const actionLabel = createMode ? raw ? '새 원본 저장' : 'Wiki 저장' : raw ? '원본 저장' : 'Wiki 저장';
      return `
        <section class="knowledge-action-strip">
          <div>
            <span class="knowledge-action-kicker">${esc(createMode ? 'CREATE' : 'EDIT')}</span>
            <strong>${esc(actionLabel)}</strong>
          </div>
          <div class="toolbar wrap knowledge-action-buttons">
            ${wikiSaveCancelButtonsHtml(doc, { createMode, raw })}
          </div>
        </section>
      `;
    }
    if (raw) {
      const materializing = String(state.wikiMaterializingPath || '') === String(doc.path || '');
      const linkedWikiPaths = Array.isArray(doc.linked_wiki_paths) ? doc.linked_wiki_paths.filter(Boolean) : [];
      const wikiLinkCount = Number(doc.wiki_link_count || linkedWikiPaths.length || 0);
      const linkedWikiActions = linkedWikiPaths.length > 1
        ? `
          <select class="wiki-linked-page-select" data-wiki-linked-page-select="${escAttr(doc.path || '')}" aria-label="연결된 Wiki">
            <option value="">Wiki 선택</option>
            ${linkedWikiPaths.map((wikiPath) => `<option value="${escAttr(wikiPath)}">${esc(editorDocByPath(wikiPath)?.title || wikiPath)}</option>`).join('')}
          </select>
        `
        : linkedWikiPaths.length === 1
          ? `<button type="button" class="secondary" data-wiki-open-linked-wiki="${escAttr(linkedWikiPaths[0])}">Wiki 보기</button>`
          : '';
      return `
        <section class="knowledge-action-strip wiki-source-command-strip">
          <div class="toolbar knowledge-action-buttons wiki-source-primary-actions">
            ${wikiLinkCount > 0 ? `<span class="knowledge-record-flag good">${esc(wikiLinkCount === 1 ? 'Wiki 추가됨' : `${wikiLinkCount}개 Wiki`)}</span>` : ''}
            <span class="wiki-source-dirty-badge ${wikiSourceDraftIsDirty(doc.path) ? '' : 'hidden'}" data-wiki-source-dirty="${escAttr(doc.path)}" ${wikiSourceDraftIsDirty(doc.path) ? '' : 'hidden'}>저장 안 됨</span>
            <button type="button" data-wiki-save-and-materialize="${escAttr(doc.path)}" data-wiki-materialize="${escAttr(doc.path)}" ${materializing ? 'disabled' : ''}>${materializing ? 'LLM Wiki 생성 중' : 'LLM으로 Wiki 생성'}</button>
            <button type="button" class="secondary" data-wiki-save-source-body="${escAttr(doc.path)}" ${!materializing && wikiSourceDraftIsDirty(doc.path) ? '' : 'disabled'}>Source만 저장</button>
            <details class="wiki-source-more-actions" ${materializing ? 'inert' : ''}>
              <summary aria-label="Source 관리 작업 더보기">더보기</summary>
              <div class="wiki-source-more-actions-menu">
                <button type="button" class="secondary" data-wiki-direct-page-from-source="${escAttr(doc.path)}">${wikiLinkCount > 0 ? 'Wiki 갱신안 만들기' : 'Wiki 변경안 만들기'}</button>
                ${editorRenderMoveControl(doc)}
                ${linkedWikiActions}
                ${wikiEditButtonHtml(doc, { className: 'secondary', requirePermission: false })}
                ${wikiDeleteButtonHtml(doc)}
              </div>
            </details>
          </div>
        </section>
      `;
    }
    if (!editorCanEditDoc(doc) && !editorCanDeleteDoc(doc)) return '';
    return `
      <section class="knowledge-action-strip muted">
        <div>
          <span class="knowledge-action-kicker">WIKI</span>
          <strong>페이지 관리</strong>
        </div>
        <div class="toolbar wrap knowledge-action-buttons">
          ${wikiEditButtonHtml(doc)}
          ${editorRenderMoveControl(doc)}
          ${wikiDeleteButtonHtml(doc)}
        </div>
      </section>
    `;
  }

  function renderWikiDocBody(doc, options = {}) {
    const editable = Boolean(options.editable);
    const raw = doc?.layer === 'raw';
    const label = raw ? '원본 본문' : 'Markdown 본문';
    const bodyMarkdown = raw ? wikiSourceDraftValue(doc) : String(doc?.body_markdown || '');
    const rawBodySizeMeter = raw ? renderWikiRawBodySizeMeter(bodyMarkdown) : '';
    if (editable && !raw && editorFind) {
      return `<section class="field knowledge-body-field knowledge-flex-field" aria-label="${escAttr(label)}">${editorFind.renderBody(bodyMarkdown, wikiEditorSessionKey(), label)}</section>`;
    }
    if (editable) {
      return `
        <label class="field knowledge-body-field knowledge-flex-field">
          <span>${esc(label)}</span>
          <textarea id="wikiDetailBody">${esc(bodyMarkdown)}</textarea>
          ${rawBodySizeMeter}
        </label>
      `;
    }
    if (raw) {
      return `
        <section class="field knowledge-body-field knowledge-flex-field wiki-raw-editor-section wiki-raw-body-panel" aria-label="${escAttr(label)}">
          <div class="knowledge-markdown-head">
            <span>${esc(label)}</span>
            <span class="pill subtle">Markdown</span>
          </div>
          <textarea data-wiki-source-body="${escAttr(doc?.path || '')}" spellcheck="false">${esc(bodyMarkdown)}</textarea>
          ${rawBodySizeMeter}
        </section>
      `;
    }

    return `
      <section class="knowledge-markdown-section knowledge-flex-field" aria-label="${escAttr(label)}">
        <div class="knowledge-markdown-head">
          <span>${esc(label)}</span>
          <span class="pill subtle">Markdown</span>
        </div>
        <div class="wiki-markdown-render-host" data-wiki-markdown-doc="${escAttr(doc?.path || '')}"></div>
      </section>
    `;
  }

  function wikiDetailFormPayload() {
    const sortRaw = Number(document.getElementById('wikiDetailSortOrder')?.value || 0);
    const title = document.getElementById('wikiDetailTitle')?.value?.trim() || '';
    const rawFolder = document.getElementById('wikiDetailFolder')?.value?.trim() || '';
    const generatedRawPath = rawFolder
      ? `${rawFolder.replace(/\/+$/g, '')}/${slugifyClient(title || 'source')}.md`
      : '';
    const wikiFolder = state.knowledgeNavKey === 'collection' ? state.knowledgeActiveCollectionPath || 'wiki' : 'wiki';
    const generatedWikiPath = state.wikiEditorMode === 'create' && title
      ? `${String(wikiFolder).replace(/\/+$/g, '')}/${slugifyClient(title)}.md`
      : '';
    return {
      path: document.getElementById('wikiDetailPath')?.value?.trim() || generatedRawPath || generatedWikiPath,
      title,
      type: document.getElementById('wikiDetailType')?.value?.trim() || '',
      category: document.getElementById('wikiDetailCategory')?.value?.trim() || '',
      managementMode: document.getElementById('wikiDetailManagementMode')?.value || 'human_curated',
      sortOrder: Number.isFinite(sortRaw) ? Math.max(0, Math.floor(sortRaw)) : 0,
      summary: document.getElementById('wikiDetailSummary')?.value || '',
      tags: parseTags(document.getElementById('wikiDetailTags')?.value || ''),
      bodyMarkdown: document.getElementById('wikiDetailBody')?.value || ''
    };
  }

  function wikiTypeFromPath(pathValue) {
    const pathText = String(pathValue || '').trim();
    if (pathText.startsWith('wiki/queries/')) return 'query';
    if (pathText.startsWith('wiki/concepts/')) return 'concept';
    if (pathText.startsWith('wiki/sources/')) return 'source_summary';
    if (pathText.startsWith('wiki/guides/')) return 'guide';
    if (pathText.startsWith('wiki/references/')) return 'reference';
    if (pathText.startsWith('wiki/decisions/')) return 'decision';
    if (pathText.startsWith('wiki/research/')) return 'research';
    return 'source_summary';
  }

  function wikiSourceEditorValue(rawPath) {
    const key = String(rawPath || '').trim();
    const editor = Array.from(document.querySelectorAll('[data-wiki-source-body]'))
      .find((node) => String(node.dataset.wikiSourceBody || '') === key);
    const detailEditor = document.getElementById('wikiDetailBody');
    const draft = wikiSourceDraftState(key);
    if (editor) return String(editor.value || '');
    if (detailEditor && String(state.wikiEditingPath || state.wikiSelectedPath || '') === key) return String(detailEditor.value || '');
    if (draft) return String(draft.value || '');
    return String(editorDocByPath(key)?.body_markdown || '');
  }
  return {
    statCount: wikiStatCount,
    rawSourceLimitChars: wikiRawSourceLimitChars,
    renderRawBodySizeMeter: renderWikiRawBodySizeMeter,
    updateRawBodySizeMeter: updateWikiRawBodySizeMeter,
    docFreshnessStatus: wikiDocFreshnessStatus,
    docManagementMode: wikiDocManagementMode,
    sourceDraftIsDirty: wikiSourceDraftIsDirty,
    rememberEditorDraftFromForm: rememberWikiEditorDraftFromForm,
    clearEditorMode: clearWikiEditorMode,
    clearEditorBaseline: clearWikiEditorBaseline,
    confirmNavigation: confirmWikiSourceNavigation,
    isStackMode: isKnowledgeStackMode,
    isExplorerDrawerMode,
    setMobilePane: setKnowledgeMobilePane,
    chipFieldLimitForId,
    chipFieldValuesFromId,
    renderChipItemsHtml,
    detailFormPayload: wikiDetailFormPayload,
    typeFromPath: wikiTypeFromPath,
    docSourceLinks: wikiDocSourceLinks,
    sourceEditorValue: wikiSourceEditorValue,
    renderFreshnessBadge: renderWikiFreshnessBadge,
    renderManagementBadge: renderWikiManagementBadge,
    sourceDraftState: wikiSourceDraftState,
    hasDirtySourceDrafts: hasDirtyWikiSourceDrafts,
    editorSessionKey: wikiEditorSessionKey,
    captureEditorBaseline: captureWikiEditorBaseline,
    editorFormIsDirty: wikiEditorFormIsDirty,
    rememberSourceDraft: rememberWikiSourceDraft,
    clearSourceDraft: clearWikiSourceDraft,
    syncSourceDirtyUi: syncWikiSourceDirtyUi,
    currentMobilePane: currentKnowledgeMobilePane,
    renderMobileBackButton: renderKnowledgeMobileBackButton,
    renderRawToolbar: renderWikiRawToolbar,
    renderDocActionStrip: renderWikiDocActionStrip,
    renderDocBody: renderWikiDocBody
  };
}

module.exports = { createKnowledgeEditor };
