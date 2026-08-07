# Admin Settings Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Personal Archive Admin screen as the approved graphite control deck with seven purpose-based pages, searchable settings, persistent draft state, contextual status, and responsive desktop behavior while preserving every config, preload, and IPC contract.

**Architecture:** Keep `createAdminFeature()` as the only external Admin boundary and split the oversized presentation modules into construction-silent navigation, search, draft, and page leaves. Existing controllers, config parsing, jobs, preload calls, DOM IDs, and action attributes remain authoritative; `index.ts` composes the new leaves and `view.ts` becomes a thin Admin shell.

**Tech Stack:** Electron renderer, TypeScript in CommonJS style, existing DOM rendering utilities, esbuild, Node/TypeScript smoke scripts, CDP-based Electron UI smoke, CSS, Git.

## Global Constraints

- Baseline is approved design commit `f2f4b5f`; the source of truth is `docs/superpowers/specs/2026-08-07-admin-settings-redesign-design.md` and its selected visual `docs/superpowers/specs/assets/2026-08-07-admin-settings-redesign-option-2.png`.
- Preserve every existing config key, default, input ID, action data attribute, preload method, IPC payload, token-storage path, controller callback order, optional API check, error propagation rule, and job operation.
- Preserve the external `createAdminFeature()` facade and keep Admin isolated from Chat, Knowledge, Agentic, Shell, `renderer/app.ts`, and `renderer/state.ts` imports.
- Keep `renderer/app.ts` as the sole renderer entry, use CommonJS modules, two-space indentation, single quotes, semicolons, and UTF-8 Korean copy.
- Use the approved page order: `ai-connection`, `retrieval`, `agent-runtime`, `skills`, `mcp`, `operations`, `records`.
- Remove the independent `advanced` page. Move its timeout, reverse-packing, and logging controls into their approved domain pages without changing their DOM IDs.
- Keep token, model-sync, vector, process, Skill, and MCP actions separate from the global config dirty state.
- Scope graphite tokens to `#view-admin`; do not change the global Shell or another feature's rendered appearance.
- Do not add a framework, state library, icon library, font, runtime dependency, config key, telemetry, or migration.
- Do not weaken Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, or `webSecurity`.
- Do not edit generated `build/`, `dist/`, or `output/` files directly. Use `apply_patch` for text edits and preserve unrelated user changes.
- Each task follows red-green-refactor: add the named failing assertion, run it and observe `SMOKE FAIL:`, make the smallest production change, rerun focused tests, run `git diff --check`, and commit only a passing task.
- Keep `.superpowers/` comparison artifacts out of every commit.
- `smoke-admin-ui.js` attaches to an already-running Electron process; it does not launch the app. For every CDP UI step, first finish the relevant build and static smokes, then use Terminal A to launch an isolated instance:

  ```powershell
  $env:PORTABLE_EXECUTABLE_DIR = Join-Path $env:TEMP 'personal-archive-admin-redesign-ui'
  New-Item -ItemType Directory -Force -Path $env:PORTABLE_EXECUTABLE_DIR | Out-Null
  & .\node_modules\.bin\electron.cmd --remote-debugging-port=9222 .
  ```

  Keep that instance open only for the step, and use Terminal B for `node build/scripts/smoke-admin-ui.js --port 9222`. Do not use the `npm.cmd run smoke:admin-ui` wrapper after launch because its rebuild would not update the already-loaded renderer.

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `renderer/features/admin/navigation.ts` | Approved page groups, legacy section aliases, navigation markup, and page normalization. |
| `renderer/features/admin/settings-search.ts` | Complete config field registry, normalized search, result grouping, and target metadata. |
| `renderer/features/admin/draft-state.ts` | Baseline values, current draft values, dirty keys, field errors, and reset/commit transitions. |
| `renderer/features/admin/pages/ai-connection.ts` | AI connection, endpoint, token UI, connection status rail, model catalog, and token metadata. |
| `renderer/features/admin/pages/retrieval.ts` | RAG, context, semantic, embedding, rerank, and reverse-packing settings plus search status rail. |
| `renderer/features/admin/pages/agent-runtime.ts` | Agentic output, approval, terminal, Python, Skill guard settings and process presentation. |
| `renderer/features/admin/pages/skills.ts` | Skill filtering, rows, editor, pack summary, and Skill render operations. |
| `renderer/features/admin/pages/mcp.ts` | MCP status, installed rows, manual/manifest forms, details, JSON editor, and MCP rendering. |
| `renderer/features/admin/pages/operations.ts` | Vector maintenance, diagnostics, jobs, process host, and operation-summary layout. |
| `renderer/features/admin/pages/records.ts` | History review transformation/rendering, log settings, and records status rail. |
| `renderer/features/admin/agentic-admin.ts` | Thin compatibility composition of agent-runtime, Skills, and MCP page APIs. |
| `renderer/features/admin/view.ts` | Admin shell, sticky command bar, active page visibility, page title, contextual rail host, and notices. |
| `renderer/features/admin/config-form.ts` | Existing config projection/parsing plus tracked-field capture and reset integration. |
| `renderer/features/admin/controller.ts` | Existing preload operations plus draft commit after successful config persistence. |
| `renderer/features/admin/events.ts` | Root delegation for page navigation, search, modified filter, config tracking, keyboard use, and existing actions. |
| `renderer/features/admin/jobs-view.ts` | Existing job/vector formatting and dynamic operation rendering. |
| `renderer/features/admin/index.ts` | Construction-silent composition and unchanged external feature facade. |
| `renderer/state.ts` | New active page and search UI defaults only; draft data remains private to the Admin feature. |
| `renderer/styles-v3/70-admin.css` | Admin-scoped graphite tokens, three-column control deck, page, row, search, dirty, rail, and operation styles. |
| `renderer/styles-v3/90-responsive.css` | Approved 1180px rail-collapse and 900px navigation-drawer behavior. |
| `scripts/smoke-renderer-admin.ts` | Runtime contracts for every new Admin leaf, facade integration, draft/search behavior, and save sequencing. |
| `scripts/smoke-renderer-architecture.ts` | Admin dependency, ownership, export, obsolete-section, and duplicate-markup contracts. |
| `scripts/smoke-admin-diagnostics-ui.ts` | Static Admin DOM/CSS ownership and accessibility assertions. |
| `scripts/smoke-admin-ui.ts` | Real Electron interaction, persistence, navigation, search, dirty, action, responsive, and capture checks. |

The work is one Admin subsystem. Tasks are split at leaf and integration review boundaries so every commit has an independently testable contract and no task requires a second subsystem to become useful.

---

### Task 1: Establish the New Navigation Contract

**Files:**
- Create: `renderer/features/admin/navigation.ts`
- Modify: `renderer/state.ts:50`
- Modify: `scripts/smoke-renderer-admin.ts:513-662`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- Consumes: `esc` and `escAttr` from `renderer/shared/format.ts`.
- Produces: `ADMIN_PAGE_GROUPS`, `adminPageKeys()`, `adminNavigationHtml(activePage)`, and `normalizeAdminPage(value)`.
- Legacy aliases: `runtime -> ai-connection`, `retrieval -> retrieval`, `tools -> agent-runtime`, `skills -> skills`, `mcp -> mcp`, `history -> records`, `advanced -> ai-connection`.

- [ ] **Step 1: Add failing navigation behavior and ownership assertions**

Add a `checkAdminNavigation()` case to `scripts/smoke-renderer-admin.ts`:

