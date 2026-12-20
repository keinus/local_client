/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHarness, waitFor, click, openAgenticCenterView, input, key, viewport, assert } = require('./chat-usability-smoke-utils');
const { fixture } = require('./fixtures/agentic-usability');

const screens = [
  { name: 'wqhd', width: 3440, height: 1440, mode: 'ultrawide', diff: 'dock' },
  { name: 'qhd', width: 2560, height: 1440, mode: 'wide', diff: 'inspector' },
  { name: 'fhd', width: 1920, height: 1080, mode: 'desktop', diff: 'inspector' },
  { name: 'qhd-portrait', width: 1440, height: 2560, mode: 'portrait-wide', diff: 'center' },
  { name: 'fhd-portrait', width: 1080, height: 1920, mode: 'portrait', diff: 'center' },
  { name: 'restored-portrait', width: 960, height: 974, mode: 'portrait', diff: 'center' },
  { name: 'mobile', width: 390, height: 844, mode: 'compact', diff: 'center' }
];

const files = [
  { path: 'renderer/features/search/controller.ts', before: 'return defaultOrder;', after: 'return state.searchOrder;' },
  { path: 'renderer/features/search/view.ts', before: 'focusFirstResult();', after: 'restoreFocusedResult(previousId);' },
  { path: 'scripts/smoke-search.ts', before: 'assert(list.length);', after: 'assert.equal(focusedResult.id, selectedId);' }
];
const liveFile = { path: 'src/current-result.ts', before: 'return oldResult;', after: 'return updatedResultFromDisk;' };
const stages = [
  { id: 'inspect', content: '현재 동작 확인', status: 'completed' },
  { id: 'sort', content: '정렬 기준 유지', status: 'completed' },
  { id: 'keyboard', content: '키보드 이동', status: 'in_progress' },
  { id: 'check', content: '회귀 검사 실행', status: 'pending' },
  { id: 'review', content: '결과 검토', status: 'pending' }
];
const promptSelector = '#agenticTaskPrompt';
const review = '#agenticWorkInspector';
const history = '#agenticTaskInbox';
const dock = '[data-agentic-diff-dock]';
const reviewCommand = 'npm.cmd run smoke:search-benchmark';
const pendingDraft = '승인 검토 중에도 유지할 후속 요청';

function pageExpression(body, args = {}) {
  return `(() => {
    const args = ${JSON.stringify(args)};
    const q = (selector, root = document) => root.querySelector(selector);
    const all = (selector, root = document) => Array.from(root.querySelectorAll(selector));
    const git = q('#agenticChangesPanel')?.shadowRoot;
    const g = selector => git?.querySelector(selector);
    const rect = e => {
      if (!e || e.closest('[inert],[hidden]') || !e.checkVisibility({visibilityProperty:true})) return null;
      const r = e.getBoundingClientRect();
      return r.width && r.height && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight ? r.toJSON() : null;
    };
    ${body}
  })()`;
}

function read(c, body, args = {}) {
  return c.evaluate(pageExpression(body, args));
}

function until(c, body, args = {}) {
  return waitFor(c, pageExpression(body, args), 9000);
}

function seed(c, data) {
  return c.evaluate(`window.__agenticSmokeRender.renderRuns(${JSON.stringify(data)}); true;`);
}

