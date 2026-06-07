/* eslint-disable no-console */
const { spawn } = require('node:child_process');
const path = require('node:path');
const electronPath = require('electron');
const {
  assert,
  sleep,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

const rootDir = path.resolve(__dirname, '..', '..');

function randomPort() {
  return 9300 + Math.floor(Math.random() * 400);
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

function buildRenderExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 30000, stepMs = 80) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout');
      }
      await waitFor(() => window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown);
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_smoke',
        status: 'running',
        prompt: 'step reasoning render smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'reasoning_delta', step: 1, reasoning: '### Step 1 Reasoning\\n\\n- first item' },
          { type: 'tool_start', step: 1, tool: 'read_file', callId: 'call_1', input: { path: 'prd.md' } },
          { type: 'tool_result', step: 1, tool: 'read_file', callId: 'call_1', output: { ok: true, content: 'read ok' } },
          { type: 'step_finish', step: 1, finishReason: 'tool-calls' },
          { type: 'step_start', step: 2 },
          { type: 'reasoning_delta', step: 2, reasoning: '### Step 2 Reasoning\\n\\n- second item' }
        ]
      });
      await waitFor(() => document.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length === 2);
      await waitFor(() => {
        const hosts = [...document.querySelectorAll('[data-agentic-segment-markdown="reasoning"]')];
        const step2 = hosts.find((host) => String(host.dataset.agenticSegmentId || '').includes(':2:reasoning:'));
        return step2 && step2.querySelector('h3') && step2.querySelector('li');
      });
      const beforeAppend = window.__agenticSmokeRender.snapshot();
      window.__agenticSmokeRender.appendEvent({ type: 'recovery', step: 2, output: { reason: 'empty_response', count: 1, max: 3 } });
      window.__agenticSmokeRender.appendEvent({ type: 'step_finish', step: 2, finishReason: 'tool-calls' });
      window.__agenticSmokeRender.appendEvent({ type: 'step_start', step: 3 });
      window.__agenticSmokeRender.appendEvent({ type: 'reasoning_delta', step: 3, reasoning: '### Step 3 Reasoning\\n\\n- third item' });
      await waitFor(() => {
        const hosts = [...document.querySelectorAll('[data-agentic-segment-markdown="reasoning"]')];
        const live = [...document.querySelectorAll('[data-agentic-live-thinking="true"]')];
        const step3 = hosts.find((host) => String(host.dataset.agenticSegmentId || '').includes(':3:reasoning:'));
        return hosts.length === 3 && live.length === 1 && step3 && step3.querySelector('h3') && step3.querySelector('li');
      });
      const hosts = [...document.querySelectorAll('[data-agentic-segment-markdown="reasoning"]')];
      const live = [...document.querySelectorAll('[data-agentic-live-thinking="true"]')];
      const step1 = hosts.find((host) => String(host.dataset.agenticSegmentId || '').includes(':1:reasoning:'));
      const step2 = hosts.find((host) => String(host.dataset.agenticSegmentId || '').includes(':2:reasoning:'));
      const step3 = hosts.find((host) => String(host.dataset.agenticSegmentId || '').includes(':3:reasoning:'));
      return {
        ok: true,
        beforeAppend,
        reasoningSegments: hosts.length,
        liveThinkingHosts: live.length,
        liveThinkingSegmentId: live[0]?.dataset?.agenticSegmentId || '',
        step1Text: step1?.textContent || '',
        step2Text: step2?.textContent || '',
        step3Text: step3?.textContent || '',
        step2HasHeading: Boolean(step2?.querySelector('h3')),
        step2HasList: Boolean(step2?.querySelector('li')),
        step3HasHeading: Boolean(step3?.querySelector('h3')),
        step3HasList: Boolean(step3?.querySelector('li')),
        commandSegments: document.querySelectorAll('[data-agentic-segment-kind="command"]').length,
        resultSegments: document.querySelectorAll('[data-agentic-segment-kind="tool_result"]').length,
        recoverySegments: document.querySelectorAll('[data-agentic-segment-kind="recovery"]').length,
        foldedCommandSegments: [...document.querySelectorAll('[data-agentic-segment-kind="command"] details.agentic-segment-details')].map((row) => row.open),
        foldedResultSegments: [...document.querySelectorAll('[data-agentic-segment-kind="tool_result"] details.agentic-segment-details')].map((row) => row.open)
      };
    })();
  `;
}

async function main() {
  const port = randomPort();
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '.'], {
    cwd: rootDir,
    env: {
      ...process.env,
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
      await client.evaluate("window.localStorage.setItem('local-rag:agentic-smoke-render-hook', '1'); true;");
      await client.send('Page.reload');
      await evaluateWithRetry(client, 'Boolean(window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown)');
      const result: any = await client.evaluate(buildRenderExpression());
      assert(result?.ok === true, 'expected render result');
      assert(result.reasoningSegments === 3, `expected 3 reasoning segments, got ${result.reasoningSegments}`);
      assert(result.beforeAppend?.reasoningSegments === 2, `expected 2 reasoning segments before append, got ${result.beforeAppend?.reasoningSegments}`);
      assert(result.beforeAppend?.liveThinkingHosts === 1, `expected one live thinking host before append, got ${result.beforeAppend?.liveThinkingHosts}`);
      assert(String(result.beforeAppend?.liveThinkingSegmentId || '').includes(':2:reasoning:'), `step 2 should be live before append, got ${result.beforeAppend?.liveThinkingSegmentId}`);
      assert(result.liveThinkingHosts === 1, `expected one live thinking host, got ${result.liveThinkingHosts}`);
      assert(String(result.liveThinkingSegmentId || '').includes(':3:reasoning:'), `latest live thinking host should be step 3, got ${result.liveThinkingSegmentId}`);
      assert(result.step2HasHeading === true && result.step2HasList === true, 'step 2 reasoning should render as markdown');
      assert(result.step3HasHeading === true && result.step3HasList === true, 'step 3 reasoning should render as markdown');
      assert(String(result.step2Text || '').includes('Step 2 Reasoning'), 'step 2 reasoning text missing');
      assert(String(result.step3Text || '').includes('Step 3 Reasoning'), 'step 3 reasoning text missing');
      assert(result.commandSegments === 1, `expected command segment, got ${result.commandSegments}`);
      assert(result.resultSegments === 1, `expected tool result segment, got ${result.resultSegments}`);
      assert(result.recoverySegments === 1, `expected recovery segment, got ${result.recoverySegments}`);
      assert(result.foldedCommandSegments?.length === 1, `expected folded command details, got ${result.foldedCommandSegments?.length}`);
      assert(result.foldedResultSegments?.length === 1, `expected folded result details, got ${result.foldedResultSegments?.length}`);
      assert(result.foldedCommandSegments[0] === false, 'command segment should be collapsed by default');
      assert(result.foldedResultSegments[0] === false, 'tool result segment should be collapsed by default');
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