```ts
const navigationModule = loadRendererModule(
  repoRoot,
  'renderer/features/admin/navigation.ts'
);
assertExactKeys(navigationModule, [
  'ADMIN_PAGE_GROUPS', 'adminNavigationHtml', 'adminPageKeys',
  'normalizeAdminPage'
], 'Admin navigation exports changed');
assert(
  navigationModule.adminPageKeys().join(',') ===
    'ai-connection,retrieval,agent-runtime,skills,mcp,operations,records',
  'Admin page order changed'
);
assert(navigationModule.normalizeAdminPage('runtime') === 'ai-connection', 'runtime alias changed');
assert(navigationModule.normalizeAdminPage('advanced') === 'ai-connection', 'advanced alias changed');
assert(navigationModule.normalizeAdminPage('history') === 'records', 'history alias changed');
assert(navigationModule.normalizeAdminPage('unknown') === 'ai-connection', 'Admin fallback changed');
const navigationHtml = navigationModule.adminNavigationHtml('retrieval');
assert(navigationHtml.includes('data-admin-page="retrieval"'), 'retrieval navigation missing');
assert(navigationHtml.includes('aria-current="page"'), 'active page ARIA missing');
assert(!navigationHtml.includes('data-admin-page="advanced"'), 'advanced page must not exist');
```

Extend `smoke-renderer-architecture.ts` to require the new file, exact CommonJS exports, and imports limited to `../../shared/format`.

- [ ] **Step 2: Run the focused smokes and verify failure**

Run:

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
```

Expected: both commands exit nonzero with `SMOKE FAIL:` because `navigation.ts` does not exist and the state still defaults to `runtime`.

- [ ] **Step 3: Implement the page metadata and aliases**

Create `navigation.ts` with this exact metadata shape:

```ts
const { esc, escAttr } = require('../../shared/format');

const ADMIN_PAGE_GROUPS = Object.freeze([
  {
    key: 'configuration',
    label: '구성',
    pages: Object.freeze([
      { key: 'ai-connection', label: 'AI 연결', detail: '서버, 모델과 토큰' },
      { key: 'retrieval', label: '검색·근거', detail: 'RAG, context와 vector' },
      { key: 'agent-runtime', label: '에이전트 실행', detail: '승인, 터미널과 Python' }
    ])
  },
  {
    key: 'resources',
    label: '리소스',
    pages: Object.freeze([
      { key: 'skills', label: 'Skills', detail: '라이브러리와 편집기' },
      { key: 'mcp', label: 'MCP 서버', detail: '설치, 설정과 테스트' }
    ])
  },
  {
    key: 'operations',
    label: '운영',
    pages: Object.freeze([
      { key: 'operations', label: '상태·작업', detail: '진단, 작업과 프로세스' },
      { key: 'records', label: '기록·로그', detail: '대화 기록과 로그 정책' }
    ])
  }
]);

const ADMIN_PAGE_ALIASES = Object.freeze({
  runtime: 'ai-connection',
  retrieval: 'retrieval',
  tools: 'agent-runtime',
  skills: 'skills',
  mcp: 'mcp',
  history: 'records',
  advanced: 'ai-connection'
});

function adminPageKeys() {
  return ADMIN_PAGE_GROUPS.flatMap((group) => group.pages.map((page) => page.key));
}

function normalizeAdminPage(value) {
  const key = String(value || '').trim();
  const aliased = ADMIN_PAGE_ALIASES[key] || key;
  return adminPageKeys().includes(aliased) ? aliased : 'ai-connection';
}

function adminNavigationHtml(activePage) {
  const current = normalizeAdminPage(activePage);
  return ADMIN_PAGE_GROUPS.map((group) => `
    <section class="admin-nav-group" aria-labelledby="admin-nav-${escAttr(group.key)}">
      <h2 id="admin-nav-${escAttr(group.key)}" class="admin-nav-group-label">${esc(group.label)}</h2>
      ${group.pages.map((page) => `
        <button type="button" class="admin-nav-item" data-admin-page="${escAttr(page.key)}" ${page.key === current ? 'aria-current="page"' : ''}>
          <span>${esc(page.label)}</span><small>${esc(page.detail)}</small>
        </button>
      `).join('')}
    </section>
  `).join('');
}

module.exports = {
  ADMIN_PAGE_GROUPS,
  adminNavigationHtml,
  adminPageKeys,
  normalizeAdminPage
};
```

Change `renderer/state.ts` to initialize `adminSection: 'ai-connection'` and add:

```ts
adminSettingsQuery: '',
adminSettingsModifiedOnly: false,
adminNavigationOpen: false,
adminSettingsHighlightId: '',
```

- [ ] **Step 4: Run the navigation contract and architecture checks**

Run:

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
npm.cmd run build:renderer
git diff --check
```

Expected: the navigation and state assertions pass, the bundle builds, and `git diff --check` is silent.

- [ ] **Step 5: Commit the navigation foundation**

```powershell
git add -- renderer/features/admin/navigation.ts renderer/state.ts scripts/smoke-renderer-admin.ts scripts/smoke-renderer-architecture.ts
git commit -m "feat(admin): define settings navigation"
```

---

### Task 2: Add the Field Registry, Search, and Draft State

**Files:**
- Create: `renderer/features/admin/settings-search.ts`
- Create: `renderer/features/admin/draft-state.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- Produces from `settings-search.ts`: `ADMIN_SETTING_FIELDS`, `adminSettingById(id)`, `groupAdminSearchResults(results)`, and `searchAdminSettings(query, options)`.
- Produces from `draft-state.ts`: `createAdminDraftState()` returning `captureBaseline`, `currentValues`, `dirtyCount`, `dirtyKeys`, `errorEntries`, `hasErrors`, `isDirty`, `resetToBaseline`, `setError`, `update`, and `commitCurrent`.
- Field values normalize to booleans for checkboxes and strings for every other input.

- [ ] **Step 1: Add failing registry, search, and transition assertions**

Add tests that require exact exports and exercise accent-insensitive search and draft transitions:

```ts
const searchModule = loadRendererModule(repoRoot, 'renderer/features/admin/settings-search.ts');
assertExactKeys(searchModule, [
  'ADMIN_SETTING_FIELDS', 'adminSettingById', 'groupAdminSearchResults',
  'searchAdminSettings'
], 'Admin search exports changed');
assert(searchModule.ADMIN_SETTING_FIELDS.length === 39, 'tracked Admin field count changed');
assert(
  searchModule.searchAdminSettings('timeout').map((row) => row.id).includes('adminUpstreamTimeoutMs'),
  'timeout search missing connection setting'
);
assert(
  searchModule.searchAdminSettings('로그').every((row) => row.page === 'records'),
  'log search escaped the records page'
);
assert(
  searchModule.searchAdminSettings('', { dirtyKeys: ['adminBaseUrl'], modifiedOnly: true })[0].id === 'adminBaseUrl',
  'modified filter changed'
);

const draftModule = loadRendererModule(repoRoot, 'renderer/features/admin/draft-state.ts');
assertExactKeys(draftModule, ['createAdminDraftState'], 'Admin draft exports changed');
const draft = draftModule.createAdminDraftState();
draft.captureBaseline({ adminBaseUrl: 'http://one', adminRagEnabledDefault: true });
draft.update('adminBaseUrl', 'http://two');
assert(draft.dirtyCount() === 1 && draft.isDirty('adminBaseUrl'), 'draft dirty transition changed');
draft.setError('adminBaseUrl', 'URL을 입력하세요.');
assert(draft.hasErrors() && draft.errorEntries()[0][0] === 'adminBaseUrl', 'draft error transition changed');
draft.update('adminBaseUrl', 'http://one');
draft.setError('adminBaseUrl', '');
assert(draft.dirtyCount() === 0 && !draft.hasErrors(), 'draft clean transition changed');
draft.update('adminRagEnabledDefault', false);
draft.commitCurrent();
assert(draft.dirtyCount() === 0 && draft.currentValues().adminRagEnabledDefault === false, 'draft commit changed');
```

- [ ] **Step 2: Run the progressive Admin smoke and verify failure**

Run:

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
```