async function createWorkspace(h, clean = false) {
  const entries = clean ? [liveFile] : files;
  const root = path.join(h.isolated.portableDir, clean ? 'live-edits' : 'search-workspace');
  fs.mkdirSync(root);
  const git = args => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe' });
  git(['init', '--quiet', '--initial-branch=search-review']);
  git(['config', 'core.autocrlf', 'false']);
  fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\n.agentic/\n');
  for (const file of entries) {
    fs.mkdirSync(path.dirname(path.join(root, file.path)), { recursive: true });
    fs.writeFileSync(path.join(root, file.path), file.before + '\n');
  }
  git(['add', '--', ...entries.map(file => file.path)]);
  if (clean) {
    git(['-c', 'user.name=Agentic Smoke', '-c', 'user.email=smoke@example.invalid', '-c', 'commit.gpgSign=false',
      '-c', 'core.hooksPath=' + path.join(root, '.git', 'no-hooks'), 'commit', '--quiet', '-m', 'Track live edit fixture']);
  } else {
    for (const file of entries) fs.writeFileSync(path.join(root, file.path), file.after + '\n');
  }
  const registry = path.resolve(__dirname, '../src/agentic/workspaceRegistry.js');
  const workspace = await h.mainClient.evaluate(`process.mainModule.require(${JSON.stringify(registry)}).ensureAgenticWorkspace(${JSON.stringify(h.isolated.dataRoot)}, ${JSON.stringify(root)})`);
  const identity = { workspaceId: workspace.id, workspaceRootLabel: workspace.root, workspaceDisplayName: workspace.displayName };
  const gitStatus = await h.client.evaluate(`window.appApi.getAgenticGitStatus(${JSON.stringify({ workspaceId: workspace.id })})`);
  assert(gitStatus.ok && gitStatus.branch === 'search-review' && gitStatus.files.length === (clean ? 0 : entries.length),
    'Isolated Git workspace status: ' + JSON.stringify(gitStatus));
  return { ...identity, gitStatus };
}

function withRuntimeEvents(h, workspace, run, body, args) {
  return h.mainClient.evaluate(`(() => {
    const { BrowserWindow } = process.mainModule.require('electron');
    const window = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('index.html'));
    const owner = ${JSON.stringify({ workspaceId: workspace.workspaceId, runId: run.runId, threadId: run.threadId })};
    let sequence = 0;
    const emit = event => window.webContents.send('agentic:run-event', { ...owner, sequence: ++sequence, event });
    const args = ${JSON.stringify(args)};
    ${body}
  })()`);
}

async function registerApproval(h, workspace, run) {
  const modulePath = path.resolve(__dirname, '../src/agentic/codexApprovals.js');
  const options = { dataRoot: h.isolated.dataRoot, runId: run.runId, workspaceContext: {
    workspaceId: workspace.workspaceId, workspaceRoot: workspace.workspaceRootLabel
  } };
  const request = { id: 1, method: 'item/commandExecution/requestApproval',
    params: { threadId: run.threadId, itemId: 'command-check', command: reviewCommand, cwd: workspace.workspaceRootLabel } };
  // The request and resolution cross the normal runtime IPC channel. Only the external Codex transport is inert.
  const id = await withRuntimeEvents(h, workspace, run,
    'return process.mainModule.require(args.modulePath).registerCodexApproval(args.options, args.request, { respond() {} }, emit);',
    { modulePath, options, request });
  const listed = await h.client.evaluate(`window.appApi.listAgenticApprovals(${JSON.stringify({ workspaceId: workspace.workspaceId })})`);
  const row = listed.approvals.find(row => row.id === id);
  assert(row?.runId === run.runId && row.status === 'pending', 'Registered approval must be pending for the active run');
  return { row, status: () => h.mainClient.evaluate(`process.mainModule.require(${JSON.stringify(modulePath)})
    .getCodexApproval(${JSON.stringify(h.isolated.dataRoot)}, ${JSON.stringify(id)})?.status`) };
}

async function checkLiveGit(h) {
  const c = h.client;
  const workspace = await createWorkspace(h, true);
  const run = liveRun('prototype-live-edit', 'running');
  await seed(c, { ...workspace, activeRunId: run.runId, selectedRunId: run.runId, threadId: run.threadId, running: true, runs: [run] });
  const row = `#agenticWorkInspector [data-agentic-review-file="${liveFile.path}"]`;
  assert(await read(c, `return !q(args.row) && q('#agenticCenterTab-changes').innerText === '변경';`, { row }),
    'The live-edit workspace must start clean');

  const editedPath = path.join(workspace.workspaceRootLabel, liveFile.path);
  fs.writeFileSync(editedPath, liveFile.after + '\n');
  await withRuntimeEvents(h, workspace, run, `const projection = process.mainModule.require(args.modulePath).createCodexEventProjection(emit);
    projection.accept('item/completed', { item: {
      id: 'fileChanged', type: 'fileChange', status: 'completed', changes: [{path: args.path, kind: {type: 'update'}, diff: ''}]
    }}); return true;`, { path: editedPath, modulePath: path.resolve(__dirname, '../src/agentic/codexEvents.js') });
  await until(c, `return rect(q(args.row)) && q('#agenticCenterTab-changes').innerText.includes('1');`, { row });
  await click(c, row);
  await until(c, `const preview = q('[data-agentic-diff-dock] [data-agentic-diff-preview]');
    return rect(preview) && q('.agentic-diff-path', preview)?.innerText === args.path
      && q('.agentic-diff-line.added', preview)?.textContent === '+' + args.after
      && q('.agentic-diff-line.removed', preview)?.textContent === '-' + args.before;`, liveFile);
  const active = await c.evaluate('window.__agenticSmokeRender.snapshot()');
  assert(active.draft.workspaceId === workspace.workspaceId && active.draft.activeRunId === run.runId
    && active.workspace.runStatus === 'running' && active.workspace.centerView === 'conversation',
    'The changed file must be inspectable during the run in the project that received the event');
}

