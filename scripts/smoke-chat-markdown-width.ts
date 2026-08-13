/* eslint-disable no-console */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const electronPath = require('electron');
const {
  assert,
  createIsolatedElectronEnv,
  findFreePort,
  pickPageTarget,
  sleep,
  waitForDebugger,
  CdpClient
} = require('./cdp-smoke-utils');

const rootDir = path.resolve(__dirname, '..', '..');
const viewports = [1440, 900, 760];

function killElectron(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  child.kill('SIGTERM');
}

function markdownWidthExpression() {
  const longToken = 'markdown_width_' + 'x'.repeat(180);
  const markdown = [
    '## Markdown width fixture',
    '',
    'Reference prose stays inside the assistant message reading width.',
    '',
    '| Item | Description | Owner | Status | Evidence | Notes |',
    '| --- | --- | --- | --- | --- | --- |',
    `| Alpha | ${longToken} | Team A | Ready | Local | Width regression |`,
    '| Beta | Compact row | Team B | Reviewing | Local | Scroll remains internal |',
    '',
    '```ts',
    "const compact = 'short line';",
    `const longLine = '${longToken}';`,
    'console.log(compact, longLine);',
    '```',
    '',
    'Final reference paragraph.'
  ].join('\n');

  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, label, timeoutMs = 30000) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await wait(50);
        }
        throw new Error('wait_timeout:' + label);
      }

      await waitFor(
        () => window.ChatMarkdownViewer?.renderConversation && document.getElementById('chatMessages'),
        'chat_markdown_viewer'
      );
      document.querySelector('[data-view="workspace"]')?.click();
      await wait(180);

      const host = document.getElementById('chatMessages');
      window.ChatMarkdownViewer.renderConversation(host, {
        messages: [{
          role: 'assistant',
          content: ${JSON.stringify(markdown)},
          created_at: Date.now()
        }],
        emptyText: ''
      });
      await waitFor(
        () => host.querySelector('.markdown-table-wrap') && host.querySelector('.markdown-code-shell'),
        'markdown_components'
      );
      await wait(180);

      const measure = (selector) => {
        const element = host.querySelector(selector);
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        return {
          selector,
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
          overflowX: getComputedStyle(element).overflowX
        };
      };
      const hostRect = host.getBoundingClientRect();
      return {
        viewportWidth: innerWidth,
        layoutTier: host.dataset.layout,
        host: {
          left: Math.round(hostRect.left),
          right: Math.round(hostRect.right),
          clientWidth: host.clientWidth,
          scrollWidth: host.scrollWidth
        },
        message: measure('article.message.assistant'),
        tableWrap: measure('.markdown-table-wrap'),
        codeShell: measure('.markdown-code-shell'),
        codePre: measure('.markdown-pre'),
        consoleErrors: [...(window.__markdownWidthSmokeErrors || [])]
      };
    })();
  `;
}

function assertContained(snapshot, key) {
  const element = snapshot?.[key];
  assert(element, `${key} missing at ${snapshot?.viewportWidth}px`);
  assert(
    element.left >= snapshot.host.left - 1 && element.right <= snapshot.host.right + 1,
    `${key} should stay inside chatMessages at ${snapshot.viewportWidth}px: ${JSON.stringify({ host: snapshot.host, element })}`
  );
}

async function main() {
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv('local-rag-chat-markdown-width-');
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '--disable-gpu', '.'], {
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
    const page = await pickPageTarget(port, 45000);
    const client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    try {
      await client.send('Page.enable');
      await client.send('Runtime.enable');
      await client.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `
          window.__markdownWidthSmokeErrors = [];
          window.addEventListener('error', (event) => {
            window.__markdownWidthSmokeErrors.push(String(event.message || event.error || 'window_error'));
          });
          window.addEventListener('unhandledrejection', (event) => {
            window.__markdownWidthSmokeErrors.push(String(event.reason || 'unhandled_rejection'));
          });
        `
      });
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: viewports[0],
        height: 900,
        deviceScaleFactor: 1,
        mobile: false
      });
      await client.evaluate("window.localStorage.setItem('personal-archive:chat-smoke-render-hook', '1'); true;");
      await client.send('Page.reload');
      await sleep(1500);

      const snapshots = [];
      for (const width of viewports) {
        await client.send('Emulation.setDeviceMetricsOverride', {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false
        });
        await sleep(180);
        const snapshot: any = await client.evaluate(markdownWidthExpression());
        snapshots.push(snapshot);

        assert(
          snapshot.host.scrollWidth <= snapshot.host.clientWidth + 1,
          `chatMessages should not overflow horizontally at ${width}px: ${JSON.stringify(snapshot.host)}`
        );
        assertContained(snapshot, 'message');
        assertContained(snapshot, 'tableWrap');
        assertContained(snapshot, 'codeShell');
        assert(
          snapshot.codePre.scrollWidth > snapshot.codePre.clientWidth,
          `long code should scroll inside its pre element at ${width}px: ${JSON.stringify(snapshot.codePre)}`
        );
        assert(
          snapshot.tableWrap.scrollWidth > snapshot.tableWrap.clientWidth,
          `wide table should scroll inside its wrapper at ${width}px: ${JSON.stringify(snapshot.tableWrap)}`
        );
        assert(
          snapshot.consoleErrors.length === 0,
          `renderer errors at ${width}px: ${JSON.stringify(snapshot.consoleErrors)}`
        );
      }

      let screenshotPath = '';
      if (process.argv.includes('--screenshot')) {
        const screenshot: any = await client.send('Page.captureScreenshot', {
          format: 'png',
          fromSurface: true,
          captureBeyondViewport: false
        });
        screenshotPath = path.join(os.tmpdir(), 'chat-markdown-width-fixed.png');
        fs.writeFileSync(screenshotPath, Buffer.from(String(screenshot.data || ''), 'base64'));
      }

      console.log(JSON.stringify({ ok: true, snapshots, screenshotPath }));
    } finally {
      await client.evaluate("window.localStorage.removeItem('personal-archive:chat-smoke-render-hook'); true;").catch(() => undefined);
      client.close();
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