Expected: nonzero `SMOKE FAIL:` results because both new modules are missing.

- [ ] **Step 3: Implement the complete tracked-field registry**

Create a frozen registry using this helper and exact page assignment:

```ts
function field(id, page, label, keywords = []) {
  return Object.freeze({ id, key: id, page, label, keywords: Object.freeze(keywords) });
}

const ADMIN_SETTING_FIELDS = Object.freeze([
  field('adminBaseUrl', 'ai-connection', 'Base URL', ['server', 'upstream', '연결']),
  field('adminModelSelect', 'ai-connection', '기본 모델', ['model']),
  field('adminProviderModelsPath', 'ai-connection', 'Local Provider models', ['endpoint', 'path']),
  field('adminProviderChatCompletionsPath', 'ai-connection', 'Local Provider chat', ['endpoint', 'path']),
  field('adminProviderWikiDocsPath', 'ai-connection', 'Provider Wiki docs', ['endpoint', 'path']),
  field('adminProviderWikiQueryPath', 'ai-connection', 'Provider Wiki query', ['endpoint', 'path']),
  field('adminUpstreamModelCatalogPath', 'ai-connection', 'Upstream models', ['endpoint', 'path']),
  field('adminUpstreamChatCompletionsPath', 'ai-connection', 'Upstream chat', ['endpoint', 'path']),
  field('adminUpstreamTimeoutMs', 'ai-connection', 'API 응답 제한시간', ['timeout', 'idle']),
  field('adminRagEnabledDefault', 'retrieval', 'RAG 기본 사용', ['검색', '근거']),
  field('adminRagMcpSearchEnabled', 'retrieval', 'MCP 데이터 근거 사용', ['검색', '근거']),
  field('adminDocTopKDefault', 'retrieval', 'Top-K', ['문서', '개수']),
  field('adminContextMaxCharsTotal', 'retrieval', '전체 context', ['budget', '문맥']),
  field('adminContextDocsMaxChars', 'retrieval', '근거 context', ['budget', '문맥']),
  field('adminUpstreamMaxBytes', 'retrieval', 'Upstream JSON budget', ['bytes', '응답']),
  field('adminReversePacking', 'retrieval', 'Reverse Packing', ['순서', '배치']),
  field('adminWikiSemanticSearchEnabled', 'retrieval', 'Semantic search', ['vector']),
  field('adminWikiIncludeNeedsRefreshInRag', 'retrieval', '갱신 필요 Wiki 포함', ['stale']),
  field('adminWikiSemanticScoreThreshold', 'retrieval', 'Score cutoff', ['threshold']),
  field('adminWikiEmbeddingTimeoutMs', 'retrieval', 'Embedding timeout', ['제한시간']),
  field('adminWikiRerankCandidateLimit', 'retrieval', 'Rerank candidates', ['후보']),
  field('adminWikiRerankBatchSize', 'retrieval', 'Rerank batch', ['batch']),
  field('adminWikiRerankMaxLength', 'retrieval', 'Rerank max tokens', ['length']),
  field('adminWikiRerankTimeoutMs', 'retrieval', 'Rerank timeout', ['제한시간']),
  field('adminWikiRerankScoreWeight', 'retrieval', 'Rerank weight', ['가중치']),
  field('adminAgenticToolOutputMaxBytes', 'agent-runtime', 'Tool output max bytes', ['도구', '출력']),
  field('adminAgenticToolPersistOverBytes', 'agent-runtime', 'Persist result over bytes', ['도구', '보관']),
  field('adminAgenticApprovalMode', 'agent-runtime', 'Approval mode', ['승인']),
  field('adminAgenticApprovalTimeoutMs', 'agent-runtime', 'Approval timeout', ['승인', '제한시간']),
  field('adminAgenticAlwaysAllow', 'agent-runtime', 'Always allow', ['승인']),
  field('adminAgenticTerminalBackend', 'agent-runtime', 'Terminal backend', ['터미널']),
  field('adminAgenticTerminalTimeoutMs', 'agent-runtime', 'Terminal timeout', ['터미널', '제한시간']),
  field('adminAgenticPythonPath', 'agent-runtime', 'Python path', ['실행환경']),
  field('adminAgenticCodeMode', 'agent-runtime', 'Code mode', ['실행환경']),
  field('adminAgenticSkillManageEnabled', 'agent-runtime', 'Skill 관리 허용', ['skill']),
  field('adminAgenticSkillGuardMode', 'agent-runtime', 'Skill guard mode', ['skill']),
  field('adminLogLevel', 'records', '로그 상세 수준', ['log']),
  field('adminLogRotateMaxBytes', 'records', '로그 파일 최대 크기', ['log', 'rotation']),
  field('adminLogRotateMaxFiles', 'records', '로그 보관 개수', ['log', 'rotation'])
]);
```

Implement normalized lower-case search across `label`, `keywords`, `id`, and `page`. When `modifiedOnly` is true, filter with a `Set` made from `dirtyKeys`. Group results in approved page order.

- [ ] **Step 4: Implement the draft state transitions**

Create `draft-state.ts` with private `Map` instances and this public contract:

```ts
function createAdminDraftState() {
  let baseline = new Map();
  let current = new Map();
  const errors = new Map();
  const normalize = (value) => typeof value === 'boolean' ? value : String(value ?? '');
  const fromObject = (values) => new Map(
    Object.entries(values || {}).map(([key, value]) => [key, normalize(value)])
  );
  const dirtyKeys = () => Array.from(current.keys()).filter(
    (key) => !Object.is(current.get(key), baseline.get(key))
  );
  return {
    captureBaseline(values) {
      baseline = fromObject(values);
      current = fromObject(values);
      errors.clear();
    },
    currentValues() { return Object.fromEntries(current); },
    dirtyCount() { return dirtyKeys().length; },
    dirtyKeys,
    errorEntries() { return Array.from(errors.entries()); },
    hasErrors() { return errors.size > 0; },
    isDirty(key) { return dirtyKeys().includes(key); },
    resetToBaseline() {
      current = new Map(baseline);
      errors.clear();
      return Object.fromEntries(current);
    },
    setError(key, message) {
      const text = String(message || '').trim();
      if (text) errors.set(key, text);
      else errors.delete(key);
    },
    update(key, value) { current.set(key, normalize(value)); },
    commitCurrent() {
      baseline = new Map(current);
      errors.clear();
    }
  };
}

module.exports = { createAdminDraftState };
```

- [ ] **Step 5: Run focused tests and commit**