async function checkIncomingApproval(h, base, workspace, run) {
  const c = h.client;
  await seed(c, { ...base, activeRunId: run.runId, selectedRunId: run.runId, threadId: run.threadId,
    running: true, approvals: [], runs: [run, fixture.runs[1]] });
  await input(c, promptSelector, pendingDraft);
  await click(c, `#agenticTaskInbox [data-agentic-run-id="${fixture.runs[1].runId}"]`);
  await openAgenticCenterView(c, 'changes');
  const otherDraft = '이 대화에서 검토할 별도 변경';
  await input(c, promptSelector, otherDraft);
  assert(await read(c, `return !q('[data-agentic-show-approvals]') && !q('#agenticChangesPanel').hidden;`),
    'A running job without requests must not show an approval shortcut');
  const approval = await registerApproval(h, workspace, run);
  const ownerRow = `#agenticTaskInbox [data-agentic-run-id="${run.runId}"]`;
  await until(c, `return q(args.ownerRow)?.dataset.agenticHistoryStatus === 'waiting_approval';`, { ownerRow });
  const draft = await c.evaluate('window.__agenticSmokeRender.snapshot().draft');
  assert(draft.activeRunId === fixture.runs[1].runId && draft.selectedRunId === fixture.runs[1].runId && draft.text === otherDraft
    && await read(c, `return !q('#agenticChangesPanel').hidden && !q('[data-agentic-show-approvals]')
      && document.activeElement === q('#agenticTaskPrompt');`), 'A background approval interrupted the selected conversation or editor: ' + JSON.stringify(draft));
  await click(c, ownerRow);
  assert((await c.evaluate('window.__agenticSmokeRender.snapshot().draft.text')) === pendingDraft, 'Switching back must restore the approval owner’s draft');
  await click(c, '[data-agentic-show-approvals]');
  await until(c, `return q('[data-agentic-approval-id="' + args.id + '"]')?.contains(document.activeElement);`, { id: approval.row.id });
  return approval;
}

function waitForLayout(c, screen) {
  return until(c, `return innerWidth === args.width && innerHeight === args.height
    && q('[data-agentic-layout]')?.dataset.agenticLayout === args.mode;`, screen);
}

