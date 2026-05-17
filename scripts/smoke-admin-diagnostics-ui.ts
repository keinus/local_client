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
  const readmeText = readRepoFile('README.md');
  const manualText = readRepoFile('manual.md');
  const prdText = readRepoFile('prd.md');

  assert(!htmlText.includes('view-operations'), 'top-level Operations view should be removed from index.html');
  assert(!appText.includes("{ key: 'operations'"), 'Operations should not be present in MENU');
  assert(!appText.includes('operations.innerHTML'), 'Operations should not render as a standalone view');
  assert(appText.includes("view === 'operations' ? 'admin'"), 'legacy operations navigation should redirect to Admin');
  assert(appText.includes('admin-command-bar'), 'Admin should use a compact command bar');
  assert(appText.includes('admin-subnav'), 'Admin should expose a sub menu');
  assert(appText.includes('admin-config-grid'), 'Admin should use the reorganized config grid');
  assert(appText.includes('admin-vector-card'), 'Admin should expose semantic embedding vector settings');
  assert(appText.includes('adminWikiEmbeddingProvider'), 'Admin should expose embedding provider field');
  assert(appText.includes('adminWikiSemanticScoreThreshold'), 'Admin should expose semantic score cutoff field');
  assert(appText.includes('adminRebuildVectorIndexBtn'), 'Admin should expose vector rebuild action');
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

  const diagnosticsStart = appText.indexOf('function adminDiagnosticsHtml()');
  const diagnosticsEnd = appText.indexOf('function renderViews()', diagnosticsStart);
  assert(diagnosticsStart >= 0 && diagnosticsEnd > diagnosticsStart, 'admin diagnostics renderer missing');
  const diagnosticsBlock = appText.slice(diagnosticsStart, diagnosticsEnd);
  [
    'opsSummary',
    'refreshJobs',
    'jobFilter',
    'cancelJobId',
    'cancelJob',
    'jobsList',
    'refreshStatus',
    'opsStatusSummary',
    'jobsRaw',
    'opsRawConfig'
  ].forEach((id) => {
    assert(diagnosticsBlock.includes(id), `Admin diagnostics should contain ${id}`);
  });
  assert(appText.includes('${adminDiagnosticsHtml()}'), 'Admin view should include diagnostics markup');
  assert(appText.includes('function adminHistoryReviewHtml()'), 'Admin history review renderer missing');
  assert(appText.includes('historyReview'), 'Admin history review host missing');
  assert(appText.includes('renderAdminHistoryReview'), 'Admin history review should render structured history');
  assert(appText.includes('${adminHistoryReviewHtml()}'), 'Admin view should include history review markup');

  assert(readmeText.includes('현재 메인 메뉴는 세 개다.'), 'README should describe three menu items');
  assert(manualText.includes('현재 사이드바 메뉴는 세 개다.'), 'manual should describe three menu items');
  assert(prdText.includes('앱 화면은 `Workspace`, `Knowledge`, `Admin` 세 개다.'), 'PRD should describe three app screens');
  assert(readmeText.includes('semanticScoreThreshold'), 'README should document semantic score threshold');
  assert(manualText.includes('Score cutoff'), 'manual should document semantic score cutoff');
  assert(prdText.includes('Admin에 embedding backend/model 상태와 rebuild action을 노출한다.'), 'PRD should document Admin embedding operations');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