Run:

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
npm.cmd run build:renderer
git diff --check
```

Expected: all commands pass and the diff check is silent.

```powershell
git add -- renderer/features/admin/settings-search.ts renderer/features/admin/draft-state.ts scripts/smoke-renderer-admin.ts scripts/smoke-renderer-architecture.ts
git commit -m "feat(admin): add settings search state"
```

---

### Task 3: Extract the AI Connection Page

**Files:**
- Create: `renderer/features/admin/pages/ai-connection.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- Consumes: `{ state, getCurrentConfig, modelService, adminMiniStatHtml, setNotice }`.
- Produces: `createAdminAiConnectionPage(dependencies)` returning exactly `html`, `renderModelCatalog`, `renderStatus`, and `renderTokenMeta`.
- Preserves IDs: `adminBaseUrl`, `adminModelSelect`, all six API-path inputs, `adminUpstreamTimeoutMs`, `upstreamToken`, `toggleUpstreamTokenVisibility`, `saveUpstreamToken`, `checkUpstreamToken`, `adminModelCatalogNotice`, `adminModelMetaGrid`, and `adminTokenMeta`.

- [ ] **Step 1: Add a failing construction-silence and markup contract**

Add a guarded module test using the existing `constructionGuard()`:

```ts
const pageModule = loadRendererModule(
  repoRoot,
  'renderer/features/admin/pages/ai-connection.ts',
  guard.globals
);
assertExactKeys(pageModule, ['createAdminAiConnectionPage'], 'AI connection page exports changed');
const page = pageModule.createAdminAiConnectionPage(dependencies);
guard.assertSilent('AI connection page');
assertExactKeys(page, ['html', 'renderModelCatalog', 'renderStatus', 'renderTokenMeta'], 'AI connection page API changed');
const html = page.html();
for (const id of [
  'adminBaseUrl', 'adminModelSelect', 'adminProviderModelsPath',
  'adminProviderChatCompletionsPath', 'adminProviderWikiDocsPath',
  'adminProviderWikiQueryPath', 'adminUpstreamModelCatalogPath',
  'adminUpstreamChatCompletionsPath', 'adminUpstreamTimeoutMs',
  'upstreamToken', 'saveUpstreamToken', 'checkUpstreamToken'
]) {
  assert(html.includes(`id="${id}"`), `AI connection field missing: ${id}`);
}
assert(html.includes('data-admin-advanced="ai-connection"'), 'connection advanced disclosure missing');
assert(html.includes('보안 저장소'), 'token persistence boundary is not explained');
```

- [ ] **Step 2: Run the focused smoke and verify failure**

Run `npm.cmd run smoke:renderer-admin` and expect `SMOKE FAIL:` because the page file is absent.

- [ ] **Step 3: Move connection presentation without changing behavior**

Move these current responsibilities from `view.ts` into the new factory:

- `renderAdminModelCatalog` from current `view.ts:463-548`;
- `renderTokenMeta` from current `view.ts:550-586`;
- `adminConnectionSettingsHtml` from current `view.ts:602-626`;
- `adminEndpointSettingsHtml` from current `view.ts:628-665`;
- `adminTokenSettingsHtml` from current `view.ts:667-691`;
- the `adminUpstreamTimeoutMs` field from current `adminAdvancedSettingsHtml`.

Fix the factory and return shape with:

```ts
function createAdminAiConnectionPage({
  state,
  getCurrentConfig,
  modelService,
  adminMiniStatHtml,
  setNotice
}) {
  return {
    html,
    renderModelCatalog,
    renderStatus,
    renderTokenMeta
  };
}

module.exports = { createAdminAiConnectionPage };
```

`html()` must render one `data-admin-page-panel="ai-connection"` body with a main settings column and `data-admin-status-rail="ai-connection"`. Keep token buttons adjacent to the token input and state explicitly that token persistence is independent from `saveConfigBtn`. `renderStatus()` writes upstream health, latency, server, protocol, model feature, and token status into the rail without calling preload.

- [ ] **Step 4: Run focused tests and commit the isolated page**

Run:

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
npm.cmd run build:renderer
git diff --check
```

Expected: the new page is construction-silent, all preserved IDs exist once inside its HTML, and the renderer builds.

```powershell
git add -- renderer/features/admin/pages/ai-connection.ts scripts/smoke-renderer-admin.ts scripts/smoke-renderer-architecture.ts
git commit -m "feat(admin): add AI connection page"
```

---

### Task 4: Extract Retrieval and Operations Pages

**Files:**
- Create: `renderer/features/admin/pages/retrieval.ts`
- Create: `renderer/features/admin/pages/operations.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- `createAdminRetrievalPage({ state, configHelpers, jobsView })` returns `html`, `renderHints`, and `renderStatus`.
- `createAdminOperationsPage({ agenticAdminView, jobsView })` returns `html` and `renderStatus`.
- Retrieval contains only config controls. Operations owns the four vector action buttons, `adminVectorStatusGrid`, `adminVectorProgress`, job controls, and process host.
- Task 4 tests stub `agenticAdminView.adminAgenticProcessesHtml()`; production composition occurs only after Task 5 creates that method.

- [ ] **Step 1: Add failing page separation assertions**

Require exact exports, construction silence, and these ownership checks:

```ts
const retrievalHtml = retrievalPage.html();
assert(retrievalHtml.includes('id="adminReversePacking"'), 'reverse packing missing from retrieval');
assert(retrievalHtml.includes('id="adminWikiRerankScoreWeight"'), 'rerank settings missing');
assert(!retrievalHtml.includes('id="adminFullRebuildVectorIndexBtn"'), 'maintenance leaked into retrieval');

const operationsHtml = operationsPage.html();
for (const id of [
  'adminPrewarmEmbeddingBtn', 'adminDrainVectorSyncBtn',
  'adminRebuildVectorIndexBtn', 'adminFullRebuildVectorIndexBtn',
  'adminVectorStatusGrid', 'adminVectorProgress', 'jobsList'
]) {
  assert(operationsHtml.includes(`id="${id}"`), `operations target missing: ${id}`);
}
assert(operationsHtml.includes('data-admin-confirm-impact="full-reindex"'), 'full reindex impact metadata missing');
```

- [ ] **Step 2: Run and observe the missing-module failure**

Run:

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
```

Expected: nonzero with `SMOKE FAIL:` because neither page exists.

- [ ] **Step 3: Move retrieval configuration into its factory**

Move `adminSettingsFolderChevronHtml`, `adminRagSettingsHtml`, and the config-only portion of `adminVectorSettingsHtml` from current `view.ts:693-883`. Move `adminReversePacking` from the old advanced block into the final `details[data-admin-advanced="retrieval"]` disclosure. Keep all current range IDs, hint IDs, min/max/step values, and `aria-describedby` links.

Use this exact API:

```ts
function createAdminRetrievalPage({ state, configHelpers, jobsView }) {
  return { html, renderHints, renderStatus };
}

module.exports = { createAdminRetrievalPage };
```

`renderHints()` retains Top-K/range synchronization and the docs-context clamp. `renderStatus()` calls only injected `jobsView` render methods and writes no config.

- [ ] **Step 4: Move operations markup into its factory**

Move vector maintenance and diagnostics from current `view.ts:884-915`, and move the generic jobs/operations hosts from the current Admin mount into `operations.ts`. The page uses this API:

```ts
function createAdminOperationsPage({ agenticAdminView, jobsView }) {
  return { html, renderStatus };
}

module.exports = { createAdminOperationsPage };
```

`html()` includes `agenticAdminView.adminAgenticProcessesHtml()` for processes. Keep every existing vector and job action ID. Add impact metadata to the full-reindex button; confirmation behavior is wired in Task 8.

- [ ] **Step 5: Run focused tests and commit**

Run:

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run build:renderer
git diff --check
```

Expected: configuration and maintenance ownership assertions pass, all legacy IDs remain present in exactly one new leaf, and the renderer builds.

