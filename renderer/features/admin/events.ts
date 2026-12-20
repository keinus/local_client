const { normalizeAdminPage, primaryAdminPage } = require('./navigation');
const { adminSettingById } = require('./settings-search');
const { confirmAdminAction, confirmAdminSkillDiscard, updateAdminSkillDraftUi } = require('./interaction');
function bindAdminEvents({
  state,
  view,
  configForm,
  agenticAdminView,
  controller,
  jobsView,
  jobService
}) {
  const {
    renderAdminUi,
    renderAdminOverview,
    renderAdminModelCatalog,
    showAdminNotice,
    refreshHistory,
    refreshAdminModelCatalog
  } = view;
  const {
    buildModelCatalogRequestFromForm,
    resetConfigDraft,
    syncModelContextWindow,
    trackConfigField
  } = configForm;
  const {
    renderAdminMcpUi,
    renderAdminSkills,
    updateAdminMcpSecretWarning
  } = agenticAdminView;
  const {
    refreshAdminSkills,
    installAdminSuperpowersSkillPack,
    refreshAdminAgenticTools,
    refreshAdminAgenticMcp,
    reloadAdminAgenticMcp,
    testAdminAgenticMcpServer,
    installAdminAgenticMcpZip,
    setAdminAgenticMcpEnabled,
    setAdminAgenticMcpServerEnabled,
    setAdminAgenticMcpServerRagSearchEnabled,
    removeAdminAgenticMcpServer,
    saveManualAdminAgenticMcpServer,
    installAdminAgenticMcpManifest,
    killAdminAgenticProcess,
    openAdminSkill,
    beginNewAdminSkill,
    saveAdminSkillEditor,
    importAdminSkillFolder,
    deleteAdminSkill,
    toggleAdminSkillPinned,
    toggleBuiltinAdminSkill,
    refreshConfig,
    refreshStatus,
    refreshTokenMeta,
    saveAdminConfig,
    saveUpstreamToken,
    prewarmAdminEmbedding,
    rebuildAdminVectorIndex,
    startAdminVectorDrain
  } = controller;
  const { renderJobs, renderRawJobs } = jobsView;
  const { refreshJobs, loadJobDetails, cancelSelectedJob } = jobService;
  let highlightTimer = null;
  let pendingMcpWrite = null;

  const admin = document.getElementById('view-admin');
  const pageTitle = () => document.getElementById('adminPageTitle');

  function selectAdminPage(page) {
    const route = normalizeAdminPage(page);
    state.adminSection = route;
    renderAdminUi();
    const host = admin.querySelector('.admin-page-host');
    if (host) host.scrollTop = 0;
    pageTitle()?.focus({ preventScroll: true });
    if (route === 'settings/agent' || route === 'operations') void refreshAdminAgenticTools();
    if (route === 'tools') void refreshAdminSkills();
    if (route === 'tools' && !state.adminAgenticMcpBusy && !pendingMcpWrite) void refreshAdminAgenticMcp();
    if (route === 'operations' || route === 'operations/maintenance') {
      void refreshJobs().catch(err => showAdminNotice(`작업 조회 실패: ${err.message}`, 'danger'));
    }
    if (route === 'operations') {
      void refreshHistory().catch(err => showAdminNotice(`대화 조회 실패: ${err.message}`, 'danger'));
    }
    if (route === 'operations/maintenance') {
      void refreshStatus().catch(err => showAdminNotice(`상태 조회 실패: ${err.message}`, 'danger'));
    }
  }

  function isEditableTarget(target) {
    return Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
  }

  function openSearch() {
    const dialog = document.getElementById('adminSearchDialog');
    if (!dialog.open) {
      state.adminSettingsQuery = '';
      state.adminSettingsModifiedOnly = false;
      dialog.showModal();
    }
    view.renderSearchResults();
    document.getElementById('adminSettingsSearch').focus();
  }

  function jumpToField(id, page, modelId = '') {
    if (!id || !page) return;
    selectAdminPage(page);
    if (page === 'settings/model' && id !== 'adminPageTitle') {
      const model = configForm.selectModelForField(id, modelId);
      if (model === null) {
        showAdminNotice('이 항목을 지원하는 모델이 목록에 없습니다. 모델 목록을 동기화한 뒤 다시 확인하세요.', 'warning');
        document.getElementById('adminEditModel')?.focus();
        return;
      }
      view.renderDraftSummary();
    }
    let target = document.getElementById(id);
    if (!target) return;
    const row = target.closest('[data-admin-setting-id]');
    for (let parent = target.parentElement; parent && parent !== admin; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    if (target.disabled) target = row || pageTitle();
    if (!target.matches('input, select, textarea, button, a[href], summary, [tabindex]')) target.tabIndex = -1;
    if (highlightTimer) clearTimeout(highlightTimer);
    state.adminSettingsHighlightId = id;
    view.renderDraftSummary();
    target.focus({ preventScroll: true });
    (row || target).scrollIntoView({ block: 'nearest' });
    highlightTimer = setTimeout(() => {
      state.adminSettingsHighlightId = '';
      row?.classList.remove('admin-setting-highlight');
    }, 1800);
  }

  function selectAdminSearchResult(button) {
    document.getElementById('adminSearchDialog').close();
    jumpToField(button.dataset.adminSearchResult, button.dataset.adminSearchPage, button.dataset.adminChangeModel);
  }

  async function saveChanges() {
    // MCP actions update the same persisted config. Read the form against their latest snapshot.
    if (pendingMcpWrite) await pendingMcpWrite;
    if (state.adminConfigSaving || document.getElementById('loadConfigBtn')?.getAttribute('aria-busy') === 'true' || !configForm.hasUnsavedChanges()) return;
    const review = document.getElementById('adminReviewDialog');
    const invalid = view.getDraftChanges().find(row => row.error);
    if (invalid) {
      if (review.open) review.close();
      const field = adminSettingById(invalid.id);
      if (field) jumpToField(field.id, field.page, invalid.modelId);
      showAdminNotice(invalid.error, 'danger');
      return;
    }
    const saved = await saveAdminConfig();
    if (saved && review.open) review.close();
    if (saved) pageTitle()?.focus({ preventScroll: true });
  }

  async function writeMcpConfig(action, ...args) {
    if (pendingMcpWrite || state.adminConfigSaving) return;
    pendingMcpWrite = Promise.resolve(action(...args)).catch(err => showAdminNotice(`MCP 설정 변경 실패: ${err.message}`, 'danger'));
    try { await pendingMcpWrite; }
    finally { pendingMcpWrite = null; }
  }

  async function runAction(button, action, label = '처리 중…') {
    if (button?.disabled) return;
    const previous = button?.textContent;
    const iconOnly = button?.classList.contains('admin-icon-button');
    if (button) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      if (!iconOnly) button.textContent = label;
    }
    try { await action(); } catch (err) { showAdminNotice(`작업 실패: ${err.message}`, 'danger'); }
    finally {
      if (button?.isConnected) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        if (!iconOnly) button.textContent = previous;
      }
    }
  }

  document.getElementById('refreshJobs')?.addEventListener('click', event => void runAction(event.currentTarget, () => refreshJobs({ force: true }), '불러오는 중…'));
  document.getElementById('jobFilter')?.addEventListener('change', (event) => {
    state.jobFilter = event.target.value || 'all';
    renderJobs();
  });
  document.getElementById('cancelJob')?.addEventListener('click', event => {
    const id = document.getElementById('cancelJobId')?.value?.trim();
    if (!id) { showAdminNotice('취소할 작업 ID를 입력하세요.', 'warning'); document.getElementById('cancelJobId')?.focus(); return; }
    void runAction(event.currentTarget, () => cancelSelectedJob(id), '취소 요청 중…');
  });
  document.getElementById('jobsList')?.addEventListener('click', (event) => {
    const detailsButton = event.target.closest('[data-job-details]');
    if (detailsButton) {
      detailsButton.disabled = true;
      loadJobDetails(detailsButton.dataset.jobDetails).catch((err) => {
        detailsButton.disabled = false;
        detailsButton.textContent = '상세 다시 불러오기';
        jobsView.renderCancelError(err);
      });
      return;
    }
    const button = event.target.closest('[data-job-cancel]');
    if (!button) return;
    void runAction(button, () => cancelSelectedJob(button.dataset.jobCancel), '취소 요청 중…');
  });
  document.getElementById('jobsRawDisclosure')?.addEventListener('toggle', renderRawJobs);

  document.getElementById('refreshStatus')?.addEventListener('click', event => void runAction(event.currentTarget, refreshStatus));
  document.getElementById('refreshHistory').addEventListener('click', event => void runAction(event.currentTarget, refreshHistory, '불러오는 중…'));
  document.getElementById('loadConfigBtn').addEventListener('click', async event => {
    const button = event.currentTarget;
    if (configForm.hasUnsavedChanges() && !await confirmAdminAction({ title: '저장된 설정을 다시 읽을까요?', message: '저장하지 않은 일반 설정과 MCP JSON 초안이 사라집니다.', confirmLabel: '초안 버리고 다시 읽기', danger: true })) return;
    await runAction(button, async () => {
      view.renderDraftSummary();
      if (pendingMcpWrite) await pendingMcpWrite;
      await Promise.all([refreshConfig({ discardMcpDraft: true }), refreshStatus(), refreshTokenMeta()]);
      await refreshAdminModelCatalog(buildModelCatalogRequestFromForm());
      if (!state.configSnapshot?.restartRequired) showAdminNotice('저장된 설정을 다시 불러왔습니다.', 'good');
    }, '불러오는 중…');
    view.renderDraftSummary();
  });
  document.getElementById('resetConfigDraftBtn').addEventListener('click', async () => {
    if (!await confirmAdminAction({ title: '설정 초안을 되돌릴까요?', message: '저장하지 않은 설정 변경이 사라집니다.', confirmLabel: '초안 되돌리기', danger: true })) return;
    resetConfigDraft();
    showAdminNotice('변경사항을 되돌렸습니다.', 'neutral');
    pageTitle()?.focus({ preventScroll: true });
  });
  document.getElementById('saveConfigBtn').addEventListener('click', saveChanges);
  document.getElementById('adminReviewSave').addEventListener('click', saveChanges);
  document.getElementById('adminOpenSearch').addEventListener('click', openSearch);
  document.getElementById('adminDirtyCount').addEventListener('click', () => {
    document.getElementById('adminReviewNotice').hidden = true;
    document.getElementById('adminReviewDialog').showModal();
    view.renderReview();
  });
  function returnToParent() {
    const previous = state.adminSection;
    if (state.view !== 'admin' || previous === primaryAdminPage(previous) || document.querySelector('dialog[open]')) return false;
    selectAdminPage(primaryAdminPage(previous));
    admin.querySelector(`[data-admin-view="${previous}"]`)?.focus();
    return true;
  }
  document.getElementById('adminBack').addEventListener('click', returnToParent);
  window.addEventListener('app:navigate-back', returnToParent);
  document.getElementById('checkAdminConnectionBtn')?.addEventListener('click', event => void runAction(event.currentTarget, controller.checkAdminConnection, '확인 중…'));
  document.getElementById('resetModelGenerationBtn')?.addEventListener('click', () => configForm.resetModelGeneration());
  document.querySelectorAll('[data-generation-preset]').forEach(button => button.addEventListener('click', () => {
    const input = document.getElementById('adminReasoningBudgetTokens');
    if (!input || (input.disabled && button.dataset.generationPreset !== '')) return;
    input.value = button.dataset.generationPreset;
    trackConfigField(input);
  }));
  document.getElementById('refreshAdminModelCatalogBtn').addEventListener('click', () => {
    if (controller.scheduleAdminConnectionPreview({ retry: true })) return;
    refreshAdminModelCatalog(buildModelCatalogRequestFromForm({ strict: true })).catch((err) => {
      state.adminModelOptionsError = err.message;
      renderAdminModelCatalog();
    });
  });
  document.getElementById('toggleUpstreamTokenVisibility').addEventListener('click', () => {
    state.adminTokenVisible = !state.adminTokenVisible;
    renderAdminUi();
  });
  document.getElementById('adminModelSelect').addEventListener('change', event => {
    if (state.adminConnectionDraft) state.adminConnectionDraft.selectedModel = event.target.value;
    syncModelContextWindow(event.target.value);
    renderAdminUi();
  });
  document.getElementById('adminDraftUpstreamToken').addEventListener('input', () =>
    controller.scheduleAdminConnectionPreview({ tokenChanged: true }));
  for (const id of ['adminUpstreamModelCatalogPath', 'adminUpstreamChatCompletionsPath', 'adminUpstreamResponsesPath']) {
    const input = document.getElementById(id);
    input?.addEventListener('input', () => controller.scheduleAdminConnectionPreview());
    input?.addEventListener('change', () => controller.scheduleAdminConnectionPreview());
  }
  document.getElementById('adminEditModel').addEventListener('change', event => {
    syncModelContextWindow(event.target.value);
    renderAdminUi();
  });
  document.addEventListener('keydown', event => {
    if (state.view !== 'admin' || event.isComposing || event.defaultPrevented) return;
    if (event.altKey) {
      if (event.key === 'ArrowLeft' && returnToParent()) event.preventDefault();
      return;
    }
    const openDialog = document.querySelector('dialog[open]');
    const withinFinder = document.getElementById('adminSearchDialog').open;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !openDialog) {
      event.preventDefault();
      void saveChanges();
      return;
    }
    if ((!openDialog || withinFinder) && (
      ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') ||
      (event.key === '/' && !isEditableTarget(event.target) && !event.ctrlKey && !event.metaKey)
    )) {
      event.preventDefault();
      openSearch();
      return;
    }
    if (withinFinder) {
      const results = Array.from(admin.querySelectorAll('[data-admin-search-result]'));
      if (event.target.id === 'adminSettingsSearch' && event.key === 'Enter' && results.length) {
        event.preventDefault();
        selectAdminSearchResult(results[0]);
        return;
      }
      const index = results.indexOf(event.target);
      if ((index >= 0 || event.target.id === 'adminSettingsSearch') && results.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        const next = index < 0 ? (event.key === 'ArrowDown' ? 0 : results.length - 1)
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
        results[next].focus();
      }
      return;
    }
    if (event.key === 'Escape') {
      const menu = event.target.closest?.('.admin-mcp-action-menu[open], .admin-skill-action-menu[open]');
      if (menu) { event.preventDefault(); menu.open = false; menu.querySelector('summary')?.focus(); }
      return;
    }
    const current = event.target.closest?.('[data-admin-page]');
    if (!current || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(admin.querySelectorAll('[data-admin-page]'));
    const direction = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (buttons.indexOf(current) + direction + buttons.length) % buttons.length;
    event.preventDefault();
    selectAdminPage(buttons[next].dataset.adminPage);
    buttons[next].focus();
  });
  document.getElementById('view-admin').addEventListener('click', async (event) => {
    const activeMcpMenu = event.target.closest('.admin-mcp-action-menu, .admin-skill-action-menu');
    document.querySelectorAll('.admin-mcp-action-menu[open], .admin-skill-action-menu[open]').forEach((menu) => {
      if (menu !== activeMcpMenu) menu.open = false;
    });
    const searchResult = event.target.closest?.('[data-admin-search-result]');
    if (searchResult) {
      selectAdminSearchResult(searchResult);
      return;
    }
    if (event.target.closest('[data-admin-close-dialog]')) {
      event.target.closest('dialog')?.close();
      return;
    }
    const changeButton = event.target.closest('[data-admin-change-id]');
    if (changeButton) {
      document.getElementById('adminReviewDialog').close();
      jumpToField(changeButton.dataset.adminChangeId, changeButton.dataset.adminSearchPage, changeButton.dataset.adminChangeModel);
      return;
    }
    const pageButton = event.target.closest('[data-admin-page], [data-admin-view]');
    if (pageButton) {
      selectAdminPage(pageButton.dataset.adminPage || pageButton.dataset.adminView);
      return;
    }
    const agenticToolButton = event.target.closest('[data-admin-agentic-tool-action]');
    if (agenticToolButton) {
      const action = agenticToolButton.dataset.adminAgenticToolAction || '';
      if (action === 'refresh' || action === 'processes') void refreshAdminAgenticTools();
      if (action === 'setup-codex') void refreshAdminAgenticTools({ setupCodex: true });
      return;
    }
    const mcpButton = event.target.closest('[data-admin-mcp-action]');
    if (mcpButton) {
      if (state.adminAgenticMcpBusy || state.adminConfigSaving) return;
      const action = mcpButton.dataset.adminMcpAction || '';
      if (state.adminMcpJsonDirty && ['import-zip', 'toggle-server', 'toggle-rag-search', 'remove', 'save-manual', 'install-manifest'].includes(action)) {
        state.adminAgenticMcpError = '작성 중인 MCP JSON을 먼저 저장하거나 되돌리세요.';
        renderAdminMcpUi();
        showAdminNotice(state.adminAgenticMcpError, 'warning');
        return;
      }
      if (['details', 'toggle-manual', 'toggle-manifest'].includes(action)) state.adminAgenticMcpError = '';
      const serverId = mcpButton.dataset.adminMcpServerId || '';
      mcpButton.closest('.admin-mcp-action-menu')?.removeAttribute('open');
      if (action === 'refresh') void refreshAdminAgenticMcp();
      if (action === 'reload') void reloadAdminAgenticMcp();
      if (action === 'import-zip') void writeMcpConfig(installAdminAgenticMcpZip);
      if (action === 'test') void testAdminAgenticMcpServer(serverId);
      if (action === 'details') {
        state.adminAgenticMcpSelectedServerId = serverId;
        state.adminMcpDetailsOpen = true;
        renderAdminMcpUi();
      }
      if (action === 'close-details') {
        state.adminMcpDetailsOpen = false;
        renderAdminMcpUi();
      }
      if (action === 'toggle-server') {
        void writeMcpConfig(setAdminAgenticMcpServerEnabled, serverId, mcpButton.dataset.adminMcpEnabled === 'true',
          mcpButton.dataset.adminMcpSsh === 'true');
      }
      if (action === 'toggle-rag-search') {
        void writeMcpConfig(setAdminAgenticMcpServerRagSearchEnabled,
          serverId,
          mcpButton.dataset.adminMcpRagSearchEnabled === 'true'
        );
      }
      if (action === 'remove') void writeMcpConfig(removeAdminAgenticMcpServer, serverId);
      if (action === 'toggle-manual') {
        state.adminAgenticMcpManualOpen = !state.adminAgenticMcpManualOpen;
        renderAdminMcpUi();
        if (state.adminAgenticMcpManualOpen) document.getElementById('adminMcpManualId')?.focus();
      }
      if (action === 'save-manual') void writeMcpConfig(saveManualAdminAgenticMcpServer);
      if (action === 'toggle-manifest') {
        state.adminAgenticMcpManifestOpen = !state.adminAgenticMcpManifestOpen;
        renderAdminMcpUi();
        if (state.adminAgenticMcpManifestOpen) document.getElementById('adminMcpManifestJson')?.focus();
      }
      if (action === 'install-manifest') void writeMcpConfig(installAdminAgenticMcpManifest);
      if (action === 'save-json') void saveChanges();
      return;
    }
    const processKillButton = event.target.closest('[data-admin-process-kill]');
    if (processKillButton) {
      if (!await confirmAdminAction({ title: '프로세스 종료', message: '이 프로세스에서 진행 중인 에이전트 작업이 중단될 수 있습니다.', confirmLabel: '프로세스 종료', danger: true })) return;
      void killAdminAgenticProcess(processKillButton.dataset.adminProcessKill || '');
      return;
    }
    const skillActionButton = event.target.closest('[data-admin-skill-action]');
    if (skillActionButton) {
      if (state.adminSkillSaving || state.adminSkillPackBusy) return;
      const action = skillActionButton.dataset.adminSkillAction || '';
      const skillKey = skillActionButton.dataset.adminSkillKey || state.adminSelectedSkillKey;
      skillActionButton.closest('.admin-skill-action-menu')?.removeAttribute('open');
      if (action === 'close') {
        if (!await confirmAdminSkillDiscard(state)) return;
        state.adminSkillEditor = null;
        state.adminSkillEditorError = '';
        state.adminSelectedSkillKey = '';
        renderAdminSkills();
      }
      if (action === 'clear-search') {
        state.adminSkillQuery = '';
        state.adminSkillFilter = 'all';
        renderAdminSkills();
        document.getElementById('adminSkillQuery')?.focus();
      }
      if ((action === 'preview' || action === 'source') && state.adminSkillEditor?.mode === 'view') {
        state.adminSkillEditor.documentView = action;
        renderAdminSkills();
        document.getElementById(action === 'source' ? 'adminSkillSourceBtn' : 'adminSkillPreviewBtn')?.focus();
      }
      if (action === 'refresh') void refreshAdminSkills();
      if (action === 'new') beginNewAdminSkill();
      if (action === 'import') void importAdminSkillFolder();
      if (action === 'install-superpowers') void installAdminSuperpowersSkillPack();
      if (action === 'view') void openAdminSkill(skillKey, 'view');
      if (action === 'edit') void openAdminSkill(skillKey, 'edit');
      if (action === 'edit-selected') {
        const editor = state.adminSkillEditor || {};
        if (editor.editable === true) {
          state.adminSkillEditor = { ...editor, mode: 'edit' };
          renderAdminSkills();
          document.getElementById('adminSkillContentInput')?.focus();
        }
      }
      if (action === 'cancel-edit') {
        if (!await confirmAdminSkillDiscard(state)) return;
        state.adminSkillEditorError = '';
        if (state.adminSkillEditor) state.adminSkillEditor = { ...state.adminSkillEditor, originalName: state.adminSkillEditor.name, originalContent: state.adminSkillEditor.content };
        const editor = state.adminSkillEditor || {};
        if (editor.mode === 'create') {
          state.adminSkillEditor = null;
          renderAdminSkills();
        } else if (editor.key) {
          void openAdminSkill(editor.key, 'view');
        }
      }
      if (action === 'save') void saveAdminSkillEditor();
      if (action === 'delete') void deleteAdminSkill(skillKey);
      if (action === 'pin') void toggleAdminSkillPinned(skillKey);
      if (action === 'toggle') void toggleBuiltinAdminSkill(skillKey);
      return;
    }
    const skillRow = event.target.closest('[data-admin-skill-key]');
    if (skillRow) {
      const skillKey = skillRow.dataset.adminSkillKey || '';
      if (skillKey && skillKey !== state.adminSelectedSkillKey) void openAdminSkill(skillKey, 'view');
      return;
    }
    const historyThreadButton = event.target.closest('[data-history-thread-id]');
    if (historyThreadButton) {
      const threadId = String(historyThreadButton.dataset.historyThreadId || '').trim();
      if (!threadId || threadId === state.historyReviewThreadId) return;
      void refreshHistory({ preferredHistoryThreadId: threadId }).catch(err => {
        const message = `대화 조회 실패: ${err.message}`;
        const dialog = document.getElementById('adminHistoryDialog');
        const notice = document.getElementById('adminHistoryDialogNotice');
        if (dialog?.open && dialog.dataset.threadId === threadId && notice) {
          notice.textContent = message;
          notice.hidden = false;
        }
        showAdminNotice(message, 'danger');
      });
      return;
    }
    const rebuildVectorButton = event.target.closest('#adminRebuildVectorIndexBtn');
    if (rebuildVectorButton) {
      void rebuildAdminVectorIndex();
      return;
    }
    const fullRebuildVectorButton = event.target.closest('#adminFullRebuildVectorIndexBtn');
    if (fullRebuildVectorButton) {
      if (!await confirmAdminAction({ title: '전체 검색 색인 다시 만들기', message: '원문은 유지됩니다. 검색 색인을 다시 만드는 동안 검색 응답이 느려질 수 있고 GPU와 디스크 사용량이 증가합니다.', confirmLabel: '전체 재색인 시작' })) return;
      void rebuildAdminVectorIndex(true);
      return;
    }
    const drainVectorButton = event.target.closest('#adminDrainVectorSyncBtn');
    if (drainVectorButton) {
      void startAdminVectorDrain();
      return;
    }
    const prewarmEmbeddingButton = event.target.closest('#adminPrewarmEmbeddingBtn');
    if (prewarmEmbeddingButton) {
      void prewarmAdminEmbedding();
    }
  });
  document.getElementById('view-admin').addEventListener('input', (event) => {
    if (event.target?.id === 'adminSettingsSearch') {
      state.adminSettingsQuery = String(event.target.value || '');
      view.renderSearchResults();
      return;
    }
    if (event.target?.id === 'adminSkillQuery') {
      state.adminSkillQuery = String(event.target.value || '');
      renderAdminSkills();
      return;
    }
    if (event.target?.id === 'adminSkillNameInput' && state.adminSkillEditor) {
      state.adminSkillEditor.name = String(event.target.value || '');
      state.adminSkillEditorError = '';
      updateAdminSkillDraftUi(state);
      return;
    }
    if (event.target?.id?.startsWith('adminMcpManual')) {
      state.adminMcpManualDraft = { ...(state.adminMcpManualDraft || {}), [event.target.id]: event.target.type === 'checkbox' ? event.target.checked : event.target.value };
      return;
    }
    if (event.target?.id === 'adminSkillContentInput' && state.adminSkillEditor) {
      state.adminSkillEditor = {
        ...state.adminSkillEditor,
        content: String(event.target.value || '')
      };
      state.adminSkillEditorError = '';
      updateAdminSkillDraftUi(state);
      return;
    }
    if (event.target?.id === 'adminAgenticMcpJson') {
      const json = String(event.target.value || '');
      state.adminMcpJsonDirty = json !== view.savedMcpJson();
      state.adminAgenticMcpJsonDraft = state.adminMcpJsonDirty ? json : '';
      updateAdminMcpSecretWarning();
      view.renderDraftSummary();
      return;
    }
    if (event.target?.id === 'adminMcpManifestJson') {
      state.adminAgenticMcpManifestDraft = String(event.target.value || '');
    }
    if (event.target?.id !== 'adminDraftUpstreamToken' && event.target?.closest?.('[data-admin-setting-id]')) {
      trackConfigField(event.target);
    }
  });
  document.getElementById('view-admin').addEventListener('change', (event) => {
    if (event.target?.id === 'adminModifiedOnly') {
      state.adminSettingsModifiedOnly = Boolean(event.target.checked);
      view.renderSearchResults();
      return;
    }
    if (event.target?.id === 'adminSkillOverwriteInput' && state.adminSkillEditor) { state.adminSkillEditor.overwrite = event.target.checked; return; }
    if (event.target?.id?.startsWith('adminMcpManual')) { state.adminMcpManualDraft = { ...(state.adminMcpManualDraft || {}), [event.target.id]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }; return; }
    if (event.target?.id === 'adminSkillFilter') {
      state.adminSkillFilter = String(event.target.value || 'all');
      renderAdminSkills();
      return;
    }
    if (event.target?.matches?.('[data-admin-mcp-enabled-toggle]')) {
      if (state.adminMcpJsonDirty) { renderAdminMcpUi(); showAdminNotice('작성 중인 MCP JSON을 먼저 저장하거나 되돌리세요.', 'warning'); return; }
      void writeMcpConfig(setAdminAgenticMcpEnabled, Boolean(event.target.checked));
      return;
    }
    if (event.target?.id !== 'adminDraftUpstreamToken' && event.target?.closest?.('[data-admin-setting-id]')) {
      trackConfigField(event.target);
    }
  });
  [
    ['adminDocTopKDefault', 'adminDocTopKDefaultRange'],
    ['adminContextWindowTokens', 'adminContextWindowTokensRange'],
    ['adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange'],
    ['adminUpstreamMaxBytes', 'adminUpstreamMaxBytesRange']
  ].forEach(([numberId, rangeId]) => {
    const numberEl = document.getElementById(numberId);
    const rangeEl = document.getElementById(rangeId);
    if (!numberEl || !rangeEl) return;
    numberEl.addEventListener('input', renderAdminOverview);
    rangeEl.addEventListener('input', () => {
      numberEl.value = rangeEl.value;
      renderAdminOverview();
    });
  });
  [
    'adminBaseUrl',
    'adminRagEnabledDefault',
    'adminRagMcpSearchEnabled',
    'adminUpstreamTimeoutMs',
    'adminWikiSemanticSearchEnabled',
    'adminWikiGraphEnabled',
    'adminWikiIncludeNeedsRefreshInRag',
    'adminWikiEmbeddingTimeoutMs',
    'adminLogLevel',
    'adminLogRotateMaxBytes'
  ].forEach((id) => {
    const renderPreview = () => {
      if (id === 'adminBaseUrl') controller.scheduleAdminConnectionPreview();
      renderAdminOverview();
      if (id === 'adminLogRotateMaxBytes') renderAdminUi();
    };
    document.getElementById(id)?.addEventListener('input', renderPreview);
    document.getElementById(id)?.addEventListener('change', renderPreview);
  });

  const tokenDialog = document.getElementById('adminTokenDialog');
  document.getElementById('openAdminTokenDialog').addEventListener('click', () => {
    const notice = document.getElementById('adminTokenDialogNotice');
    if (notice) notice.hidden = true;
    tokenDialog.showModal();
    document.getElementById('upstreamToken').focus();
  });
  document.getElementById('closeAdminTokenDialog').addEventListener('click', () => {
    if (!state.adminTokenSaving) tokenDialog.close();
  });
  tokenDialog.addEventListener('cancel', event => { if (state.adminTokenSaving) event.preventDefault(); });
  tokenDialog.addEventListener('close', () => {
    document.getElementById('upstreamToken').value = '';
    state.adminTokenVisible = false;
    renderAdminUi();
  });
  document.getElementById('saveUpstreamToken').addEventListener('click', async () => {
    if (await saveUpstreamToken()) tokenDialog.close();
  });

  document.getElementById('checkUpstreamToken').addEventListener('click', event => void runAction(event.currentTarget, refreshTokenMeta, '확인 중…'));
}

module.exports = { bindAdminEvents };
