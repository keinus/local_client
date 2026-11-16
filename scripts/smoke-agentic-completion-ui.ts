/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const electronPath = require('electron');
const {
  findFreePort,
  configureIsolatedApp,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');
const { resolveDataRoot, ensureDataLayout } = require('../src/paths');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');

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
  const upstream = await startCodexResponseServer(() => {});
  return { ...upstream, state: { get responseWaiting() { return upstream.requests.length > 0; } },
    releaseResponse: () => { for (const row of upstream.requests) if (!row.res.writableEnded) replyCodexText(row.res, 'agentic completion smoke ok'); } };
}

function closeServer(server) {
  return new Promise<void>((resolve) => server.close(() => resolve()));
}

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
      prompt.value = 'Agentic completion button smoke';
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor('agentic_start_enabled', () => !document.getElementById('startAgenticRunBtn')?.disabled);
      document.getElementById('startAgenticRunBtn')?.click();
      const running = await waitFor('agentic_running', () => {
        const button = document.getElementById('startAgenticRunBtn');
        const cancelButton = document.getElementById('cancelAgenticRunBtn');
        return button?.disabled && button.textContent?.trim() === '실행 중'
          ? { disabled: true, label: button.textContent.trim(), cancelEnabled: Boolean(cancelButton && !cancelButton.disabled) }
          : null;
      });
      window.__agenticCompletionResult = (async () => {
      const completed = await waitFor('agentic_completed', () => {
        const button = document.getElementById('startAgenticRunBtn');
        const output = document.getElementById('agenticMessages')?.textContent || '';
        return button && !button.disabled && button.textContent?.trim() === '실행' && output.includes('agentic completion smoke ok')
          ? {
              enabled: true,
              label: button.textContent.trim(),
              outputVisible: true,
              cancelUnavailable: (() => {
                const cancelButton = document.getElementById('cancelAgenticRunBtn');
                return !cancelButton || cancelButton.disabled;
              })()
            }
          : null;
      });
      return {
        title: document.title,
        href: location.href,
        bodyTextLength: document.body?.textContent?.length || 0,
        viewVisible: !document.getElementById('view-agentic')?.classList.contains('hidden'),
        running,
        completed
      };
      })();
      return { running };
    })();
  `;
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
  const fakeUpstream: any = await createFakeUpstreamServer();
  await configureIsolatedApp(dataRoot, {
    upstreamBaseUrl: fakeUpstream.baseUrl,
    upstreamModel: 'oss-test'
  });
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-completion-workspace-'));
  ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const packagedExecutable = String(process.env.LOCAL_CLIENT_SMOKE_EXECUTABLE || '').trim();
  const child = spawn(packagedExecutable || electronPath, [`--remote-debugging-port=${port}`, ...(packagedExecutable ? [] : ['.'])], {
    cwd: rootDir,
    env: {
      ...env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
      UPSTREAM_BASE_URL: fakeUpstream.baseUrl,
      UPSTREAM_MODEL: 'oss-test'
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk || '').slice(-6000);
  });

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
      while (!fakeUpstream.state.responseWaiting && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
      assert(fakeUpstream.state.responseWaiting, 'native Codex response should be pending');
      const pending: any = await client.evaluate(`new Promise(resolve => setTimeout(() => resolve({
        output: document.getElementById('agenticMessages')?.textContent || '',
        running: Boolean(document.getElementById('startAgenticRunBtn')?.disabled)
      }), 500))`);
      assert(pending.running, 'run should remain active while the provider response is pending');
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
      assert(result?.running?.disabled === true && result?.running?.label === '실행 중', `Agentic button should enter running state: ${JSON.stringify(result)}`);
      assert(result?.running?.cancelEnabled === true, `Agentic cancel button should be available while running: ${JSON.stringify(result)}`);
      assert(result?.completed?.enabled === true && result?.completed?.label === '실행', `Agentic button should return after completion: ${JSON.stringify(result)}`);
      assert(result?.completed?.outputVisible === true, `Agentic completed output should remain visible: ${JSON.stringify(result)}`);
      assert(result?.completed?.cancelUnavailable === true, `Agentic cancel action should be unavailable after completion: ${JSON.stringify(result)}`);
      assert(fakeUpstream.requests.some((body) => body?.body?.stream === true), 'Agentic smoke should reach the streaming upstream');

      for (const draft of ['', '다음 실행을 위한 초안']) {
        const requestCount = fakeUpstream.requests.length;
        const submitted = await client.evaluate(`(() => {
          const button = document.querySelector('[data-agentic-continue-run]');
          if (!button || button.disabled) return false;
          const prompt = document.getElementById('agenticTaskPrompt');
          prompt.value = ${JSON.stringify(draft)};
          prompt.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('[data-agentic-continue-run]').click();
          return document.querySelector('[data-agentic-continue-run]').disabled
            && document.getElementById('agenticTaskPrompt').value === ${JSON.stringify(draft)};
        })()`);
        assert(submitted, '이어가기 should send immediately while preserving the draft and locking the button');
        const continuationDeadline = Date.now() + 20000;
        while (fakeUpstream.requests.length === requestCount && Date.now() < continuationDeadline) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.equal(fakeUpstream.requests.length, requestCount + 1);
        const items = fakeUpstream.requests.at(-1).body.input;
        const latestUser = items.filter(item => item.role === 'user').at(-1);
        assert.deepEqual(latestUser.content.map(item => item.text), ['계속']);
        assert(JSON.stringify(items).includes('Agentic completion button smoke'), 'Codex should continue the existing conversation');
        assert.equal(await client.evaluate("document.querySelector('[data-agentic-continue-run]').disabled"), true);
        fakeUpstream.releaseResponse();
        assert.equal(await client.evaluate(`(async () => {
          const deadline = Date.now() + 20000;
          while (document.querySelector('[data-agentic-continue-run]')?.disabled && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          return document.querySelector('[data-agentic-continue-run]')?.disabled === false
            && document.getElementById('agenticTaskPrompt').value === ${JSON.stringify(draft)};
        })()`), true, 'the button should unlock without consuming the draft');
      }

      if (screenshotPath) {
        const screenshot = await client.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, 'base64'));
      }
      console.log(JSON.stringify({ ok: true, pending, result, upstreamRequests: fakeUpstream.requests.length, screenshotPath }));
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
