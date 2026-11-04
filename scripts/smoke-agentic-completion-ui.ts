/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const electronPath = require('electron');
const {
  assert,
  findFreePort,
  configureIsolatedApp,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');
const { resolveDataRoot, ensureDataLayout } = require('../src/paths');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { completionProtocolReply } = require('./fixtures/agentic-completion');

const rootDir = path.resolve(__dirname, '..', '..');

function killElectron(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  child.kill('SIGTERM');
}

function createFakeUpstreamServer() {
  const requests = [];
  const state = { reviewWaiting: false };
  let releaseReview;
  const reviewGate = new Promise<void>(resolve => { releaseReview = resolve; });
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && String(req.url || '').includes('/v1/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        object: 'list',
        data: [{ id: 'gpt-4o-mini', object: 'model', owned_by: 'smoke' }]
      }));
      return;
    }

    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', async () => {
      if (req.method !== 'POST' || !String(req.url || '').includes('/v1/chat/completions')) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: 'not found' } }));
        return;
      }

      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        body = null;
      }
      requests.push(body);
      const protocolReply = completionProtocolReply(body);
      if (String(body?.messages?.[0]?.content || '').startsWith('Evaluate a candidate')) {
        state.reviewWaiting = true;
        await reviewGate;
      }
      const content = protocolReply || 'agentic completion smoke ok';
      const created = Math.floor(Date.now() / 1000);
      const id = `chatcmpl-agentic-completion-${Date.now()}`;
      if (body?.stream === true) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write(`data: ${JSON.stringify({
          id,
          object: 'chat.completion.chunk',
          created,
          model: body?.model || 'gpt-4o-mini',
          choices: [{ index: 0, delta: { content }, finish_reason: null }]
        })}\n\n`);
        res.write(`data: ${JSON.stringify({
          id,
          object: 'chat.completion.chunk',
          created,
          model: body?.model || 'gpt-4o-mini',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
        })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        id,
        object: 'chat.completion',
        created,
        model: body?.model || 'gpt-4o-mini',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }]
      }));
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      resolve({ server, requests, state, releaseReview, baseUrl: `http://127.0.0.1:${address.port}` });
    });
  });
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
    upstreamModel: 'gpt-4o-mini'
  });
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-completion-workspace-'));
  ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '.'], {
    cwd: rootDir,
    env: {
      ...env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
      UPSTREAM_BASE_URL: fakeUpstream.baseUrl,
      UPSTREAM_MODEL: 'gpt-4o-mini'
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
      while (!fakeUpstream.state.reviewWaiting && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
      assert(fakeUpstream.state.reviewWaiting, 'completion reviewer should be pending');
      const pending: any = await client.evaluate(`new Promise(resolve => setTimeout(() => resolve({
        output: document.getElementById('agenticMessages')?.textContent || '',
        running: Boolean(document.getElementById('startAgenticRunBtn')?.disabled)
      }), 500))`);
      assert(pending.running, 'run should remain active while review is pending');
      assert(!pending.output.includes('agentic completion smoke ok'), 'unreviewed completion must not appear in the actual UI');
      const screenshotPath = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT || '').trim();
      if (screenshotPath) {
        const screenshot = await client.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(screenshotPath.replace(/\.png$/i, '-pending.png'), Buffer.from(screenshot.data, 'base64'));
      }
      fakeUpstream.releaseReview();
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
      assert(fakeUpstream.requests.some((body) => body?.stream === true), 'Agentic smoke should reach the streaming upstream');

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
    fakeUpstream.releaseReview();
    killElectron(child);
    await closeServer(fakeUpstream.server);
  }
}

main();