async function verifyLayout(c, screen, running = false) {
  await waitForLayout(c, screen);
  const m = await read(c, `const title = q('.agentic-run-title h2');
  const action = q('#startAgenticRunBtn');
  return {
    mode: q('[data-agentic-layout]')?.dataset.agenticLayout, width: innerWidth, height: innerHeight,
    pageWidth: document.documentElement.scrollWidth, pageHeight: document.documentElement.scrollHeight,
    history: rect(q('#agenticTaskInbox')), inspector: rect(q('#agenticWorkInspector')), dock: rect(q('[data-agentic-diff-dock]')),
    center: rect(q('.agentic-run-canvas')), stage: rect(q('.agentic-center-stage')), composer: rect(q('[data-agentic-composer]')),
    send: rect(action),
    action: action?.textContent.trim(),
    actionEnabled: Boolean(action && !action.disabled),
    title: rect(title), titleSize: Number.parseFloat(getComputedStyle(title).fontSize),
    runDate: Boolean(q('[data-agentic-run-header] time:not([data-agentic-elapsed])')),
    phaseCard: Boolean(q('[data-agentic-phase-card]')),
    reviewTabs: rect(q('.agentic-review-tabs')),
    reviewSummary: rect(q('[data-agentic-review-summary]')),
    project: q('.agentic-run-project')?.textContent.trim(),
    identity: q('.agentic-run-identity')?.innerText.trim(),
    historyActions: q('.agentic-task-inbox-head')?.textContent.trim()
  };`);
  const details = screen.name + ' ' + JSON.stringify(m);
  assert(m.mode === screen.mode && m.width === screen.width && m.height === screen.height, 'Incorrect responsive layout: ' + details);
  assert(m.pageWidth <= m.width + 1 && m.pageHeight <= m.height + 1 && m.stage && m.composer && m.send
    && m.composer.bottom <= m.height + 1 && m.send.right <= m.width + 1, 'Scrollable viewport or clipped composer: ' + details);
  assert(m.title && m.titleSize >= 14 && m.titleSize <= 17 && m.title.height <= 24 && !m.runDate,
    'Run title should fit in one compact line without dated metadata: ' + details);
  assert(!m.phaseCard && m.actionEnabled && m.action === (running ? '중지' : '실행'),
    'The composer must switch between Run and Stop, and the review must have no standalone progress card: ' + details);
  const composerGap = m.composer.top - m.stage.bottom;
  assert(composerGap >= -1 && composerGap <= 20,
    'The conversation must reach the composer with only its regular margin: ' + details);
  assert(m.project && m.identity.startsWith(m.project) && m.historyActions === '새 대화',
    'The project must lead the header and the history must offer a new conversation: ' + details);
  if (['desktop', 'wide', 'ultrawide'].includes(screen.mode)) {
    assert(m.history && m.inspector && m.history.right <= m.center.left + 1
      && m.center.right <= m.inspector.left + 1, 'History, conversation and inspector must be adjacent: ' + details);
    assert(Math.abs(m.history.width - Math.max(248, Math.min(m.width * .183, 302))) <= 1
      && Math.abs(m.inspector.width - Math.max(364, Math.min(m.width * .245, 480))) <= 1
      && m.reviewTabs && m.reviewTabs.top - m.inspector.top < 65
      && m.reviewSummary && m.reviewSummary.top >= m.reviewTabs.bottom,
    'The inspector must have a fixed tab row above the selected run summary: ' + details);
    assert(screen.diff === 'dock' ? m.dock && m.inspector.right <= m.dock.left + 1 : !m.dock, 'Unexpected diff column: ' + details);
  } else {
    assert(!m.history && !m.inspector && !m.dock, 'Collapsed panes cover the single conversation column: ' + details);
  }
}

async function verifyEditing(c) {
  const draft = '검색 정렬을 유지하고 키보드 이동을 확인해 주세요.';
  await input(c, promptSelector, draft);
  await read(c, `const editor = q('#agenticTaskPrompt');
    editor.setSelectionRange(3, 9, 'backward');
    editor.dispatchEvent(new Event('select', {bubbles:true}));
    window.__prototypeEditor = editor;
    window.__prototypeMessages = q('#agenticMessages'); return true;`);
  for (const screen of screens) {
    await viewport(c, screen.width, screen.height);
    await verifyLayout(c, screen);
    const editing = await read(c, `const p = q('#agenticTaskPrompt'); return {
      same: p === window.__prototypeEditor && q('#agenticMessages') === window.__prototypeMessages && document.activeElement === p,
      start: p.selectionStart, end: p.selectionEnd, direction: p.selectionDirection,
      value: p.value, draft: window.__agenticSmokeRender.snapshot().draft.text
    };`);
    assert(editing.same && editing.value === draft && editing.draft === draft && editing.start === 3 && editing.end === 9
      && editing.direction === 'backward', screen.name + ' interrupted editing: ' + JSON.stringify(editing));
  }
  await c.send('Input.imeSetComposition', { text: '검', selectionStart: 1, selectionEnd: 1 });
  await viewport(c, screens[0].width, screens[0].height);
  await until(c, 'return innerWidth === args.width && innerHeight === args.height;', screens[0]);
  assert(await read(c, `return window.__prototypeEditor === q('#agenticTaskPrompt') && q('#agenticTaskPrompt').dataset.composing === 'true';`),
    'Resizing during Korean IME composition replaced the editor or interrupted composition');
  await c.send('Input.insertText', { text: '검토' });
  await until(c, `return window.__agenticSmokeRender.snapshot().draft.text.includes('검토') && !q('#agenticTaskPrompt').dataset.composing;`);
  await waitForLayout(c, screens[0]);
}

