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
  const htmlText = readRepoFile('renderer', 'index.html');
  const ipcText = readRepoFile('src', 'ipc.ts');
  const preloadText = readRepoFile('preload.ts');
  const adminStylesText = readRepoFile('renderer', 'styles-v3', '70-admin.css');
  const responsiveStylesText = readRepoFile('renderer', 'styles-v3', '90-responsive.css');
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
  assert(rendererContains(rendererSources, 'admin-subnav'), 'Admin should expose a sub menu');
  assert(rendererContains(rendererSources, 'admin-config-grid'), 'Admin should use the reorganized config grid');
  assert(rendererContains(rendererSources, "key: 'skills'"), 'Admin should expose Skills section');
  assert(rendererDeclarationSource(rendererSources, 'adminSkillsHtml').includes('function adminSkillsHtml()'), 'Admin should render Skills section');
  assert(rendererContains(rendererSources, "key: 'mcp'"), 'Admin should expose dedicated MCP section');
  assert(rendererDeclarationSource(rendererSources, 'adminMcpManagementHtml').includes('function adminMcpManagementHtml()'), 'Admin should render dedicated MCP management UI');
  assert(agenticAdminText.includes('Installed MCP'), 'Admin MCP tab should render installed MCP list');
  assert(!agenticAdminText.includes('<h2>Installable</h2>'), 'Admin MCP tab should not render a static installable MCP catalog');
  assert(!agenticAdminText.includes('admin-mcp-catalog-panel'), 'Admin MCP tab should not include the old installable panel');
  assert(agenticAdminText.includes('Add stdio server'), 'Admin MCP tab should keep manual stdio server registration');
  assert(agenticAdminText.includes('adminAgenticMcpJson'), 'Admin MCP tab should keep advanced MCP JSON editor');
  assert(agenticAdminText.includes('adminAgenticMcpSecretWarning'), 'Admin Agentic Tools should warn for secret-like MCP env keys');
  assert(agenticAdminText.includes('Prefer envFromHost'), 'Admin MCP secret warning should recommend envFromHost');
  assert(agenticAdminText.includes("server.warm ? 'warm' : 'cold'"), 'Admin MCP status should distinguish warm and cold servers');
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
  assert(rendererContains(rendererSources, 'Remove MCP server'), 'Admin MCP remove should confirm before deleting');
  assert(rendererContains(rendererSources, 'managed package folder remains'), 'Admin MCP remove should surface package cleanup failures');
  assert(rendererContains(rendererSources, 'openPathInExplorer'), 'Admin MCP cleanup failure should offer Explorer handoff');
  assert(ipcText.includes("app:open-path-in-explorer"), 'IPC should expose Explorer open handler');
  assert(ipcText.includes('cleanupFailed'), 'IPC MCP remove should return structured cleanup failure');
  assert(preloadText.includes('getAgenticMcpStatus'), 'preload should expose MCP status bridge');
  assert(preloadText.includes('listAgenticMcpInstallations'), 'preload should expose MCP installation list bridge');
  assert(preloadText.includes('installAgenticMcpZip'), 'preload should expose MCP ZIP install bridge');
  assert(preloadText.includes('installAgenticMcpManifest'), 'preload should expose MCP manifest install bridge');
  assert(preloadText.includes('openPathInExplorer'), 'preload should expose Explorer open bridge');
  assert(skillsPageText.includes('data-admin-skill-action="import"'), 'Admin should expose skill folder import action');
  assert(skillsPageText.includes('data-admin-skill-action="new"'), 'Admin should expose new skill action');
  assert(skillsPageText.includes('data-admin-skill-action="install-superpowers"'), 'Admin should expose Superpowers skill pack install action');
  assert(rendererContains(rendererSources, 'listAgenticSkillPacks'), 'Admin should call skill pack list API');
  assert(preloadText.includes('installSuperpowersSkillPack'), 'preload should expose Superpowers skill pack installer');
  assert(ipcText.includes("agentic:list-skill-packs"), 'IPC should expose skill pack list handler');
  assert(ipcText.includes("agentic:install-superpowers-skill-pack"), 'IPC should expose Superpowers skill pack install handler');
  assert(rendererContains(rendererSources, 'listAgenticSkills'), 'Admin should call skill list API');
  assert(rendererContains(rendererSources, 'admin-runtime-grid'), 'Admin runtime tab should use a dedicated aligned grid');
  assert(rendererContains(rendererSources, 'admin-connection-fields'), 'Admin connection fields should use aligned connection columns');
  assert(rendererContains(rendererSources, 'admin-path-grid'), 'Admin API path fields should use an aligned path grid');
  assert(!rendererContains(rendererSources, 'checkAdminBaseUrlBtn'), 'Admin URL check action should be removed');
  assert(!rendererContains(rendererSources, 'adminBaseUrlStatus'), 'Admin should not render separate Base URL validation status');
  assert(!rendererContains(rendererSources, 'renderAdminBaseUrlStatus'), 'Admin should not keep separate Base URL check rendering');
  assert(!rendererContains(rendererSources, 'getUpstreamBaseUrlStatus'), 'Admin should leave URL validation to model sync');
  assert(rendererContains(rendererSources, 'adminProviderModelsPath'), 'Admin should expose provider model route setting');
  assert(rendererContains(rendererSources, 'adminProviderChatCompletionsPath'), 'Admin should expose provider chat route setting');
  assert(rendererContains(rendererSources, 'adminProviderWikiDocsPath'), 'Admin should expose provider Wiki docs route setting');
  assert(rendererContains(rendererSources, 'adminProviderWikiQueryPath'), 'Admin should expose provider Wiki query route setting');
  assert(rendererContains(rendererSources, 'adminUpstreamModelCatalogPath'), 'Admin should expose upstream model catalog path setting');
  assert(rendererContains(rendererSources, 'adminUpstreamMaxBytes'), 'Admin should expose upstream max setting');
  assert(rendererContains(rendererSources, '<strong>Upstream max</strong>'), 'Admin should label upstream hard cap as Upstream max');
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
  assert(rendererContains(rendererSources, 'placeholder="http://192.168.50.23:8080"'), 'Admin Base URL should be the immutable upstream base URL, not a full endpoint');
  assert(rendererContains(rendererSources, 'admin-vector-card'), 'Admin should expose semantic embedding vector settings');
  assert(rendererContains(rendererSources, 'class="admin-retrieval-layout"'), 'Admin RAG should use a dedicated single-flow layout');
  assert(rendererDeclarationSource(rendererSources, 'adminSettingsFolderChevronHtml').includes('function adminSettingsFolderChevronHtml()'), 'Admin RAG folders should use a reusable SVG disclosure icon');
  assert(rendererContains(rendererSources, 'data-admin-rag-folder="request-budget"'), 'Admin RAG should fold the upstream request limit');
  assert(rendererContains(rendererSources, 'data-admin-rag-folder="vector-tuning"'), 'Admin RAG should fold low-frequency vector tuning');
  assert(rendererContains(rendererSources, 'data-admin-rag-folder="vector-maintenance"'), 'Admin RAG should fold vector maintenance actions');
  assert(rendererContains(rendererSources, 'data-admin-rag-folder="vector-diagnostics"'), 'Admin RAG should fold vector diagnostics');
  assert(rendererContains(rendererSources, 'class="admin-settings-list admin-primary-settings-list"'), 'Admin RAG should use one shared settings-row layout');
  assert(rendererContains(rendererSources, 'class="admin-aligned-range-control"'), 'Admin RAG ranges should share one slider/value layout');
  const ragSettingsBlock = rendererFunctionSource(rendererSources, 'adminRagSettingsHtml');
  const vectorSettingsBlock = rendererFunctionSource(rendererSources, 'adminVectorSettingsHtml');
  const requestFolderStart = ragSettingsBlock.indexOf('data-admin-rag-folder="request-budget"');
  const tuningFolderStart = vectorSettingsBlock.indexOf('data-admin-rag-folder="vector-tuning"');
  assert(ragSettingsBlock.indexOf('adminDocTopKDefault') < requestFolderStart, 'Top-K should stay outside collapsed folders');
  assert(ragSettingsBlock.indexOf('adminContextMaxCharsTotal') < requestFolderStart, 'total context should stay outside collapsed folders');
  assert(ragSettingsBlock.indexOf('adminContextDocsMaxChars') < requestFolderStart, 'Wiki context should stay outside collapsed folders');
  assert(ragSettingsBlock.indexOf('adminUpstreamMaxBytes') > requestFolderStart, 'upstream max should live in the request-limit folder');
  assert(vectorSettingsBlock.indexOf('adminWikiSemanticScoreThreshold') < tuningFolderStart, 'semantic cutoff should stay outside collapsed folders');
  assert(vectorSettingsBlock.indexOf('adminWikiEmbeddingTimeoutMs') > tuningFolderStart, 'embedding timeout should live in vector tuning');
  assert(vectorSettingsBlock.indexOf('adminVectorStatusGrid') > vectorSettingsBlock.indexOf('data-admin-rag-folder="vector-diagnostics"'), 'vector diagnostics should own the status grid');
  assert(adminStylesText.includes('.admin-retrieval-layout'), 'Admin RAG single-flow styles missing');
  assert(adminStylesText.includes('grid-template-columns: minmax(220px, 0.75fr) minmax(420px, 1.25fr)'), 'Admin RAG rows should share fixed label and control columns');
  assert(adminStylesText.includes('.admin-retrieval-layout .admin-panel-head'), 'Admin RAG headings should keep their content edge on narrow screens');
  assert(adminStylesText.includes('.admin-settings-folder[open] > summary .admin-settings-folder-chevron'), 'Admin RAG folder open state should rotate its disclosure icon');
  assert(responsiveStylesText.includes('.admin-setting-row'), 'Admin RAG setting rows should collapse on mobile');
  assert(!rendererContains(rendererSources, 'adminWikiEmbeddingProvider'), 'Admin should not expose embedding provider selection');
  assert(!rendererContains(rendererSources, '<option value="local_transformers">local_transformers</option>'), 'Admin should not render embedding provider options');
  assert(!rendererContains(rendererSources, '<option value="disabled">disabled</option>'), 'Admin should not present disabled as the primary semantic embedding provider');
  assert(!rendererContains(rendererSources, 'adminWikiEmbeddingDevice'), 'Admin should not expose embedding device selection');
  assert(!rendererContains(rendererSources, '<option value="webgpu">webgpu</option>'), 'Admin should not render WebGPU as a saved setting');
  assert(!rendererContains(rendererSources, 'adminWikiEmbeddingDtype'), 'Admin should not expose embedding dtype selection');
  assert(rendererContains(rendererSources, 'adminWikiSemanticScoreThreshold'), 'Admin should expose semantic score cutoff field');
  assert(renderAdminVectorStatusSource.includes('support.ok ?? (support.embeddingEnabled && lanceOk)'), 'Admin vector status should require LanceDB before reporting search enabled');
  assert(rendererContains(rendererSources, "state.status?.wikiVectorSupport?.ok ? 'Enabled' : 'Disabled'"), 'Admin overview should report vector enabled from full vector support status');
  assert(rendererContains(rendererSources, 'adminRebuildVectorIndexBtn'), 'Admin should expose vector rebuild action');
  assert(rendererContains(rendererSources, 'adminFullRebuildVectorIndexBtn'), 'Admin should expose explicit full vector rebuild action');
  assert(renderAdminVectorStatusSource.includes('embeddingRuntimeDevice'), 'Admin should render the active embedding runtime device when available');
  assert(renderAdminVectorStatusSource.includes('embeddingDeviceFallbackReason'), 'Admin should render WebGPU-to-CPU fallback reason');
  assert(renderAdminVectorStatusSource.includes('vectorIndexReady'), 'Admin should render vector index readiness');
  assert(renderAdminVectorStatusSource.includes('docIdIndexReady'), 'Admin should render doc_id index readiness');
  assert(renderAdminVectorStatusSource.includes('vectorQueue.staged'), 'Admin should read the durable staged vector count');
  assert(renderAdminVectorStatusSource.includes("'total / staged'"), 'Admin Queue should explain total and staged values');
  assert(renderAdminVectorStatusSource.includes("adminMiniStatHtml('Queue', queueProgressValue"), 'Admin Queue should render combined progress');
  assert(ipcText.includes('settleSavedEmbeddingDevice'), 'config save IPC should settle the local embedding device before saving');
  assert(renderAdminVectorStatusSource.includes('wikiVectorSupport'), 'Admin should render vector support status');
  assert(!rendererContains(rendererSources, 'admin-hero-panel'), 'Admin should not use the old hero layout');
  assert(!rendererContains(rendererSources, '운영 제어 센터'), 'Admin should not show verbose hero copy');
  assert(!rendererContains(rendererSources, '현재 위치에서 바로 저장'), 'Admin should not keep the verbose sticky action copy');

  assert(menuBlock.includes("key: 'workspace'"), 'Workspace menu entry missing');
  assert(menuBlock.includes("key: 'knowledge'"), 'Knowledge menu entry missing');
  assert(menuBlock.includes("key: 'admin'"), 'Admin menu entry missing');
  assert(!menuBlock.includes('operations'), 'Operations must not be a top-level menu entry');

  const sectionsBlock = rendererDeclarationSource(rendererSources, 'ADMIN_SECTIONS');
  assert(!sectionsBlock.includes("key: 'analysis'"), 'Admin should not expose analysis section');
  assert(!sectionsBlock.includes("key: 'diagnostics'"), 'Admin should not expose diagnostics section');
  assert(!sectionsBlock.includes("key: 'wiki-system'"), 'Admin should not expose unused Wiki schema section');
  assert(!rendererContains(rendererSources, 'function adminDiagnosticsHtml()'), 'Admin diagnostics renderer should be removed');
  assert(!rendererContains(rendererSources, '${adminDiagnosticsHtml()}'), 'Admin view should not include diagnostics markup');
  assert(!rendererContains(rendererSources, 'function adminAnalysisSettingsHtml()'), 'Admin analysis renderer should be removed');
  assert(!rendererContains(rendererSources, '${adminAnalysisSettingsHtml()}'), 'Admin view should not include analysis markup');
  assert(!rendererContains(rendererSources, 'adminWikiSystemPanel'), 'Admin should not render the unused Wiki schema panel');
  assert(!rendererContains(rendererSources, 'adminWikiSchemaBody'), 'Admin should not expose Wiki schema editing fields');
  assert(!rendererContains(rendererSources, 'adminShowAdvanced'), 'Advanced visibility toggle should be removed');
  assert(rendererContains(rendererSources, 'id="adminAdvancedSections" class="admin-advanced-zone"'), 'Advanced settings should always render visible');
  assert(rendererContains(rendererSources, 'class="admin-advanced-grid admin-config-grid"'), 'Advanced settings should reuse the standard Admin two-column layout');
  assert(rendererContains(rendererSources, 'id="adminReversePackingHint"'), 'Reverse packing should explain its retrieval-order effect');
  assert(rendererContains(rendererSources, 'id="adminUpstreamTimeoutMsHint"'), 'API timeout should explain its runtime effect');
  assert(rendererContains(rendererSources, 'id="adminLogLevelHint"'), 'Log level should explain its diagnostic tradeoff');
  assert(rendererContains(rendererSources, 'id="adminLogRotateMaxFilesHint"'), 'Log rotation should explain its retention effect');
  assert(rendererDeclarationSource(rendererSources, 'adminHistoryReviewHtml').includes('function adminHistoryReviewHtml()'), 'Admin history review renderer missing');
  assert(rendererContains(rendererSources, 'historyReview'), 'Admin history review host missing');
  assert(rendererContains(rendererSources, 'renderAdminHistoryReview'), 'Admin history review should render structured history');
  assert(rendererContains(rendererSources, 'data-history-thread-id'), 'Admin history thread cards should be clickable');
  assert(rendererContains(rendererSources, 'buildHistoryReviewTurns'), 'Admin history should group user and assistant messages into turns');
  assert(rendererContains(rendererSources, '사용자 질의'), 'Admin history should label user queries');
  assert(rendererContains(rendererSources, 'LLM 응답'), 'Admin history should label assistant answers');
  assert(rendererContains(rendererSources, '${adminHistoryReviewHtml()}'), 'Admin view should include history review markup');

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
