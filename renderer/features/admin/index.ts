const { createAgenticAdminView } = require('./agentic-admin');
const { createAdminController } = require('./controller');
const { bindAdminEvents } = require('./events');
const {
  createAdminConfigForm,
  previewMegabytesToBytes,
  previewPositiveInt,
  previewUnitNumber,
  syncAdminRangePair
} = require('./config-form');
const { createAdminJobsView } = require('./jobs-view');
const { createAdminView } = require('./view');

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
    renderSidebarSummary,
    renderAdminOverview: () => adminView.renderAdminOverview()
  });

  adminView = createAdminView({
    state,
    getCurrentConfig,
    modelService: {
      fallbackModelId: modelService.fallbackModelId,
      availableAdminModelRecords: modelService.availableAdminModelRecords,
      findAdminModelRecord: modelService.findAdminModelRecord,
      findModelRecord: modelService.findModelRecord
    },
    configHelpers: {
      previewMegabytesToBytes,
      previewPositiveInt,
      syncAdminRangePair
    },
    agenticAdminView,
    jobsView,
    threadDisplayTitle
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
    renderAdminOverview: adminView.renderAdminOverview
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
    jobsView.setJobControls({ activeJob });
    await synchronizeKnowledgeJobs();
    jobsView.renderAdminVectorStatus();
    jobsView.renderJobs();
    jobsView.renderOpsSummary();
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
    onModelsChanged: adminView.renderAdminModelCatalog,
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
