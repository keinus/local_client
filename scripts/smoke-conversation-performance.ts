/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
const esbuild = require('esbuild');
const { KNOWLEDGE_STYLE_FILES, RENDERER_STYLE_FILES } = require('./renderer-style-sources');
const { CdpClient, findFreePort, waitForDebugger, assert } = require('./cdp-smoke-utils');

// Exercise the real renderer in isolated Chrome, without provider calls or user data.
// --baseline loads the affected renderer code and styles from HEAD without changing the checkout.
async function main() {
  const root = path.resolve(__dirname, '../..');
  const baseline = process.argv.includes('--baseline');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'conversation-performance-'));
  const chrome = process.env.CHROME_PATH || [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].find((file) => fs.existsSync(file));
  assert(chrome, 'Chrome is required; set CHROME_PATH to its executable');
  const affected = new Set([
    'renderer/chat-markdown-viewer.tsx', 'renderer/shared/citations.ts',
    'renderer/features/chat/messages-view.ts', 'renderer/features/chat/sources-view.ts',
    'renderer/features/chat/view.ts', 'renderer/styles.css',
    'renderer/features/agentic/transcript.ts', 'renderer/features/agentic/transcript-view.ts',
    'renderer/features/agentic/view.ts', 'renderer/features/agentic/execution-log-view.ts',
    'renderer/styles-v3/60-knowledge.css'
  ]);
  const readRendererFile = (file) => baseline && affected.has(file)
    ? execFileSync('git', ['show', 'HEAD:' + file], { cwd: root, encoding: 'utf8' })
    : fs.readFileSync(path.join(root, file), 'utf8');
  const plugins = baseline ? [{ name: 'baseline', setup(build) {
    build.onLoad({ filter: /\.[jt]sx?$/ }, (args) => {
      const relative = path.relative(root, args.path).replace(/\\/g, '/');
      if (!affected.has(relative)) return;
      return { contents: readRendererFile(relative),
        loader: relative.endsWith('tsx') ? 'tsx' : 'ts', resolveDir: path.dirname(args.path) };
    });
  } }] : [];
  const app = fs.readFileSync(path.join(root, 'renderer/app.ts'), 'utf8');
  const setup = `
    localStorage.setItem('personal-archive:chat-smoke-render-hook', '1');
    localStorage.setItem('personal-archive:agentic-smoke-render-hook', '1');
    shellFeature.mount(); shellFeature.render(); shellFeature.bindNavigationEvents();
    chatFeature.bindEvents(); agenticFeature.bindEvents(); agenticFeature.bindToggleEvent();
    agenticFeature.installSmokeHook(); shellFeature.bindGlobalEvents();
    window.__performanceTest = { state, chatFeature, agenticFeature };
  `;
  const options = { bundle: true, write: false, platform: 'browser', format: 'iife', target: 'chrome130', plugins, loader: { '.css': 'text' },
    logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' } };
  const [appBundle, markdownBundle] = await Promise.all([
    esbuild.build({ ...options, stdin: { contents: app.slice(0, app.lastIndexOf('bootstrap().catch')) + setup,
      resolveDir: path.join(root, 'renderer'), loader: 'ts' } }),
    esbuild.build({ ...options, entryPoints: [path.join(root, 'renderer/chat-markdown-viewer.tsx')], jsx: 'automatic', minify: true })
  ]);
  const splitKnowledgeStyles = KNOWLEDGE_STYLE_FILES.slice(1);
  const styleFiles = RENDERER_STYLE_FILES.filter((name) => !baseline || !splitKnowledgeStyles.includes(name));
  const styles = ['renderer/styles.css', ...styleFiles.map((name) => 'renderer/styles-v3/' + name)]
    .map(readRendererFile).join('\n');
  const html = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/styles.css"></head>')
    .replace('</body>', '<script src="/markdown.js"></script><script src="/app.js"></script></body>');
  const routes = { '/': ['text/html', html], '/styles.css': ['text/css', styles],
    '/app.js': ['text/javascript', appBundle.outputFiles[0].text],
    '/markdown.js': ['text/javascript', markdownBundle.outputFiles[0].text] };
  const server = http.createServer((req, res) => {
    const row = routes[req.url];
    res.writeHead(row ? 200 : 204, { 'Content-Type': (row?.[0] || 'text/plain') + '; charset=utf-8' });
    res.end(row?.[1] || '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = await findFreePort();
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--remote-debugging-port=' + port, '--user-data-dir=' + path.join(output, 'profile'), 'about:blank'],
  { windowsHide: true, stdio: 'ignore' });
  let client;
  const errors = [];
  try {
    await waitForDebugger(port);
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    client = new CdpClient(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
    await client.connect();
    client.ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) {
        errors.push(message.params.args.map((arg) => arg.value || arg.description || '').join(' '));
      }
    });
    await client.send('Runtime.enable');
    await client.send('Page.enable');
    await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    await client.send('Page.navigate', { url });
    for (let i = 0; i < 150; i++) {
      if (await client.evaluate('Boolean(window.__performanceTest)')) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const result = await client.evaluate(`(async () => {
      const { state, chatFeature, agenticFeature } = window.__performanceTest;
      const errors = []; window.addEventListener('error', e => errors.push(e.message));
      window.addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
      const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const waitFor = async predicate => {
        const start = performance.now();
        while (!predicate()) { if (performance.now() - start > 30000) throw Error('render timeout'); await paint(); }
        await paint();
      };
      const body = '## 검증 내용\\n\\n' + ('본문 **강조**와 [D1] 인용.\\n\\n- 항목 하나\\n- 항목 둘\\n\\n').repeat(12);
      const thinking = ('생각 기록\\n\\n' + '\`\`\`ts\\nconst value = 1;\\n\`\`\`\\n\\n').repeat(20);
      const messages = Array.from({ length: 240 }, (_, i) => ({ id: 'message-' + i,
        role: i % 2 ? 'assistant' : 'user', content: i % 2 ? body : '질문 ' + i,
        thinking: i % 2 ? thinking : '',
        rag_trace: i % 2 ? { included_hits: [{ citation_id: 'D1', title: '근거 ' + i, source_uri: 'wiki:source-' + i }],
          diagnostics: '진단 기록 '.repeat(2000) } : null }));
      let started = performance.now();
      window.__chatSmokeRender.renderConversation({ messages });
      await waitFor(() => document.querySelectorAll('#chatMessages article.message').length === 240);
      const chatInitialMs = performance.now() - started;
      const firstMessage = document.querySelector('#chatMessages article.message.assistant');
      const closedThinkingCodeBlocks = firstMessage.querySelectorAll('.message-think-details pre').length;
      state.pendingMessages = [{ id: 'stream', role: 'assistant', content: '응답', streaming: true, thread_id: state.threadId }];
      const durations = [];
      const chatWork = [];
      for (let i = 0; i < 12; i++) {
        state.pendingMessages[0].content += ' 추가 응답';
        started = performance.now(); chatFeature.renderConversation(); chatWork.push(performance.now() - started);
        await paint(); durations.push(performance.now() - started);
      }
      const chatReused = firstMessage === document.querySelector('#chatMessages article.message.assistant');
      const sourceOwner = document.querySelector('[data-chat-source-message-key="message-1"]')?.textContent.includes('근거 1');
      const details = firstMessage.querySelector('details'); details.open = true;
      await waitFor(() => details.querySelector('pre'));
      const thinkingExpanded = Boolean(details.querySelector('pre'));
      const found = window.ChatMarkdownViewer.applyFindHighlights(document.getElementById('chatMessages'), { query: '생각 기록' });
      const chatSearchWorks = Number(found?.count || found?.total || found?.matchCount || 0) > 0;
      window.__agenticSmokeRender.renderRun({ runId: 'performance-run', status: 'running', prompt: '긴 activity 검증' });
      const events = [];
      for (let step = 1; step <= 100; step++) {
        events.push({ type: 'step_start', step }, { type: 'reasoning_delta', step, reasoning: thinking },
          { type: 'text_delta', step, text: body },
          { type: 'tool_result', step, callId: 'call-' + step, tool: 'read_file', output: { ok: true, content: '도구 결과 '.repeat(2000) } });
      }
      state.agenticRuns = [{ ...state.agenticRuns[0], agenticEvents: events }];
      started = performance.now(); agenticFeature.render({ preserveMessages: true, refreshRunId: 'performance-run' });
      await waitFor(() => document.querySelectorAll('[data-agentic-segment-markdown="assistant"] h2').length === 100);
      const agenticInitialMs = performance.now() - started;
      const stable = document.querySelector('[data-agentic-segment-markdown="assistant"]');
      const stableThinking = document.querySelector('[data-agentic-segment-markdown="reasoning"]');
      const agenticClosedCodeBlocks = stableThinking.querySelectorAll('pre').length;
      const thinkDetails = stableThinking.closest('details'); thinkDetails.open = true;
      await waitFor(() => stableThinking.querySelector('pre'));
      const steadyPanels = ['.agentic-diff-dock', '.agentic-inbox-runs',
        '#agenticChangesPanel', '#agenticVerificationPanel', '.agentic-workspace-breadcrumb']
        .map(selector => [selector, document.querySelector(selector)]);
      let markdownCalls = 0;
      const original = window.ChatMarkdownViewer.renderMarkdown;
      window.ChatMarkdownViewer.renderMarkdown = (...args) => { markdownCalls++; return original(...args); };
      const agenticDurations = [];
      const agenticWork = [];
      const runPrompt = document.querySelector('[data-agentic-run-message-id="performance-run"][data-agentic-run-message-role="user"]');
      const settledStep = stable.closest('[data-agentic-transcript-step]');
      for (let i = 0; i < 5; i++) {
        state.agenticRuns = [{ ...state.agenticRuns[0], agenticEvents: [...state.agenticRuns[0].agenticEvents,
          { type: 'tool_result', step: 100, callId: 'new-' + i, tool: 'read_file', output: { ok: true, content: '새 결과 ' + i } }] }];
        started = performance.now(); agenticFeature.render({ preserveMessages: true, refreshRunId: 'performance-run' });
        agenticWork.push(performance.now() - started);
        await waitFor(() => document.querySelectorAll('[data-agentic-segment-markdown="assistant"] h2').length === 100);
        await paint(); agenticDurations.push(performance.now() - started);
      }
      const toolResultStayedLocal = runPrompt.isConnected && settledStep.isConnected &&
        document.querySelectorAll('[data-agentic-activity-group="step-100"] [data-agentic-segment-kind="tool_result"]').length === 6;
      const followedLatest = window.__agenticSmokeRender.scrollSnapshot().distanceFromBottom <= 6;
      const agenticReused = stable === document.querySelector('[data-agentic-segment-markdown="assistant"]');
      const thinkingKeptOpen = thinkDetails.isConnected && thinkDetails.open;
      const panelsReused = steadyPanels.every(([selector, node]) => node && node === document.querySelector(selector));
      const progressWork = [];
      for (let sequence = 1; sequence <= 3; sequence++) {
        started = performance.now();
        agenticFeature.handleRunEvent({ runId: 'performance-run', threadId: state.agenticThreadId,
          workspaceId: state.agenticWorkspaceId, sequence, event: { type: 'completion_review_progress', step: 100, message: '검토 ' + sequence } });
        progressWork.push(performance.now() - started);
        await paint();
      }
      const progressShown = document.querySelector('[data-agentic-current-activity]').textContent === '검토 3';
      state.agenticRuns = [{ ...state.agenticRuns[0], status: 'completed', finalText: '최종 결과 **완료**' }];
      state.agenticRunning = false;
      agenticFeature.render({ preserveMessages: true, refreshRunId: 'performance-run' });
      await waitFor(() => document.getElementById('agenticMessages').textContent.includes('최종 결과'));
      const completed = document.getElementById('agenticMessages').textContent.includes('완료');
      const median = values => values.slice().sort((a,b) => a-b)[Math.floor(values.length / 2)];
      return { title: document.title, url: location.href, chatInitialMs, chatUpdateMedianMs: median(durations),
        chatWorkMedianMs: median(chatWork), agenticWorkMedianMs: median(agenticWork),
        agenticInitialMs, agenticUpdateMedianMs: median(agenticDurations), chatReused, sourceOwner, thinkingExpanded,
        chatSearchWorks, closedThinkingCodeBlocks, agenticClosedCodeBlocks, agenticReused, thinkingKeptOpen,
        markdownCalls, panelsReused, toolResultStayedLocal, followedLatest, progressWorkMedianMs: median(progressWork), progressShown,
        completed, errors, messageCount: messages.length, eventCount: events.length };
    })()`, 60000);
    errors.push(...result.errors);
    const screenshot = await client.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(output, 'agentic.png'), Buffer.from(screenshot.data, 'base64'));
    await client.evaluate("document.getElementById('agenticTaskPrompt').focus(); true");
    await client.send('Input.insertText', { text: '긴 대화에서도 다음 질문 입력' });
    result.nativeInputWorks = await client.evaluate("document.getElementById('agenticTaskPrompt').value.includes('다음 질문 입력')");
    result.transitions = await client.evaluate(`(async () => {
      const { state, agenticFeature } = window.__performanceTest;
      const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const hook = window.__agenticSmokeRender;
      hook.renderRun({ runId: 'live-regression', status: 'running', prompt: 'stream regression',
        agenticEvents: [{ type: 'text_delta', step: 1, text: 'original' }] });
      await paint();
      const originalEvents = state.agenticRuns[0].agenticEvents;
      hook.appendEvent({ type: 'text_delta', step: 1, text: ' streamed' });
      await paint();
      const streamed = document.querySelector('[data-agentic-live-output="true"]')?.textContent === 'original streamed';
      state.agenticRuns = [{ ...state.agenticRuns[0], agenticEvents: originalEvents, liveOutput: 'original' }];
      agenticFeature.render({ preserveMessages: true, refreshRunId: 'live-regression' }); await paint();
      const rollback = document.querySelector('[data-agentic-live-output="true"]')?.textContent === 'original';
      hook.appendEvent({ type: 'tool_result', step: 1, callId: 'tool', tool: 'read_file', output: { ok: true, content: 'first' } });
      await paint();
      document.querySelector('.agentic-step-activity-details').open = true; await paint();
      hook.appendEvent({ type: 'tool_result', step: 1, callId: 'tool-2', tool: 'read_file', output: { ok: true, content: 'second' } });
      await paint();
      const activity = document.querySelector('.agentic-step-activity-details');
      const activityOpen = activity.open && activity.textContent.includes('second');
      const beforeRetry = state.agenticRuns[0];
      hook.appendEvent({ type: 'tool_result', step: 1, callId: 'tool', tool: 'read_file', output: { ok: true, content: 'retried' } });
      await paint();
      state.agenticRuns = [beforeRetry];
      agenticFeature.render({ preserveMessages: true, refreshRunId: 'live-regression' });
      const restored = document.querySelector('.agentic-step-activity-details');
      restored.open = false; await paint();
      restored.open = true; await paint();
      const restoredOutput = restored.querySelector('[data-agentic-segment-kind="tool_result"] pre')?.textContent;
      const toolRollback = Boolean(restoredOutput?.includes('first')) && !restored.textContent.includes('retried');
      hook.completeRun({ runId: 'live-regression', status: 'cancelled', finalText: '중단한 응답 **보존**' });
      await paint();
      const cancelled = document.getElementById('agenticMessages').textContent.includes('중단한 응답');
      return { streamed, rollback, activityOpen, toolRollback, cancelled };
    })()`);
    if (!baseline) {
      result.workspaceMemory = await client.evaluate(`(async () => {
        const hook = window.__agenticSmokeRender;
        const { state } = window.__performanceTest;
        const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const waiting = '프로젝트 메모리 반영 중';
        const check = (value, message) => { if (!value) throw Error(message); };
        for (const [status, reason] of [['ready', ''], ['failed', 'private-memory-fixture'], ['failed', 'timeout']]) {
          const runId = 'memory-' + (reason === 'timeout' ? reason : status);
          const threadId = runId + '-thread';
          hook.renderRun({ runId, threadId, status: 'running', prompt: '이전 결정을 확인해 주세요.' });
          const receive = (sequence, output) => hook.receiveRunEvent({ runId, threadId,
            workspaceId: state.agenticWorkspaceId, sequence, event: { type: 'workspace_memory', output } });
          const activity = () => document.querySelector('[data-agentic-current-activity]').textContent;
          receive(1, { status: 'waiting' });
          await paint();
          check(activity() === waiting, 'The first send must show pending workspace memory');
          receive(2, { status, reason });
          await paint();
          check(activity() !== waiting, 'A resolved memory check must clear the pending label');
          const note = () => document.querySelector('#agenticMessages [role="note"]');
          check(document.querySelector('[data-agentic-run-status-label]').dataset.agenticRunStatus === 'running',
            'A memory fallback must allow the run to continue');
          if (status === 'failed') {
            check(note()?.innerText.includes('프로젝트 메모리') && note().getClientRects().length,
              'A memory fallback must explain the issue in the affected conversation');
            if (reason === 'timeout') check(note().innerText.includes('시간'), 'The note must identify a memory timeout');
          } else {
            check(!note(), 'Successful preparation must not leave a memory notice');
          }
          hook.completeRun({ runId, status: 'completed', finalText: '정상 응답입니다.' });
          await paint();
          check(document.getElementById('agenticMessages').innerText.includes('정상 응답입니다.') &&
            Boolean(note()) === (status === 'failed'), 'The completed answer must preserve only its own fallback notice');
          check(!document.getElementById('view-agentic').textContent.includes('private-memory-fixture'),
            'Raw workspace memory details must stay out of the UI');
        }
        return true;
      })()`);
      result.readingPanels = await client.evaluate(`(async () => {
        const { state, agenticFeature } = window.__performanceTest;
        const hook = window.__agenticSmokeRender;
        const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const runId = 'reading-run-panels';
        const plan = { type: 'verification_plan', output: { items: [{ title: '확인 항목', status: 'failed',
          attempts: [{ status: 'failed', reason: '첫 실행', output: '검증 출력' }] }] } };
        const events = Array.from({ length: 50 }, (_, i) => ({ type: 'tool_result', step: i + 1, tool: 'read_file',
          callId: 'call-' + i, output: { ok: true, content: '기록 ' + i } }));
        hook.renderRun({ runId, status: 'running', prompt: '패널 상태 보존', events: [plan, ...events] });
        const editor = document.getElementById('agenticTaskPrompt');
        editor.value = '작성 중인 후속 지시';
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        editor.focus();
        editor.setSelectionRange(1, 4, 'backward');
        agenticFeature.render({ preserveMessages: true, refreshRunId: runId });
        const draft = document.activeElement === editor && editor.value === '작성 중인 후속 지시'
          && editor.selectionStart === 1 && editor.selectionEnd === 4 && editor.selectionDirection === 'backward';
        const project = document.getElementById('agenticProjectMenuToggle');
        project.click(); await paint();
        agenticFeature.render({ preserveMessages: true, refreshRunId: runId });
        const projectOpen = project.isConnected && project.getAttribute('aria-expanded') === 'true' && !document.getElementById('agenticProjectMenu').hidden;
        document.getElementById('agenticCenterTab-verification').click(); await paint();
        const details = document.querySelector('#agenticVerificationPanel [data-agentic-verification-status] details');
        details.open = true;
        const summary = details.querySelector('summary');
        summary.focus();
        agenticFeature.handleRunEvent({ runId, workspaceId: state.agenticWorkspaceId, threadId: state.agenticThreadId,
          sequence: 1, event: { type: 'completion_review_progress', step: 50, message: '검토 진행' } });
        await paint();
        const verification = details.isConnected && details.open && document.activeElement === summary;
        const revisedItem = { ...plan.output.items[0], procedure: '갱신된 방법',
          attempts: [...plan.output.items[0].attempts, { status: 'passed', output: '재검증 출력' }] };
        agenticFeature.handleRunEvent({ runId, workspaceId: state.agenticWorkspaceId, threadId: state.agenticThreadId,
          sequence: 2, event: { ...plan, output: { items: [revisedItem] } } });
        await paint();
        const revisedDetails = document.querySelector('#agenticVerificationPanel [data-agentic-verification-status] details');
        const verificationUpdated = revisedDetails.open && document.activeElement === revisedDetails.querySelector('summary')
          && revisedDetails.textContent.includes('재검증 출력');
        const record = { recordId: 'saved', seq: 1, kind: 'tool', title: '저장된 호출', status: 'completed',
          startedAt: '2026-11-13T00:00:00Z', completedAt: '2026-11-13T00:00:01Z', response: { stdout: '저장된 출력' } };
        window.appApi = { getAgenticExecutionLog: async ({ recordId }) => recordId
          ? { record } : { records: [record], nextCursor: null } };
        document.getElementById('agenticCenterTab-logs').click(); await paint();
        const log = document.querySelector('.agentic-command-log-scroll');
        const legacy = log.querySelector('.agentic-legacy-log');
        const saved = log.querySelector('[data-agentic-record-id="saved"]');
        saved.open = true;
        legacy.open = true;
        const first = legacy.querySelector('[data-agentic-legacy-index="0"]');
        first.open = true; await paint();
        const firstSummary = first.querySelector('summary');
        firstSummary.focus({ preventScroll: true });
        log.scrollTop = 64;
        const top = log.scrollTop;
        hook.appendEvent({ type: 'tool_result', step: 51, tool: 'read_file', callId: 'late-row',
          output: { ok: true, content: '마지막 기록 상세' } });
        await paint();
        const latest = document.querySelector('.agentic-legacy-log [data-agentic-legacy-index]:last-child');
        latest.open = true; await paint();
        const logReading = log.isConnected && saved.isConnected && saved.open && saved.textContent.includes('저장된 출력')
          && legacy.open && first.open && document.activeElement === firstSummary
          && top > 0 && log.scrollTop === top && first.querySelector('[data-agentic-legacy-body]').textContent.includes('기록 0')
          && latest.querySelector('[data-agentic-legacy-body]').textContent.includes('마지막 기록 상세');
        document.getElementById('agenticCenterTab-conversation').click();
        delete window.appApi;
        return { draft, verification, verificationUpdated, projectOpen, logReading };
      })()`);
      await client.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 900, deviceScaleFactor: 1, mobile: false });
      await client.evaluate(`(async () => {
        const hook = window.__agenticSmokeRender;
        const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const check = (condition, message) => { if (!condition) throw new Error(message); };
        const runId = 'grouped-activity';
        const threadId = 'agentic-smoke-thread';
        const workspaceId = 'agentic-smoke-workspace';
        const start = (step, callId) => ({ type: 'tool_start', step, callId, tool: 'terminal', input: { command: 'echo ' + callId } });
        const output = (step, callId) => ({ type: 'tool_delta', step, callId, tool: 'terminal', output: { stream: 'stdout', text: 'output of ' + callId } });
        const finish = (step, callId, result) => ({ type: 'tool_result', step, callId, tool: 'terminal', output: result });
        const say = (callId, text) => ({ type: 'text_delta', callId, text });
        const events = [start(1, 'before-message'), finish(1, 'before-message', { ok: true }), say('first-message', '구조를 '),
          say('first-message', '확인합니다.'), start(2, 'slow')];
        for (let step = 3; step <= 12; step += 1) {
          const id = 'call-' + step;
          events.push(start(step, id), output(step, id), finish(step, id, { ok: true, stdout: 'result of ' + id }));
        }
        hook.renderRun({ runId, status: 'running', prompt: '활동 카드 확인', events });
        const transcript = () => document.querySelector('[data-agentic-transcript-run-id="grouped-activity"]');
        const cards = () => [...transcript().querySelectorAll('.agentic-step-activity-group')];
        const summary = card => card.querySelector('summary').innerText;
        const messageText = host => (host.querySelector('.markdown-document') || host).textContent.trim();
        await paint();
        check(cards().length === 2, 'The commands before and after the first message must form two activity cards');
        check(summary(cards()[0]).includes('활동 1개') && summary(cards()[0]).includes('완료'), 'Initial calls must be counted once and marked complete');
        check(summary(cards()[1]).includes('활동 11개') && summary(cards()[1]).includes('실행 중'), 'A slow call must keep its card running after other calls complete');
        check(cards().every(card => !card.querySelector('details').open && !card.querySelector('pre')), 'Activity must start folded with lazy details');
        check(!transcript().querySelector('[data-agentic-segment-kind="step_header"]'), 'Individual tool step headers must be absent from the conversation');
        const firstMessage = transcript().querySelector('[data-agentic-segment-markdown="assistant"]');
        check(messageText(firstMessage) === '구조를 확인합니다.', 'Deltas for the same message must stay together: ' + messageText(firstMessage));
        cards()[1].querySelector('summary').click();
        await paint();
        check(cards()[1].querySelectorAll('[data-agentic-segment-kind="command"]').length === 11 &&
          ['echo call-3', 'output of call-3', 'result of call-3'].every(text => cards()[1].innerText.includes(text)),
          'Expansion must include early commands, output, and results in a long card');

        let sequence = 0;
        const receive = event => hook.receiveRunEvent({ runId, threadId, workspaceId, sequence: ++sequence, event });
        receive(say('second-message', '검증을 '));
        receive(start(13, 'needs-approval'));
        receive(say('second-message', '시작합니다.'));
        const firstChunk = 'first chunk '.repeat(40);
        receive({ type: 'tool_delta', step: 2, callId: 'slow', tool: 'terminal', text: firstChunk, output: { delta: firstChunk } });
        await paint();
        receive({ type: 'tool_delta', step: 2, callId: 'slow', tool: 'terminal', text: 'second chunk', output: { delta: 'second chunk' } });
        await paint();
        check([...cards()[1].querySelectorAll('[data-agentic-segment-kind="tool_stream"] pre')].some(row => row.textContent === firstChunk + 'second chunk'),
          'An expanded card must show streamed output beyond its summary preview while the call is still running');
        const promptBeforeResult = document.querySelector('[data-agentic-run-message-id="grouped-activity"][data-agentic-run-message-role="user"]');
        const newerCard = cards()[2];
        const settledResult = cards()[1].querySelector('[data-agentic-segment-kind="tool_result"]');
        const openSummary = cards()[1].querySelector('summary');
        openSummary.focus({ preventScroll: true });
        const scroll = document.getElementById('agenticMessages');
        scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
        scroll.scrollTop = 100;
        await paint();
        const readingTop = scroll.scrollTop;
        receive(finish(2, 'slow', { status: 'completed', exitCode: 1, stderr: 'late failure' }));
        await paint();
        check(promptBeforeResult.isConnected && newerCard === cards()[2] && settledResult.isConnected &&
          openSummary === document.activeElement, 'A late tool result must preserve other calls and the focused activity summary');
        check(readingTop > 0 && Math.abs(scroll.scrollTop - readingTop) <= 2, 'A late result must preserve the reading position');
        check(cards().length === 3, 'A second message must start one new card and late results must stay with their call');
        check(cards()[1].querySelector('details').open && cards()[1].innerText.includes('late failure') &&
          cards()[1].querySelector('[data-agentic-segment-kind="tool_stream"] pre') &&
          [...cards()[1].querySelectorAll('[data-agentic-segment-kind="tool_stream"] pre')].some(row => row.textContent === firstChunk + 'second chunk') &&
          summary(cards()[1]).includes('실패 1건') && summary(cards()[1]).includes('완료'),
          'A late failure must update the open original card and count once');
        check(!cards()[2].querySelector('details').open && summary(cards()[2]).includes('실패 0건') &&
          summary(cards()[2]).includes('실행 중') && !cards()[2].textContent.includes('late failure'), 'The newer activity card must keep its own status');
        const messages = [...transcript().querySelectorAll('[data-agentic-segment-markdown="assistant"]')];
        const renderedMessages = messages.map(messageText).join('|');
        check(renderedMessages === '구조를 확인합니다.|검증을 시작합니다.', 'Live deltas must follow their message IDs across tool events: ' + renderedMessages);
        check(messages[0].compareDocumentPosition(cards()[1]) & Node.DOCUMENT_POSITION_FOLLOWING &&
          cards()[1].compareDocumentPosition(messages[1]) & Node.DOCUMENT_POSITION_FOLLOWING,
          'The original activity card must stay between its two messages');
        cards()[1].querySelector('summary').click();
        await paint();
        check(!cards()[1].querySelector('details').open, 'The original card must be collapsible after its result arrives');
        const findInput = document.querySelector('[data-conversation-find-input="agentic"]');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
        findInput.value = 'late failure';
        findInput.dispatchEvent(new Event('input', { bubbles: true }));
        await paint();
        check(cards()[1].querySelector('details').open && Number(CSS.highlights.get('localrag-agentic-find-match')?.size || 0) > 0,
          'Conversation search must reveal matching output from a folded activity card');
        document.querySelector('[data-conversation-find-close="agentic"]').click();

        const approval = { id: 'codex_grouped_activity', runId, status: 'pending', operation: 'execute',
          toolName: 'terminal', arguments: { command: 'echo needs-approval' } };
        const decisions = [];
        let activeApproval = approval;
        let continuation = null;
        window.appApi = {
          listAgenticApprovals: async () => ({ approvals: activeApproval ? [activeApproval] : [] }),
          decideAgenticApproval: async request => { decisions.push(request); activeApproval = null; return { ok: true }; },
          resumeAgenticRun: async request => { continuation = request; return { accepted: true, status: 'running', lastSequence: sequence }; }
        };
        receive(finish(13, 'needs-approval', { ok: false, approval_required: true, approval_id: approval.id }));
        await paint();
        const reject = document.querySelector('#agenticMessages [data-agentic-decision="reject"]');
        check(reject && !reject.closest('details') && reject.getBoundingClientRect().height > 0 &&
          document.querySelector('#agenticMessages [data-agentic-decision="approve"]'), 'Both approval controls must be usable outside the folded card');
        check(!cards()[2].querySelector('details').open && summary(cards()[2]).includes('승인 대기') &&
          summary(cards()[2]).includes('실패 0건'), 'Waiting for approval is a pending state without a tool failure');
        check(document.documentElement.scrollWidth <= innerWidth, 'Activity and approval must fit the compact workspace');
        reject.click();
        await paint();
        check(decisions[0]?.approvalId === approval.id && decisions[0].approved === false, 'The inline rejection button must send its decision');
        receive({ type: 'approval_resolved', output: { approval_id: approval.id, approved: false } });
        await paint();
        check(summary(cards()[2]).includes('실패 0건') && summary(cards()[2]).includes('거절'), 'A resolved rejection must clear the pending state');
        receive(finish(13, 'needs-approval', { ok: false, status: 'declined' }));
        activeApproval = { ...approval, id: 'codex_grouped_accept' };
        receive(start(14, 'approved-command'));
        receive(finish(14, 'approved-command', { ok: false, approval_required: true, approval_id: activeApproval.id }));
        await paint();
        const approve = document.querySelector('#agenticMessages [data-agentic-approval="codex_grouped_accept"][data-agentic-decision="approve"]');
        check(approve && !approve.closest('details'), 'Approval must remain accessible after an earlier request was resolved');
        approve.click();
        await paint();
        check(decisions[1]?.approvalId === 'codex_grouped_accept' && decisions[1].approved === true && continuation?.runId === runId,
          'Inline approval must send its decision and resume the owning run');
        delete window.appApi;
        return true;
      })()`);
      console.log('SMOKE PASS: Agentic activity groups and inline approval');
    }
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify({ baseline, output, ...result }, null, 2));
    assert(errors.length === 0, errors.join('\n'));
    assert(result.title && result.url === url, 'Unexpected or blank page');
    assert(result.chatReused && result.sourceOwner && result.thinkingExpanded && result.completed && result.chatSearchWorks && result.nativeInputWorks, 'Conversation behavior regressed');
    if (!baseline) {
      assert(result.toolResultStayedLocal, 'Appending a tool result must update its activity without replacing the run prompt or settled steps');
      assert(result.followedLatest, 'A pinned transcript must follow the latest tool result');
      assert(result.closedThinkingCodeBlocks === 0 && result.agenticClosedCodeBlocks === 0, 'Collapsed thinking was parsed eagerly');
      assert(result.agenticReused && result.thinkingKeptOpen, 'Activity refresh replaced settled content');
      assert(result.panelsReused && result.progressShown, 'A run update replaced unchanged workspace panels or missed review progress');
      assert(Object.values(result.readingPanels).every(Boolean), 'A run update interrupted panel reading: ' + JSON.stringify(result.readingPanels));
      assert(result.markdownCalls < 10, 'Activity refresh reparsed historical markdown: ' + result.markdownCalls);
      assert(Object.values(result.transitions).every(Boolean), 'Streaming/rollback/activity/cancel transition regressed');
    }
    console.log('SMOKE PASS: conversation performance');
  } finally {
    await client?.send('Browser.close').catch(() => {});
    client?.close();
    if (!child.killed) child.kill();
    server.close();
  }
}

main().catch((error) => { console.error('SMOKE FAIL:', error?.stack || error); process.exitCode = 1; });
