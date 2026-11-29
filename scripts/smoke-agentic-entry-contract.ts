/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { readRendererSources, rendererSourceText } = require('./renderer-source-index');
const { rendererDeclarationSources } = require('./renderer-ast');

const rootDir = path.resolve(__dirname, '..', '..');

function read(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function main() {
  const rendererSources = readRendererSources(rootDir);
  const renderer = rendererDeclarationSources(rendererSources, [
    'VIEW_META',
    'MENU',
    'createRendererState',
    'mergeAgenticFinalEventList',
    'startAgenticRun',
    'decideAgenticApproval',
    'handleAgenticRunEvent'
  ]);
  const agenticView = rendererSourceText(rendererSources, 'renderer/features/agentic/view.ts');
  const preload = read('preload.ts');
  const ipc = [read('src/ipc.ts'), read('src/ipc/registerAgenticWorkspaceIpc.ts')].join('\n');
  const startHandlerStart = ipc.indexOf('async function startAgenticRun(');
  const startHandlerEnd = ipc.indexOf("ipcMain.handle('agentic:follow-ups'", startHandlerStart);
  const startHandlerSource = ipc.slice(startHandlerStart, startHandlerEnd);
  const approvalHandlerStart = ipc.indexOf("ipcMain.handle('agentic:decide-approval'");
  const approvalHandlerEnd = ipc.indexOf("ipcMain.handle('agentic:list-runs'", approvalHandlerStart);
  const approvalHandlerSource = ipc.slice(approvalHandlerStart, approvalHandlerEnd);
  const html = read('renderer/index.html');
  const app = read('renderer/app.ts');

  assert(/workspace:\s*\{\s*title:\s*'Chat'/.test(renderer), 'workspace view title should be Chat');
  assert(/\{\s*key:\s*'workspace',\s*label:\s*'Chat'/.test(renderer), 'workspace menu label should be Chat');
  assert(/\{\s*key:\s*'agentic',\s*label:\s*'Agentic'/.test(renderer), 'menu should include Agentic view');
  assert(/view:\s*'workspace'/.test(renderer), 'default internal view key should remain workspace for compatibility');
  assert(/agenticWorkspaceId:\s*''/.test(renderer), 'renderer state should include agenticWorkspaceId');
  assert(/agenticWorkspaceRootLabel:\s*''/.test(renderer), 'renderer state should include agenticWorkspaceRootLabel');
  assert(/agenticRuns:\s*\[\]/.test(renderer), 'renderer state should include agenticRuns');
  assert(/agenticRunEvents:\s*\[\]/.test(renderer), 'renderer state should include agenticRunEvents');
  assert(/agenticApprovals:\s*\[\]/.test(renderer), 'renderer state should include agenticApprovals');
  assert(/require\('\.\/features\/agentic'\)/.test(app), 'renderer should import the sole Agentic feature entry');
  assert(!/require\(['"]\.\/features\/agentic\//.test(app), 'renderer should not import Agentic leaf modules');
  assert(/agenticFeature\s*=\s*createAgenticFeature\(\{/.test(app), 'renderer should create one Agentic feature facade');
  assert(/initialAgenticThreadId:\s*createAgenticThreadId\(\)/.test(app) && !app.includes('loadStoredAgenticThreadId()'),
    'the Agentic thread should restore from its workspace');
  assert(!/createNewAgenticThreadId/.test(app), 'legacy Agentic thread ID creator should be removed');
  assert(/function\s+render\s*\(/.test(agenticView), 'renderer should define the Agentic render operation');
  assert(/id="agenticWorkspacePickerBtn"/.test(agenticView), 'Agentic view should include workspace picker button');
  assert(/id="agenticTaskPrompt"/.test(agenticView), 'Agentic view should include task textarea');
  assert(/id="startAgenticRunBtn"/.test(agenticView), 'Agentic view should include run button');
  assert(/const\s+attachmentBusy\s*=\s*Number\(state\.agenticAttachmentPendingCount\s*\|\|\s*0\)\s*>\s*0/.test(agenticView), 'Agentic composer should derive attachment busy state');
  assert(/const\s+inputBlocked\s*=\s*agenticInputBlocked\(activeRun\)/.test(agenticView), 'Agentic render should derive active-run input blocking');
  assert(
    /const\s+canCompose\s*=\s*hasWorkspace\s*&&\s*!inputBlocked\s*&&\s*!reference;/.test(agenticView)
      && /canStart:\s*canCompose\s*&&\s*!attachmentBusy\s*&&\s*!queue\?\.starting/.test(agenticView)
      && /const\s+enabled\s*=\s*active\s*\?\s*context\.hasWorkspace\s*:\s*context\.canStart\s*&&\s*hasDraftContent\(/.test(agenticView)
      && /\$\{enabled\s*\?\s*''\s*:\s*' disabled'\}/.test(agenticView),
    'Agentic must block starting while referencing another thread and allow stopping an active run'
  );

  assert(/id="view-agentic"/.test(html), 'index.html should include Agentic view host');

  for (const api of ['selectAgenticWorkspace', 'listAgenticWorkspaces', 'startAgenticRun', 'answerAgenticUserInput', 'updateAgenticFollowUps', 'cancelAgenticRun']) {
    assert(preload.includes(api), `preload should expose ${api}`);
  }
  assert(/onAgenticRunEvent:\s*\(listener\)/.test(preload), 'preload should expose the dedicated Agentic run event subscription');
  assert(/subscribe\('agentic:run-event', listener\)/.test(preload), 'preload should subscribe to the dedicated Agentic run event channel');

  for (const channel of ['agentic:select-workspace', 'agentic:list-workspaces', 'agentic:start-run', 'agentic:answer-user-input', 'agentic:follow-ups', 'agentic:cancel-run']) {
    assert(ipc.includes(channel), `ipc should handle ${channel}`);
  }

  assert(/workspace_required/.test(ipc), 'agentic start-run should reject missing workspace');
  assert(/function\s+mergeAgenticFinalEventList/.test(renderer), 'renderer should reconcile final Agentic events after a stream interruption');
  assert(/function\s+handleAgenticRunEvent/.test(renderer), 'renderer should own a dedicated sequenced Agentic event handler');
  assert(!/streamRequestId/.test(renderer), 'Agentic start and approval continuation should not create provider stream request IDs');
  const runEventRegistration = app.indexOf('appApi.onAgenticRunEvent(agenticFeature.handleRunEvent)');
  const workspaceRestore = app.indexOf('agenticFeature.restoreWorkspaceSelection()');
  assert(runEventRegistration >= 0, 'renderer should subscribe to Agentic run events');
  assert(workspaceRestore >= 0 && runEventRegistration < workspaceRestore, 'renderer should subscribe before restoring Agentic workspace history');
  assert(startHandlerStart >= 0 && startHandlerEnd > startHandlerStart, 'agentic start handler source missing');
  assert(/startDesktopAgenticExecution\(/.test(startHandlerSource), 'desktop start should enter the Main-owned coordinator');
  assert(!/localProviderChatUrl|longLivedFetch|postJson/.test(startHandlerSource), 'desktop start must not fetch the embedded provider');
  assert(/accepted/.test(startHandlerSource), 'desktop start must return accepted state');
  assert(/agentic:run-event/.test(ipc), 'Main should publish dedicated Agentic run events');
  assert(approvalHandlerStart >= 0 && approvalHandlerEnd > approvalHandlerStart, 'approval handler source missing');
  assert(/decideCodexApproval\(/.test(approvalHandlerSource), 'approvals must reply to the pending native Codex request');
  assert(!/localProviderChatUrl|longLivedFetch|postJson/.test(approvalHandlerSource), 'approval continuation must not fetch the embedded provider');

  console.log(JSON.stringify({ ok: true, checks: 45 }));
}

main();