```powershell
git add -- renderer/features/admin/pages/retrieval.ts renderer/features/admin/pages/operations.ts scripts/smoke-renderer-admin.ts scripts/smoke-renderer-architecture.ts scripts/smoke-admin-diagnostics-ui.ts
git commit -m "feat(admin): split retrieval and operations"
```

---

### Task 5: Split Agent Runtime, Skills, and MCP Pages

**Files:**
- Create: `renderer/features/admin/pages/agent-runtime.ts`
- Create: `renderer/features/admin/pages/skills.ts`
- Create: `renderer/features/admin/pages/mcp.ts`
- Modify: `renderer/features/admin/agentic-admin.ts:1-692`
- Modify: `scripts/smoke-renderer-admin.ts:264-353`
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `scripts/smoke-admin-diagnostics-ui.ts`

**Interfaces:**
- `createAdminAgentRuntimePage({ state })` returns `adminAgenticProcessesHtml`, `adminAgenticRuntimeHtml`, `renderAdminAgenticRuntimeStatus`, and compatibility `adminAgenticToolsHtml`.
- `createAdminSkillsPage({ state })` returns the six existing Skill members: `adminSkillKey`, `adminSkillByKey`, `filteredAdminSkills`, `adminSkillsHtml`, `renderAdminSkills`, and `defaultSkillTemplate`.
- `createAdminMcpPage({ state, getCurrentConfig, renderAdminUi })` returns the nine existing MCP members from `defaultAgenticMcpSettings` through `renderAdminMcpUi`.
- `createAgenticAdminView()` composes the three pages and returns every current member plus `adminAgenticProcessesHtml`, `adminAgenticRuntimeHtml`, and `renderAdminAgenticRuntimeStatus`.

- [ ] **Step 1: Add failing leaf and compatibility-facade contracts**

Add progressive tests that load all three page modules with hostile DOM globals, call the factories, and assert construction silence. Retarget the current `checkAgenticAdminConstruction()` exact-key assertion to:

```ts
assertExactKeys(agenticAdminView, [
  'adminAgenticMcpJson', 'adminAgenticMcpSecretWarning',
  'adminAgenticProcessesHtml', 'adminAgenticRuntimeHtml',
  'adminAgenticToolsHtml', 'adminMcpInstalledRows', 'adminMcpManagementHtml',
  'adminMcpRowById', 'adminSkillByKey', 'adminSkillKey', 'adminSkillsHtml',
  'defaultAgenticMcpSettings', 'defaultSkillTemplate', 'filteredAdminSkills',
  'renderAdminAgenticRuntimeStatus', 'renderAdminMcpPanel',
  'renderAdminMcpUi', 'renderAdminSkills',
  'updateAdminMcpSecretWarning'
], 'Agentic Admin compatibility API changed');
```

Assert that runtime HTML contains all eleven `adminAgentic*` config IDs but not the process kill button, and process HTML contains `data-admin-process-kill` but no config fields.

- [ ] **Step 2: Run the Admin and architecture smokes and verify failure**

Expected: `SMOKE FAIL:` for missing page modules and the old facade key set.

- [ ] **Step 3: Move the three cohesive function groups**

Move functions from `agentic-admin.ts` without algorithm changes:

- Skills: current lines 12-211.
- MCP: current lines 213-571.
- Agent runtime and processes: current lines 573-670.

In `agent-runtime.ts`, split the current combined markup into `adminAgenticRuntimeHtml()` and `adminAgenticProcessesHtml()`. `adminAgenticRuntimeHtml()` owns an `adminAgenticRuntimeStatus` host in its contextual rail; `renderAdminAgenticRuntimeStatus()` updates that host from injected state without calling preload. Define compatibility as:

```ts
function adminAgenticToolsHtml() {
  return `${adminAgenticRuntimeHtml()}${adminAgenticProcessesHtml()}`;
}
```

Rewrite `agentic-admin.ts` as a construction-silent composer:

```ts
const { createAdminAgentRuntimePage } = require('./pages/agent-runtime');
const { createAdminSkillsPage } = require('./pages/skills');
const { createAdminMcpPage } = require('./pages/mcp');

function createAgenticAdminView(dependencies) {
  const skills = createAdminSkillsPage(dependencies);
  const mcp = createAdminMcpPage(dependencies);
  const runtime = createAdminAgentRuntimePage(dependencies);
  return { ...skills, ...mcp, ...runtime };
}

module.exports = { createAgenticAdminView };
```

Do not add DOM, preload, timers, or callbacks to factory construction. Preserve MCP secret-warning, selection, editor, and form state exactly.

- [ ] **Step 4: Run focused behavior and UI source checks**

Run:

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:agentic-skills
npm.cmd run smoke:agentic-mcp-management
npm.cmd run build:renderer
git diff --check
```

Expected: all commands pass and no old function body remains duplicated in `agentic-admin.ts`.

- [ ] **Step 5: Commit the resource-page split**

```powershell
git add -- renderer/features/admin/agentic-admin.ts renderer/features/admin/pages/agent-runtime.ts renderer/features/admin/pages/skills.ts renderer/features/admin/pages/mcp.ts scripts/smoke-renderer-admin.ts scripts/smoke-renderer-architecture.ts scripts/smoke-admin-diagnostics-ui.ts
git commit -m "refactor(admin): split runtime and resources"
```

---

### Task 6: Extract Records and Logging

**Files:**
- Create: `renderer/features/admin/pages/records.ts`
- Modify: `renderer/features/admin/view.ts:110-379,921-1005`
- Modify: `scripts/smoke-renderer-admin.ts:513-662`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- Consumes: `{ state, threadDisplayTitle }` plus shared formatting and DOM helpers imported by the page.
- Produces: `createAdminRecordsPage(dependencies)` returning `html`, `renderHistoryReview`, `renderStatus`, and `selectHistoryReviewThread`.
- Records HTML owns `refreshHistory`, `historyReview`, `historySummary`, `adminLogLevel`, `adminLogRotateMaxBytes`, and `adminLogRotateMaxFiles`.

- [ ] **Step 1: Add the failing records contract**

Add construction-silence, exact API, selection, and markup tests:

```ts
assertExactKeys(recordsPage, [
  'html', 'renderHistoryReview', 'renderStatus', 'selectHistoryReviewThread'
], 'Admin records page API changed');
const recordsHtml = recordsPage.html();
for (const id of [
  'refreshHistory', 'historyReview', 'historySummary',
  'adminLogLevel', 'adminLogRotateMaxBytes', 'adminLogRotateMaxFiles'
]) {
  assert(recordsHtml.includes(`id="${id}"`), `records target missing: ${id}`);
}
assert(recordsPage.selectHistoryReviewThread({
  groups: [{ threadId: 'a' }, { threadId: 'b' }],
  preferredThreadId: 'b',
  fallbackThreadId: 'a'
}) === 'b', 'records selection changed');
```

- [ ] **Step 2: Run the focused smoke and verify failure**

Run `npm.cmd run smoke:renderer-admin` and expect a missing-module `SMOKE FAIL:`.

- [ ] **Step 3: Move records responsibilities and logging fields**

Move the complete history helpers from current `view.ts:110-379`, `adminHistoryReviewHtml`, and the three logging fields from `adminAdvancedSettingsHtml`. Keep the existing history DOM structure and rendering algorithm, but wrap history and logging policy in one records page with a contextual status rail.

Use this exact factory boundary:

```ts
function createAdminRecordsPage({ state, threadDisplayTitle }) {
  return {
    html,
    renderHistoryReview,
    renderStatus,
    selectHistoryReviewThread
  };
}

