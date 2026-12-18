import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { chromium, type Page } from 'playwright';

const { installElectronMock, registerLocalAgenticIpc, waitFor } = require('./smoke-agentic-ipc-local');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { startCodexResponseServer, replyCodexText, replyCodexCall } = require('./fixtures/codex-responses');
const modelA = 'gpt-4o-mini';
const modelB = 'gpt-4.1-mini';

// A sends real SSE bytes and stays connected until the user stops its run.
function streamPartialAnswer(request, text) {
  const item = { id: 'partial-a', type: 'message', role: 'assistant', phase: 'final_answer', status: 'in_progress', content: [] };
  const response = { id: 'response-a', object: 'response', created_at: Math.floor(Date.now() / 1000),
    model: request.body.model, status: 'in_progress', output: [] };
  request.res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const event of [
    { type: 'response.created', response },
    { type: 'response.output_item.added', output_index: 0, item },
    { type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: text }
  ]) request.res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

async function loadRenderer(page: Page, electronMock, baseUrl) {
  const renderer = path.resolve(__dirname, '../renderer');
  const { assets } = JSON.parse(await fs.readFile(path.join(renderer, 'renderer.payload'), 'utf8'));
  const unpack = key => gunzipSync(Buffer.from(assets[key].data, 'base64')).toString('utf8');
  // Give CSS masks and avatar images the same origin as the renderer document.
  const rendererUrl = new URL('/renderer/', baseUrl).href;
  await page.route(rendererUrl + '**', async route => {
    const pathname = decodeURIComponent(new URL(route.request().url()).pathname.slice('/renderer/'.length));
    const asset = path.resolve(renderer, pathname);
    if (!asset.startsWith(renderer + path.sep)) return await route.abort();
    await route.fulfill({ path: asset });
  });
  await page.goto(rendererUrl + 'index.html');
  await page.exposeFunction('desktopInvoke', (channel, payload) => electronMock.handlers.get(channel)({}, payload));
  await page.evaluate(({ baseUrl, model }) => {
    const host = window as any;
    const config = { upstream: { baseUrl, model } };
    const channels = {
      listProviderModels: 'provider:list-models', listAgenticWorkspaces: 'agentic:list-workspaces',
      listAgenticRuns: 'agentic:list-runs', getAgenticRun: 'agentic:get-run', startAgenticRun: 'agentic:start-run',
      cancelAgenticRun: 'agentic:cancel-run', updateAgenticFollowUps: 'agentic:follow-ups',
      listAgenticApprovals: 'agentic:list-approvals', getAgenticGitStatus: 'agentic:git-status',
      getAgenticGitDiff: 'agentic:git-diff', answerAgenticUserInput: 'agentic:answer-user-input',
      readAgenticDrafts: 'agentic:read-drafts', saveAgenticDraft: 'agentic:save-draft'
    };
    const subscribe = (channel, callback) => window.addEventListener(channel, (e: CustomEvent) => callback(e.detail));
    host.appApi = {
      ...Object.fromEntries(Object.entries(channels).map(([key, channel]) => [key, payload => host.desktopInvoke(channel, payload)])),
      getRuntimeConfig: async () => ({ saved: config, applied: config }),
      onAgenticRunEvent: callback => subscribe('agentic:run-event', callback),
      onAgenticDraftAccepted: callback => subscribe('agentic:draft-accepted', callback),
      onAgenticFollowUpState: callback => subscribe('agentic:follow-up-state', callback)
    };
  }, { baseUrl, model: modelA });
  await page.addStyleTag({ content: unpack('styles') });
  await page.addScriptTag({ content: unpack('chatMarkdownViewer') });
  await page.addScriptTag({ content: unpack('app') });
  await page.locator('[data-view="agentic"]').click();
  await page.locator(`#agenticModelSelect:enabled option[value="${modelB}"]`).waitFor({ state: 'attached' });
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-multi-conversation-'));
  const models = [{ id: modelA }, { id: modelB, meta: { n_ctx: 256000 } }];
  const upstream = await startCodexResponseServer(() => {}, models);
  const electronMock = installElectronMock();
  let browser, lifecycle;
  try {
    const project = path.join(root, 'project');
    await fs.mkdir(project);
    const changedFile = 'shared-project-change.txt';
    await fs.writeFile(path.join(project, changedFile), 'original\n');
    const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { windowsHide: true, stdio: 'pipe' });
    git('init', '--quiet');
    await fs.appendFile(path.join(project, '.git', 'info', 'exclude'), '\n/.agentic/\n');
    git('add', '--', changedFile);
    git('-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Fixture');
    ensureAgenticWorkspace(root, project);
    lifecycle = registerLocalAgenticIpc(root, upstream.baseUrl, { model: modelA });
    browser = await chromium.launch({ channel: 'chrome' });
    const page: Page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await loadRenderer(page, electronMock, upstream.baseUrl);
    let delivery = Promise.resolve();
    const record = electronMock.webContents.send.bind(electronMock.webContents);
    electronMock.webContents.send = (channel, payload) => {
      record(channel, payload);
      if (!['agentic:run-event', 'agentic:draft-accepted', 'agentic:follow-up-state'].includes(channel)) return;
      delivery = delivery.then(() => page.evaluate(({ channel, payload }) => {
        window.dispatchEvent(new CustomEvent(channel, { detail: payload }));
      }, { channel, payload })).catch(err => { errors.push(err.message); });
    };

    const prompt = page.locator('#agenticTaskPrompt');
    const readDraft = () => prompt.evaluate((el: any) => el.value);
    async function typeDraft(text: string) {
      await prompt.click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.insertText(text);
      assert.equal(await readDraft(), text);
    }
    const model = page.locator('#agenticModelSelect');
    const action = page.locator('#startAgenticRunBtn');
    const transcript = page.locator('#agenticMessages');
    const contextStatus = page.locator('[data-agentic-context-window]');
    const inputTime = transcript.locator('.message.user .message-meta [data-agentic-input-time]');
    const lastAnswer = transcript.locator('.message-footer [data-agentic-response-time]');
    const elapsed = transcript.locator('.message-footer [data-agentic-response-elapsed]');
    const reviewStatus = page.locator('[data-agentic-review-status]');
    const newChat = page.locator('#newAgenticConversationBtn');
    const history = page.locator('#agenticTaskInbox');
    async function openHistory() {
      if (await history.getAttribute('inert') !== null) await page.locator('#agenticTaskInboxToggle').click();
    }
    const rowFor = text => history.locator('[data-agentic-run-id]').filter({ hasText: text });
    const selectedRun = id => history.locator(`[data-agentic-run-id="${id}"][aria-current="true"]`);
    const waitForStatus = (id, status) => history.locator(`[data-agentic-run-id="${id}"][data-agentic-history-status="${status}"]`)
      .waitFor({ state: 'attached' });
    const partial = 'A 대화에서만 보이는 중간 응답';
    const result = 'B 대화의 독립적인 최종 응답';
    const firstPrompt = '첫 번째 모델로 프로젝트를 검토해 주세요';
    const secondPrompt = '두 번째 모델로 계획을 정리해 주세요';
    const draftA = 'A에 남겨 둔 다음 질문';
    const draftB = 'B에 남겨 둔 다음 질문';
    const waitForRequest = text => waitFor(() => upstream.requests.find(row => JSON.stringify(row.body.input).includes(text)), 20000);

    await model.selectOption(modelA);
    await typeDraft(firstPrompt);
    await action.click();
    const requestA = await waitForRequest(firstPrompt);
    assert.equal(requestA.body.model, modelA);
    await typeDraft(draftA);

    const addedModel = 'gpt-4.1';
    models.splice(0, 1, { id: addedModel });
    await page.locator('[data-view="workspace"]').click();
    await page.locator('[data-view="agentic"]').click();
    await model.locator(`option[value="${addedModel}"]`).waitFor({ state: 'attached', timeout: 5000 });
    assert.equal(await model.inputValue(), modelA, 'refresh must keep the model of the running conversation');
    assert(await model.isEnabled());
    await model.selectOption(addedModel);
    await page.locator('[data-agentic-current-model]').filter({ hasText: modelA }).waitFor({ timeout: 3000 });
    assert.equal(await readDraft(), draftA);

    await openHistory();
    const runA = await rowFor(firstPrompt).getAttribute('data-agentic-run-id');
    await waitForStatus(runA, 'running');
    assert(await newChat.isEnabled(), '새 대화 must open while conversation A is running');
    await newChat.click();

    const selectedDraft = history.locator('[data-agentic-draft-thread-id][aria-current="true"]');
    await selectedDraft.waitFor({ state: 'attached' });
    const draftThread = await selectedDraft.getAttribute('data-agentic-draft-thread-id');
    assert.equal(await readDraft(), '');
    assert.equal(await action.getAttribute('data-agentic-run-action'), 'start');
    assert(await model.isEnabled(), 'the new conversation needs its own editable model');
    assert.equal(await model.locator(`option[value="${modelA}"]`).count(), 0, 'new conversations must exclude models removed from the server');
    await model.selectOption(addedModel);
    assert.equal(await model.inputValue(), addedModel);
    assert.equal(await page.locator('[data-agentic-review-summary]').count(), 0);
    await openHistory();
    await newChat.click();
    assert.equal(await selectedDraft.getAttribute('data-agentic-draft-thread-id'), draftThread, 'repeated 새 대화 must reuse the empty conversation');
    assert.equal(await history.locator('[data-agentic-draft-thread-id]').count(), 1);

    await model.selectOption(modelB);
    await typeDraft(secondPrompt);
    await openHistory();
    await rowFor(firstPrompt).click();
    assert.equal(await readDraft(), draftA);
    assert.equal(await model.inputValue(), addedModel);
    await openHistory();
    await history.locator(`[data-agentic-draft-thread-id="${draftThread}"]`).click();
    assert.equal(await model.inputValue(), modelB, 'switching away before the first send must keep the chosen model');
    assert.equal(await readDraft(), secondPrompt);
    await action.click();
    const firstRequestB = await waitForRequest(secondPrompt);
    assert.equal(firstRequestB.body.model, modelB);
    assert.equal(firstRequestB.url, requestA.url);
    assert.equal(requestA.closed, false);
    await typeDraft(draftB);
    await model.selectOption(addedModel);
    await openHistory();
    const runB = await rowFor(secondPrompt).getAttribute('data-agentic-run-id');
    assert.notEqual(runA, runB);
    await waitForStatus(runA, 'running');
    await waitForStatus(runB, 'running');
    assert((await rowFor(firstPrompt).getAttribute('title')).includes(modelA));
    assert((await rowFor(secondPrompt).getAttribute('title')).includes(modelB));
    assert.equal(await page.locator('#agenticInspectorToggle').getAttribute('aria-expanded'), 'true');
    assert.equal(await reviewStatus.innerText(), '진행 중');
    const planCallId = 'context-window-plan';
    replyCodexCall(firstRequestB.res, 'update_plan', { plan: [{ step: 'Check active context', status: 'in_progress' }] }, planCallId);
    const requestB = await waitFor(() => upstream.requests.find(row => row.body.input.some(item =>
      item.type === 'function_call_output' && item.call_id === planCallId)), 20000);
    await contextStatus.filter({ hasText: '컨텍스트 25/243.2k' }).waitFor({ timeout: 5000 });
    await inputTime.waitFor({ timeout: 5000 });
    const startedAtB = await inputTime.getAttribute('datetime');
    assert(Number.isFinite(Date.parse(startedAtB)));
    assert.equal(await lastAnswer.count(), 0, 'a running task must not have a completion time');
    streamPartialAnswer(requestA, partial);
    await waitFor(() => electronMock.sentRunEvents.some(({ payload }) =>
      payload.runId === runA && (payload.event?.text || payload.event?.delta || '').includes(partial)), 15000);
    await delivery;
    assert.equal(await selectedRun(runB).count(), 1);
    assert.equal(await readDraft(), draftB);
    assert.equal(await action.getAttribute('data-agentic-run-action'), 'cancel');
    assert(!(await transcript.innerText()).includes(partial), 'background tokens must stay out of B');

    const outputDir = path.resolve(__dirname, '../../output/agentic-multi-conversation');
    await fs.mkdir(outputDir, { recursive: true });
    await page.screenshot({ path: path.join(outputDir, 'parallel-chrome.png') });
    await rowFor(firstPrompt).click();
    await selectedRun(runA).waitFor({ state: 'attached' });
    await transcript.getByText(partial, { exact: false }).first().waitFor();
    assert.equal(await readDraft(), draftA);
    assert.equal(await model.inputValue(), addedModel);
    assert(await model.isEnabled());
    await action.click();
    await waitForStatus(runA, 'cancelled');
    await waitForStatus(runB, 'running');
    assert.equal(requestB.closed, false);
    const projectChanges = page.locator('#agenticWorkInspector [data-agentic-review-file="' + changedFile + '"]');
    assert.equal(await projectChanges.count(), 0);
    await prompt.focus();
    const foreground = await page.evaluateHandle(() => {
      const editor = document.querySelector<HTMLTextAreaElement>('#agenticTaskPrompt');
      editor.setSelectionRange(1, 3);
      return { editor, messages: document.querySelector('#agenticMessages'), review: document.querySelector('[data-agentic-review-summary]') };
    });
    await fs.appendFile(path.join(project, changedFile), 'background workspace edit\n');
    replyCodexText(requestB.res, result, '', 12000);
    await waitForStatus(runB, 'completed');
    assert.equal(await selectedRun(runA).count(), 1, 'a background finish must leave A selected');
    assert.equal(await contextStatus.isVisible(), false, 'B context usage must stay out of A');
    assert.equal(await lastAnswer.count(), 0, 'B answer timing must stay out of A');
    assert.equal(await action.getAttribute('data-agentic-run-action'), 'start');
    assert.equal(await readDraft(), draftA);
    assert(!(await transcript.innerText()).includes(result));
    assert.equal(await reviewStatus.innerText(), '중지됨');
    assert.equal(await rowFor(firstPrompt).locator('[data-agentic-history-label]').innerText(), '중지됨');
    assert.equal(await rowFor(secondPrompt).locator('[data-agentic-history-label]').innerText(), '완료');
    await projectChanges.waitFor({ timeout: 7000 });
    assert(await page.evaluate(saved => document.activeElement === saved.editor && saved.editor.selectionStart === 1 && saved.editor.selectionEnd === 3
      && saved.messages === document.querySelector('#agenticMessages') && saved.review === document.querySelector('[data-agentic-review-summary]'), foreground),
    'a background Git refresh must preserve the selected run, editor selection and mounted transcript');
    await foreground.dispose();

    await openHistory();
    await rowFor(secondPrompt).click();
    await transcript.getByText(result, { exact: false }).first().waitFor();
    assert.equal(await readDraft(), draftB);
    assert.equal(await model.inputValue(), addedModel);
    assert(await model.isEnabled());
    assert.equal(await reviewStatus.innerText(), '완료');
    await contextStatus.filter({ hasText: '컨텍스트 12k/243.2k' }).waitFor({ timeout: 5000 });
    await lastAnswer.waitFor({ timeout: 5000 });
    const runEventsB = electronMock.sentRunEvents.filter(({ payload }) => payload.runId === runB).map(({ payload }) => payload.event);
    assert.equal(await lastAnswer.getAttribute('datetime'), runEventsB.find(event => event.type === 'final_text').at);
    const completedAtB = runEventsB.find(event => event.type === 'run_terminal').output.completedAt;
    const elapsedSeconds = (await elapsed.innerText()).split(':').reduce((total, value) => total * 60 + Number(value), 0);
    assert.equal(elapsedSeconds, Math.floor((Date.parse(completedAtB) - Date.parse(startedAtB)) / 1000));
    assert(await lastAnswer.evaluate(time => {
      const footer = time.closest('.message-footer');
      const copy = footer?.querySelector('.message-copy-footer');
      const duration = footer?.querySelector('[data-agentic-response-elapsed]');
      return copy && duration && time.getBoundingClientRect().right <= copy.getBoundingClientRect().left
        && duration.getBoundingClientRect().right <= copy.getBoundingClientRect().left;
    }), 'response completion time and duration must be to the left of its copy button');
    assert.equal(await page.locator('[data-agentic-composer] [data-agentic-run-timing]').count(), 0);
    await page.screenshot({ path: path.join(outputDir, 'completed-chrome.png') });

    const followUp = '전환한 모델에서 앞선 결과를 확인하세요';
    await typeDraft(followUp);
    await action.click();
    const switched = await waitForRequest(followUp);
    assert.equal(switched.body.model, addedModel);
    assert(JSON.stringify(switched.body.input).includes(result), 'switching models must retain the previous answer');
    replyCodexText(switched.res, '앞선 결과를 확인했습니다.');
    await transcript.getByText('앞선 결과를 확인했습니다.', { exact: false }).first().waitFor({ timeout: 10000 });
    assert.deepEqual(await transcript.locator('[data-agentic-response-model]').allTextContents(), [modelB, addedModel]);

    await newChat.click();
    assert.equal(await contextStatus.isVisible(), false, 'a new conversation must not reuse completed context usage');
    const review = '검토할 변경 범위를 선택해 주세요';
    await typeDraft('/plan ' + review);
    await action.click();
    const questionRequest = await waitForRequest(review);
    await typeDraft(draftA);
    replyCodexCall(questionRequest.res, 'request_user_input', { questions: [
      { id: 'scope', header: '검토 범위', isOther: true, isSecret: false,
        question: '변경 파일과 테스트 결과를 확인합니다. '.repeat(140) + '\n\n**검토 대상**\n\n- `main` 브랜치\n- 작업 파일\n\n어느 범위의 변경 사항을 검토할까요?',
        options: [{ label: '작업 중인 변경', description: '아직 커밋하지 않은 파일을 검토합니다.' },
          { label: '브랜치 전체', description: 'main에서 분기한 이후의 커밋을 검토합니다.' }] }
    ] }, 'review-scope');
    const card = page.locator('[data-agentic-user-input]');
    await card.waitFor();
    assert(await prompt.evaluate(el => document.activeElement === el), 'a new question must preserve editor focus');
    const questionText = card.locator('#agenticQuestionText');
    await questionText.locator('strong').waitFor();
    assert.equal(await questionText.locator('li code').innerText(), 'main');
    const start = await questionText.boundingBox();
    await page.mouse.move(start.x + 20, start.y + 10);
    await page.mouse.wheel(0, 3000);
    await page.waitForFunction(top => document.querySelector('#agenticQuestionText').getBoundingClientRect().top < top - 100,
      start.y, { timeout: 3000 });
    await card.getByRole('radio', { name: /브랜치 전체/ }).check();
    await page.screenshot({ path: path.join(outputDir, 'question-card-chrome.png') });
    await page.evaluate(() => {
      const api = (window as any).appApi;
      const answer = api.answerAgenticUserInput;
      api.answerAgenticUserInput = async () => {
        api.answerAgenticUserInput = answer;
        throw new Error('smoke_transport_unavailable');
      };
    });
    await card.getByRole('button', { name: '답변 보내기' }).click();
    await card.getByRole('button', { name: '다시 보내기' }).click();
    const resumed = await waitForRequest('브랜치 전체');
    assert(resumed !== questionRequest);
    replyCodexText(resumed.res, '선택한 범위로 검토했습니다.');
    await transcript.getByText('검토 범위 · 브랜치 전체', { exact: true }).waitFor();
    await transcript.getByText('선택한 범위로 검토했습니다.', { exact: true }).first().waitFor();
    assert.equal(await readDraft(), draftA);

    await newChat.click();
    const notesPrompt = '검토 시 참고할 조건을 물어보세요';
    await typeDraft(notesPrompt);
    await action.click();
    const notesRequest = await waitForRequest(notesPrompt);
    replyCodexCall(notesRequest.res, 'request_user_input', { questions: [
      { id: 'notes', header: '조건', question: '어떤 조건을 참고할까요?', options: [{ label: '직접 입력', description: '검토 조건을 작성합니다.' }] }
    ] }, 'review-notes');
    const notes = card.getByRole('textbox');
    await notes.fill('아직 제출하지 않은 답변');
    await action.click();
    await card.waitFor({ state: 'detached' });
    await transcript.getByText('답변 요청이 종료되었습니다.', { exact: true }).waitFor();
    assert(!(await transcript.innerText()).includes('아직 제출하지 않은 답변'));
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, browser: 'Chrome', models: [modelA, modelB, addedModel], outputDir }));
  } finally {
    // Stop publishing into Chrome before shutdown flushes unfinished fixture runs.
    electronMock.webContents.destroyed = true;
    await lifecycle?.beginShutdown('smoke_complete');
    await browser?.close();
    await upstream.close();
    electronMock.restore();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

void main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
