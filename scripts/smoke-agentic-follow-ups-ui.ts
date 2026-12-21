import fs from 'node:fs';
import path from 'node:path';

const { createHarness, waitFor, input, key, click, viewport, assert } = require('./chat-usability-smoke-utils');
const { waitForEvaluation } = require('./cdp-smoke-utils');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { replyCodexCall } = require('./fixtures/codex-responses');

async function main() {
  const harness = await createHarness('agentic-follow-ups');
  const client = harness.client;
  const prompt = '#agenticTaskPrompt';
  const queue = '[data-agentic-follow-up-queue]';
  const agenticTab = '[data-view="agentic"]';
  const queueSize = count => `document.querySelectorAll('${queue} li').length === ${count}`;
  async function reloadAgentic() {
    const before = await client.evaluate('performance.timeOrigin');
    await client.send('Page.reload');
    await waitForEvaluation(client, `performance.timeOrigin !== ${before} && Boolean(window.appApi && document.querySelector('${agenticTab}'))`);
    await click(client, agenticTab);
  }
  try {
    const root = path.join(harness.isolated.portableDir, 'agentic-workspace');
    fs.mkdirSync(root);
    const workspace = ensureAgenticWorkspace(harness.isolated.dataRoot, root);
    await client.evaluate(`localStorage.setItem('private-archive:last-agentic-workspace-id', ${JSON.stringify(workspace.id)})`);
    await reloadAgentic();
    await waitFor(client, `document.querySelector('${prompt}')?.disabled === false`);

    await input(client, prompt, '첫 작업을 시작해 주세요');
    await key(client, 'Enter');
    await waitFor(client, 'document.querySelector("#startAgenticRunBtn")?.dataset.agenticRunAction === "cancel"');
    assert(await client.evaluate('Boolean(document.querySelector(\'[data-agentic-follow-up-submit="queue"]\'))'), 'the running composer needs a queue action');
    const deadline = Date.now() + 20000;
    while (!harness.requests.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 30));
    assert(harness.requests.length === 1, 'the first run must reach the provider');

    await input(client, prompt, '첫 번째 대기 지시');
    await key(client, 'Enter');
    await waitFor(client, queueSize(1));
    await input(client, prompt, '이번 턴에 반영할 지시');
    await key(client, 'Enter', 10);
    await waitFor(client, `document.querySelector('[data-agentic-segment-kind="user_steer"]')?.textContent.includes('이번 턴에 반영할 지시')`);
    await waitFor(client, `document.querySelector('${prompt}').value === ''`);
    assert(await client.evaluate(queueSize(1)), 'steering must leave queued instructions in place');

    await input(client, prompt, '대기열에서 지울 지시');
    await click(client, '[data-agentic-follow-up-submit="queue"]');
    await waitFor(client, queueSize(2));
    await viewport(client, 850, 720);
    const controlsFit = `(() => {
      const right = selector => document.querySelector(selector).getBoundingClientRect().right;
      const left = selector => document.querySelector(selector).getBoundingClientRect().left;
      const approval = document.createRange();
      approval.selectNodeContents(document.querySelector('[data-execution-approval]'));
      return right('.agentic-model-control select') <= left('.agentic-composer-permission') + 1
        && approval.getBoundingClientRect().right <= right('.agentic-composer-permission') + 1
        && right('.agentic-follow-up-actions') <= left('#startAgenticRunBtn') + 1;
    })()`;
    const narrow = await harness.capture('agentic-follow-ups-narrow');
    assert(await client.evaluate(controlsFit), 'narrow mode must keep the model, permission and run actions separate');
    await click(client, `${queue} li:last-child [data-agentic-follow-up-action="remove"]`);
    await waitFor(client, queueSize(1));
    assert(harness.requests.length === 1, 'the queue must not start another provider request yet');
    await viewport(client, 1440, 900);

    await reloadAgentic();
    await waitFor(client, queueSize(1));
    await input(client, prompt, '다음에 보낼 초안');
    const desktop = await harness.capture('agentic-follow-ups-desktop');

    harness.responseMode('answer');
    harness.release();
    await waitFor(client, queueSize(0));
    await waitFor(client, `Array.from(document.querySelectorAll('#agenticMessages [data-agentic-run-message-role="user"]')).some(node=>node.textContent.includes('첫 번째 대기 지시'))`);
    await waitFor(client, 'document.querySelector("#startAgenticRunBtn")?.dataset.agenticRunAction === "start"');
    assert(await client.evaluate(`document.querySelector('${prompt}').value === '다음에 보낼 초안'`), 'launching a queued command must retain the current draft');

    harness.responseMode('hold');
    const planStart = harness.requests.length;
    await input(client, prompt, '/plan 실행 계획을 작성해 주세요');
    await key(client, 'Enter');
    const planDeadline = Date.now() + 20000;
    while (harness.requests.length === planStart && Date.now() < planDeadline) await new Promise(resolve => setTimeout(resolve, 30));
    assert(harness.requests.length === planStart + 1, 'the native Plan run must reach the provider');
    harness.release(res => replyCodexCall(res, 'request_user_input', { questions: [
      { id: 'path', header: '경로', question: '어떤 경로를 사용할까요?', isOther: false, isSecret: false,
        options: [{ label: 'A', description: '첫 번째 경로' }, { label: 'B', description: '두 번째 경로' },
          { label: 'C', description: '세 번째 경로' }] },
      { id: 'detail', header: '조건', question: '추가 조건을 입력해 주세요.', isOther: true, isSecret: false,
        options: [{ label: '확인', description: '안전 확인' }, { label: '기록', description: '결과 기록' }] }
    ] }, 'ui-plan-question'));
    const question = '[data-agentic-user-input]';
    const pathOption = `${question} input[type="radio"][value="B"]`;
    const detailField = `${question} textarea`;
    const submit = `${question} button[type="submit"]`;
    try {
      await waitFor(client, `Boolean(document.querySelector('${pathOption}'))`);
    } catch (error) {
      const details = await client.evaluate(`window.appApi.listAgenticRuns({ workspaceId: ${JSON.stringify(workspace.id)} }).then(result => ({
        runs: result.runs.slice(0, 2).map(run => ({ status: run.status, error: run.error, events: run.events?.map(event => event.type) })),
        rendererErrors: window.__usabilityErrors, form: document.querySelector('${question}')?.outerHTML
      }))`);
      throw new Error('The question form did not render: ' + JSON.stringify(details), { cause: error });
    }
    await reloadAgentic();
    await waitFor(client, `Boolean(document.querySelector('${question}'))`);
    await waitFor(client, `document.querySelector('[data-agentic-current-activity]')?.textContent.includes('답변 대기 중')`);
    await input(client, prompt, '질문과 별개로 남길 초안');
    assert(await client.evaluate(`document.querySelector('${question}').innerText.includes('두 번째 경로')`), 'option descriptions must be visible before selection');
    assert(await client.evaluate(`document.querySelectorAll('${question} .agentic-question-choices input').length === 3`), 'show all three suggested answers');
    await click(client, pathOption);
    await click(client, submit);
    await click(client, `${question} [data-question-other]`);
    assert(await client.evaluate(`document.activeElement === document.querySelector('${detailField}')`), 'focus the written answer');
    await input(client, detailField, '별도 조건');
    await click(client, `${question} [data-question-previous]`);
    assert(await client.evaluate(`document.querySelector('${pathOption}').checked`), 'back must restore the selected option');
    await click(client, submit);
    const planRun = await client.evaluate(`document.querySelector('${question}').dataset.runId`);
    await viewport(client, 1440, 900);
    await click(client, '#newAgenticConversationBtn');
    await waitFor(client, `!document.querySelector('${question}') && document.activeElement?.id === 'agenticTaskPrompt'`);
    await click(client, `#agenticTaskInbox [data-agentic-run-id="${planRun}"]`);
    await waitFor(client, `document.querySelector('${question}')?.dataset.runId === ${JSON.stringify(planRun)}`);
    const restored = await client.evaluate(`[
      document.querySelector('${question} [data-question-other]').checked,
      document.querySelector(${JSON.stringify(detailField)}).value,
      document.querySelector('${prompt}').value
    ]`);
    assert(restored[0] === true && restored[1] === '별도 조건' && restored[2] === '질문과 별개로 남길 초안',
      'switching conversations must restore both question fields and the separate composer draft: ' + JSON.stringify(restored));
    await viewport(client, 850, 720);
    assert(await client.evaluate(`document.querySelector(${JSON.stringify(detailField)}).value === '별도 조건'`), 'layout updates must keep unsent answers');
    assert(await client.evaluate('document.querySelector(\'[data-agentic-follow-up-submit="steer"]\').disabled'));
    const questionCapture = await harness.capture('agentic-native-question');
    harness.responseMode('answer');
    await click(client, `${question} button[type="submit"]`);
    await waitFor(client, `!document.querySelector('${question}') && document.querySelector('#startAgenticRunBtn')?.dataset.agenticRunAction === 'start'`);
    const answerInput = JSON.stringify(harness.requests.at(-1).input);
    assert(answerInput.includes('별도 조건') && answerInput.includes('B'), 'the selected answers must reach the same Plan run');
    assert(await client.evaluate(`document.querySelector('${prompt}').value === '질문과 별개로 남길 초안'`), 'answer submission must not replace the follow-up draft');
    await reloadAgentic();
    await waitFor(client, `document.querySelector('#agenticMessages [data-agentic-segment-kind="user_answers"]')?.textContent.includes('별도 조건')`);
    assert(!(await client.evaluate('window.__usabilityErrors')).length, 'the renderer reported errors');
    console.log(JSON.stringify({ ok: true, desktop, narrow, questionCapture }));
  } finally {
    await harness.close();
  }
}

void main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
