const { createAgenticAdminView } = require('./agentic-admin');
const { createAdminController } = require('./controller');
const { createAdminDraftState } = require('./draft-state');
const { bindAdminEvents } = require('./events');
const {
  createAdminConfigForm,
  previewUnitNumber,
  syncAdminRangePair
} = require('./config-form');
const { createAdminJobsView } = require('./jobs-view');
const navigation = require('./navigation');
const { createAdminAiConnectionPage } = require('./pages/ai-connection');
const { createAdminOperationsPage } = require('./pages/operations');
const { createAdminRecordsPage } = require('./pages/records');
const { createAdminRetrievalPage } = require('./pages/retrieval');
const settingsSearch = require('./settings-search');
const { createAdminView } = require('./view');
const { setNotice: setDomNotice } = require('../../shared/dom');

function createAdminFeature({
  state,
  getAppApi,
  getCurrentConfig,
  modelService,
  jobService,
  jobTone,
  renderSidebarSummary,
  threadDisplayTitle,
  applyInitialChatDefaults,
  syncChatControls,
  renderKnowledgeSummary,
  renderWorkspaceSidebar,
  renderWorkspaceConversation,
  renderStatusSummary,
  setInfo,
  synchronizeKnowledgeJobs,
  refreshHistory
}) {
  let adminView = null;
  const draftState = createAdminDraftState();

  const agenticAdminView = createAgenticAdminView({
    state,
    getCurrentConfig,
    renderAdminUi: () => adminView.renderAdminUi()
  });

  const jobsView = createAdminJobsView({
    state,
    getCurrentConfig,
    jobService,
    jobTone,
    previewUnitNumber,
    renderSidebarSummary
  });

  const aiConnectionPage = createAdminAiConnectionPage({
    state,
    modelService: {
      fallbackModelId: modelService.fallbackModelId,
      availableAdminModelRecords: modelService.availableAdminModelRecords,
      findAdminModelRecord: modelService.findAdminModelRecord
    },
    adminMiniStatHtml: jobsView.adminMiniStatHtml,
    setNotice: setDomNotice
  });
  const retrievalPage = createAdminRetrievalPage({
    state,
    configHelpers: { syncAdminRangePair },
    jobsView
  });
  const operationsPage = createAdminOperationsPage({ agenticAdminView, jobsView });
  const recordsPage = createAdminRecordsPage({ state, threadDisplayTitle });
  const pages = [
    {
      key: 'ai-connection',
      html: aiConnectionPage.html,
      render: aiConnectionPage.renderStatus,
      renderModelCatalog: aiConnectionPage.renderModelCatalog,
      renderTokenMeta: aiConnectionPage.renderTokenMeta
    },
    {
      key: 'retrieval',
      html: retrievalPage.html,
      render: () => {
        retrievalPage.renderHints();
        retrievalPage.renderStatus();
      }
    },
    {
      key: 'agent-runtime',
      html: agenticAdminView.adminAgenticRuntimeHtml,
      render: agenticAdminView.renderAdminAgenticRuntimeStatus
    },
    {
      key: 'skills',
      html: agenticAdminView.adminSkillsHtml,
      render: agenticAdminView.renderAdminSkills
    },
    {
      key: 'mcp',
      html: agenticAdminView.adminMcpManagementHtml,
      render: agenticAdminView.renderAdminMcpPanel
    },
    {
      key: 'operations',
      html: operationsPage.html,
      render: operationsPage.renderStatus
    },
    {
      key: 'records',
      html: recordsPage.html,
      renderHistoryReview: recordsPage.renderHistoryReview,
      selectHistoryReviewThread: recordsPage.selectHistoryReviewThread
    }
  ];

  const savedMcpJson = () => agenticAdminView.adminAgenticMcpSavedJson(getCurrentConfig()?.agentic || {});
  adminView = createAdminView({
    state,
    navigation,
    pages,
    draftState,
    settingsSearch,
    jobsView,
    savedMcpJson,
    validateAdminMcpJson: agenticAdminView.validateAdminMcpJson
  });

  const configForm = createAdminConfigForm({
    state,
    getCurrentConfig,
    modelService: {
      normalizeStoredModelMeta: modelService.normalizeStoredModelMeta,
      findAdminModelRecord: modelService.findAdminModelRecord
    },
    adminAgenticMcpJson: agenticAdminView.adminAgenticMcpJson,
    renderAdminMcpPanel: agenticAdminView.renderAdminMcpPanel,
    renderAdminUi: adminView.renderAdminUi,
    renderAdminModelCatalog: adminView.renderAdminModelCatalog,
    renderAdminOverview: adminView.renderAdminOverview,
    draftState,
    settingFields: settingsSearch.ADMIN_SETTING_FIELDS,
    renderDraftState: adminView.renderDraftSummary
  });

  const controller = createAdminController({
    state,
    getAppApi,
    configForm,
    adminView,
    jobsView,
    agenticAdminView,
    modelService,
    applyInitialChatDefaults,
    syncChatControls,
    renderKnowledgeSummary,
    renderWorkspaceSidebar,
    renderWorkspaceConversation,
    renderStatusSummary,
    setInfo,
    refreshJobs: jobService.refreshJobs
  });

  async function onJobsChanged({ activeJob }) {
    await synchronizeKnowledgeJobs();
    jobsView.renderOpsSummary();
    if (state.view !== 'admin' || !['operations', 'operations/maintenance'].includes(state.adminSection)) return;
    jobsView.setJobControls({ activeJob });
    jobsView.renderAdminVectorStatus();
    jobsView.renderJobs();
    jobsView.renderRawJobs();
  }

  function refreshModelCatalog(options) {
    return modelService.refreshAdminModelCatalog(
      configForm.buildModelCatalogRequestFromForm(options)
    );
  }

  function bindAdminFeatureEvents() {
    bindAdminEvents({
      state,
      view: {
        ...adminView,
        savedMcpJson,
        refreshHistory,
        refreshModelCatalog,
        refreshAdminModelCatalog: modelService.refreshAdminModelCatalog
      },
      configForm,
      agenticAdminView,
      controller,
      jobsView,
      jobService
    });
  }

  return {
    mount: adminView.mount,
    render: adminView.render,
    bindEvents: bindAdminFeatureEvents,
    syncConfigForm: configForm.syncConfigForm,
    refreshConfig: controller.refreshConfig,
    refreshStatus: controller.refreshStatus,
    refreshTokenMeta: controller.refreshTokenMeta,
    refreshModelCatalog,
    refreshSkills: controller.refreshAdminSkills,
    refreshAgenticTools: controller.refreshAdminAgenticTools,
    refreshAgenticMcp: controller.refreshAdminAgenticMcp,
    onModelsChanged() {
      adminView.renderAdminModelCatalog();
      configForm.syncModelContextWindow();
      adminView.renderAdminUi();
    },
    onJobsChanged,
    onJobCancelError: jobsView.renderCancelError,
    selectHistoryReviewThread: adminView.selectHistoryReviewThread,
    onHistoryChanged: ({ messages, groups, meta }) =>
      adminView.renderAdminHistoryReview(messages, groups, meta),
    renderOpsSummary: jobsView.renderOpsSummary,
    showNotice: adminView.showAdminNotice,
    renderVectorStatus: jobsView.renderAdminVectorStatus
  };
}

module.exports = { createAdminFeature };
