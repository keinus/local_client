# Chat Model Selection Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Update the Chat model catalog and selection immediately after a successful Admin default-model save.

**Architecture:** Keep Admin catalog synchronization and Chat session state separate until configuration save succeeds. Extend the existing `saveAdminConfig()` transaction so it copies the saved model into `state.model` before invoking the existing Chat runtime catalog refresh.

**Tech Stack:** Electron, TypeScript, renderer DOM state, Node.js smoke scripts.

## Global Constraints

- Synchronize Chat only after a successful Admin configuration save.
- Admin's `모델 동기화` button remains catalog-only.
- Preserve existing fallback behavior when the saved model is absent from the refreshed catalog.
- Do not modify or discard unrelated Agentic work already present in the working tree.

---

### Task 1: Add the Admin-save Chat synchronization regression

**Files:**
- Create: `scripts/smoke-chat-model-sync.ts`
- Modify: `package.json`
- Modify: `renderer/app.ts:15901-15934`

**Interfaces:**
- Consumes: `saveAdminConfig()`, `state.configSnapshot.saved.upstream.model`, `state.model`, and `refreshRuntimeModels()`.
- Produces: `npm run smoke:chat-model-sync`, which executes the real `saveAdminConfig()` function body in an isolated renderer-like context.

- [ ] **Step 1: Write the failing smoke test**

Create `scripts/smoke-chat-model-sync.ts` with a small VM harness that extracts
`saveAdminConfig()` from `renderer/app.ts`, provides renderer dependency stubs,
and asserts the save sequence:

```typescript
/* eslint-disable no-console */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function assert(condition: any, message: string) {
  if (!condition) throw new Error(`SMOKE FAIL: ${message}`);
}

async function main() {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'renderer', 'app.ts'), 'utf8');
  const start = source.indexOf('async function saveAdminConfig()');
  const end = source.indexOf('async function prewarmAdminEmbedding()', start);
  assert(start >= 0 && end > start, 'saveAdminConfig source block missing');
  const adminRefreshStart = source.indexOf('async function refreshAdminModelCatalog(');
  const adminRefreshEnd = source.indexOf('async function refreshAdminSkills(', adminRefreshStart);
  assert(adminRefreshStart >= 0 && adminRefreshEnd > adminRefreshStart, 'refreshAdminModelCatalog source block missing');
  assert(
    !/\bstate\.model\s*=/.test(source.slice(adminRefreshStart, adminRefreshEnd)),
    'Admin catalog-only refresh must not overwrite the Chat model selection'
  );

  const calls: string[] = [];
  const context: any = {
    state: {
      model: 'old-chat-model',
      configSnapshot: null,
      adminAgenticMcpJsonDraft: ''
    },
    window: {
      appApi: {
        saveRuntimeConfig: async () => {
          calls.push('save');
          return {
            saved: { upstream: { model: 'new-default-model' } },
            applied: { upstream: { model: 'new-default-model' } },
            restartRequired: false
          };
        }
      }
    },
    readConfigForm: () => ({ upstream: { model: 'new-default-model' }, wiki: {} }),
    syncConfigForm: () => calls.push('sync-config-form'),
    setInfo: () => {},
    showAdminNotice: () => {},
    refreshStatus: async () => calls.push('refresh-status'),
    refreshTokenMeta: async () => calls.push('refresh-token'),
    refreshRuntimeModels: async () => {
      calls.push(`refresh-chat-models:${context.state.model}`);
    },
    refreshAdminModelCatalog: async () => calls.push('refresh-admin-models'),
    buildModelCatalogRequestFromForm: () => ({}),
    console
  };

  vm.createContext(context);
  vm.runInContext(
    `${source.slice(start, end)}\nglobalThis.runSaveAdminConfig = saveAdminConfig;`,
    context
  );
  await context.runSaveAdminConfig();

  assert(context.state.model === 'new-default-model', 'Admin save should update the Chat model selection');
  assert(
    calls.includes('refresh-chat-models:new-default-model'),
    'Chat model catalog should refresh after the saved model becomes current'
  );
  assert(
    calls.indexOf('refresh-chat-models:new-default-model') < calls.indexOf('refresh-admin-models'),
    'Chat model synchronization should complete before the Admin catalog follow-up'
  );
  console.log(JSON.stringify({ ok: true, calls }));
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
```

Add the following package script:

```json
"smoke:chat-model-sync": "npm run build:node && node build/scripts/smoke-chat-model-sync.js"
```

- [ ] **Step 2: Run the focused smoke test and verify RED**

Run:

```powershell
npm.cmd run smoke:chat-model-sync
```

Expected: exit code `1` with
`SMOKE FAIL: Admin save should update the Chat model selection`.

- [ ] **Step 3: Implement the minimal save-time synchronization**

Immediately after `saveRuntimeConfig()` succeeds in `saveAdminConfig()`, select
the saved default model:

```typescript
state.configSnapshot = await window.appApi.saveRuntimeConfig({ config });
const savedModel = String(
  state.configSnapshot?.saved?.upstream?.model
  || state.configSnapshot?.applied?.upstream?.model
  || ''
).trim();
if (savedModel) {
  state.model = savedModel;
}
```

Extend the existing post-save refresh group so the Chat catalog is refreshed
before the Admin catalog follow-up:

```typescript
await Promise.all([refreshStatus(), refreshTokenMeta(), refreshRuntimeModels()]);
await refreshAdminModelCatalog(buildModelCatalogRequestFromForm());
```

- [ ] **Step 4: Run the focused smoke test and verify GREEN**

Run:

```powershell
npm.cmd run smoke:chat-model-sync
```

Expected: exit code `0` and JSON output containing `"ok":true` and
`"refresh-chat-models:new-default-model"`.

- [ ] **Step 5: Run build and relevant UI regression**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:workspace-ui
```

Expected: both commands exit with code `0`. If the workspace UI smoke cannot
attach to Electron/CDP in the local environment, report that environment
failure separately while retaining the successful build and focused smoke
result.

- [ ] **Step 6: Review and commit only scoped files**

Run:

```powershell
git diff --check
git diff -- renderer/app.ts scripts/smoke-chat-model-sync.ts package.json
git add -- renderer/app.ts scripts/smoke-chat-model-sync.ts package.json docs/superpowers/plans/2026-07-23-chat-model-sync.md
git commit -m "fix: sync chat model after admin save"
```

Expected: the commit contains only Chat model synchronization files plus this
plan; unrelated Agentic changes remain unstaged.
