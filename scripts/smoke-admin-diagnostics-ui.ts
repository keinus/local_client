/* eslint-disable no-console */

const fs = require('node:fs');
const path = require('node:path');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function readRepoFile(...parts) {
  return fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');
}

function main() {
  const appText = readRepoFile('renderer', 'app.ts');
  const htmlText = readRepoFile('renderer', 'index.html');
  const ipcText = readRepoFile('src', 'ipc.ts');

  assert(!htmlText.includes('view-operations'), 'top-level Operations view should be removed from index.html');
  assert(!appText.includes("{ key: 'operations'"), 'Operations should not be present in MENU');
  assert(!appText.includes('operations.innerHTML'), 'Operations should not render as a standalone view');
  assert(appText.includes("view === 'operations' ? 'admin'"), 'legacy operations navigation should redirect to Admin');
  assert(appText.includes('admin-command-bar'), 'Admin should use a compact command bar');
  assert(appText.includes('admin-subnav'), 'Admin should expose a sub menu');
  assert(appText.includes('admin-config-grid'), 'Admin should use the reorganized config grid');
  assert(appText.includes("key: 'skills'"), 'Admin should expose Skills section');
  assert(appText.includes('function adminSkillsHtml()'), 'Admin should render Skills section');
  assert(appText.includes('data-admin-skill-action="import"'), 'Admin should expose skill folder import action');
  assert(appText.includes('data-admin-skill-action="new"'), 'Admin should expose new skill action');
  assert(appText.includes('listAgenticSkills'), 'Admin should call skill list API');
  assert(appText.includes('admin-runtime-grid'), 'Admin runtime tab should use a dedicated aligned grid');
  assert(appText.includes('admin-connection-fields'), 'Admin connection fields should use aligned connection columns');
  assert(appText.includes('admin-path-grid'), 'Admin API path fields should use an aligned path grid');
  assert(!appText.includes('checkAdminBaseUrlBtn'), 'Admin URL check action should be removed');
  assert(!appText.includes('adminBaseUrlStatus'), 'Admin should not render separate Base URL validation status');
  assert(!appText.includes('renderAdminBaseUrlStatus'), 'Admin should not keep separate Base URL check rendering');
  assert(!appText.includes('getUpstreamBaseUrlStatus'), 'Admin should leave URL validation to model sync');
  assert(appText.includes('adminProviderModelsPath'), 'Admin should expose provider model route setting');
  assert(appText.includes('adminProviderChatCompletionsPath'), 'Admin should expose provider chat route setting');
  assert(appText.includes('adminProviderWikiDocsPath'), 'Admin should expose provider Wiki docs route setting');
  assert(appText.includes('adminProviderWikiQueryPath'), 'Admin should expose provider Wiki query route setting');
  assert(appText.includes('adminUpstreamModelCatalogPath'), 'Admin should expose upstream model catalog path setting');
  assert(appText.includes('adminUpstreamMaxBytes'), 'Admin should expose upstream max setting');
  assert(appText.includes('<span>Upstream max</span>'), 'Admin should label upstream hard cap as Upstream max');
  assert(!appText.includes('adminUpstreamPromptMaxBytes'), 'Admin should not expose the legacy upstream prompt max setting id');
  assert(!appText.includes('Upstream prompt max'), 'Admin should not use the legacy upstream prompt max label');
  assert(appText.includes('function buildAdminApiPathsFromForm()'), 'Admin should build model sync apiPaths from the current form draft');
  assert(appText.includes('apiPaths: buildAdminApiPathsFromForm()'), 'Admin model sync should send current API Paths form values');
  assert(ipcText.includes('p.apiPaths'), 'model catalog IPC should accept explicit API Paths from Admin model sync');
  assert(!appText.includes('adminUpstreamOpenWebUiModelCatalogPath'), 'Admin should not expose Open WebUI model catalog path setting');
  assert(!appText.includes('adminUpstreamOpenWebUiChatCompletionsPath'), 'Admin should not expose Open WebUI chat path setting');
  assert(!appText.includes('adminUpstreamOpenWebUiV1ChatCompletionsPath'), 'Admin should not expose Open WebUI v1 chat path setting');
  assert(!appText.includes('Open WebUI models'), 'Admin should not render Open WebUI model path label');
  assert(!appText.includes('Open WebUI chat'), 'Admin should not render Open WebUI chat path label');
  assert(appText.includes('cfg.apiPaths'), 'Admin config form should read and write apiPaths');
  assert(appText.includes('placeholder="http://192.168.50.23:8080"'), 'Admin Base URL should be the immutable upstream base URL, not a full endpoint');
  assert(appText.includes('admin-vector-card'), 'Admin should expose semantic embedding vector settings');
  assert(!appText.includes('adminWikiEmbeddingProvider'), 'Admin should not expose embedding provider selection');
  assert(!appText.includes('<option value="local_transformers">local_transformers</option>'), 'Admin should not render embedding provider options');
  assert(!appText.includes('<option value="disabled">disabled</option>'), 'Admin should not present disabled as the primary semantic embedding provider');
  assert(!appText.includes('adminWikiEmbeddingDevice'), 'Admin should not expose embedding device selection');
  assert(!appText.includes('<option value="webgpu">webgpu</option>'), 'Admin should not render WebGPU as a saved setting');
  assert(!appText.includes('adminWikiEmbeddingDtype'), 'Admin should not expose embedding dtype selection');
  assert(appText.includes('adminWikiSemanticScoreThreshold'), 'Admin should expose semantic score cutoff field');
  assert(appText.includes('support.ok ?? (support.embeddingEnabled && lanceOk)'), 'Admin vector status should require LanceDB before reporting search enabled');
  assert(appText.includes("state.status?.wikiVectorSupport?.ok ? 'Enabled' : 'Disabled'"), 'Admin overview should report vector enabled from full vector support status');
  assert(appText.includes('adminRebuildVectorIndexBtn'), 'Admin should expose vector rebuild action');
  assert(appText.includes('adminFullRebuildVectorIndexBtn'), 'Admin should expose explicit full vector rebuild action');
  assert(appText.includes('embeddingRuntimeDevice'), 'Admin should render the active embedding runtime device when available');
  assert(appText.includes('embeddingDeviceFallbackReason'), 'Admin should render WebGPU-to-CPU fallback reason');
  assert(appText.includes('vectorIndexReady'), 'Admin should render vector index readiness');
  assert(appText.includes('docIdIndexReady'), 'Admin should render doc_id index readiness');
  assert(ipcText.includes('settleSavedEmbeddingDevice'), 'config save IPC should settle the local embedding device before saving');
  assert(appText.includes('renderAdminVectorStatus'), 'Admin should render vector support status');
  assert(!appText.includes('admin-hero-panel'), 'Admin should not use the old hero layout');
  assert(!appText.includes('운영 제어 센터'), 'Admin should not show verbose hero copy');
  assert(!appText.includes('현재 위치에서 바로 저장'), 'Admin should not keep the verbose sticky action copy');

  const menuStart = appText.indexOf('const MENU = [');
  const menuEnd = appText.indexOf('];', menuStart);
  assert(menuStart >= 0 && menuEnd > menuStart, 'MENU block missing');
  const menuBlock = appText.slice(menuStart, menuEnd);
  assert(menuBlock.includes("key: 'workspace'"), 'Workspace menu entry missing');
  assert(menuBlock.includes("key: 'knowledge'"), 'Knowledge menu entry missing');
  assert(menuBlock.includes("key: 'admin'"), 'Admin menu entry missing');
  assert(!menuBlock.includes('operations'), 'Operations must not be a top-level menu entry');

  const sectionsStart = appText.indexOf('const ADMIN_SECTIONS');
  const sectionsEnd = appText.indexOf(']);', sectionsStart);
  assert(sectionsStart >= 0 && sectionsEnd > sectionsStart, 'ADMIN_SECTIONS block missing');
  const sectionsBlock = appText.slice(sectionsStart, sectionsEnd);
  assert(!sectionsBlock.includes("key: 'analysis'"), 'Admin should not expose analysis section');
  assert(!sectionsBlock.includes("key: 'diagnostics'"), 'Admin should not expose diagnostics section');
  assert(!sectionsBlock.includes("key: 'wiki-system'"), 'Admin should not expose unused Wiki schema section');
  assert(!appText.includes('function adminDiagnosticsHtml()'), 'Admin diagnostics renderer should be removed');
  assert(!appText.includes('${adminDiagnosticsHtml()}'), 'Admin view should not include diagnostics markup');
  assert(!appText.includes('function adminAnalysisSettingsHtml()'), 'Admin analysis renderer should be removed');
  assert(!appText.includes('${adminAnalysisSettingsHtml()}'), 'Admin view should not include analysis markup');
  assert(!appText.includes('adminWikiSystemPanel'), 'Admin should not render the unused Wiki schema panel');
  assert(!appText.includes('adminWikiSchemaBody'), 'Admin should not expose Wiki schema editing fields');
  assert(!appText.includes('adminShowAdvanced'), 'Advanced visibility toggle should be removed');
  assert(appText.includes('id="adminAdvancedSections" class="admin-advanced-zone"'), 'Advanced settings should always render visible');
  assert(appText.includes('function adminHistoryReviewHtml()'), 'Admin history review renderer missing');
  assert(appText.includes('historyReview'), 'Admin history review host missing');
  assert(appText.includes('renderAdminHistoryReview'), 'Admin history review should render structured history');
  assert(appText.includes('data-history-thread-id'), 'Admin history thread cards should be clickable');
  assert(appText.includes('buildHistoryReviewTurns'), 'Admin history should group user and assistant messages into turns');
  assert(appText.includes('사용자 질의'), 'Admin history should label user queries');
  assert(appText.includes('LLM 응답'), 'Admin history should label assistant answers');
  assert(appText.includes('${adminHistoryReviewHtml()}'), 'Admin view should include history review markup');

  assert(appText.includes('function wikiStatCount('), 'Admin/workspace renderers must define wikiStatCount before using wiki stats');
  assert(appText.includes('const WIKI_TAB_DEFS'), 'Knowledge renderer must define WIKI_TAB_DEFS before rendering wiki tabs');
  assert(appText.includes('const WIKI_TABS'), 'Knowledge renderer must define WIKI_TABS before validating selected wiki tab');
  assert(appText.includes('const WIKI_DEFAULT_CATEGORIES'), 'Knowledge renderer must define default wiki categories');
  assert(appText.includes('function wikiDocs('), 'Knowledge renderer must define wikiDocs helper before filtering documents');
  assert(appText.includes('function wikiFolders('), 'Knowledge renderer must define wikiFolders helper before building folder trees');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
