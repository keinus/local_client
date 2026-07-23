/* eslint-disable no-console */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function assert(condition: any, message: string) {
  if (!condition) throw new Error(`SMOKE FAIL: ${message}`);
}

async function main() {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'renderer', 'app.ts'), 'utf8');
  const saveStart = source.indexOf('async function saveAdminConfig()');
  const saveEnd = source.indexOf('async function prewarmAdminEmbedding()', saveStart);
  assert(saveStart >= 0 && saveEnd > saveStart, 'saveAdminConfig source block missing');

  const adminRefreshStart = source.indexOf('async function refreshAdminModelCatalog(');
  const adminRefreshEnd = source.indexOf('async function refreshAdminSkills(', adminRefreshStart);
  assert(
    adminRefreshStart >= 0 && adminRefreshEnd > adminRefreshStart,
    'refreshAdminModelCatalog source block missing'
  );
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
    readConfigForm: () => ({
      upstream: { model: 'new-default-model' },
      wiki: {}
    }),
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
    `${source.slice(saveStart, saveEnd)}\nglobalThis.runSaveAdminConfig = saveAdminConfig;`,
    context
  );
  await context.runSaveAdminConfig();

  assert(
    context.state.model === 'new-default-model',
    'Admin save should update the Chat model selection'
  );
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
