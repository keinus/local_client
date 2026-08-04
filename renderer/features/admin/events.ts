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
    syncConfigForm,
    buildModelCatalogRequestFromForm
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
  const { renderJobs } = jobsView;
  const { refreshJobs, cancelSelectedJob } = jobService;

  document.getElementById('refreshJobs')?.addEventListener('click', refreshJobs);
  document.getElementById('jobFilter')?.addEventListener('change', (event) => {
    state.jobFilter = event.target.value || 'all';
    renderJobs();
  });
  document.getElementById('cancelJob')?.addEventListener('click', () => cancelSelectedJob(document.getElementById('cancelJobId')?.value?.trim() || ''));
  document.getElementById('jobsList')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-job-cancel]');
    if (!button) return;
    cancelSelectedJob(button.dataset.jobCancel);
  });

  document.getElementById('refreshStatus')?.addEventListener('click', refreshStatus);
  document.getElementById('refreshHistory').addEventListener('click', refreshHistory);
  document.getElementById('loadConfigBtn').addEventListener('click', async () => {
    await Promise.all([refreshConfig(), refreshStatus(), refreshTokenMeta()]);
    await refreshAdminModelCatalog(buildModelCatalogRequestFromForm());
  });
  document.getElementById('resetConfigDraftBtn').addEventListener('click', () => {
    syncConfigForm();
    showAdminNotice('저장된 설정값으로 폼을 되돌렸습니다. 아직 저장은 하지 않았습니다.', 'neutral');
  });
  document.getElementById('saveConfigBtn').addEventListener('click', saveAdminConfig);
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
  });
  document.getElementById('view-admin').addEventListener('keydown', (event) => {
    const sectionButton = event.target.closest('[data-admin-section]');
    if (!sectionButton || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(document.querySelectorAll('[data-admin-section]'));
    const currentIndex = buttons.indexOf(sectionButton);
    if (currentIndex < 0 || !buttons.length) return;
    event.preventDefault();
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    const nextButton = buttons[nextIndex];
    state.adminSection = nextButton.dataset.adminSection;
    renderAdminUi();
    nextButton.focus();
    if (state.adminSection === 'tools') void refreshAdminAgenticTools();
    if (state.adminSection === 'mcp') void refreshAdminAgenticMcp();
  });
  document.getElementById('view-admin').addEventListener('click', (event) => {
    const sectionButton = event.target.closest('[data-admin-section]');
    if (sectionButton) {
      state.adminSection = sectionButton.dataset.adminSection;
      renderAdminUi();
      if (state.adminSection === 'tools') void refreshAdminAgenticTools();
      if (state.adminSection === 'mcp') void refreshAdminAgenticMcp();
      return;
    }
    const agenticToolButton = event.target.closest('[data-admin-agentic-tool-action]');
    if (agenticToolButton) {
      const action = agenticToolButton.dataset.adminAgenticToolAction || '';
      if (action === 'refresh' || action === 'processes') void refreshAdminAgenticTools();
      return;
    }
    const mcpButton = event.target.closest('[data-admin-mcp-action]');
    if (mcpButton) {
      const action = mcpButton.dataset.adminMcpAction || '';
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
      if (action === 'remove') void removeAdminAgenticMcpServer(serverId);
      if (action === 'toggle-manual') {
        state.adminAgenticMcpManualOpen = !state.adminAgenticMcpManualOpen;
        renderAdminMcpUi();
      }
      if (action === 'save-manual') void saveManualAdminAgenticMcpServer();
      if (action === 'toggle-manifest') {
        state.adminAgenticMcpManifestOpen = !state.adminAgenticMcpManifestOpen;
        renderAdminMcpUi();
      }
      if (action === 'install-manifest') void installAdminAgenticMcpManifest();
      if (action === 'save-json') void saveAdminConfig();
      return;
    }
    const processKillButton = event.target.closest('[data-admin-process-kill]');
    if (processKillButton) {
      void killAdminAgenticProcess(processKillButton.dataset.adminProcessKill || '');
      return;
    }
    const skillActionButton = event.target.closest('[data-admin-skill-action]');
    if (skillActionButton) {
      const action = skillActionButton.dataset.adminSkillAction || '';
      const skillKey = skillActionButton.dataset.adminSkillKey || state.adminSelectedSkillKey;
      if (action === 'refresh') void refreshAdminSkills();
      if (action === 'new') beginNewAdminSkill();
      if (action === 'import') void importAdminSkillFolder();
      if (action === 'install-superpowers') void installAdminSuperpowersSkillPack();
      if (action === 'view') void openAdminSkill(skillKey, 'view');
      if (action === 'edit') void openAdminSkill(skillKey, 'edit');
      if (action === 'edit-selected') {
        const editor = state.adminSkillEditor || {};
        if (editor.origin === 'user') {
          state.adminSkillEditor = { ...editor, mode: 'edit' };
          renderAdminSkills();
        }
      }
      if (action === 'cancel-edit') {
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
    if (event.target?.id === 'adminSkillQuery') {
      state.adminSkillQuery = String(event.target.value || '');
      renderAdminSkills();
      return;
    }
    if (event.target?.id === 'adminSkillContentInput' && state.adminSkillEditor) {
      state.adminSkillEditor = {
        ...state.adminSkillEditor,
        content: String(event.target.value || '')
      };
      return;
    }
    if (event.target?.id === 'adminAgenticMcpJson') {
      state.adminAgenticMcpJsonDraft = String(event.target.value || '');
      updateAdminMcpSecretWarning();
    }
    if (event.target?.id === 'adminMcpManifestJson') {
      state.adminAgenticMcpManifestDraft = String(event.target.value || '');
    }
  });
  document.getElementById('view-admin').addEventListener('change', (event) => {
    if (event.target?.id === 'adminSkillFilter') {
      state.adminSkillFilter = String(event.target.value || 'all');
      renderAdminSkills();
      return;
    }
    if (event.target?.matches?.('[data-admin-mcp-enabled-toggle]')) {
      void setAdminAgenticMcpEnabled(Boolean(event.target.checked));
    }
  });
  [
    ['adminDocTopKDefault', 'adminDocTopKDefaultRange'],
    ['adminContextMaxCharsTotal', 'adminContextMaxCharsTotalRange'],
    ['adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange'],
    ['adminUpstreamMaxBytes', 'adminUpstreamMaxBytesRange']
  ].forEach(([numberId, rangeId]) => {
    const numberEl = document.getElementById(numberId);
    const rangeEl = document.getElementById(rangeId);
    if (!numberEl || !rangeEl) return;
    numberEl.addEventListener('input', () => {
      renderAdminUi();
      renderAdminOverview();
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
    'adminWikiIncludeNeedsRefreshInRag',
    'adminWikiEmbeddingTimeoutMs',
    'adminWikiRerankCandidateLimit',
    'adminWikiRerankBatchSize',
    'adminWikiRerankMaxLength',
    'adminWikiRerankTimeoutMs',
    'adminWikiRerankScoreWeight',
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

  document.getElementById('checkUpstreamToken').addEventListener('click', refreshTokenMeta);
}

module.exports = { bindAdminEvents };
