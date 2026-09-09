/* eslint-disable no-console */
const { spawn } = require('node:child_process');
const path = require('node:path');
const electronPath = require('electron');
const {
  assert,
  createIsolatedElectronEnv,
  findFreePort,
  pickPageTarget,
  waitForDebugger,
  CdpClient
} = require('./cdp-smoke-utils');

const rootDir = path.resolve(__dirname, '..', '..');

function killElectron(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  child.kill('SIGTERM');
}

function buildPromptResizeExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(label, predicate, timeoutMs = 30000, stepMs = 50) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + label);
      }

      async function measurePrompt(view, promptId) {
        const expectedMaxHeight = promptId === 'chatPrompt' ? '240px' : Math.max(64, Math.min(160, innerHeight * 0.17)) + 'px';
        document.querySelector('[data-view="' + view + '"]')?.click();
        await waitFor('view_' + view, () => {
          const panel = document.getElementById('view-' + view);
          return panel && !panel.classList.contains('hidden');
        });
        const prompt = await waitFor(promptId, () => document.getElementById(promptId));
        await waitFor(promptId + '_layout', () => {
          const rect = prompt.getBoundingClientRect();
          const style = getComputedStyle(prompt);
          return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
        });
        prompt.disabled = false;

        let longScrollHeightReads = 0;
        Object.defineProperty(prompt, 'scrollHeight', {
          configurable: true,
          get() {
            longScrollHeightReads += 1;
            return 100000;
          }
        });
        prompt.value = 'x'.repeat(100000);
        prompt.dispatchEvent(new InputEvent('input', {
          bubbles: true,
          inputType: 'insertFromPaste'
        }));
        await waitFor(promptId + '_long_resize', () => (
          prompt.style.height === expectedMaxHeight &&
          prompt.style.overflowY === 'auto' &&
          prompt.style.getPropertyValue('--workspace-prompt-max-height') === expectedMaxHeight
        ));
        const longPrompt = {
          scrollHeightReads: longScrollHeightReads,
          height: prompt.style.height,
          overflowY: prompt.style.overflowY,
          maxHeight: prompt.style.getPropertyValue('--workspace-prompt-max-height')
        };
        delete prompt.scrollHeight;

        let shortScrollHeightReads = 0;
        Object.defineProperty(prompt, 'scrollHeight', {
          configurable: true,
          get() {
            shortScrollHeightReads += 1;
            return 100;
          }
        });
        prompt.value = 'line 1\\nline 2\\nline 3';
        prompt.dispatchEvent(new InputEvent('input', {
          bubbles: true,
          inputType: 'insertText'
        }));
        await waitFor(promptId + '_short_resize', () => (
          prompt.style.height === '100px' && prompt.style.overflowY === 'hidden'
        ));
        const shortPrompt = {
          scrollHeightReads: shortScrollHeightReads,
          height: prompt.style.height,
          overflowY: prompt.style.overflowY
        };
        delete prompt.scrollHeight;

        return { longPrompt, shortPrompt };
      }

      await waitFor('renderer_ready', () => (
        document.getElementById('chatPrompt') &&
        document.querySelector('[data-view="agentic"]')
      ));
      await waitFor('bootstrap_models', () => (
        document.querySelectorAll('#workspaceModelSelect option').length > 0
      ));
      await wait(1200);

      return {
        chat: await measurePrompt('workspace', 'chatPrompt'),
        agentic: await measurePrompt('agentic', 'agenticTaskPrompt')
      };
    })();
  `;
}

async function main() {
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv('local-rag-long-prompt-rendering-');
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
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: 1440,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: false
      });
      const result: any = await client.evaluate(buildPromptResizeExpression());

      for (const [surface, snapshot] of Object.entries(result || {})) {
        const row: any = snapshot;
        const expectedMaxHeight = surface === 'chat' ? '240px' : '160px';
        assert(
          Number(row?.longPrompt?.scrollHeightReads || 0) === 0,
          `${surface} long prompt should skip scrollHeight reads, got ${row?.longPrompt?.scrollHeightReads}`
        );
        assert(
          row?.longPrompt?.height === expectedMaxHeight,
          `${surface} long prompt should use the ${expectedMaxHeight} cap, got ${row?.longPrompt?.height}`
        );
        assert(
          row?.longPrompt?.overflowY === 'auto',
          `${surface} long prompt should scroll vertically, got ${row?.longPrompt?.overflowY}`
        );
        assert(
          row?.longPrompt?.maxHeight === expectedMaxHeight,
          `${surface} long prompt should retain the responsive max-height variable, got ${row?.longPrompt?.maxHeight}`
        );
        assert(
          Number(row?.shortPrompt?.scrollHeightReads || 0) === 1,
          `${surface} short prompt should read scrollHeight once, got ${row?.shortPrompt?.scrollHeightReads}`
        );
        assert(
          row?.shortPrompt?.height === '100px',
          `${surface} short prompt should keep auto-growth, got ${row?.shortPrompt?.height}`
        );
        assert(
          row?.shortPrompt?.overflowY === 'hidden',
          `${surface} short prompt should hide vertical overflow, got ${row?.shortPrompt?.overflowY}`
        );
      }

      console.log(JSON.stringify({ ok: true, result }));
    } finally {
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
