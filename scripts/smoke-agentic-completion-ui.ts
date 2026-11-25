/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const electronPath = require('electron');
const {
  findFreePort,
  configureIsolatedApp,
  waitForDebugger,
  waitForEvaluation,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');
const { resolveDataRoot, ensureDataLayout } = require('../src/paths');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { startCodexResponseServer, replyCodexText, replyIfWorkspaceMemorySummary } = require('./fixtures/codex-responses');

const rootDir = path.resolve(__dirname, '..', '..');

function killElectron(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  child.kill('SIGTERM');
}

async function createFakeUpstreamServer() {
  const foregroundRequests = [];
  const upstream = await startCodexResponseServer(row => {
    if (!replyIfWorkspaceMemorySummary(row.body, row.res)) foregroundRequests.push(row);
  });
  return {
    server: upstream.server,
    baseUrl: upstream.baseUrl,
    foregroundRequests,
    releaseResponse() {
      for (const row of foregroundRequests) {
        if (!row.res.writableEnded) replyCodexText(row.res, 'agentic completion smoke ok');
      }
    }
  };
}

function closeServer(server) {
  return new Promise<void>((resolve) => server.close(() => resolve()));
}

const readRunAction = `(() => {
  const button = document.getElementById('startAgenticRunBtn');
  return {
    label: button?.textContent.trim(),
    enabled: Boolean(button && !button.disabled && button.getAttribute('aria-disabled') !== 'true'),
    inComposer: Boolean(button?.closest('[data-agentic-composer]')),
    headerStop: [...document.querySelectorAll('[data-agentic-run-header] button')].some(button =>
      (button.getAttribute('aria-label') || button.textContent).trim() === '중지')
  };
})()`;

function buildCompletionExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(label, predicate, timeoutMs = 45000) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await wait(50);
        }
        throw new Error('wait_timeout:' + label);
      }

      await waitFor('agentic_api', () => typeof window.appApi?.startAgenticRun === 'function');
      const agenticMenuButton = await waitFor(
        'agentic_menu_button',
        () => document.querySelector('[data-view="agentic"]')
      );
      agenticMenuButton.click();
      await waitFor('agentic_view_visible', () => {
        const view = document.getElementById('view-agentic');
        return view && !view.classList.contains('hidden');
      });
      const prompt = await waitFor('agentic_workspace', () => {
        const current = document.getElementById('agenticTaskPrompt');
        const button = document.getElementById('startAgenticRunBtn');
        return current && !current.disabled && button ? current : null;
      });
      if (document.querySelector('[data-agentic-continue-run]')?.disabled !== true) {
        throw new Error('이어가기 must be disabled before the first run');
      }
      const runButton = document.getElementById('startAgenticRunBtn');
      if (!runButton.disabled) throw new Error('an empty task must not enable Run');
      const policy = document.querySelector('[data-execution-approval]');
      if (policy?.dataset.executionApproval !== 'always' || policy.textContent.trim() !== '항상 승인') {
        throw new Error('the applied execution approval mode must be visible before the first run');
      }
      for (const [value, disabled] of [['검토', false], ['  ', true], ['', true]]) {
        prompt.value = value;
        prompt.dispatchEvent(new Event('input', { bubbles: true }));
        if (runButton.disabled !== disabled) throw new Error('Run must immediately follow the current input');
      }
      const upload = document.getElementById('agenticFileInput');
      const transfer = new DataTransfer();
      transfer.items.add(new File(['첨부 내용'], '작업.txt', { type: 'text/plain' }));
      upload.files = transfer.files;
      upload.dispatchEvent(new Event('change', { bubbles: true }));
      await waitFor('attachment_only', () => document.querySelector('[data-agentic-attachment-remove]') && !document.getElementById('startAgenticRunBtn').disabled);
      document.querySelector('[data-agentic-attachment-remove]').click();
      if (!document.getElementById('startAgenticRunBtn').disabled) throw new Error('removing the only attachment must disable Run');
      prompt.value = 'Agentic completion button smoke';
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor('agentic_start_enabled', () => !document.getElementById('startAgenticRunBtn')?.disabled);
      document.getElementById('startAgenticRunBtn')?.click();
      window.__agenticCompletionResult = (async () => {
      const completed = await waitFor('agentic_completed', () => {
        const action = ${readRunAction};
        const output = document.getElementById('agenticMessages')?.textContent || '';
        return !action.enabled && action.label === '실행' && output.includes('agentic completion smoke ok')
          ? { ...action, outputVisible: true } : null;
      });
      return {
        title: document.title,
        href: location.href,
        bodyTextLength: document.body?.textContent?.length || 0,
        viewVisible: !document.getElementById('view-agentic')?.classList.contains('hidden'),
        completed
      };
      })();
      return true;
    })();
  `;
}

async function checkRestoredComposer(client, expectedDraft) {
  await waitForEvaluation(client, `(() => {
    const menu = document.querySelector('[data-view=agentic]');
    if (!menu || document.documentElement.dataset.reloadProbe) return false;
    menu.click();
    return true;
  })()`);
  await waitForEvaluation(client, `document.querySelector('[data-execution-approval="manual"]')?.textContent === '사용자 승인'
    && document.querySelector('[data-write-mode="allow"]') && document.getElementById('agenticTaskPrompt')?.value === ${JSON.stringify(expectedDraft)}
    && document.querySelector('#agenticAttachmentPreview .chat-attachment-name')?.textContent === '초안-복원.txt'
    && !document.getElementById('startAgenticRunBtn').disabled`);
}

async function main() {
  const port = await findFreePort();
  const portableDir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-completion-ui-'));
  const env = {
    ...process.env,
    PORTABLE_EXECUTABLE_DIR: portableDir,
    PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE: '1'
  };
  const dataRoot = resolveDataRoot({ env });
  ensureDataLayout(dataRoot);
  const fakeUpstream = await createFakeUpstreamServer();
  const { foregroundRequests } = fakeUpstream;
  await configureIsolatedApp(dataRoot, {
    upstreamBaseUrl: fakeUpstream.baseUrl,
    upstreamModel: 'oss-test'
  });
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-completion-workspace-'));
  ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const packagedExecutable = String(process.env.LOCAL_CLIENT_SMOKE_EXECUTABLE || '').trim();
  let stderr = '';
  function launchApp() {
    const child = spawn(packagedExecutable || electronPath, [`--remote-debugging-port=${port}`, ...(packagedExecutable ? [] : ['.'])], {
      cwd: rootDir,
      env: { ...env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1', UPSTREAM_BASE_URL: fakeUpstream.baseUrl, UPSTREAM_MODEL: 'oss-test' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-6000); });
    return child;
  }
  let child = launchApp();

  try {
    await waitForDebugger(port, 45000);
    const page = await pickPageTarget(port, 45000);
    const client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    try {
      await client.send('Page.enable');
      await client.send('Runtime.enable');
      await client.evaluate(buildCompletionExpression());
      const deadline = Date.now() + 45000;
      while (!foregroundRequests.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(foregroundRequests.length, 1, 'one native Codex response should be pending');
      const pending: any = await client.evaluate(`new Promise(resolve => setTimeout(() => resolve({
        output: document.getElementById('agenticMessages')?.textContent || '',
        action: ${readRunAction}
      }), 500))`);
      assert.deepEqual(pending.action, { label: '중지', enabled: true, inComposer: true, headerStop: false },
        'the composer action must be the only Stop while the provider response is pending');
      assert(!pending.output.includes('agentic completion smoke ok'), 'an unreceived answer must not appear in the UI');
      const screenshotPath = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT || '').trim();
      if (screenshotPath) {
        const screenshot = await client.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(screenshotPath.replace(/\.png$/i, '-pending.png'), Buffer.from(screenshot.data, 'base64'));
      }
      fakeUpstream.releaseResponse();
      const result: any = await client.evaluate('window.__agenticCompletionResult');
      assert(result?.title === '개인 기록', `unexpected page title: ${JSON.stringify(result)}`);
      assert(String(result?.href || '').includes('/build/renderer/index.html'), `unexpected page URL: ${JSON.stringify(result)}`);
      assert(Number(result?.bodyTextLength || 0) > 100, `renderer should not be blank: ${JSON.stringify(result)}`);
      assert(result?.viewVisible === true, `Agentic view should remain visible after completion: ${JSON.stringify(result)}`);
      assert.deepEqual(result?.completed, { label: '실행', enabled: false, inComposer: true, headerStop: false, outputVisible: true },
        'the cleared composer should disable Run and leave the response visible after completion');
      assert(foregroundRequests.some(row => row.body.stream === true), 'Agentic smoke should reach the streaming upstream');

      for (const draft of ['', '다음 실행을 위한 초안']) {
        const requestCount = foregroundRequests.length;
        const submitted = await client.evaluate(`(() => {
          const button = document.querySelector('[data-agentic-continue-run]');
          if (!button || button.disabled) return false;
          const prompt = document.getElementById('agenticTaskPrompt');
          prompt.value = ${JSON.stringify(draft)};
          prompt.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('[data-agentic-continue-run]').click();
          return document.querySelector('[data-agentic-continue-run]')?.disabled !== false
            && document.getElementById('agenticTaskPrompt').value === ${JSON.stringify(draft)};
        })()`);
        assert(submitted, '이어가기 should send immediately while preserving the draft and locking the button');
        const continuationDeadline = Date.now() + 20000;
        while (foregroundRequests.length === requestCount && Date.now() < continuationDeadline) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.equal(foregroundRequests.length, requestCount + 1);
        const items = foregroundRequests.at(-1).body.input;
        const latestUser = items.filter(item => item.role === 'user').at(-1);
        assert.deepEqual(latestUser.content.map(item => item.text), ['계속']);
        assert(JSON.stringify(items).includes('Agentic completion button smoke'), 'Codex should continue the existing conversation');
        assert.equal(await client.evaluate("document.querySelector('[data-agentic-continue-run]')?.disabled !== false"), true);
        fakeUpstream.releaseResponse();
        assert.equal(await client.evaluate(`(async () => {
          const deadline = Date.now() + 20000;
          while (document.querySelector('[data-agentic-continue-run]')?.disabled !== false && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          return document.querySelector('[data-agentic-continue-run]')?.disabled === false
            && document.getElementById('agenticTaskPrompt').value === ${JSON.stringify(draft)};
        })()`), true, 'the button should unlock without consuming the draft');
      }

      const requestCount = foregroundRequests.length;
      const draftAfterStop = '중지 후에도 보존할 초안';
      const queuedAfterStop = '중지하면 대기할 후속 지시';
      await client.evaluate(`(() => {
        const prompt = document.getElementById('agenticTaskPrompt');
        prompt.value = '중지 동작을 확인할 작업';
        prompt.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('startAgenticRunBtn').click();
        prompt.value = ${JSON.stringify(queuedAfterStop)};
        prompt.dispatchEvent(new Event('input', { bubbles: true }));
        prompt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return true;
      })()`);
      const stopDeadline = Date.now() + 20000;
      while (foregroundRequests.length === requestCount && Date.now() < stopDeadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.equal(foregroundRequests.length, requestCount + 1, 'Enter during the run must queue the follow-up without interrupting it');
      await waitForEvaluation(client, `document.querySelector('[data-agentic-follow-up-queue] li')?.textContent.includes(${JSON.stringify(queuedAfterStop)})
        && document.getElementById('agenticTaskPrompt')?.value === ''`);
      await client.evaluate(`(() => {
        const prompt = document.getElementById('agenticTaskPrompt');
        prompt.value = ${JSON.stringify(draftAfterStop)};
        prompt.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      const stop = await client.evaluate(`(() => {
        const button = document.getElementById('startAgenticRunBtn');
        const rect = button.getBoundingClientRect();
        const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        return ${readRunAction}.label === '중지' && !button.disabled
          && button.contains(document.elementFromPoint(point.x, point.y)) ? point : null;
      })()`);
      assert(stop, 'the enabled composer Stop must be hittable in its original position');
      await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...stop });
      await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...stop });
      const cancelled: any = await client.evaluate(`(async () => {
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
          const action = ${readRunAction};
          const status = document.querySelector('[data-agentic-run-status-label]')?.textContent.trim();
          if (action.label === '실행' && action.enabled && status === '취소' && document.querySelector('[data-agentic-follow-up-action="resume"]')) {
            return { action, status, draft: document.getElementById('agenticTaskPrompt').value };
          }
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        return null;
      })()`);
      assert(cancelled && cancelled.draft === draftAfterStop, 'Stop must cancel the actual run, restore Run and preserve the draft');
      while (!foregroundRequests[requestCount].closed && Date.now() < stopDeadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert(foregroundRequests[requestCount].closed, 'Stop must close the active model request');
      assert.equal(foregroundRequests.length, requestCount + 1, 'stopping must not start another run');

      if (screenshotPath) {
        const screenshot = await client.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, 'base64'));
      }
      const filePath = path.join(portableDir, '초안-복원.txt');
      fs.writeFileSync(filePath, '저장한 첨부 내용');
      await client.send('DOM.enable');
      const doc = await client.send('DOM.getDocument');
      const fileInput = await client.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#agenticFileInput' });
      await client.send('DOM.setFileInputFiles', { nodeId: fileInput.nodeId, files: [filePath] });
      await waitForEvaluation(client, "document.querySelector('#agenticAttachmentPreview .chat-attachment-name')?.textContent === '초안-복원.txt'");
      await waitForEvaluation(client, "document.querySelector('[data-agentic-draft-storage]')?.textContent === '초안 저장됨'");
      const appliedMode = await client.evaluate(`(async () => {
        const { saved } = await window.appApi.getRuntimeConfig();
        saved.agentic.approvals.executionMode = 'manual';
        const snapshot = await window.appApi.saveRuntimeConfig({ config: saved });
        return snapshot.applied.agentic.approvals.executionMode;
      })()`);
      assert.equal(appliedMode, 'manual', 'the isolated profile must apply the new approval mode');
      await client.evaluate("document.documentElement.dataset.reloadProbe = 'before'");
      await client.send('Page.reload');
      await checkRestoredComposer(client, draftAfterStop);
      client.close();
      const appExited = once(child, 'exit', { signal: AbortSignal.timeout(15000) });
      killElectron(child);
      await appExited;
      child = launchApp();
      await waitForDebugger(port, 45000);
      const restartedPage = await pickPageTarget(port, 45000);
      const restartedClient = new CdpClient(restartedPage.webSocketDebuggerUrl);
      await restartedClient.connect();
      try {
        await checkRestoredComposer(restartedClient, draftAfterStop);
      } finally {
        restartedClient.close();
      }
      assert.equal(foregroundRequests.length, 4, 'one initial run, two continuations and one cancelled run should reach the provider');
      console.log(JSON.stringify({ ok: true, pending, result, cancelled, draftRestoredAfterRestart: true, upstreamRequests: foregroundRequests.length, screenshotPath }));
    } finally {
      client.close();
    }
  } catch (err) {
    console.error(`SMOKE FAIL: ${err.message}`);
    if (stderr) console.error(stderr);
    process.exitCode = 1;
  } finally {
    fakeUpstream.releaseResponse();
    killElectron(child);
    await closeServer(fakeUpstream.server);
  }
}

main();
