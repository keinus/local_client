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

  function selectAdminPage(page) {
    state.adminSection = page;
    state.adminNavigationOpen = false;
    renderAdminUi();
    const host = document.querySelector('.admin-page-host');
    if (host) host.scrollTop = 0;
    if (state.adminSection === 'operations') { void refreshAdminAgenticTools(); void refreshJobs().catch(err => showAdminNotice(`작업 조회 실패: ${err.message}`, 'danger')); }
    if (state.adminSection === 'agent-runtime') void refreshAdminAgenticTools();
    if (state.adminSection === 'skills') void refreshAdminSkills();
    if (state.adminSection === 'mcp') void refreshAdminAgenticMcp();
  }

  function isEditableTarget(target) {
    const tagName = String(target?.tagName || '').toLowerCase();
    return ['input', 'textarea', 'select'].includes(tagName) || target?.isContentEditable === true;
  }

  function clearAdminSearch() {
    state.adminSettingsQuery = '';
    renderAdminUi();
  }

  function selectAdminSearchResult(button) {
    const fieldId = String(button?.dataset?.adminSearchResult || '').trim();
    const page = String(button?.dataset?.adminSearchPage || '').trim();
    if (!fieldId || !page) return;
    if (highlightTimer) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
    state.adminSettingsQuery = '';
    state.adminSettingsHighlightId = fieldId;
    selectAdminPage(page);
    const targetField = document.getElementById(fieldId);
    const targetRow = targetField?.closest?.('[data-admin-setting-id]') || null;
    const targetDisclosure = targetRow?.closest?.('details.admin-advanced-disclosure') || null;
    if (targetDisclosure) targetDisclosure.open = true;
    requestAnimationFrame(() => {
      targetRow?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      targetField?.focus?.({ preventScroll: true });
      highlightTimer = setTimeout(() => {
        state.adminSettingsHighlightId = '';
        highlightTimer = null;
        requestAnimationFrame(renderAdminUi);
      }, 1800);
    });
  }

  async function runAction(button, action, label = '처리 중…') {
    if (button?.disabled) return;
    const previous = button?.textContent;
    if (button) { button.disabled = true; button.textContent = label; }
    try { await action(); } catch (err) { showAdminNotice(`작업 실패: ${err.message}`, 'danger'); }
    finally { if (button?.isConnected) { button.disabled = false; button.textContent = previous; } }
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

  document.getElementById('refreshStatus')?.addEventListener('click', refreshStatus);
  document.getElementById('refreshHistory').addEventListener('click', event => void runAction(event.currentTarget, refreshHistory, '불러오는 중…'));
  document.getElementById('loadConfigBtn').addEventListener('click', async event => {
    const button = event.currentTarget;
    if (configForm.hasUnsavedChanges() && !await confirmAdminAction({ title: '저장된 설정을 다시 읽을까요?', message: '저장하지 않은 일반 설정과 MCP JSON 초안이 사라집니다.', confirmLabel: '초안 버리고 다시 읽기', danger: true })) return;
    await runAction(button, async () => {
      state.adminAgenticMcpJsonDraft = '';
      state.adminMcpJsonDirty = false;
      await Promise.all([refreshConfig(), refreshStatus(), refreshTokenMeta()]);
      await refreshAdminModelCatalog(buildModelCatalogRequestFromForm());
    }, '불러오는 중…');
  });
  document.getElementById('resetConfigDraftBtn').addEventListener('click', async () => {
    if (!await confirmAdminAction({ title: '설정 초안을 되돌릴까요?', message: '저장하지 않은 설정 변경이 사라집니다.', confirmLabel: '초안 되돌리기', danger: true })) return;
    resetConfigDraft();
    showAdminNotice('저장된 설정값으로 폼을 되돌렸습니다. 아직 저장은 하지 않았습니다.', 'neutral');
  });
  document.getElementById('saveConfigBtn').addEventListener('click', saveAdminConfig);
  document.getElementById('resetModelGenerationBtn')?.addEventListener('click', () => configForm.resetModelGeneration());
  document.querySelectorAll('[data-generation-preset]').forEach(button => button.addEventListener('click', () => {
    const input = document.getElementById('adminReasoningBudgetTokens');
    if (!input || (input.disabled && button.dataset.generationPreset !== '')) return;
    input.value = button.dataset.generationPreset;
    trackConfigField(input);
  }));
  document.getElementById('refreshAdminModelCatalogBtn').addEventListener('click', () => {
    refreshAdminModelCatalog(buildModelCatalogRequestFromForm({ strict: true })).catch((err) => {
      state.adminModelOptionsError = err.message;
      renderAdminModelCatalog();
    });
  });
  document.getElementById('toggleUpstreamTokenVisibility').addEventListener('click', () => {
    state.adminTokenVisible = !state.adminTokenVisible;
    renderAdminUi();
  });
  document.getElementById('adminModelSelect').addEventListener('change', () => {
    renderAdminModelCatalog();
    syncModelContextWindow();
    renderAdminUi();
  });
  document.getElementById('view-admin').addEventListener('keydown', (event) => {
    if (event.key === '/' && !isEditableTarget(event.target)) {
      event.preventDefault();
      document.getElementById(state.adminSection === 'skills' ? 'adminSkillQuery' : 'adminSettingsSearch')?.focus();
      return;
    }
    const searchResult = event.target.closest?.('[data-admin-search-result]');
    if ((event.target.id === 'adminSettingsSearch' || searchResult) && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      const results = Array.from(document.querySelectorAll('[data-admin-search-result]'));
      if (results.length) { event.preventDefault(); const index = results.indexOf(event.target); results[(index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length].focus(); }
      return;
    }
    if (event.key === 'Escape' && state.adminNavigationOpen) {
      state.adminNavigationOpen = false; renderAdminUi(); document.getElementById('adminNavigationToggle')?.focus(); return;
    }
    if (event.key === 'Escape' && state.adminSettingsQuery) {
      event.preventDefault();
      clearAdminSearch();
      document.getElementById('adminSettingsSearch')?.focus();
      return;
    }
    if (event.key === 'Escape') {
      const openMcpMenu = document.querySelector('.admin-mcp-action-menu[open], .admin-skill-action-menu[open]');
      if (openMcpMenu) {
        event.preventDefault();
        openMcpMenu.open = false;
        openMcpMenu.querySelector('summary')?.focus();
        return;
      }
    }
    const pageButton = event.target.closest('[data-admin-page]');
    if (!pageButton || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(document.querySelectorAll('[data-admin-page]'));
    const currentIndex = buttons.indexOf(pageButton);
    if (currentIndex < 0 || !buttons.length) return;
    event.preventDefault();
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    const nextButton = buttons[nextIndex];
    const navigationWasOpen = state.adminNavigationOpen;
    selectAdminPage(nextButton.dataset.adminPage);
    if (navigationWasOpen) { state.adminNavigationOpen = true; renderAdminUi(); }
    nextButton.focus();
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
    const pageButton = event.target.closest('[data-admin-page]');
    if (pageButton) {
      selectAdminPage(pageButton.dataset.adminPage);
      return;
    }
    if (event.target.closest('[data-admin-clear-filter]')) { state.adminSettingsModifiedOnly = false; renderAdminUi(); return; }
    if (event.target.closest('#adminNavigationToggle')) {
      state.adminNavigationOpen = !state.adminNavigationOpen;
      renderAdminUi();
      return;
    }
    if (event.target.closest('[data-admin-navigation-close]')) {
      state.adminNavigationOpen = false;
      renderAdminUi();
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
      if (state.adminMcpJsonDirty && ['import-zip','toggle-server','toggle-rag-search','remove','save-manual','install-manifest'].includes(action)) { showAdminNotice('작성 중인 MCP JSON을 먼저 저장하거나 초안 되돌리기로 정리하세요.', 'warning'); return; }
      const serverId = mcpButton.dataset.adminMcpServerId || '';
      if (action === 'refresh') void refreshAdminAgenticMcp();
      if (action === 'reload') void reloadAdminAgenticMcp();
      if (action === 'import-zip') void installAdminAgenticMcpZip();
      if (action === 'test') void testAdminAgenticMcpServer(serverId);
      if (action === 'details') {
        state.adminAgenticMcpSelectedServerId = serverId;
        renderAdminMcpUi();
      }
      if (action === 'toggle-server') {
        void setAdminAgenticMcpServerEnabled(serverId, mcpButton.dataset.adminMcpEnabled === 'true');
      }
      if (action === 'toggle-rag-search') {
        void setAdminAgenticMcpServerRagSearchEnabled(
          serverId,
          mcpButton.dataset.adminMcpRagSearchEnabled === 'true'
        );
      }
      if (action === 'remove') void removeAdminAgenticMcpServer(serverId);
      if (action === 'toggle-manual') {
        state.adminAgenticMcpManualOpen = !state.adminAgenticMcpManualOpen;
        renderAdminMcpUi();
        if (state.adminAgenticMcpManualOpen) document.getElementById('adminMcpManualId')?.focus();
      }
      if (action === 'save-manual') void saveManualAdminAgenticMcpServer();
      if (action === 'toggle-manifest') {
        state.adminAgenticMcpManifestOpen = !state.adminAgenticMcpManifestOpen;
        renderAdminMcpUi();
        if (state.adminAgenticMcpManifestOpen) document.getElementById('adminMcpManifestJson')?.focus();
      }
      if (action === 'install-manifest') void installAdminAgenticMcpManifest();
      if (action === 'save-json') void saveAdminConfig();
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
      state.historyReviewThreadId = threadId;
      void refreshHistory({ preferredHistoryThreadId: threadId });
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
      renderAdminUi();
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
      state.adminAgenticMcpJsonDraft = String(event.target.value || '');
      state.adminMcpJsonDirty = true;
      updateAdminMcpSecretWarning();
      view.renderDraftSummary();
    }
    if (event.target?.id === 'adminMcpManifestJson') {
      state.adminAgenticMcpManifestDraft = String(event.target.value || '');
    }
    if (event.target?.closest?.('[data-admin-setting-id]')) {
      trackConfigField(event.target);
    }
  });
  document.getElementById('view-admin').addEventListener('change', (event) => {
    if (event.target?.id === 'adminModifiedOnly') {
      state.adminSettingsModifiedOnly = Boolean(event.target.checked);
      renderAdminUi();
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
      void setAdminAgenticMcpEnabled(Boolean(event.target.checked));
      return;
    }
    if (event.target?.closest?.('[data-admin-setting-id]')) {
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
    numberEl.addEventListener('input', () => {
      renderAdminUi();
      renderAdminOverview();
      trackConfigField(numberEl);
    });
    numberEl.addEventListener('change', renderAdminOverview);
    rangeEl.addEventListener('input', (event) => {
      if (numberEl) {
        numberEl.value = String(event.target.value || numberEl.value || '');
      }
      renderAdminUi();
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
      renderAdminOverview();
      if (id === 'adminLogRotateMaxBytes') renderAdminUi();
    };
    document.getElementById(id)?.addEventListener('input', renderPreview);
    document.getElementById(id)?.addEventListener('change', renderPreview);
  });

  document.getElementById('saveUpstreamToken').addEventListener('click', saveUpstreamToken);

  document.getElementById('checkUpstreamToken').addEventListener('click', event => void runAction(event.currentTarget, refreshTokenMeta, '확인 중…'));
}

module.exports = { bindAdminEvents };
