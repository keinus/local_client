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
  return 9700 + Math.floor(Math.random() * 300);
}

function killElectron(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  child.kill('SIGTERM');
}

async function evaluateWithRetry(client, expression, timeoutMs = 30000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      return await client.evaluate(expression);
    } catch (err) {
      lastError = err;
      await sleep(250);
    }
  }
  throw lastError || new Error('evaluate_timeout');
}

function buildFindExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 30000, stepMs = 80, label = 'condition') {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        const snapshot = {
          workspaceCount: (document.querySelector('[data-conversation-find-count="workspace"]')?.textContent || '').trim(),
          agenticCount: (document.querySelector('[data-conversation-find-count="agentic"]')?.textContent || '').trim(),
          workspaceViewHidden: document.getElementById('view-workspace')?.classList.contains('hidden'),
          agenticViewHidden: document.getElementById('view-agentic')?.classList.contains('hidden'),
          agenticText: (document.getElementById('agenticMessages')?.innerText || '').slice(0, 240),
          toolDetailsOpen: document.querySelector('[data-agentic-segment-kind="tool_result"]')?.closest('details')?.open
        };
        throw new Error('wait_timeout:' + label + ':' + JSON.stringify(snapshot));
      }

      function pressCtrlF() {
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'f',
          ctrlKey: true,
          bubbles: true,
          cancelable: true
        }));
      }

      function setFindInput(surface, value) {
        const input = document.querySelector('[data-conversation-find-input="' + surface + '"]');
        if (!input) throw new Error('missing_find_input:' + surface);
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return input;
      }

      function highlightSize(name) {
        return Number(window.CSS?.highlights?.get(name)?.size || 0);
      }

      await waitFor(() => window.appApi && window.ChatMarkdownViewer?.renderConversation && window.ChatMarkdownViewer?.applyFindHighlights, 30000, 80, 'viewer_ready');
      // The smoke hook is installed before bootstrap's async history/model refreshes settle.
      // Wait for those initial renders so they cannot replace the injected conversation fixture.
      await wait(1500);
      document.querySelector('[data-view="workspace"]')?.click();
      await waitFor(() => document.getElementById('chatMessages'), 30000, 80, 'workspace_messages_host');

      window.ChatMarkdownViewer.renderConversation(document.getElementById('chatMessages'), {
        messages: [
          {
            role: 'user',
            content: 'first needle item',
            created_at: Date.now() - 2
          },
          {
            role: 'assistant',
            content: ['## Search body', '', 'second Needle item', '', 'third NEEDLE item'].join('\\n'),
            created_at: Date.now() - 1
          }
        ],
        emptyText: ''
      });
      await waitFor(() => (document.getElementById('chatMessages')?.innerText || '').includes('third NEEDLE item'), 30000, 80, 'workspace_fixture_rendered');

      document.getElementById('chatPrompt')?.focus();
      pressCtrlF();
      await waitFor(() => !document.querySelector('[data-conversation-find-bar="workspace"]')?.hidden, 30000, 80, 'workspace_find_open');
      setFindInput('workspace', 'needle');
      await waitFor(() => (document.querySelector('[data-conversation-find-count="workspace"]')?.textContent || '').trim() === '1/3', 30000, 80, 'workspace_first_match');
      const workspaceInitial = {
        count: document.querySelector('[data-conversation-find-count="workspace"]')?.textContent || '',
        matchSize: highlightSize('localrag-workspace-find-match'),
        activeSize: highlightSize('localrag-workspace-find-active')
      };
      const workspaceFindInput = document.querySelector('[data-conversation-find-input="workspace"]');
      const workspaceComposingEnter = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
        isComposing: true
      });
      workspaceFindInput.dispatchEvent(workspaceComposingEnter);
      await wait(40);
      const workspaceIme = {
        defaultPrevented: workspaceComposingEnter.defaultPrevented,
        count: document.querySelector('[data-conversation-find-count="workspace"]')?.textContent || ''
      };
      document.querySelector('[data-conversation-find-next="workspace"]')?.click();
      await waitFor(() => (document.querySelector('[data-conversation-find-count="workspace"]')?.textContent || '').trim() === '2/3', 30000, 80, 'workspace_next_match');
      const workspaceAfterNext = {
        count: document.querySelector('[data-conversation-find-count="workspace"]')?.textContent || '',
        activeSize: highlightSize('localrag-workspace-find-active')
      };
      document.querySelector('[data-conversation-find-close="workspace"]')?.click();
      await waitFor(() => document.querySelector('[data-conversation-find-bar="workspace"]')?.hidden, 30000, 80, 'workspace_find_closed');
      await waitFor(() => document.activeElement?.id === 'chatPrompt', 30000, 80, 'workspace_prompt_focus_restored');
      const workspaceClosed = {
        barHidden: Boolean(document.querySelector('[data-conversation-find-bar="workspace"]')?.hidden),
        matchSize: highlightSize('localrag-workspace-find-match'),
        promptFocused: document.activeElement?.id === 'chatPrompt'
      };

      window.__agenticSmokeRender.renderRun({
        runId: 'conversation_find_agentic',
        status: 'completed',
        prompt: 'agentic find prompt',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'reasoning_delta', step: 1, reasoning: '### Reasoning\\n\\nclosed reasoning note' },
          { type: 'tool_start', step: 1, tool: 'read_file', callId: 'call_find', input: { path: 'find-target.md' } },
          { type: 'tool_result', step: 1, tool: 'read_file', callId: 'call_find', output: { ok: true, content: 'resultmatch hidden evidence' } },
          { type: 'text_delta', step: 1, text: 'answerfind first answerfind second' }
        ]
      });
      await waitFor(() => document.getElementById('agenticMessages'), 30000, 80, 'agentic_messages_host');
      await waitFor(() => (document.getElementById('agenticMessages')?.innerText || '').includes('answerfind second'), 30000, 80, 'agentic_fixture_rendered');

      document.getElementById('agenticTaskPrompt')?.focus();
      pressCtrlF();
      await waitFor(() => !document.querySelector('[data-conversation-find-bar="agentic"]')?.hidden, 30000, 80, 'agentic_find_open');
      setFindInput('agentic', 'resultmatch');
      await waitFor(() => (document.querySelector('[data-conversation-find-count="agentic"]')?.textContent || '').trim() === '1/1', 30000, 80, 'agentic_collapsed_match');
      await waitFor(() => document.querySelector('[data-agentic-segment-kind="tool_result"]')?.closest('details')?.open === true, 30000, 80, 'agentic_match_revealed');
      const agenticCollapsedResult = {
        count: document.querySelector('[data-conversation-find-count="agentic"]')?.textContent || '',
        detailOpen: Boolean(document.querySelector('[data-agentic-segment-kind="tool_result"]')?.closest('details')?.open),
        matchSize: highlightSize('localrag-agentic-find-match')
      };

      setFindInput('agentic', 'answerfind');
      await waitFor(() => (document.querySelector('[data-conversation-find-count="agentic"]')?.textContent || '').trim() === '1/2', 30000, 80, 'agentic_first_answer_match');
      document.querySelector('[data-conversation-find-next="agentic"]')?.click();
      await waitFor(() => (document.querySelector('[data-conversation-find-count="agentic"]')?.textContent || '').trim() === '2/2', 30000, 80, 'agentic_next_answer_match');
      const agenticAfterNext = {
        count: document.querySelector('[data-conversation-find-count="agentic"]')?.textContent || '',
        activeSize: highlightSize('localrag-agentic-find-active')
      };
      document.querySelector('[data-conversation-find-close="agentic"]')?.click();
      await waitFor(() => document.querySelector('[data-conversation-find-bar="agentic"]')?.hidden, 30000, 80, 'agentic_find_closed');
      await waitFor(() => document.activeElement?.id === 'agenticTaskPrompt', 30000, 80, 'agentic_prompt_focus_restored');
      const agenticClosed = {
        barHidden: Boolean(document.querySelector('[data-conversation-find-bar="agentic"]')?.hidden),
        promptFocused: document.activeElement?.id === 'agenticTaskPrompt'
      };

      return {
        ok: true,
        supported: Boolean(window.CSS?.highlights && window.Highlight),
        workspaceInitial,
        workspaceIme,
        workspaceAfterNext,
        workspaceClosed,
        agenticCollapsedResult,
        agenticAfterNext,
        agenticClosed
      };
    })();
  `;
}

async function main() {
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv('local-rag-conversation-find-ui-');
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
    const page = await pickPageTarget(port, 45000);
    const client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    try {
      await client.send('Page.enable');
      await client.send('Runtime.enable');
      await client.evaluate("window.localStorage.setItem('personal-archive:agentic-smoke-render-hook', '1'); true;");
      await client.send('Page.reload');
      await evaluateWithRetry(client, 'Boolean(window.__agenticSmokeRender && window.ChatMarkdownViewer?.applyFindHighlights)');
      const result: any = await client.evaluate(buildFindExpression());
      assert(result?.ok === true, 'expected find smoke result');
      assert(result.supported === true, 'CSS highlight API should be available in Electron');
      assert(result.workspaceInitial?.count === '1/3', `workspace initial count mismatch: ${result.workspaceInitial?.count}`);
      assert(result.workspaceInitial?.matchSize === 3, `workspace match highlight should contain 3 ranges, got ${result.workspaceInitial?.matchSize}`);
      assert(result.workspaceInitial?.activeSize === 1, `workspace active highlight should contain 1 range, got ${result.workspaceInitial?.activeSize}`);
      assert(result.workspaceIme?.defaultPrevented === false, 'workspace find should ignore composing Enter without preventing default');
      assert(result.workspaceIme?.count === '1/3', `composing Enter should not move the active workspace match, got ${result.workspaceIme?.count}`);
      assert(result.workspaceAfterNext?.count === '2/3', `workspace next count mismatch: ${result.workspaceAfterNext?.count}`);
      assert(result.workspaceClosed?.barHidden === true, 'workspace find bar should close');
      assert(result.workspaceClosed?.matchSize === 0, `workspace highlights should clear on close, got ${result.workspaceClosed?.matchSize}`);
      assert(result.workspaceClosed?.promptFocused === true, 'closing workspace find should restore chat prompt focus');
      assert(result.agenticCollapsedResult?.count === '1/1', `agentic collapsed count mismatch: ${result.agenticCollapsedResult?.count}`);
      assert(result.agenticCollapsedResult?.detailOpen === true, 'agentic collapsed details should open for active match');
      assert(result.agenticCollapsedResult?.matchSize === 1, `agentic result match highlight should contain 1 range, got ${result.agenticCollapsedResult?.matchSize}`);
      assert(result.agenticAfterNext?.count === '2/2', `agentic next count mismatch: ${result.agenticAfterNext?.count}`);
      assert(result.agenticAfterNext?.activeSize === 1, `agentic active highlight should contain 1 range, got ${result.agenticAfterNext?.activeSize}`);
      assert(result.agenticClosed?.barHidden === true, 'agentic find bar should close');
      assert(result.agenticClosed?.promptFocused === true, 'closing agentic find should restore agentic prompt focus');
      console.log(JSON.stringify(result));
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