function liveRun(id, status) {
  const response = '### 검색 결과의 정렬 기준을 보존했습니다\n\n결과를 다시 불러와도 선택한 항목으로 포커스를 되돌립니다. 방향키로 다음 결과를 선택하고 Enter로 열 수 있는지 회귀 검사로 확인하겠습니다.';
  return {
    runId: id, threadId: id + '-thread', prompt: fixture.runs[0].prompt, status,
    startedAt: new Date(Date.now() - 134000).toISOString(), liveOutput: response,
    agenticEvents: [
      { type: 'codex_thread', output: { engine: 'codex', threadId: id + '-thread' } },
      { type: 'todo_snapshot', output: { todos: stages } },
      { type: 'text_delta', step: 1, text: response },
      { type: 'tool_result', tool: 'terminal', output: { type: 'commandExecution', command: 'git diff --check',
        cwd: '.', exitCode: 0, status: 'completed', aggregatedOutput: '검사 통과' } }
    ]
  };
}

async function verifyLiveProgress(c, base) {
  const run = liveRun('prototype-live', 'running');
  await seed(c, { ...base, activeRunId: run.runId, selectedRunId: run.runId, threadId: run.threadId, running: true, runs: [run] });
  await click(c, '#agenticWorkInspector [data-agentic-review-tab="activity"]');
  const work = '#agenticWorkInspector [data-agentic-todo-inspector]';
  const progressState = `const work = q(args.work); if (!rect(work)) return null;
    return { count: q('[data-agentic-todo-summary]',work)?.innerText.replace(/\\s+/g, ''),
      statuses: all('[data-agentic-todo-status]',work).map(e => e.dataset.agenticTodoStatus),
      names: all('.agentic-todo-content',work).map(e => e.innerText), elapsed: q('[data-agentic-elapsed]')?.innerText };`;
  const before = await read(c, progressState, { work });
  const seconds = elapsed => /^\d+:\d\d(?::\d\d)?$/.test(elapsed)
    ? elapsed.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) : NaN;
  assert(before?.count?.match(/^0?2\/0?5완료$/) && before.statuses.join() === 'completed,completed,in_progress,pending,pending'
    && before.names.every((label, index) => label.includes(stages[index].content))
    && Math.abs(seconds(before.elapsed) - (Date.now() - Date.parse(run.startedAt)) / 1000) < 4, 'Five-step run progress: ' + JSON.stringify(before));
  await until(c, `const time = q('[data-agentic-elapsed]')?.innerText; return time && time !== args.before;`, { before: before.elapsed });
  assert(seconds((await read(c, progressState, { work })).elapsed) > seconds(before.elapsed), 'The live elapsed clock must advance');
  const next = stages.map((stage, i) => i === 2 ? { ...stage, status: 'completed' } : i === 3 ? { ...stage, status: 'in_progress' } : stage);
  const streamPlan = todos => c.evaluate(`window.__agenticSmokeRender.streamEvent(${JSON.stringify({ agentic: { type: 'todo_snapshot', output: { todos } } })}); true;`);
  await streamPlan(next);
  await until(c, `return q(args.work + ' [data-agentic-todo-summary]')?.textContent.includes('3/5');`, { work });
  const after = await read(c, progressState, { work });
  assert(after.count.match(/^0?3\/0?5완료$/) && after.statuses.join() === 'completed,completed,completed,in_progress,pending', 'Updated plan: ' + JSON.stringify(after));
  await streamPlan([]);
  await until(c, `const work = q(args.work); return rect(work) && !q('[data-agentic-todo-status]',work)
    && q('[data-agentic-todo-summary]',work)?.textContent.trim() === '계획 없음';`, { work });
  await click(c, '#agenticWorkInspector [data-agentic-review-tab="changes"]');
}