module.exports = { createAdminRecordsPage };
```

- [ ] **Step 4: Run focused tests and commit**

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:history
npm.cmd run build:renderer
git diff --check
```

Expected: all tests pass and records/history behavior is unchanged.

```powershell
git add -- renderer/features/admin/pages/records.ts renderer/features/admin/view.ts scripts/smoke-renderer-admin.ts scripts/smoke-renderer-architecture.ts
git commit -m "refactor(admin): extract records page"
```

---

### Task 7: Compose the New Admin Shell and Remove the Old Tabs

**Files:**
- Modify: `renderer/features/admin/index.ts:1-158`
- Modify: `renderer/features/admin/view.ts:1-1141`
- Modify: `renderer/features/admin/events.ts:96-122`
- Modify: `renderer/features/admin/config-form.ts:75-289`
- Modify: `renderer/state.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `scripts/smoke-admin-diagnostics-ui.ts`

**Interfaces:**
- `createAdminView()` consumes `{ state, navigation, pages, draftState, settingsSearch, jobsView }` and keeps the existing returned view API.
- `createAdminFeature()` keeps its current external facade members exactly.
- Page visibility uses `[data-admin-page-panel]`; navigation buttons use `[data-admin-page]` and `aria-current="page"`.

- [ ] **Step 1: Replace old-view expectations with failing shell contracts**

Retarget `checkAdminViewConstruction()` to seven page buttons and panels. Assert after `mount()`:

```ts
const markup = elements['view-admin'].innerHTML;
for (const page of [
  'ai-connection', 'retrieval', 'agent-runtime', 'skills',
  'mcp', 'operations', 'records'
]) {
  assert(markup.includes(`data-admin-page-panel="${page}"`), `Admin page missing: ${page}`);
}
assert(!markup.includes('admin-panel-advanced'), 'old advanced panel remained');
assert(!markup.includes('role="tablist"'), 'old horizontal tab semantics remained');
assert(markup.includes('id="adminSettingsSearch"'), 'settings search input missing');
assert(markup.includes('id="adminModifiedOnly"'), 'modified filter missing');
assert(markup.includes('id="adminNavigationToggle"'), 'mobile navigation toggle missing');
```

Extend architecture assertions so old `ADMIN_SECTIONS`, `adminSubnavHtml`, `adminAdvancedSettingsHtml`, `[data-admin-section-panel]`, and `data-admin-section="advanced"` are forbidden after integration.

- [ ] **Step 2: Run focused tests and observe failure**

Run the Admin runtime, architecture, and diagnostics smokes. Expect `SMOKE FAIL:` on the new shell landmarks.

- [ ] **Step 3: Compose all leaves in `index.ts`**

Construct in this order to keep callbacks acyclic:

```text
draft state
-> agentic compatibility facade
-> jobs view
-> AI connection page
-> retrieval page
-> agent runtime page reference
-> Skills page reference
-> MCP page reference
-> operations page
-> records page
-> settings search
-> Admin view
-> config form
-> controller
-> events
```

Pass lazy closures when an earlier page needs `adminView.renderAdminUi()` or a later view renderer. Construction must remain silent.

- [ ] **Step 4: Rewrite `view.ts` as a thin shell**

The mounted structure must be:

```ts
admin.innerHTML = `
  <div class="admin-shell admin-control-deck">
    ${commandBarHtml()}
    <button type="button" id="adminNavigationToggle" class="admin-navigation-toggle" aria-controls="adminNavigation" aria-expanded="false">설정 메뉴</button>
    <div class="admin-deck-layout">
      <aside id="adminNavigation" class="admin-navigation" aria-label="관리 설정">${navigation.adminNavigationHtml(state.adminSection)}</aside>
      <main class="admin-page-host">${pages.map((page) => page.html()).join('')}</main>
    </div>
    <button type="button" class="admin-navigation-scrim" data-admin-navigation-close aria-label="설정 메뉴 닫기"></button>
  </div>
`;
```

Build `pages` as an explicit ordered array before interpolation; do not use dynamic module discovery. The command bar contains `adminPageTitle`, `adminSettingsSearch`, `adminSettingsSearchResults`, `adminModifiedOnly`, `adminDirtyCount`, `adminNotice`, `loadConfigBtn`, `resetConfigDraftBtn`, and `saveConfigBtn`.

Use descriptors that adapt each leaf's existing method names into one shell contract:

```ts
const pages = [
  { key: 'ai-connection', html: aiConnectionPage.html, render: () => aiConnectionPage.renderStatus() },
  { key: 'retrieval', html: retrievalPage.html, render: () => { retrievalPage.renderHints(); retrievalPage.renderStatus(); } },
  { key: 'agent-runtime', html: agenticAdminView.adminAgenticRuntimeHtml, render: agenticAdminView.renderAdminAgenticRuntimeStatus },
  { key: 'skills', html: agenticAdminView.adminSkillsHtml, render: agenticAdminView.renderAdminSkills },
  { key: 'mcp', html: agenticAdminView.adminMcpManagementHtml, render: agenticAdminView.renderAdminMcpPanel },
  { key: 'operations', html: operationsPage.html, render: operationsPage.renderStatus },
  { key: 'records', html: recordsPage.html, render: recordsPage.renderStatus }
];
```

Factories and their state objects are created before this descriptor array; `view.ts` receives the array and never imports a page module directly.

`renderAdminUi()` normalizes `state.adminSection`, toggles page `hidden`, updates `aria-current`, page title, mobile navigation state, token visibility, and delegates page status/hint renders. It does not call preload.

- [ ] **Step 5: Retarget page navigation events**

Change the root keyboard policy from left/right tabs to up/down vertical navigation:

```ts
const pageButton = event.target.closest('[data-admin-page]');
if (pageButton && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
  const buttons = Array.from(document.querySelectorAll('[data-admin-page]'));
  const direction = event.key === 'ArrowDown' ? 1 : -1;
  const nextIndex = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? buttons.length - 1
      : (buttons.indexOf(pageButton) + direction + buttons.length) % buttons.length;
  event.preventDefault();
  selectAdminPage(buttons[nextIndex].dataset.adminPage);
  buttons[nextIndex].focus();
}
```

`selectAdminPage(page)` normalizes, closes the mobile drawer, renders, then refreshes Agentic runtime for `agent-runtime`, Skills for `skills`, and MCP for `mcp` with the current fire-and-forget behavior.

- [ ] **Step 6: Run integration and full renderer checks**

Run:

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run build:renderer
git diff --check
```

Expected: the new shell is mounted once, the feature facade remains unchanged, no old tab/advanced owner remains, and all commands pass.

- [ ] **Step 7: Commit the shell integration**

```powershell
git add -- renderer/features/admin/index.ts renderer/features/admin/view.ts renderer/features/admin/events.ts renderer/features/admin/config-form.ts renderer/state.ts scripts/smoke-renderer-admin.ts scripts/smoke-renderer-architecture.ts scripts/smoke-admin-diagnostics-ui.ts
git commit -m "feat(admin): compose control deck shell"
```

---

### Task 8: Integrate Dirty Tracking, Search, Validation, and Save Outcomes

