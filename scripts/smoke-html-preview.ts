/* eslint-disable no-console */
const { spawn } = require('node:child_process');
const path = require('node:path');
const electronPath = require('electron');
const {
  assert,
  sleep,
  findFreePort,
  createIsolatedElectronEnv,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

const rootDir = path.resolve(__dirname, '..', '..');

function randomPort() {
  return 9400 + Math.floor(Math.random() * 400);
}

function killElectron(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  child.kill('SIGTERM');
}

async function fetchTargets(port) {
  const resp = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!resp.ok) throw new Error(`target_list_failed:${resp.status}`);
  return resp.json();
}

async function waitForPreviewTarget(port, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const targets = await fetchTargets(port);
    const page = (Array.isArray(targets) ? targets : []).find((row) => {
      const type = String(row?.type || '');
      const title = String(row?.title || '');
      const url = String(row?.url || '');
      return type === 'page' && !url.includes('index.html') && (title.includes('HTML Preview') || url.startsWith('data:text/html'));
    });
    if (page?.webSocketDebuggerUrl) return page;
    await sleep(250);
  }
  throw new Error('html_preview_target_not_found');
}

function buildOpenPreviewExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 30000, stepMs = 100) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout');
      }

      await waitFor(() => window.appApi && window.ChatMarkdownViewer?.renderConversation);
      await waitFor(() => document.readyState === 'complete');
      document.getElementById('html-preview-smoke-root')?.remove();
      const smokeRoot = document.createElement('div');
      smokeRoot.id = 'html-preview-smoke-root';
      document.body.appendChild(smokeRoot);

      const htmlFragment = [
        '<main>',
        '  <h1 id="html-preview-marker">HTML Preview OK</h1>',
        '  <img src="https://example.com/blocked-preview-image.png" onload="window.__externalImage = \\'allowed\\'" onerror="window.__externalImage = \\'blocked\\'" alt="blocked external image">',
        '  <script>',
        '    window.__inlineScriptRan = true;',
        '  <\\/script>',
        '</main>'
      ].join('\\n');
      const completeHtml = '<!doctype html><html><body><p id="complete-html-marker">Complete HTML</p></body></html>';
      const fence = '\\x60\\x60\\x60';
      const markdown = [
        fence + 'html',
        htmlFragment,
        fence,
        '',
        fence,
        completeHtml,
        fence,
        '',
        fence + 'text',
        'plain text block',
        fence
      ].join('\\n');

      window.ChatMarkdownViewer.renderConversation(smokeRoot, {
        messages: [{
          id: 'html-preview-smoke-message',
          role: 'assistant',
          content: markdown,
          created_at: Date.now()
        }],
        emptyText: ''
      });

      await waitFor(() => document.querySelectorAll('.markdown-html-preview-btn').length === 2);
      const buttons = [...document.querySelectorAll('.markdown-html-preview-btn')];
      const firstButton = buttons[0];
      const firstLabel = firstButton?.textContent?.trim() || '';
      firstButton.click();
      await wait(250);
      return {
        ok: true,
        previewButtons: buttons.length,
        firstLabel,
        busyLabel: firstButton?.textContent?.trim() || '',
        copyButtons: document.querySelectorAll('.markdown-copy-btn').length,
        appApiPreview: typeof window.appApi.previewHtmlSnippet === 'function'
      };
    })();
  `;
}

function buildPreviewCheckExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 30000, stepMs = 100) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout');
      }
      await waitFor(() => document.getElementById('html-preview-marker'));
      await waitFor(() => window.__externalImage === 'blocked' || window.__externalImage === 'allowed', 10000);
      const beforeUrl = location.href;
      const windowOpenResult = window.open('https://example.com/blocked-window-open');
      location.href = 'https://example.com/blocked-navigation';
      await wait(500);
      return {
        ok: true,
        title: document.title,
        markerText: document.getElementById('html-preview-marker')?.textContent || '',
        inlineScriptRan: window.__inlineScriptRan === true,
        externalImage: window.__externalImage || '',
        windowOpenReturned: windowOpenResult !== null,
        navigationBlocked: location.href === beforeUrl || location.protocol === 'data:'
      };
    })();
  `;
}

async function main() {
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv('local-rag-html-preview-ui-');
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '.'], {
    cwd: rootDir,
    env: {
      ...isolated.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1'
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk || '').slice(-4000);
  });

  try {
    await waitForDebugger(port, 45000);
    const appPage = await pickPageTarget(port, 45000);
    const appClient = new CdpClient(appPage.webSocketDebuggerUrl);
    await appClient.connect();
    let previewClient = null;
    try {
      await appClient.send('Page.enable');
      await appClient.send('Runtime.enable');
      const openResult: any = await appClient.evaluate(buildOpenPreviewExpression());
      assert(openResult?.ok === true, 'expected html preview open result');
      assert(openResult.previewButtons === 2, `expected two html preview buttons, got ${openResult.previewButtons}`);
      assert(String(openResult.firstLabel || '').includes('브라우저'), `preview button label should mention browser, got ${openResult.firstLabel}`);
      assert(openResult.appApiPreview === true, 'preload should expose previewHtmlSnippet');

      const previewTarget = await waitForPreviewTarget(port, 30000);
      previewClient = new CdpClient(previewTarget.webSocketDebuggerUrl);
      await previewClient.connect();
      await previewClient.send('Page.enable');
      await previewClient.send('Runtime.enable');
      const previewResult: any = await previewClient.evaluate(buildPreviewCheckExpression());
      assert(previewResult?.ok === true, 'expected preview result');
      assert(previewResult.markerText === 'HTML Preview OK', `preview marker mismatch: ${previewResult.markerText}`);
      assert(previewResult.inlineScriptRan === true, 'inline script should run inside the sandboxed preview');
      assert(previewResult.externalImage === 'blocked', `external image should be blocked, got ${previewResult.externalImage}`);
      assert(previewResult.windowOpenReturned === false, 'window.open should be denied in preview');
      assert(previewResult.navigationBlocked === true, 'external navigation should be blocked in preview');

      const targetsAfter = await fetchTargets(port);
      assert(
        !(Array.isArray(targetsAfter) ? targetsAfter : []).some((row) => /^https?:/.test(String(row?.url || '')) && String(row?.url || '').includes('example.com')),
        'blocked preview navigation/window.open should not create an external target'
      );
      console.log(JSON.stringify({ openResult, previewResult }));
    } finally {
      previewClient?.close();
      appClient.close();
    }
  } catch (err) {
    console.error(`SMOKE FAIL: ${err.message}`);
    if (stderr) console.error(stderr);
    process.exitCode = 1;
  } finally {
    killElectron(child);
  }
}

main();