async function checkDrawer(c, trigger, panel, bottomSheet = false) {
  const stage = await read(c, `return rect(q('.agentic-center-stage'));`);
  await click(c, trigger);
  await until(c, `const drawer = q(args.panel); return rect(drawer) && drawer.contains(document.activeElement);`, { panel });
  assert(await read(c, `const bounds = rect(q('.agentic-center-stage'));
    return bounds.top === args.stage.top && bounds.bottom === args.stage.bottom && bounds.width === args.stage.width;`, { stage }),
  'An overlay must leave the conversation geometry intact: ' + panel);
  if (bottomSheet) {
    const r = await read(c, `return rect(q(args.panel));`, { panel });
    assert(r.width >= 365 && r.top > 0 && r.bottom >= 820 && r.bottom <= 845, 'Mobile review should open at the bottom of 390×844: ' + JSON.stringify(r));
  }
  await key(c, 'Tab', 8);
  assert(await read(c, `return q(args.panel).contains(document.activeElement);`, { panel }), 'Shift+Tab escaped the drawer: ' + panel);
  await key(c, 'Tab');
  assert(await read(c, `return q(args.panel).contains(document.activeElement);`, { panel }), 'Keyboard focus escaped the drawer: ' + panel);
  await key(c, 'Escape');
  await until(c, `return !rect(q(args.panel)) && document.activeElement === q(args.trigger);`, { panel, trigger });
}

async function captureScreen(h, screen) {
  const point = await read(h.client, `const r = rect(q('#agenticMessages'));
    return {x: r.left + r.width / 2, y: r.top + r.height / 2};`);
  await h.client.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY: -10000 });
  await until(h.client, `return q('#agenticMessages').scrollTop <= 1 && rect(q('#agenticMessages > .message.user'));`);
  const file = await h.capture(screen.name);
  const png = fs.readFileSync(file);
  assert(png.readUInt32BE(16) === screen.width && png.readUInt32BE(20) === screen.height, 'Incorrect screenshot dimensions: ' + file);
}

async function checkFile(c, screen, file) {
  const heading = await read(c, `return q(args.review + ' .agentic-review-git-head strong')?.innerText;`, { review });
  assert(/프로젝트 전체 Git 변경\s*3/.test(heading), screen.name + ' project-wide changed-file heading: ' + heading);
  await click(c, `${review} [data-agentic-review-file="${file.path}"]`);
  if (screen.diff === 'center') {
    await until(c, `return g('.diff-actions [title]')?.title === args.path &&
      g('.code-cell.add code')?.textContent === args.after &&
      g('.code-cell.del code')?.textContent === args.before;`, file);
    assert(await read(c, `const code = g('.code-scroll'); return rect(code)
      && code.tabIndex === 0 && code.getAttribute('aria-label') === '파일 변경 비교'
      && git.activeElement === code && q('#agenticCenterTab-changes').getAttribute('aria-selected') === 'true';`),
      screen.name + ' changed file must open and focus the comparison inside Agentic Changes');
    await click(c, '#agenticCenterTab-conversation');
    return;
  }
  const target = screen.diff === 'dock' ? dock : review;
  const pre = target + ' pre.agentic-git-diff';
  await until(c, `const code = q(args.pre); return code?.textContent.includes(args.after) && !code.closest('[hidden],[inert]');`,
    { pre, after: file.after });
  const diff = await read(c, `const root = q(args.target), code = q(args.pre); return {
    heading: q('.agentic-diff-path, .agentic-git-diff-head', root)?.innerText,
    added: q('.agentic-diff-line.added',code)?.textContent, removed: q('.agentic-diff-line.removed',code)?.textContent,
    tab: q('[role="tab"][aria-selected="true"]', q('[data-agentic-center-tabs]'))?.id,
    focusable: code.tabIndex >= 0 && Boolean(code.getAttribute('aria-label'))
  };`, { target, pre });
  assert(diff.heading?.includes(file.path) && diff.added === '+' + file.after && diff.removed === '-' + file.before
    && diff.focusable && diff.tab === 'agenticCenterTab-conversation',
    screen.name + ' file-scoped real diff: ' + JSON.stringify(diff));
  await click(c, pre);
  assert(await read(c, `return q(args.pre) === document.activeElement;`, { pre }), screen.name + ' code cannot receive keyboard focus');
  if (screen.diff === 'inspector') {
    await click(c, target + ' [data-agentic-diff-preview] [data-agentic-git-details]');
    await until(c, `return g('.diff-actions [title]')?.title === args.path && g('.code-cell.add code')?.textContent === args.after;`, file);
    assert(await read(c, `return git.activeElement === g('.code-scroll');`), 'Expanded preview should focus the full comparison');
    await click(c, '#agenticCenterTab-conversation');
  }
}