**Files:**
- Modify: `renderer/features/admin/config-form.ts:75-289`
- Modify: `renderer/features/admin/controller.ts:595-670`
- Modify: `renderer/features/admin/events.ts:70-310`
- Modify: `renderer/features/admin/view.ts`
- Modify: `renderer/features/admin/index.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `scripts/smoke-admin-ui.ts:30-347`

**Interfaces:**
- Extend the private config-form API with `captureTrackedBaseline`, `readTrackedFieldValues`, `resetConfigDraft`, `trackConfigField`, and `validateTrackedField`.
- Do not add these members to the external Admin feature facade.
- `trackConfigField(target)` updates draft/error state and calls one injected `renderDraftState()` callback.

- [ ] **Step 1: Add failing runtime and Electron interaction assertions**

Update the existing exact-key assertion for the private config-form instance to this complete list:

```ts
assertExactKeys(configForm, [
  'buildModelCatalogRequestFromForm', 'captureTrackedBaseline',
  'currentProfileId', 'readConfigForm', 'readTrackedFieldValues',
  'resetConfigDraft', 'syncConfigForm', 'trackConfigField',
  'validateTrackedField'
], 'Admin config form API changed');
```

In `smoke-renderer-admin.ts`, assert these transitions:

```ts
configForm.syncConfigForm();
assert(draftState.dirtyCount() === 0, 'sync must capture a clean baseline');
elements.adminBaseUrl.value = 'http://changed';
configForm.trackConfigField(elements.adminBaseUrl);
assert(draftState.dirtyKeys()[0] === 'adminBaseUrl', 'field input was not tracked');
configForm.resetConfigDraft();
assert(elements.adminBaseUrl.value === baselineUrl, 'draft reset did not restore the DOM');
```

In the controller save test, make `saveRuntimeConfig` reject and assert the dirty key remains. Then resolve and assert `syncConfigForm()` clears it only after the returned snapshot is assigned.

Retarget `smoke-admin-ui.ts` to assert:

- typing in `adminBaseUrl` shows `변경됨` and enables `saveConfigBtn`;
- moving to `retrieval` and back retains the edited value;
- `adminModifiedOnly` reduces visible tracked rows to dirty rows;
- searching `timeout` exposes both connection and retrieval results;
- selecting a result changes the page and highlights the target row;
- token input does not increase `adminDirtyCount`;
- a native-invalid numeric value disables save and displays a field error;
- saving clears dirty state and updates the saved config;
- a forced save rejection retains the draft and shows the page banner.

- [ ] **Step 2: Run the focused runtime smoke and verify failure**

Run `npm.cmd run smoke:renderer-admin`. Expected: `SMOKE FAIL:` because config-form does not expose tracking methods and save has no draft contract.

- [ ] **Step 3: Capture and restore tracked field values**

Use `ADMIN_SETTING_FIELDS` as the only tracked list. Implement element reading and writing exactly once:

```ts
function readTrackedFieldValue(field) {
  const element = document.getElementById(field.id);
  if (!element) return '';
  return element.type === 'checkbox' ? Boolean(element.checked) : String(element.value || '');
}

function writeTrackedFieldValue(field, value) {
  const element = document.getElementById(field.id);
  if (!element) return;
  if (element.type === 'checkbox') element.checked = Boolean(value);
  else element.value = String(value ?? '');
}
```

`syncConfigForm()` keeps its existing projection order, then calls `captureTrackedBaseline()`. `resetConfigDraft()` writes `draftState.resetToBaseline()` values, reruns existing range/hint renders, and does not call preload.

`validateTrackedField()` uses `element.validity.valid` and `element.validationMessage`, plus the existing docs-context-not-greater-than-total rule. It writes an adjacent `[data-admin-field-error-for="<id>"]` node and updates `draftState.setError()`.

- [ ] **Step 4: Render search and dirty state**

`renderDraftState()` must:

- set `data-admin-dirty="true"` and a visible `변경됨` label on each dirty row;
- update `adminDirtyCount` with the number of changed fields;
- label the button `변경사항 N개 저장` when dirty and `변경사항 저장` when clean;
- disable save when clean, saving, or invalid;
- render grouped search results from `searchAdminSettings()`;
- hide non-dirty tracked rows when `adminSettingsModifiedOnly` is true;
- preserve resource and operation rows because they are not config fields.

Use `requestAnimationFrame` only for result target scrolling and highlight cleanup. Clear the previous highlight timer before starting another.

- [ ] **Step 5: Wire keyboard, search, filter, confirmation, and action boundaries**

In the root delegated handlers:

- `/` focuses `adminSettingsSearch` only when the event target is not an input, textarea, select, or editable element;
- `Escape` clears search and closes results;
- input/change on a tracked field calls `trackConfigField`;
- input on token, Skill, MCP, job, or search fields never calls draft tracking;
- result selection calls `selectAdminPage(result.page)`, opens the containing advanced disclosure when needed, scrolls to the row, and sets `adminSettingsHighlightId`;
- `adminModifiedOnly` updates state and rerenders draft visibility;
- `adminNavigationToggle`, scrim, and close actions update `adminNavigationOpen` and `aria-expanded`;
- full reindex and process kill call `window.confirm()` with action-specific Korean impact text before the existing controller action.

- [ ] **Step 6: Preserve drafts across save failure and commit on success**

Keep the existing `saveAdminConfig()` `try/catch` boundary. Before the preload call set an internal saving flag and render. After `state.configSnapshot` is assigned, call `syncConfigForm()` so the new persisted values become baseline. In `catch`, do not call sync/reset; render the danger notice and retain draft/errors. In `finally`, clear saving and rerender the command bar state.

- [ ] **Step 7: Run runtime, config, and Electron UI tests**

Run:

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:config
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run build
git diff --check
```

After those pass, launch the isolated Electron instance from Global Constraints in Terminal A. In Terminal B run:

```powershell
node build/scripts/smoke-admin-ui.js --port 9222
```

Expected: every draft/search/save assertion passes, token persistence remains independent, and the renderer builds.

- [ ] **Step 8: Commit the interaction model**

```powershell
git add -- renderer/features/admin/config-form.ts renderer/features/admin/controller.ts renderer/features/admin/events.ts renderer/features/admin/view.ts renderer/features/admin/index.ts scripts/smoke-renderer-admin.ts scripts/smoke-admin-ui.ts
git commit -m "feat(admin): track searchable settings drafts"
```

---

### Task 9: Implement the Graphite Visual System and Responsive Layout

**Files:**
- Modify: `renderer/styles-v3/70-admin.css:1-507`
- Modify: `renderer/styles-v3/90-responsive.css`
- Modify: `scripts/smoke-admin-diagnostics-ui.ts`
- Modify: `scripts/smoke-admin-ui.ts`

**Interfaces:**
- CSS landmarks: `.admin-control-deck`, `.admin-deck-layout`, `.admin-navigation`, `.admin-nav-item`, `.admin-command-bar`, `.admin-page-layout`, `.admin-page-main`, `.admin-status-rail`, `.admin-setting-row`, `.admin-setting-dirty`, `.admin-search-results`, `.admin-navigation-toggle`, and `.admin-navigation-scrim`.
- Breakpoints: status rail collapses at `max-width: 1180px`; navigation becomes a drawer at `max-width: 900px`.

- [ ] **Step 1: Add failing CSS and layout assertions**

Extend `smoke-admin-diagnostics-ui.ts` to assert:

```ts
assert(adminCss.includes('#view-admin {'), 'Admin token scope missing');
assert(adminCss.includes('--admin-bg: #0d1319'), 'graphite background token changed');
assert(adminCss.includes('--admin-accent: #39b88f'), 'Admin accent token changed');
assert(adminCss.includes('grid-template-columns: 216px minmax(0, 1fr)'), 'desktop navigation column changed');
assert(adminCss.includes('grid-template-columns: minmax(520px, 1fr) 304px'), 'desktop page columns changed');
assert(responsiveCss.includes('@media (max-width: 1180px)'), 'status rail breakpoint missing');
assert(responsiveCss.includes('@media (max-width: 900px)'), 'navigation drawer breakpoint missing');
assert(!adminCss.includes('.admin-subnav'), 'old subnav CSS remained');
```

