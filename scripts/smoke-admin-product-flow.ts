/* eslint-disable no-console */
const path = require('node:path');
const assert = require('node:assert/strict');
const { loadRendererModule } = require('./renderer-module-runtime');
const root = path.resolve(__dirname, '../..');

async function main() {
  const fields: Record<string, any> = Object.fromEntries(Object.entries({
    adminMcpManualId: 'docs', adminMcpManualTitle: '문서 검색', adminMcpManualCommand: 'node',
    adminMcpManualCwd: 'C:/docs', adminMcpManualArgs: 'server.js\n--stdio', adminMcpManualEnvFromHost: 'PATH',
    adminSkillNameInput: 'test-skill', adminSkillContentInput: '# Skill', upstreamToken: ''
  }).map(([id, value]) => [id, { id, value, focus() {} }]));
  fields.adminMcpManualAutoApprove = { checked: true };
  fields.adminMcpManualRagSearch = { checked: false };
  const state: any = { jobs: [], adminSkills: [], configSnapshot: {}, adminMcpManualDraft: { adminMcpManualTitle: '문서 검색' } };
  const notices = [];
  const api: any = {};
  let fullSyncs = 0;
  let mcpSyncs = 0;
  let mcpRender = () => {};
  let form = { upstream: { model: 'test' }, wiki: {} };
  const noop = () => {};
  const { createAdminController } = loadRendererModule(root, 'renderer/features/admin/controller.ts', {
    document: { getElementById: id => fields[id] || null }
  });
  const controller = createAdminController({
    state, getAppApi: () => api,
    configForm: {
      readConfigForm: () => form, currentProfileId: () => 'default', buildModelCatalogRequestFromForm: () => ({}),
      getDraftConnectionRequest: () => null, adminConnectionSaveError: () => '',
      syncConfigForm: () => fullSyncs++, syncMcpConfig: () => mcpSyncs++
    },
    adminView: { renderAdminUi: noop, renderAdminOverview: noop, renderTokenMeta: noop, showAdminNotice: (message, tone) => notices.push({ message, tone }) },
    jobsView: { renderOpsSummary: noop, renderAdminVectorStatus: noop, renderAdminVectorProgress: noop, formatCompactJobDuration: () => '1s' },
    agenticAdminView: { renderAdminSkills: noop, renderAdminMcpUi: () => mcpRender(), adminMcpInstalledRows: () => [], adminMcpRowById: () => null, adminSkillByKey: () => ({ name: 'test-skill', origin: 'user' }), defaultSkillTemplate: () => '# Skill' },
    modelService: { refreshRuntimeModels: async () => {}, refreshAdminModelCatalog: async () => {} },
    applyInitialChatDefaults: noop, syncChatControls: noop, renderKnowledgeSummary: noop, renderWorkspaceSidebar: noop,
    renderWorkspaceConversation: noop, renderStatusSummary: noop, setInfo: noop, refreshJobs: async () => {}
  });

  // Rendering used to destroy manual fields before payload capture.
  let manualPayload;
  mcpRender = () => { for (const id of ['adminMcpManualTitle', 'adminMcpManualArgs', 'adminMcpManualCwd']) fields[id].value = ''; };
  api.saveAgenticMcpServer = async payload => { manualPayload = payload; return { configSnapshot: { saved: {} } }; };
  await controller.saveManualAdminAgenticMcpServer();
  assert.equal(manualPayload.server.title, '문서 검색');
  assert.deepEqual(Array.from(manualPayload.server.args), ['server.js', '--stdio']);
  assert.equal(manualPayload.server.cwd, 'C:/docs');
  assert.equal(manualPayload.server.autoApproveReadOnly, true);
  assert.equal(manualPayload.server.ragSearchEnabled, false);
  assert.equal(fullSyncs, 0, 'MCP changes must preserve unrelated config and per-model drafts');
  assert.equal(mcpSyncs, 1);
  mcpRender = noop;

  // A saved config must not be reported as unsaved when subsequent diagnostics fail.
  api.saveRuntimeConfig = async () => ({ saved: form });
  api.getStatus = async () => { throw new Error('status unavailable'); };
  api.upstreamTokenMeta = async () => ({ exists: true });
  await controller.saveAdminConfig();
  assert.equal(fullSyncs, 1);
  assert.equal(notices.at(-1).tone, 'warning');
  assert.match(notices.at(-1).message, /설정은 저장/);
  assert.equal(state.adminConfigSaving, false);
  api.saveRuntimeConfig = async () => { throw new Error('disk full'); };
  await controller.saveAdminConfig();
  assert.equal(fullSyncs, 1, 'failed persistence must retain draft');
  assert.equal(notices.at(-1).tone, 'danger');

  // Double save cannot enqueue duplicate persistence calls.
  let finish;
  let writes = 0;
  api.saveRuntimeConfig = () => { writes++; return new Promise(resolve => { finish = resolve; }); };
  const saving = controller.saveAdminConfig();
  await controller.saveAdminConfig();
  assert.equal(writes, 1);
  finish({ saved: form });
  await saving;

  // Blank token is a validation failure, never credential erasure.
  let tokenWrites = 0;
  api.saveUpstreamToken = async () => { tokenWrites++; };
  await controller.saveUpstreamToken();
  assert.equal(tokenWrites, 0);
  assert.match(notices.at(-1).message, /기존 토큰은 유지/);

  // Failed skill save keeps both values and permits retry; double click writes once.
  state.adminSkillEditor = { name: 'test-skill', content: '# Skill', mode: 'create' };
  api.saveAgenticSkill = async () => { throw new Error('disk full'); };
  await controller.saveAdminSkillEditor();
  assert.equal(state.adminSkillEditor.content, '# Skill');
  assert.match(state.adminSkillEditorError, /disk full/);
  assert.equal(state.adminSkillSaving, false);
  let skillWrites = 0;
  api.saveAgenticSkill = () => { skillWrites++; return new Promise(resolve => { finish = resolve; }); };
  api.listAgenticSkills = async () => ({ skills: [{ name: 'test-skill', origin: 'user' }] });
  api.getAgenticSkill = async () => ({ skill: { name: 'test-skill', origin: 'user', content: '# Skill', editable: true } });
  const skillSaving = controller.saveAdminSkillEditor();
  await controller.saveAdminSkillEditor();
  assert.equal(skillWrites, 1);
  finish({ skill: { name: 'test-skill' } });
  await skillSaving;
  assert.equal(state.adminSkillEditor.mode, 'view');
  assert.equal(state.adminSkillSaving, false);

  // Clearing a field must not silently save the previous editor value.
  state.adminSkillEditor = { mode: 'edit', name: 'test-skill', content: '# Previous' };
  fields.adminSkillContentInput.value = '';
  await controller.saveAdminSkillEditor();
  assert.equal(skillWrites, 1, 'empty content must not persist the stale draft');
  assert.match(state.adminSkillEditorError, /이름과 본문/);
  fields.adminSkillContentInput.value = '# Skill';

  // Installing a pack must not select a different skill over an unfinished draft.
  const draftEditor = { mode: 'edit', name: 'test-skill', content: '# Unfinished', originalContent: '# Skill' };
  state.adminSelectedSkillKey = 'user:test-skill';
  state.adminSkillEditor = draftEditor;
  api.installSuperpowersSkillPack = async () => ({ packs: [] });
  await controller.installAdminSuperpowersSkillPack();
  assert.equal(state.adminSelectedSkillKey, 'user:test-skill');
  assert.equal(state.adminSkillEditor, draftEditor);

  // Invalid JSON cannot silently test the old saved server.
  fields.adminAgenticMcpJson = { value: '{invalid' };
  let tests = 0;
  api.testAgenticMcpServer = async () => { tests++; return { ok: true }; };
  await controller.testAdminAgenticMcpServer('docs');
  assert.equal(tests, 0);
  assert.match(state.adminAgenticMcpError, /JSON/);
  fields.adminAgenticMcpJson.value = '';
  state.adminMcpJsonDirty = true;
  await controller.testAdminAgenticMcpServer('docs');
  assert.equal(tests, 0, 'empty dirty JSON must not test saved configuration');

  // Draft detection separates pristine/new/edit states.
  const { adminSkillHasDraft } = loadRendererModule(root, 'renderer/features/admin/interaction.ts');
  assert.equal(adminSkillHasDraft({ adminSkillEditor: { mode: 'edit', name: 'a', originalName: 'a', content: 'x', originalContent: 'x' } }), false);
  assert.equal(adminSkillHasDraft({ adminSkillEditor: { mode: 'edit', name: 'a', originalName: 'a', content: 'new', originalContent: 'x' } }), true);
  // Local save status must agree with the draft, validation and busy states.
  fields.adminSkillDraftStatus = { classList: { toggle: noop } };
  fields.adminSkillSaveBtn = {};
  fields.adminSkillEditorFeedback = {};
  const { updateAdminSkillDraftUi } = loadRendererModule(root, 'renderer/features/admin/interaction.ts', {
    document: { getElementById: id => fields[id] || null }
  });
  state.adminSkillEditor = { mode: 'edit', name: 'a', originalName: 'a', content: 'x', originalContent: 'x' };
  state.adminSkillEditorError = '';
  updateAdminSkillDraftUi(state);
  assert.equal(fields.adminSkillSaveBtn.disabled, true);
  assert.equal(fields.adminSkillDraftStatus.textContent, '변경사항 없음');
  state.adminSkillEditor.content = 'changed';
  updateAdminSkillDraftUi(state);
  assert.equal(fields.adminSkillSaveBtn.disabled, false);
  assert.equal(fields.adminSkillDraftStatus.textContent, '미저장 변경');
  state.adminSkillSaving = true;
  updateAdminSkillDraftUi(state);
  assert.equal(fields.adminSkillSaveBtn.disabled, true);
  assert.equal(fields.adminSkillDraftStatus.textContent, '저장 중…');
  state.adminSkillSaving = false;
  state.adminSkillEditorError = '저장 실패';
  updateAdminSkillDraftUi(state);
  assert.equal(fields.adminSkillSaveBtn.disabled, false, 'failed save must allow retry');
  assert.equal(fields.adminSkillEditorFeedback.hidden, false);
  state.adminSkillEditor.content = '  ';
  updateAdminSkillDraftUi(state);
  assert.equal(fields.adminSkillSaveBtn.disabled, true, 'blank content cannot be saved');

  // A successful save renders the document before the busy flag is cleared.
  // Cached markup must still unlock its controls on the following render.
  const editButton = { disabled: false };
  const editorHost: any = { contains: () => false, querySelector: () => null, querySelectorAll: () => [editButton] };
  const { createAdminSkillsPage } = loadRendererModule(root, 'renderer/features/admin/pages/skills.ts', {
    document: { getElementById: id => id === 'adminSkillEditor' ? editorHost : null, querySelectorAll: () => [] }
  });
  const pageState: any = { adminSkills: [], adminSkillSaving: true, adminSkillEditor: { mode: 'view', name: 'a', content: '# Saved', editable: true } };
  const skillsPage = createAdminSkillsPage({ state: pageState });
  skillsPage.renderAdminSkills();
  assert.equal(editButton.disabled, true);
  const savedMarkup = editorHost.__adminHtml;
  pageState.adminSkillSaving = false;
  skillsPage.renderAdminSkills();
  assert.equal(editorHost.__adminHtml, savedMarkup);
  assert.equal(editButton.disabled, false, 'cached document controls must unlock after saving');
  console.log(JSON.stringify({ ok: true, scenarios: ['manual-payload-before-render', 'mcp-preserves-other-drafts', 'save-followup-warning', 'save-failure-draft', 'duplicate-save', 'blank-token', 'skill-failure-retry', 'duplicate-skill-save', 'empty-skill-validation', 'pack-preserves-draft', 'invalid-json-test', 'skill-draft-detection', 'skill-save-status', 'saved-skill-controls-unlock'] }));
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