async function checkGitKeyboard(c) {
  await openAgenticCenterView(c, 'changes');
  await until(c, `return Boolean(g('.change-file .file-main'));`);
  const fileControl = path => '[aria-label="' + path + ' 변경 비교"]';
  const first = fileControl(files[0].path), second = fileControl(files[1].path);
  const hasPatch = `return g('.code-cell.add code')?.textContent === args.after;`;
  await read(c, `g(args.first).focus(); g(args.first).click(); return true;`, { first });
  await until(c, hasPatch, { after: files[0].after });
  assert(await read(c, `return git.activeElement === g(args.first);`, { first }), 'The selected central file must retain keyboard focus');
  const nextStop = '[aria-label="' + files[1].path + ' 스테이징"]';
  await read(c, `g(args.second).focus(); g(args.second).click(); g(args.nextStop).focus(); return true;`, { second, nextStop });
  await until(c, hasPatch, { after: files[1].after });
  assert(await read(c, `return git.activeElement === g(args.nextStop);`, { nextStop }), 'A pending diff must retain the newly focused Tab stop');
  await click(c, '#agenticCenterTab-conversation');
}

async function checkScreen(h, screen, index) {
  const c = h.client;
  await viewport(c, screen.width, screen.height);
  await verifyLayout(c, screen, true);
  if (screen.diff === 'center') await captureScreen(h, screen);
  if (screen.mode === 'compact') {
    await checkDrawer(c, '#agenticTaskInboxToggle', history);
  }
  if (screen.mode.startsWith('portrait') || screen.mode === 'compact') {
    await checkDrawer(c, '#agenticInspectorToggle', review, screen.mode === 'compact');
    await click(c, '#agenticInspectorToggle');
  }
  await checkFile(c, screen, files[(index + 1) % files.length]);
  if (screen.diff !== 'center') await captureScreen(h, screen);
  if (screen.mode === 'wide') await checkGitKeyboard(c);
}

async function checkApproval(h, run, approval) {
  const c = h.client;
  await click(c, '#agenticTaskInboxToggle');
  await click(c, `#agenticTaskInbox [data-agentic-run-id="${fixture.runs[1].runId}"]`);
  await openAgenticCenterView(c, 'changes');
  assert(await read(c, `const draft = window.__agenticSmokeRender.snapshot().draft;
    return draft.selectedRunId === args.historyId && draft.activeRunId === args.historyId && !q('[data-agentic-show-approvals]');`,
  { historyId: fixture.runs[1].runId }), 'The selected conversation exposed an approval belonging to a background run');
  await click(c, '#agenticTaskInboxToggle');
  await click(c, `#agenticTaskInbox [data-agentic-run-id="${run.runId}"]`);
  await click(c, '[data-agentic-show-approvals]');
  const card = `#agenticMessages [data-agentic-approval-id="${approval.row.id}"]`;
  await until(c, `return q(args.card)?.contains(document.activeElement) && rect(q(args.card))
    && !q('#agenticConversationPanel').hidden && window.__agenticSmokeRender.snapshot().draft.selectedRunId === args.runId;`, { card, runId: run.runId });
  const decisions = await read(c, `return all('[data-agentic-decision]').filter(e => !e.closest('[hidden],[inert]'))
    .map(e => ({ action: e.dataset.agenticDecision, run: e.dataset.agenticApprovalRunId, card: q(args.card).contains(e), enabled: !e.disabled }));`, { card });
  assert(decisions.length === 2 && decisions.map(d => d.action).sort().join() === 'approve,reject'
    && decisions.every(d => d.run === run.runId && d.card && d.enabled) && await approval.status() === 'pending',
    'Opening the request must reveal the two existing transcript decisions and keep it pending: ' + JSON.stringify(decisions));
  await click(c, card + ' [data-agentic-decision="reject"]');
  await until(c, `return !q(args.card) && !q('[data-agentic-show-approvals]');`, { card });
  assert(await approval.status() === 'rejected', 'The in-transcript Reject did not reach the Electron main process');
  await until(c, `const run = window.__agenticSmokeRender.snapshot();
    return run.eventTypes.includes('approval_resolved') && run.draft.selectedRunId === args.id && run.draft.text === args.draft;`,
  { id: run.runId, draft: pendingDraft });
}

