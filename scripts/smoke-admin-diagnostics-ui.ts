/* eslint-disable no-console */

const fs = require('node:fs');
const path = require('node:path');
const { readRendererSources, rendererSourceText, rendererContains } = require('./renderer-source-index');
const { rendererDeclarationSource, rendererFunctionSource } = require('./renderer-ast');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function readRepoFile(...parts) {
  return fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');
}

function main() {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const rendererSources = readRendererSources(repoRoot);
  const agenticAdminText = rendererSourceText(rendererSources, 'renderer/features/admin/pages/mcp.ts');
  const skillsPageText = rendererSourceText(rendererSources, 'renderer/features/admin/pages/skills.ts');
  const adminViewText = rendererSourceText(rendererSources, 'renderer/features/admin/view.ts');
  const aiConnectionPageText = rendererSourceText(rendererSources, 'renderer/features/admin/pages/ai-connection.ts');
  const agentRuntimePageText = rendererSourceText(rendererSources, 'renderer/features/admin/pages/agent-runtime.ts');
  const retrievalPageText = rendererSourceText(rendererSources, 'renderer/features/admin/pages/retrieval.ts');
  const operationsPageText = rendererSourceText(rendererSources, 'renderer/features/admin/pages/operations.ts');
  const recordsPageText = rendererSourceText(rendererSources, 'renderer/features/admin/pages/records.ts');
  const htmlText = readRepoFile('renderer', 'index.html');
  const ipcText = [
    readRepoFile('src', 'ipc.ts'),
    ...fs.readdirSync(path.join(repoRoot, 'src', 'ipc'))
      .filter((name) => name.endsWith('.ts'))
      .sort()
      .map((name) => readRepoFile('src', 'ipc', name))
  ].join('\n');
  const preloadText = readRepoFile('preload.ts');
  const adminCss = readRepoFile('renderer', 'styles-v3', '70-admin.css');
  const responsiveStylesText = readRepoFile('renderer', 'styles-v3', '90-responsive.css');
  const adminUiSmokeText = readRepoFile('scripts', 'smoke-admin-ui.ts');
  const buildAdminApiPathsSource = rendererFunctionSource(rendererSources, 'buildAdminApiPathsFromForm');
  const buildModelCatalogRequestSource = rendererFunctionSource(rendererSources, 'buildModelCatalogRequestFromForm');
  const readConfigFormSource = rendererFunctionSource(rendererSources, 'readConfigForm');
  const renderAdminVectorStatusSource = rendererFunctionSource(rendererSources, 'renderAdminVectorStatus');
  const menuBlock = rendererDeclarationSource(rendererSources, 'MENU');

  assert(!htmlText.includes('view-operations'), 'top-level Operations view should be removed from index.html');
  assert(!menuBlock.includes("key: 'operations'"), 'Operations should not be present in MENU');
  assert(!rendererContains(rendererSources, 'operations.innerHTML'), 'Operations should not render as a standalone view');
  assert(rendererContains(rendererSources, "view === 'operations' ? 'admin'"), 'legacy operations navigation should redirect to Admin');
  assert(rendererContains(rendererSources, 'admin-command-bar'), 'Admin should use a compact command bar');
  assert(rendererContains(rendererSources, 'admin-navigation'), 'Admin should expose vertical settings navigation');
  assert(rendererContains(rendererSources, 'admin-control-deck'), 'Admin should render the control-deck shell');
  assert(rendererContains(rendererSources, 'adminSettingsSearch'), 'Admin should expose global settings search');
  assert(rendererContains(rendererSources, 'adminModifiedOnly'), 'Admin should expose the modified-only filter');
  assert(rendererContains(rendererSources, 'adminNavigationToggle'), 'Admin should expose mobile navigation controls');
  assert(adminCss.includes('#view-admin {'), 'Admin token scope missing');
  assert(adminCss.includes('--admin-bg: var(--v3-bg)'), 'Admin background should use the shared slate token');
  assert(adminCss.includes('--admin-accent: var(--v3-accent)'), 'Admin accent should use the shared slate token');
  assert(!adminCss.includes('#39b88f'), 'legacy Admin emerald accent remained');
  assert(!adminCss.includes('#52cfa5'), 'legacy Admin bright emerald accent remained');
  assert(adminCss.includes('grid-template-columns: 216px minmax(0, 1fr)'), 'desktop navigation column changed');
  assert(!adminCss.includes('grid-template-columns: minmax(520px, 1fr) 288px'), 'Admin should not reserve space for duplicate status rails');
  assert(responsiveStylesText.includes('@container admin-page-main (max-width: 600px)'), 'settings should respond to the available content width');
  assert(responsiveStylesText.includes('@media (max-width: 900px)'), 'navigation drawer breakpoint missing');
  assert(!adminCss.includes('.admin-subnav'), 'old subnav CSS remained');
  assert(adminUiSmokeText.includes('ADMIN_UI_CAPTURE_DIR'), 'Admin UI capture opt-in missing');
  assert(adminUiSmokeText.includes("client.send('Page.captureScreenshot'"), 'Admin UI screenshot capture missing');
  assert(rendererContains(rendererSources, "key: 'skills'"), 'Admin should expose Skills section');
  assert(rendererDeclarationSource(rendererSources, 'adminSkillsHtml').includes('function adminSkillsHtml()'), 'Admin should render Skills section');
  assert(rendererContains(rendererSources, "key: 'mcp'"), 'Admin should expose dedicated MCP section');
  assert(rendererDeclarationSource(rendererSources, 'adminMcpManagementHtml').includes('function adminMcpManagementHtml()'), 'Admin should render dedicated MCP management UI');
  assert(agenticAdminText.includes('설치된 서버'), 'Admin MCP tab should render installed MCP list');
  assert(!agenticAdminText.includes('<h2>Installable</h2>'), 'Admin MCP tab should not render a static installable MCP catalog');
  assert(!agenticAdminText.includes('admin-mcp-catalog-panel'), 'Admin MCP tab should not include the old installable panel');
  assert(agenticAdminText.includes('stdio 직접 추가'), 'Admin MCP tab should keep manual stdio server registration');
  assert(agenticAdminText.includes('adminAgenticMcpJson'), 'Admin MCP tab should keep advanced MCP JSON editor');
  assert(agenticAdminText.includes('adminAgenticMcpSecretWarning'), 'Admin Agentic Tools should warn for secret-like MCP env keys');
  assert(agenticAdminText.includes('Prefer envFromHost'), 'Admin MCP secret warning should recommend envFromHost');
  assert(agenticAdminText.includes("server.warm ? '준비됨' : '대기 중'"), 'Admin MCP status should distinguish warm and cold servers');
  assert(agenticAdminText.includes('server.lastDiscoveryMs'), 'Admin MCP status should render the latest discovery duration');
  assert(agenticAdminText.includes('server.lastCallMs'), 'Admin MCP status should render the latest call duration');
  assert(agenticAdminText.includes('server.restartCount'), 'Admin MCP status should render restart count');
  assert(rendererContains(rendererSources, "return 'MCP timeout'"), 'Chat RAG diagnostics should identify MCP timeouts');
  assert(rendererContains(rendererSources, "return 'MCP cold'"), 'Chat RAG diagnostics should identify cold MCP connections');
  assert(rendererContains(rendererSources, "return 'MCP warm'"), 'Chat RAG diagnostics should identify warm MCP connections');
  assert(agenticAdminText.includes('data-admin-mcp-action="reload"'), 'Admin MCP tab should expose MCP reload action');
  assert(agenticAdminText.includes('data-admin-mcp-action="test"'), 'Admin MCP tab should expose MCP test action');
  assert(agenticAdminText.includes('data-admin-mcp-action="toggle-manifest"'), 'Admin MCP tab should expose manifest install action');
  assert(agenticAdminText.includes('adminMcpManifestJson'), 'Admin MCP tab should expose manifest JSON input');
  assert(!agenticAdminText.includes('data-admin-agentic-tool-action="mcp-reload"'), 'Agentic Tools should no longer own MCP reload action');
  assert(!agenticAdminText.includes('data-admin-agentic-tool-action="mcp-test"'), 'Agentic Tools should no longer own MCP test action');
  assert(ipcText.includes("agentic:get-mcp-status"), 'IPC should expose MCP status handler');
  assert(ipcText.includes("agentic:reload-mcp"), 'IPC should expose MCP reload handler');
  assert(ipcText.includes("agentic:test-mcp-server"), 'IPC should expose MCP test handler');
  assert(ipcText.includes("agentic:list-mcp-installations"), 'IPC should expose MCP installation list handler');
  assert(ipcText.includes("agentic:install-mcp-zip"), 'IPC should expose MCP ZIP install handler');
  assert(ipcText.includes("agentic:install-mcp-manifest"), 'IPC should expose MCP manifest install handler');
  assert(ipcText.includes("agentic:set-mcp-server-enabled"), 'IPC should expose MCP server toggle handler');
  assert(ipcText.includes("agentic:remove-mcp-server"), 'IPC should expose MCP remove handler');
  assert(rendererContains(rendererSources, 'confirmAdminAction({ title: \'MCP 서버 삭제\''), 'Admin MCP remove should confirm before deleting');
  assert(rendererContains(rendererSources, 'managed package folder remains'), 'Admin MCP remove should surface package cleanup failures');
  assert(rendererContains(rendererSources, 'openPathInExplorer'), 'Admin MCP cleanup failure should offer Explorer handoff');
  assert(ipcText.includes("app:open-path-in-explorer"), 'IPC should expose Explorer open handler');
  assert(ipcText.includes('cleanupFailed'), 'IPC MCP remove should return structured cleanup failure');
  assert(preloadText.includes('getAgenticMcpStatus'), 'preload should expose MCP status bridge');
  assert(preloadText.includes('listAgenticMcpInstallations'), 'preload should expose MCP installation list bridge');
  assert(preloadText.includes('installAgenticMcpZip'), 'preload should expose MCP ZIP install bridge');
  assert(preloadText.includes('installAgenticMcpManifest'), 'preload should expose MCP manifest install bridge');
  assert(preloadText.includes('openPathInExplorer'), 'preload should expose Explorer open bridge');
  assert(adminViewText.includes('data-admin-skill-action="import"'), 'Admin command bar should expose skill folder import action');
  assert(skillsPageText.includes('data-admin-skill-action="new"'), 'Admin should expose new skill action');
  assert(skillsPageText.includes('data-admin-skill-action="install-superpowers"'), 'Admin should expose Superpowers skill pack install action');
  assert(rendererContains(rendererSources, 'listAgenticSkillPacks'), 'Admin should call skill pack list API');
  assert(preloadText.includes('installSuperpowersSkillPack'), 'preload should expose Superpowers skill pack installer');
  assert(ipcText.includes("agentic:list-skill-packs"), 'IPC should expose skill pack list handler');
  assert(ipcText.includes("agentic:install-superpowers-skill-pack"), 'IPC should expose Superpowers skill pack install handler');
  assert(rendererContains(rendererSources, 'listAgenticSkills'), 'Admin should call skill list API');
  assert(agentRuntimePageText.includes('data-admin-page-panel="agent-runtime"'), 'Admin should expose a dedicated agent runtime page');
  assert(agentRuntimePageText.includes('admin-settings-list'), 'Agent runtime should use the shared settings-row layout');
  assert(aiConnectionPageText.includes('data-admin-page-panel="ai-connection"'), 'Admin should expose a dedicated AI connection page');
  assert(aiConnectionPageText.includes('admin-settings-list'), 'AI connection should use the shared settings-row layout');
  assert(!rendererContains(rendererSources, 'checkAdminBaseUrlBtn'), 'Admin URL check action should be removed');
  assert(!rendererContains(rendererSources, 'adminBaseUrlStatus'), 'Admin should not render separate Base URL validation status');
  assert(!rendererContains(rendererSources, 'renderAdminBaseUrlStatus'), 'Admin should not keep separate Base URL check rendering');
  assert(!rendererContains(rendererSources, 'getUpstreamBaseUrlStatus'), 'Admin should leave URL validation to model sync');
  assert(!rendererContains(rendererSources, 'adminProviderModelsPath'), 'Admin should retire provider model route setting');
  assert(!rendererContains(rendererSources, 'adminProviderChatCompletionsPath'), 'Admin should retire provider chat route setting');
  assert(!rendererContains(rendererSources, 'adminProviderWikiDocsPath'), 'Admin should retire provider Wiki docs route setting');
  assert(!rendererContains(rendererSources, 'adminProviderWikiQueryPath'), 'Admin should retire provider Wiki query route setting');
  assert(rendererContains(rendererSources, 'adminUpstreamModelCatalogPath'), 'Admin should expose upstream model catalog path setting');
  assert(rendererContains(rendererSources, 'adminUpstreamChatCompletionsPath'), 'Admin should expose upstream chat route setting');
  assert(rendererContains(rendererSources, 'adminUpstreamResponsesPath'), 'Admin should expose upstream Responses route setting');
  assert(rendererContains(rendererSources, 'adminUpstreamMaxBytes'), 'Admin should expose upstream max setting');
  assert(retrievalPageText.includes('<strong>Upstream JSON budget</strong>'), 'Admin should label the upstream request budget clearly');
  assert(!rendererContains(rendererSources, 'adminUpstreamPromptMaxBytes'), 'Admin should not expose the legacy upstream prompt max setting id');
  assert(!rendererContains(rendererSources, 'Upstream prompt max'), 'Admin should not use the legacy upstream prompt max label');
  assert(buildAdminApiPathsSource.includes('readAdminApiPath'), 'Admin should build model sync apiPaths from the current form draft');
  assert(buildModelCatalogRequestSource.includes('apiPaths: buildAdminApiPathsFromForm()'), 'Admin model sync should send current API Paths form values');
  assert(ipcText.includes('p.apiPaths'), 'model catalog IPC should accept explicit API Paths from Admin model sync');
  assert(!rendererContains(rendererSources, 'adminUpstreamOpenWebUiModelCatalogPath'), 'Admin should not expose Open WebUI model catalog path setting');
  assert(!rendererContains(rendererSources, 'adminUpstreamOpenWebUiChatCompletionsPath'), 'Admin should not expose Open WebUI chat path setting');
  assert(!rendererContains(rendererSources, 'adminUpstreamOpenWebUiV1ChatCompletionsPath'), 'Admin should not expose Open WebUI v1 chat path setting');
  assert(!rendererContains(rendererSources, 'Open WebUI models'), 'Admin should not render Open WebUI model path label');
  assert(!rendererContains(rendererSources, 'Open WebUI chat'), 'Admin should not render Open WebUI chat path label');
  assert(readConfigFormSource.includes('cfg.apiPaths'), 'Admin config form should read and write apiPaths');
  assert(!/rerank/i.test(readConfigFormSource), 'Admin config form should not read or write reranker settings');
  assert(aiConnectionPageText.includes('placeholder="http://192.168.50.23:8080/v1"'), 'Admin Base URL example should include the API prefix without a resource endpoint');
  assert(retrievalPageText.includes('class="admin-settings-list"'), 'Retrieval should use the shared settings-row layout');
  assert(retrievalPageText.includes('class="admin-aligned-range-control"'), 'Retrieval ranges should share one slider/value layout');
  for (const settingId of [
    'adminDocTopKDefault',
    'adminContextDocsMaxChars',
    'adminUpstreamMaxBytes',
    'adminReversePacking',
    'adminWikiSemanticScoreThreshold',
    'adminWikiEmbeddingTimeoutMs'
  ]) {
    assert(retrievalPageText.includes(settingId), `Retrieval page should own ${settingId}`);
  }
  assert(aiConnectionPageText.includes('adminContextWindowTokens'), 'AI connection page should own the model context window setting');
  for (const legacyId of [
    'adminWikiRerankCandidateLimit',
    'adminWikiRerankBatchSize',
    'adminWikiRerankMaxLength',
    'adminWikiRerankTimeoutMs',
    'adminWikiRerankScoreWeight'
  ]) {
    assert(!rendererContains(rendererSources, legacyId), `Admin renderer should remove ${legacyId}`);
  }
  assert(retrievalPageText.includes('벡터 우선') && retrievalPageText.includes('BM25'), 'Retrieval page should describe vector-first retrieval and BM25 additions');
  assert(!/rerank/i.test(retrievalPageText), 'Retrieval page should not describe reranking');
  assert(!retrievalPageText.includes('adminFullRebuildVectorIndexBtn'), 'Retrieval page should not own vector maintenance actions');
  for (const operationId of [
    'adminPrewarmEmbeddingBtn',
    'adminDrainVectorSyncBtn',
    'adminRebuildVectorIndexBtn',
    'adminFullRebuildVectorIndexBtn',
    'adminVectorStatusGrid',
    'adminVectorProgress',
    'jobsList'
  ]) {
    assert(operationsPageText.includes(operationId), `Operations page should own ${operationId}`);
  }
  assert(responsiveStylesText.includes('.admin-setting-row'), 'Admin RAG setting rows should collapse on mobile');
  assert(!rendererContains(rendererSources, 'adminWikiEmbeddingProvider'), 'Admin should not expose embedding provider selection');
  assert(!rendererContains(rendererSources, '<option value="local_transformers">local_transformers</option>'), 'Admin should not render embedding provider options');
  assert(!rendererContains(rendererSources, '<option value="disabled">disabled</option>'), 'Admin should not present disabled as the primary semantic embedding provider');
  assert(!rendererContains(rendererSources, 'adminWikiEmbeddingDevice'), 'Admin should not expose embedding device selection');
  assert(!rendererContains(rendererSources, '<option value="webgpu">webgpu</option>'), 'Admin should not render WebGPU as a saved setting');
  assert(!rendererContains(rendererSources, 'adminWikiEmbeddingDtype'), 'Admin should not expose embedding dtype selection');
  assert(rendererContains(rendererSources, 'adminWikiSemanticScoreThreshold'), 'Admin should expose semantic score cutoff field');
  assert(renderAdminVectorStatusSource.includes('support.ok ?? (support.embeddingEnabled && lanceOk)'), 'Admin vector status should require LanceDB before reporting search enabled');
  assert(rendererContains(rendererSources, 'adminRebuildVectorIndexBtn'), 'Admin should expose vector rebuild action');
  assert(rendererContains(rendererSources, 'adminFullRebuildVectorIndexBtn'), 'Admin should expose explicit full vector rebuild action');
  assert(renderAdminVectorStatusSource.includes('embeddingRuntimeDevice'), 'Admin should render the active embedding runtime device when available');
  assert(renderAdminVectorStatusSource.includes('embeddingDeviceFallbackReason'), 'Admin should render WebGPU-to-CPU fallback reason');
  assert(renderAdminVectorStatusSource.includes('searchStatus.ready === true'), 'Admin should render active search generation readiness');
  assert(renderAdminVectorStatusSource.includes('requiredIndices'), 'Admin should render required LanceDB index readiness');
  assert(renderAdminVectorStatusSource.includes('stats.searchPending'), 'Admin should read the current search projection queue count');
  assert(renderAdminVectorStatusSource.includes('stats.searchFailed'), 'Admin should read current search projection failures');
  assert(renderAdminVectorStatusSource.includes("adminMiniStatHtml('Queue', queueProgressValue"), 'Admin Queue should render projection progress');
  assert(renderAdminVectorStatusSource.includes("'Projection state'"), 'Admin should render the current search projection state');
  assert(ipcText.includes('settleSavedEmbeddingDevice'), 'config save IPC should settle the local embedding device before saving');
  assert(renderAdminVectorStatusSource.includes('wikiVectorSupport'), 'Admin should render vector support status');
  assert(!rendererContains(rendererSources, 'admin-hero-panel'), 'Admin should not use the old hero layout');
  assert(!rendererContains(rendererSources, '운영 제어 센터'), 'Admin should not show verbose hero copy');
  assert(!rendererContains(rendererSources, '현재 위치에서 바로 저장'), 'Admin should not keep the verbose sticky action copy');

  assert(menuBlock.includes("key: 'workspace'"), 'Workspace menu entry missing');
  assert(menuBlock.includes("key: 'knowledge'"), 'Knowledge menu entry missing');
  assert(menuBlock.includes("key: 'admin'"), 'Admin menu entry missing');
  assert(!menuBlock.includes('operations'), 'Operations must not be a top-level menu entry');

  const pagesBlock = rendererDeclarationSource(rendererSources, 'ADMIN_PAGE_GROUPS');
  for (const pageKey of ['ai-connection', 'retrieval', 'agent-runtime', 'skills', 'mcp', 'operations', 'records']) {
    assert(pagesBlock.includes(`key: '${pageKey}'`), `Admin navigation should expose ${pageKey}`);
  }
  assert(!pagesBlock.includes("key: 'advanced'"), 'Admin should not expose an Advanced catch-all page');
  assert(!pagesBlock.includes("key: 'analysis'"), 'Admin should not expose analysis page');
  assert(!pagesBlock.includes("key: 'diagnostics'"), 'Admin should not expose diagnostics page');
  assert(!pagesBlock.includes("key: 'wiki-system'"), 'Admin should not expose unused Wiki schema page');
  assert(!rendererContains(rendererSources, 'ADMIN_SECTIONS'), 'Legacy Admin section registry should be removed');
  assert(!rendererContains(rendererSources, 'adminSubnavHtml'), 'Legacy Admin subnav renderer should be removed');
  assert(!rendererContains(rendererSources, 'adminAdvancedSettingsHtml'), 'Legacy Advanced renderer should be removed');
  assert(!rendererContains(rendererSources, 'data-admin-section-panel='), 'Legacy Admin section-panel selectors should be removed');
  assert(!rendererContains(rendererSources, 'data-admin-section="advanced"'), 'Legacy Advanced section selector should be removed');
  assert(!rendererContains(rendererSources, 'adminAdvancedSections'), 'Legacy Advanced section host should be removed');
  assert(!rendererContains(rendererSources, 'function adminDiagnosticsHtml()'), 'Admin diagnostics renderer should be removed');
  assert(!rendererContains(rendererSources, '${adminDiagnosticsHtml()}'), 'Admin view should not include diagnostics markup');
  assert(!rendererContains(rendererSources, 'function adminAnalysisSettingsHtml()'), 'Admin analysis renderer should be removed');
  assert(!rendererContains(rendererSources, '${adminAnalysisSettingsHtml()}'), 'Admin view should not include analysis markup');
  assert(!rendererContains(rendererSources, 'adminWikiSystemPanel'), 'Admin should not render the unused Wiki schema panel');
  assert(!rendererContains(rendererSources, 'adminWikiSchemaBody'), 'Admin should not expose Wiki schema editing fields');
  assert(!rendererContains(rendererSources, 'adminShowAdvanced'), 'Advanced visibility toggle should be removed');
  assert(rendererContains(rendererSources, 'id="adminReversePackingHint"'), 'Reverse packing should explain its retrieval-order effect');
  assert(rendererContains(rendererSources, 'id="adminUpstreamTimeoutMsHint"'), 'API timeout should explain its runtime effect');
  assert(rendererContains(rendererSources, 'id="adminLogLevelHint"'), 'Log level should explain its diagnostic tradeoff');
  assert(rendererContains(rendererSources, 'id="adminLogRotateMaxFilesHint"'), 'Log rotation should explain its retention effect');
  assert(rendererDeclarationSource(rendererSources, 'recordsPageHtml').includes('function recordsPageHtml()'), 'Admin records page renderer missing');
  assert(recordsPageText.includes('id="historyReview"'), 'Admin records page should own the history review host');
  assert(recordsPageText.includes('renderRecordsHistoryReview'), 'Admin records page should render structured history');
  assert(recordsPageText.includes('data-history-thread-id'), 'Admin history thread cards should be clickable');
  assert(recordsPageText.includes('buildRecordsReviewTurns'), 'Admin history should group user and assistant messages into turns');
  assert(recordsPageText.includes('User') && recordsPageText.includes('Assistant'), 'Admin history should label user and assistant messages');

  assert(rendererDeclarationSource(rendererSources, 'wikiStatCount').includes('function wikiStatCount('), 'Admin/workspace renderers must define wikiStatCount before using wiki stats');
  assert(rendererContains(rendererSources, 'const WIKI_TAB_DEFS'), 'Knowledge renderer must define WIKI_TAB_DEFS before rendering wiki tabs');
  assert(rendererContains(rendererSources, 'const WIKI_TABS'), 'Knowledge renderer must define WIKI_TABS before validating selected wiki tab');
  assert(rendererContains(rendererSources, 'const WIKI_DEFAULT_CATEGORIES'), 'Knowledge renderer must define default wiki categories');
  assert(rendererDeclarationSource(rendererSources, 'wikiDocs').includes('function wikiDocs('), 'Knowledge renderer must define wikiDocs helper before filtering documents');
  assert(rendererDeclarationSource(rendererSources, 'wikiFolders').includes('function wikiFolders('), 'Knowledge renderer must define wikiFolders helper before building folder trees');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
