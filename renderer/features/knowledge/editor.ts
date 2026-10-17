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

  function wikiStatCount(group, key) {
    const stats = state.wikiStats && typeof state.wikiStats === 'object' ? state.wikiStats : {};
    const rows = Array.isArray(stats[group]) ? stats[group] : [];
    const keyField = group === 'byType' ? 'type' : group === 'byLayer' ? 'layer' : 'key';
    const target = String(key || '').trim();
    const row = rows.find((item) => String(item?.[keyField] || '').trim() === target);
    const count = Number(row?.count || 0);
    return Number.isFinite(count) ? count : 0;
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

  function wikiEditorSessionKey() {
    const mode = String(state.wikiEditorMode || 'view');
    if (!['edit', 'create'].includes(mode)) return '';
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

  function confirmWikiNavigation(nextPath = '', options = {}) {
    const editorDirty = Boolean(wikiEditorFormIsDirty());
    const materializeDirty = reviewHasDirtyDrafts(state.wikiMaterializeDraftsById);
    if (options.beforeUnload) return !editorDirty && !materializeDirty;
    if (!editorDirty && !materializeDirty) return true;
    const ok = window.confirm('저장하지 않은 Wiki 내용이 있습니다. 변경을 버리고 이동할까요?');
    if (ok && editorDirty) clearWikiEditorBaseline();
    if (ok && materializeDirty) state.wikiMaterializeDraftsById = reviewClearDirtyDrafts(state.wikiMaterializeDraftsById);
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

  function wikiEditButtonHtml(doc, options = {}) {
    if (!doc || doc.layer === 'raw' || (options.requirePermission !== false && !editorCanEditDoc(doc))) return '';
    const classAttr = options.className ? ` class="${escAttr(options.className)}"` : '';
    return `<button type="button"${classAttr} data-wiki-edit-doc="${escAttr(doc.path)}">수정</button>`;
  }

  function wikiDeleteButtonHtml(doc) {
    if (doc?.layer === 'raw' || !editorCanDeleteDoc(doc)) return '';
    return `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(doc.path)}">삭제</button>`;
  }

  function wikiSaveCancelButtonsHtml(doc, options = {}) {
    if (doc?.layer === 'raw') return '';
    const save = options.createMode ? '<button type="button" data-wiki-create-doc="1">Wiki 저장</button>' : '<button type="button" data-wiki-save-doc="' + escAttr(doc.path) + '">저장</button>';
    return save + '<button type="button" class="secondary" data-wiki-cancel-edit="' + escAttr(doc.path || '1') + '">취소</button>' + (!options.createMode ? wikiDeleteButtonHtml(doc) : '');
  }

  function renderWikiDocActionStrip(doc, options = {}) {
    if (!doc || doc.layer === 'raw') return '';

    const editable = Boolean(options.editable);
    const createMode = Boolean(options.createMode);
    if (editable || createMode) {
      const actionLabel = 'Wiki 저장';
      return `
        <section class="knowledge-action-strip">
          <div>
            <span class="knowledge-action-kicker">${esc(createMode ? 'CREATE' : 'EDIT')}</span>
            <strong>${esc(actionLabel)}</strong>
          </div>
          <div class="toolbar wrap knowledge-action-buttons">
            ${wikiSaveCancelButtonsHtml(doc, { createMode })}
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
    const editable = Boolean(options.editable) && doc?.layer !== 'raw';
    const raw = doc?.layer === 'raw';
    const label = raw ? '원본 본문' : 'Markdown 본문';
    const bodyMarkdown = String(doc?.body_markdown || '');

    if (editable && !raw && editorFind) {
      return `<section class="field knowledge-body-field knowledge-flex-field" aria-label="${escAttr(label)}">${editorFind.renderBody(bodyMarkdown, wikiEditorSessionKey(), label)}</section>`;
    }
    if (editable) {
      return `
        <label class="field knowledge-body-field knowledge-flex-field">
          <span>${esc(label)}</span>
          <textarea id="wikiDetailBody">${esc(bodyMarkdown)}</textarea>

        </label>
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
    const wikiFolder = state.knowledgeNavKey === 'collection' ? state.knowledgeActiveCollectionPath || 'wiki' : 'wiki';
    const generatedWikiPath = state.wikiEditorMode === 'create' && title
      ? `${String(wikiFolder).replace(/\/+$/g, '')}/${slugifyClient(title)}.md`
      : '';
    return {
      path: document.getElementById('wikiDetailPath')?.value?.trim() || generatedWikiPath,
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

  return {
    statCount: wikiStatCount,
    docFreshnessStatus: wikiDocFreshnessStatus,
    docManagementMode: wikiDocManagementMode,
    rememberEditorDraftFromForm: rememberWikiEditorDraftFromForm,
    clearEditorMode: clearWikiEditorMode,
    clearEditorBaseline: clearWikiEditorBaseline,
    confirmNavigation: confirmWikiNavigation,
    isStackMode: isKnowledgeStackMode,
    isExplorerDrawerMode,
    setMobilePane: setKnowledgeMobilePane,
    chipFieldLimitForId,
    chipFieldValuesFromId,
    renderChipItemsHtml,
    detailFormPayload: wikiDetailFormPayload,
    typeFromPath: wikiTypeFromPath,
    docSourceLinks: wikiDocSourceLinks,
    renderFreshnessBadge: renderWikiFreshnessBadge,
    renderManagementBadge: renderWikiManagementBadge,
    editorSessionKey: wikiEditorSessionKey,
    captureEditorBaseline: captureWikiEditorBaseline,
    editorFormIsDirty: wikiEditorFormIsDirty,
    currentMobilePane: currentKnowledgeMobilePane,
    renderMobileBackButton: renderKnowledgeMobileBackButton,
    renderDocActionStrip: renderWikiDocActionStrip,
    renderDocBody: renderWikiDocBody
  };
}

module.exports = { createKnowledgeEditor };