async function main() {
  process.env.CHAT_USABILITY_QA_DIR ||= path.resolve(__dirname, '../../output/agentic-prototype-release');
  const h = await createHarness('agentic-prototype-release', { inspectMain: true });
  const c = h.client;
  try {
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('private-archive:agentic-smoke-render-hook','1');" });
    await c.send('Page.reload');
    await waitFor(c, 'window.__agenticSmokeRender && window.ChatMarkdownViewer');
    await click(c, '[data-view="agentic"]');
    await viewport(c, screens[0].width, screens[0].height);
    await waitForLayout(c, screens[0]);
    assert(await read(c, `return all('[data-agentic-workspace-picker]').filter(rect).length === 1
      && !rect(q('[data-agentic-composer]')) && rect(q('#agenticCenterTab-changes')) && !q('#agenticCenterTab-verification') && !rect(q('[data-agentic-phase-card]'));`),
    'A clean profile must offer one workspace picker without run progress or editing controls');
    await click(c, '[data-theme-choice="light"]');
    const workspace = await createWorkspace(h);
    await seed(c, { ...workspace, runs: [] });
    assert(await read(c, `return rect(q('[data-agentic-ready-state]')) && rect(q('[data-agentic-composer]'))
      && !rect(q('[data-agentic-phase-card]')) && rect(q('#agenticCenterTab-changes')) && !q('#agenticCenterTab-verification');`), 'The empty selected workspace must be ready for a first instruction');
    const base = { ...fixture, ...workspace, gitDiff: null };
    await seed(c, base);
    assert(await read(c, `return rect(q('#agenticWorkInspector')) && rect(q('[data-agentic-diff-dock]'));`), 'A selected run should show review and the ultrawide diff dock');
    await click(c, '#agenticInspectorToggle');
    assert(await read(c, `return !rect(q('#agenticWorkInspector')) && !rect(q('[data-agentic-diff-dock]'));`), 'Collapsing review should hide both panes');
    await click(c, '#agenticInspectorToggle');
    await verifyEditing(c);
    await verifyLiveProgress(c, base);
    await checkLiveGit(h);

    const run = liveRun('prototype-approval', 'running');
    const approval = await checkIncomingApproval(h, base, workspace, run);
    const header = await read(c, `return {
      text: q('[data-agentic-run-header]').innerText, project: q('#agenticProjectMenu').textContent, changes: q('#agenticCenterTab-changes').innerText,
      response: q('#agenticMessages').innerText
    };`);
    assert(header.text.includes(workspace.workspaceDisplayName) && header.project.includes('search-review') && !header.text.includes(run.runId)
      && /변경\s*3\b/.test(header.changes) && header.response.includes('검색 결과의 정렬 기준을 보존했습니다'),
      'Run header, unique changed file count and streamed answer must use the selected workspace/run: ' + JSON.stringify(header));
    await click(c, review + ' [data-agentic-center-view="verification"]');
    assert(await read(c, `return q('#agenticCenterTab-verification').getAttribute('aria-selected') === 'true'
      && q('#agenticVerificationPanel [data-agentic-verification-status="passed"]')?.innerText.includes('git diff --check');`),
    'The verification summary should open the recorded run command');
    await click(c, '#agenticCenterTab-conversation');
    for (const [index, screen] of screens.entries()) await checkScreen(h, screen, index);
    await checkApproval(h, run, approval);
    const errors = await c.evaluate('window.__usabilityErrors');
    assert(!errors.length, 'Renderer errors: ' + JSON.stringify(errors));
    console.log(JSON.stringify({ ok: true, screens: screens.map(s => s.name), screenshots: h.outputDir,
      checks: ['empty workspace', 'responsive geometry', 'draft, selection and IME', 'live plan and clock', 'real Git IPC and keyboard-accessible diff', 'verification', 'mobile drawers', 'scoped approval decision'] }));
  } finally { await h.close(); }
}

main().catch(error => { console.error('SMOKE FAIL: ' + (error.stack || error)); process.exitCode = 1; });