In `smoke-admin-ui.ts`, use CDP `Emulation.setDeviceMetricsOverride` before each viewport assertion, then capture computed style and bounding-box facts for 1487x1058, 1440x900, 1180x800, 1024x768, and 900x768. Clear the override in `finally`. Assert no `scrollWidth > clientWidth`, visible focus rings, 34-36px primary control height, rail movement, and drawer behavior.

- [ ] **Step 2: Run diagnostics and UI smokes and verify failure**

Run:

```powershell
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run build
```

Then launch the isolated Electron instance from Global Constraints in Terminal A and run `node build/scripts/smoke-admin-ui.js --port 9222` in Terminal B.

Expected: `SMOKE FAIL:` because the approved tokens and layout selectors do not exist.

- [ ] **Step 3: Replace Admin CSS with scoped tokens and control-deck layout**

Start `70-admin.css` with:

```css
#view-admin {
  --admin-bg: #0d1319;
  --admin-surface: #121a22;
  --admin-surface-raised: #18212a;
  --admin-border: #293641;
  --admin-accent: #39b88f;
  --admin-accent-strong: #52cfa5;
  --admin-text: #eef3f6;
  --admin-muted: #94a1ad;
  --admin-warning: #d9a441;
  --admin-danger: #e16d72;
  background: var(--admin-bg);
  color: var(--admin-text);
}

.admin-deck-layout {
  display: grid;
  grid-template-columns: 216px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}

.admin-page-layout {
  display: grid;
  grid-template-columns: minmax(520px, 1fr) 304px;
  gap: 20px;
  align-items: start;
}
```

Implement the selected reference with 8px control radii, 10px large-container radii, 1px borders instead of heavy shadows, 34-36px controls, 56-68px setting rows, sticky toolbar, emerald active/dirty states, muted secondary text, and persistent 2px `:focus-visible` outlines. Reuse the repository's current icon and type system.

Remove obsolete horizontal tab, overview strip, independent advanced grid, and old retrieval-maintenance CSS only after no production markup uses the selectors.

- [ ] **Step 4: Add the two approved responsive transitions**

At 1180px, change page layout to two columns and place `.admin-status-rail` after the main content as a collapsible full-width block. At 900px, position `.admin-navigation` as an off-canvas drawer controlled by `.admin-navigation-open`, show the toggle and scrim, and keep the main form single-column without horizontal clipping.

Do not modify global Shell breakpoints beyond selectors nested under `#view-admin` or `.view-admin`.

- [ ] **Step 5: Verify contrast, focus, layout, and commit**

Run:

```powershell
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run build
git diff --check
```

After the build finishes, launch the isolated Electron instance in Terminal A and run both CDP suites in Terminal B:

```powershell
node build/scripts/smoke-admin-ui.js --port 9222
node build/scripts/smoke-workspace-ui.js --port 9222
```

Expected: Admin layout assertions pass at all five viewports, workspace UI remains unchanged, and no horizontal clipping occurs.

```powershell
git add -- renderer/styles-v3/70-admin.css renderer/styles-v3/90-responsive.css scripts/smoke-admin-diagnostics-ui.ts scripts/smoke-admin-ui.ts
git commit -m "feat(admin): apply graphite control deck"
```

---

### Task 10: Complete Electron Regression and Visual QA

**Files:**
- Modify: `scripts/smoke-admin-ui.ts`
- Modify: `scripts/smoke-admin-diagnostics-ui.ts`
- Modify only if a verified defect requires it: files changed in Tasks 3-9
- Generate, do not commit: `output/admin-settings-redesign/*`

**Interfaces:**
- Optional capture input: `ADMIN_UI_CAPTURE_DIR` environment variable.
- Capture outputs: `admin-1487x1058.png`, `admin-1440x900.png`, and `admin-1024x768.png`.
- Source comparison: `docs/superpowers/specs/assets/2026-08-07-admin-settings-redesign-option-2.png`.

- [ ] **Step 1: Add an opt-in screenshot capture path to the existing CDP smoke**

After the interaction assertions pass, use the existing `CdpClient` and `Page.captureScreenshot` only when `ADMIN_UI_CAPTURE_DIR` is set. Decode the base64 result and write each PNG under the resolved directory. Validate that the resolved directory remains under repository `output/admin-settings-redesign` before writing.

The capture branch must not change default smoke output or introduce a new dependency.

- [ ] **Step 2: Run all targeted Admin gates**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:config
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:agentic-skills
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:history
git diff --check
```

After these gates pass, launch the isolated Electron instance from Global Constraints in Terminal A and run this final targeted UI gate in Terminal B:

```powershell
node build/scripts/smoke-admin-ui.js --port 9222
```

Expected: every command exits zero; smokes print their normal success payload; the diff check is silent.

- [ ] **Step 3: Capture the three approved viewports**

Keep the isolated Electron instance from Step 2 open. In Terminal B run:

```powershell
$env:ADMIN_UI_CAPTURE_DIR = 'output/admin-settings-redesign'
node build/scripts/smoke-admin-ui.js --port 9222
Remove-Item Env:ADMIN_UI_CAPTURE_DIR
```

Expected: three PNG files exist with nonzero sizes, and the smoke still exits zero.

- [ ] **Step 4: Perform source-to-build visual comparison**

Create one comparison input containing the selected source image and `admin-1487x1058.png` at equal displayed dimensions. Judge these exact categories: global Admin silhouette, 216/main/304 column proportions, toolbar height, navigation density, surface values, emerald accent, typography weight, row height, border contrast, radii, clipping, and status-rail alignment.

Record each visible mismatch as a concrete CSS or markup correction. Apply only verified corrections, rerun the relevant diagnostics/UI smoke, recapture 1487x1058, and compare again. Repeat until no material structural, spacing, color, type, border, or clipping mismatch remains. Then inspect 1440x900 and 1024x768 for responsive regressions.

- [ ] **Step 5: Run the complete repository suite**

Run:

```powershell
npm.cmd run smoke:all
git diff --check
git status --short --branch
```

Expected: `smoke:all` exits zero, the diff check is silent, and status shows only the intentional Admin redesign files plus untracked `.superpowers/` comparison artifacts.

- [ ] **Step 6: Commit final QA adjustments**

Stage only intentional source and smoke changes; do not stage `output/` or `.superpowers/`:

```powershell
git add -- renderer/features/admin renderer/state.ts renderer/styles-v3/70-admin.css renderer/styles-v3/90-responsive.css scripts/smoke-renderer-admin.ts scripts/smoke-renderer-architecture.ts scripts/smoke-admin-diagnostics-ui.ts scripts/smoke-admin-ui.ts
git commit -m "test(admin): verify redesigned settings"
```

- [ ] **Step 7: Final completion audit**

Confirm all of the following from source, smoke output, and captures:

- the seven approved pages exist in the approved order;
- every legacy setting/control ID occurs in its approved page and no independent advanced page exists;
- search reaches all 39 tracked config fields;
- dirty drafts survive page changes and save failures;
- token, model, vector, process, Skill, and MCP actions remain separate from config dirty state;
- 1180px and 900px transitions work without horizontal clipping;
- selected visual fidelity has no unresolved material mismatch;
- no config, preload, IPC, security, global Shell, or other feature regression was introduced;
- `smoke:all` passes;
- no generated artifact is staged.
