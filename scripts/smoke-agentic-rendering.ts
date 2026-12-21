/* eslint-disable no-console */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const electronPath = require('electron');
const {
  assert,
  sleep,
  findFreePort,
  createIsolatedElectronEnv,
  waitForDebugger,
  pickPageTarget,
  waitForEvaluation,
  ELECTRON_UI_SMOKE_FLAGS,
  CdpClient
} = require('./cdp-smoke-utils');

const rootDir = path.resolve(__dirname, '..', '..');

function randomPort() {
  return 9300 + Math.floor(Math.random() * 400);
}

function buildReasoningGroupingExpression() {
  return `
    (async () => {
      const hook = window.__agenticSmokeRender;
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const panel = () => document.querySelector('[data-agentic-segment-kind="reasoning"]');
      const host = () => panel()?.querySelector('[data-agentic-segment-markdown="reasoning"]');
      const text = () => String(host()?.textContent || '');
      const check = (ok, message) => { if (!ok) throw new Error('SMOKE FAIL: ' + message); };
      const run = { runId: 'reasoning-group-ui', status: 'running', prompt: 'Reasoning 병합 확인', agenticEvents: [
        { type: 'text_delta', callId: 'intro', text: '확인을 시작합니다.' },
        { type: 'reasoning_delta', callId: 'think-1', reasoning: '첫 번째 판단' }
      ] };
      hook.renderRun(run);
      await frame();
      const firstId = panel()?.dataset.agenticSegmentId;
      panel().querySelector('summary').click();
      await frame();
      check(panel()?.querySelector('details').open, 'reasoning must open when its summary is clicked');
      for (const event of [
        { type: 'tool_start', callId: 'read', tool: 'read_file', input: { path: 'README.md' } },
        { type: 'tool_result', callId: 'read', tool: 'read_file', output: { ok: true } },
        { type: 'text_delta', callId: 'progress', text: '검사 결과를 확인했습니다.' },
        { type: 'reasoning_delta', callId: 'think-2', reasoning: '두 번째' },
        { type: 'reasoning_delta', callId: 'think-2', reasoning: ' 판단' }
      ]) {
        hook.streamEvent({ agentic: event });
        await frame();
        check(panel()?.querySelector('details').open, 'reasoning must stay open after ' + event.type + ':' + event.callId);
      }
      await frame();
      const expected = '첫 번째 판단\\n\\n두 번째 판단';
      check(document.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length === 1, 'activity and response messages must not split reasoning');
      check(panel()?.dataset.agenticSegmentId === firstId, 'new reasoning must retain the first panel ID');
      check(panel()?.querySelector('details').open, 'streaming reasoning must retain the expanded state');
      check(text() === expected, 'streaming reasoning must preserve both items once: ' + text());
      panel().querySelector('summary').click();
      hook.streamEvent({ agentic: { type: 'reasoning_delta', callId: 'think-3', reasoning: '세 번째 판단' } });
      await frame();
      check(!panel()?.querySelector('details').open, 'new reasoning must retain the collapsed state');
      const combined = expected + '\\n\\n세 번째 판단';
      check(text() === combined, 'a collapsed panel must also append the next reasoning item');
      hook.completeRun({ runId: run.runId, finalText: '검사를 완료했습니다.' });
      await frame();
      check(text() === combined, 'completion must preserve the merged reasoning');
      check(host()?.dataset.agenticLiveThinking === 'false', 'completed reasoning must stop streaming');
      hook.renderRun({ ...run, status: 'completed', agenticEvents: [
        ...run.agenticEvents,
        { type: 'reasoning_delta', callId: 'think-2', reasoning: '두 번째 판단' },
        { type: 'reasoning_delta', callId: 'think-3', reasoning: '세 번째 판단' }
      ] });
      await frame();
      check(text() === combined, 'history refresh must not duplicate merged reasoning');
      check(document.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length === 1, 'history must retain one reasoning panel');
      return { ok: true, reasoningSegments: 1, text: text(), retainedPanelId: firstId };
    })()
  `;
}

async function killElectron(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    if (!child.pid || child.exitCode !== null) return;
    const cleanup = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        cleanup.kill();
        console.error(`SMOKE FAIL: Electron cleanup timed out (pid ${child.pid})`);
        process.exitCode = 1;
        resolve();
      }, 5000);
      const finish = (error?) => {
        clearTimeout(timer);
        if (error) { console.error(`SMOKE FAIL: Electron cleanup: ${error.message}`); process.exitCode = 1; }
        resolve();
      };
      cleanup.once('error', finish);
      cleanup.once('exit', async code => {
        // taskkill can report a disappearing descendant before Node observes the root's exit.
        const { waitForChildExit } = require('../src/agentic/tools/processRegistry');
        const exited = await waitForChildExit(child, 1000);
        finish(!exited ? new Error(`taskkill exited ${code}; Electron is still running`) : null);
      });
    });
    return;
  }
  child.kill('SIGTERM');
}

// This function also runs in the Electron renderer via the two activity fixtures below.
function readAgenticActivityPalette() {
  const style = getComputedStyle(document.querySelector('[data-agentic-workspace-shell]'));
  const swatch = document.createElement('span');
  const color = (token) => {
    swatch.style.color = style.getPropertyValue(token);
    return swatch.style.color;
  };
  return { surface: color('--v3-bg'), softSurface: color('--v3-surface-soft'), divider: color('--v3-line') };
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
        throw new Error('wait_timeout:' + String(predicate).replace(/\\s+/g, ' ').slice(0, 220));
      }
      function readProgressPanel() {
        const panel = document.querySelector('#view-agentic [data-agentic-todo-inspector]');
        const runHeader = document.querySelector('#view-agentic [data-agentic-run-header]');
        const activity = runHeader?.querySelector('[data-agentic-current-activity]');
        const badge = runHeader?.querySelector('[data-agentic-run-status-label]');
        return {
          activity: String(activity?.textContent || '').trim(),
          activitySource: String(activity?.dataset?.agenticActivitySource || ''),
          activityIsFirst: Boolean(activity && runHeader?.querySelector('[data-agentic-current-activity]') === activity),
          badge: String(badge?.textContent || '').trim(),
          badgeStatus: String(badge?.getAttribute('data-agentic-run-status') || ''),
          panelStatus: String(panel?.getAttribute('data-agentic-run-status') || ''),
          todoRows: panel?.querySelectorAll('.agentic-todo-row').length || 0,
          todoStatuses: [...(panel?.querySelectorAll('.agentic-todo-row') || [])].map((row) => String(row.getAttribute('data-agentic-todo-status') || '')),
          todoContents: [...(panel?.querySelectorAll('.agentic-todo-content') || [])].map((row) => String(row.textContent || '').trim())
        };
      }
      await waitFor(() => window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown);
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_command_ui_smoke',
        status: 'completed',
        prompt: 'slash command badge render smoke',
        rawPrompt: '/plan slash command badge render smoke',
        agenticCommand: { command: 'plan', mode: 'planning', skillNames: ['plan', 'writing-plans'], token: '/plan' },
        finalText: 'command badge answer'
      });
      await waitFor(() => {
        const text = document.querySelector('#view-agentic .agentic-command-badge')?.textContent || '';
        return text.includes('플랜');
      });
      document.getElementById('attachAgenticFileBtn')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await waitFor(() => document.getElementById('agenticCommandMenu'));
      const menuEl = document.getElementById('agenticCommandMenu');
      const menuRect = menuEl?.getBoundingClientRect();
      const navScrimStyle = window.getComputedStyle(document.getElementById('navScrim'));
      const menuLabels = [...document.querySelectorAll('#agenticCommandMenu [role="menuitem"]')].map((row) => row.textContent || '');
      document.querySelector('#agenticCommandMenu [data-agentic-command="design"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await waitFor(() => String(document.getElementById('agenticTaskPrompt')?.value || '').startsWith('/design '));
      const commandUiSnapshot = {
        badgeText: document.querySelector('#view-agentic .agentic-command-badge')?.textContent || '',
        historyRunText: document.querySelector('#agenticTaskInbox .agentic-run-item')?.textContent || '',
        menuLabels: menuLabels.join('|'),
        menuWidth: Math.round(menuRect?.width || 0),
        viewportWidth: Math.round(window.innerWidth || 0),
        navScrimBackground: navScrimStyle.backgroundColor || '',
        draft: document.getElementById('agenticTaskPrompt')?.value || '',
        menuClosed: !document.getElementById('agenticCommandMenu')
      };
      document.getElementById('attachAgenticFileBtn')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await waitFor(() => document.getElementById('agenticCommandMenu'));
      document.querySelector('#agenticCommandMenu [data-agentic-command="misra"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await waitFor(() => String(document.getElementById('agenticTaskPrompt')?.value || '').startsWith('/misra '));
      commandUiSnapshot.misraDraft = document.getElementById('agenticTaskPrompt')?.value || '';
      document.getElementById('attachAgenticFileBtn')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await waitFor(() => document.getElementById('agenticCommandMenu'));
      document.querySelector('#agenticCommandMenu [data-agentic-command="goal"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await waitFor(() => String(document.getElementById('agenticTaskPrompt')?.value || '').startsWith('/goal '));
      commandUiSnapshot.goalDraft = document.getElementById('agenticTaskPrompt')?.value || '';
      const agenticPrompt = document.getElementById('agenticTaskPrompt');
      const setAgenticPromptValue = (value) => {
        agenticPrompt.value = value;
        agenticPrompt.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const agenticPromptHeight = () => Math.round(agenticPrompt?.getBoundingClientRect?.().height || 0);
      setAgenticPromptValue('short input');
      await wait(80);
      const shortPromptHeight = agenticPromptHeight();
      const mediumPrompt = Array.from({ length: 8 }, (_, index) => 'agentic input line ' + (index + 1)).join('\\n');
      setAgenticPromptValue(mediumPrompt);
      await wait(100);
      const mediumPromptHeight = agenticPromptHeight();
      const promptMaxHeight = parseFloat(window.getComputedStyle(agenticPrompt).maxHeight || '0');
      const cappedPrompt = Array.from({ length: 60 }, (_, index) => 'capped agentic input line ' + (index + 1)).join('\\n');
      setAgenticPromptValue(cappedPrompt);
      await wait(100);
      agenticPrompt.scrollTop = 100;
      const promptScroll = agenticPrompt.editor?.getScrollInfo?.();
      const agenticPromptAutoGrowSnapshot = {
        shortHeight: shortPromptHeight,
        mediumHeight: mediumPromptHeight,
        cappedHeight: agenticPromptHeight(),
        maxHeight: promptMaxHeight,
        scrollHeight: Number(promptScroll?.height || agenticPrompt.scrollHeight || 0),
        scrollTop: Number(agenticPrompt.scrollTop || 0)
      };
      setAgenticPromptValue('/design ');
      await wait(80);
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_smoke',
        status: 'running',
        prompt: 'step reasoning render smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'reasoning_delta', step: 1, reasoning: '### Step 1 Reasoning\\n\\n- first item' },
          { type: 'model_step', step: 1, output: { tool_call_strategy: 'native', replay_mode: 'native', finish_reason: 'tool_calls', tool_calls: 1, streamed_text_chars: 24, streamed_reasoning_chars: 18 } },
          { type: 'tool_start', step: 1, tool: 'read_file', callId: 'call_1', input: { path: 'prd.md' } },
          { type: 'text_delta', step: 1, text: 'Activity events remain grouped even when assistant text appears between them.' },
          { type: 'tool_delta', step: 1, tool: 'terminal', callId: 'call_1', output: { stream: 'stdout', text: 'console line one\\n' } },
          { type: 'tool_result', step: 1, tool: 'read_file', callId: 'call_1', output: { ok: true, content: 'read ok' } },
          { type: 'step_finish', step: 1, finishReason: 'tool-calls' },
          { type: 'step_start', step: 2 },
          { type: 'reasoning_delta', step: 2, reasoning: '### Step 2 Reasoning\\n\\n- second item' }
        ]
      });
      await waitFor(() => document.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length === 1);
      await waitFor(() => {
        const hosts = [...document.querySelectorAll('[data-agentic-segment-markdown="reasoning"]')];
        const reasoning = hosts[0];
        return reasoning?.textContent.includes('Step 1 Reasoning') && reasoning?.textContent.includes('Step 2 Reasoning') &&
          !reasoning?.querySelector('h3') && reasoning?.dataset?.agenticLivePlain === 'true';
      });
      const beforeAppend = window.__agenticSmokeRender.snapshot();
      window.__agenticSmokeRender.appendEvent({ type: 'recovery', step: 2, output: { reason: 'empty_response', count: 1, max: 3 } });
      window.__agenticSmokeRender.appendEvent({ type: 'step_finish', step: 2, finishReason: 'tool-calls' });
      window.__agenticSmokeRender.appendEvent({ type: 'step_start', step: 3 });
      window.__agenticSmokeRender.appendEvent({ type: 'reasoning_delta', step: 3, reasoning: '### Step 3 Reasoning\\n\\n- third item' });
      await waitFor(() => {
        const hosts = [...document.querySelectorAll('[data-agentic-segment-markdown="reasoning"]')];
        const live = [...document.querySelectorAll('[data-agentic-live-thinking="true"]')];
        const reasoning = hosts[0];
        return hosts.length === 1 && live.length === 1 &&
          reasoning?.textContent.includes('Step 2 Reasoning') && reasoning?.textContent.includes('Step 3 Reasoning') &&
          !reasoning?.querySelector('h3') && reasoning?.dataset?.agenticLivePlain === 'true';
      });
      const hosts = [...document.querySelectorAll('[data-agentic-segment-markdown="reasoning"]')];
      const live = [...document.querySelectorAll('[data-agentic-live-thinking="true"]')];
      const [reasoning] = hosts;
      const activityDetails = document.querySelector('.agentic-step-activity-details');
      const activityItems = [...document.querySelectorAll('.agentic-step-activity-item')];
      const messagesStyle = getComputedStyle(document.getElementById('agenticMessages'));
      const segmentSnapshot = {
        activityPalette: (${readAgenticActivityPalette.toString()})(),
        reasoningSegments: hosts.length,
        liveThinkingHosts: live.length,
        liveThinkingSegmentId: live[0]?.dataset?.agenticSegmentId || '',
        reasoningDetailOpenStates: hosts.map((host) => Boolean(host.closest('[data-agentic-segment-kind="reasoning"]')?.querySelector('details')?.open)),
        reasoningText: reasoning?.textContent || '',
        reasoningHasHeading: Boolean(reasoning?.querySelector('h3')),
        reasoningHasList: Boolean(reasoning?.querySelector('li')),
        reasoningLivePlain: reasoning?.dataset?.agenticLivePlain === 'true',
        reasoningChildElementCount: Number(reasoning?.childElementCount || 0),
        commandSegments: document.querySelectorAll('[data-agentic-segment-kind="command"]').length,
        modelSegments: document.querySelectorAll('[data-agentic-segment-kind="model_status"]').length,
        consoleSegments: document.querySelectorAll('.agentic-segment-console').length,
        resultSegments: document.querySelectorAll('[data-agentic-segment-kind="tool_result"]').length,
        recoverySegments: document.querySelectorAll('[data-agentic-segment-kind="recovery"]').length,
        activityGroups: document.querySelectorAll('.agentic-step-activity-group').length,
        activityOpenStates: [...document.querySelectorAll('.agentic-step-activity-group details.agentic-step-activity-details')].map((row) => row.open),
        activityText: document.querySelector('.agentic-step-activity-group')?.textContent || '',
        activityItemKinds: [...document.querySelectorAll('.agentic-step-activity-group [data-agentic-segment-kind]')].map((row) => row.getAttribute('data-agentic-segment-kind')).join('|'),
        activityDetailsBackground: getComputedStyle(activityDetails).backgroundColor,
        activityItemBackgrounds: activityItems.map((row) => getComputedStyle(row).backgroundColor),
        activityItemBorders: activityItems.map((row) => getComputedStyle(row).borderColor),
        commandText: document.querySelector('[data-agentic-segment-kind="command"]')?.textContent || '',
        modelText: document.querySelector('[data-agentic-segment-kind="model_status"]')?.textContent || '',
        consoleText: document.querySelector('.agentic-segment-console')?.textContent || '',
        resultText: document.querySelector('[data-agentic-segment-kind="tool_result"]')?.textContent || '',
        messageFontSize: Number.parseFloat(messagesStyle.fontSize),
        messageViewportWidth: innerWidth,
        messageGap: messagesStyle.rowGap,
        messagePaddingTop: messagesStyle.paddingTop,
        messageMetaMarginBottom: getComputedStyle(document.querySelector('#agenticMessages .message-meta')).marginBottom
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_spacing_smoke',
        status: 'running',
        prompt: 'assistant text spacing smoke',
        agenticEvents: [
          { type: 'text_delta', step: 1, text: '\\n\\n프로젝트 코드 분석을 시작하겠습니다. 먼저 프로젝트 구조를 파악하겠습니다.\\n\\n\\n\\n' },
          { type: 'model_step', step: 1, output: { tool_call_strategy: 'native', replay_mode: 'native', finish_reason: 'tool_calls', tool_calls: 1 } },
          { type: 'tool_start', step: 1, tool: 'list_files', callId: 'call_spacing', input: { path: 'D:\\\\study\\\\local_client' } },
          { type: 'tool_result', step: 1, tool: 'list_files', callId: 'call_spacing', output: { ok: true, content: 'package.json README.md src renderer' } },
          { type: 'step_start', step: 2 },
          { type: 'reasoning_delta', step: 2, reasoning: 'spacing reasoning' },
          { type: 'text_delta', step: 3, text: '\\n\\n프로젝트 구조와 package.json을 확인했습니다. 이제 src 디렉터리 구조와 기존 README.md를 확인하겠습니다.\\n\\n\\n\\n' }
        ]
      });
      await waitFor(() => document.querySelectorAll('#view-agentic [data-agentic-segment-kind="assistant_text"]').length === 2);
      await waitFor(() => document.querySelector('#view-agentic .agentic-step-activity-group') && document.querySelector('#view-agentic [data-agentic-segment-kind="reasoning"]'));
      const spacingTranscript = document.querySelector('#view-agentic [data-agentic-transcript-run-id="agentic_spacing_smoke"]');
      const spacingStepGroups = [...(spacingTranscript?.querySelectorAll(':scope > .agentic-transcript-step') || [])]
        .map((group) => {
          const rect = group.getBoundingClientRect();
          return {
            step: group.getAttribute('data-agentic-transcript-step') || '',
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom),
            height: Math.round(rect.height)
          };
        });
      const spacingRows = [...(spacingTranscript?.querySelectorAll(':scope > .agentic-transcript-step > .agentic-transcript-segment') || [])]
        .map((row) => {
          const rect = row.getBoundingClientRect();
          return {
            kind: row.getAttribute('data-agentic-segment-kind') || (row.hasAttribute('data-agentic-activity-group') ? 'activity' : ''),
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom),
            height: Math.round(rect.height)
          };
        });
      const spacingTextRows = spacingRows.filter((row) => row.kind === 'assistant_text');
      const spacingActivityRow = spacingRows.find((row) => row.kind === 'activity');
      const spacingReasoningRow = spacingRows.find((row) => row.kind === 'reasoning');
      const spacingHosts = [...(spacingTranscript?.querySelectorAll('[data-agentic-segment-markdown="assistant"]') || [])];
      const liveSpacingHost = spacingTranscript?.querySelector('[data-agentic-live-output="true"]');
      const liveSpacingText = liveSpacingHost?.textContent || '';
      const liveSpacingLineHeight = parseFloat(getComputedStyle(liveSpacingHost || document.body).lineHeight || '0') || 20;
      const liveSpacingRect = liveSpacingHost?.getBoundingClientRect();
      const trailingNewlineMatch = liveSpacingText.match(/\\n+$/);
      const spacingSnapshot = {
        hostCount: spacingHosts.length,
        firstAssistantText: spacingHosts[0]?.textContent || '',
        liveAssistantText: liveSpacingText,
        liveAssistantLeadingBlank: /^\\s*\\n/.test(liveSpacingText),
        liveAssistantTrailingNewlines: trailingNewlineMatch ? trailingNewlineMatch[0].length : 0,
        liveAssistantHeight: Math.round(liveSpacingRect?.height || 0),
        liveAssistantRowHeight: spacingTextRows[1]?.height || 0,
        liveAssistantLabelHeight: liveSpacingHost?.parentElement?.querySelector('.agentic-narrative-label')?.getBoundingClientRect().height || 0,
        liveAssistantLineHeight: liveSpacingLineHeight,
        gapAfterFirstText: spacingTextRows[0] && spacingActivityRow ? spacingActivityRow.top - spacingTextRows[0].bottom : null,
        gapBeforeLiveText: spacingReasoningRow && spacingTextRows[1] ? spacingTextRows[1].top - spacingReasoningRow.bottom : null,
        stepGroupGap: parseFloat(getComputedStyle(spacingTranscript || document.body).rowGap || '0'),
        stepGroupGaps: spacingStepGroups.slice(1).map((group, index) => group.top - spacingStepGroups[index].bottom),
        stepGroups: spacingStepGroups,
        rows: spacingRows
      };
      const singleNewlineMarkdownText = 'Alpha line\\nBeta line\\nGamma line';
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_single_newline_markdown_smoke',
        status: 'completed',
        prompt: 'single newline markdown render smoke',
        finalText: singleNewlineMarkdownText,
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'text_delta', step: 1, text: singleNewlineMarkdownText },
          { type: 'final_text', step: 1, text: singleNewlineMarkdownText }
        ]
      });
      const singleNewlineHost = await waitFor(() => document.querySelector('[data-agentic-transcript-run-id="agentic_single_newline_markdown_smoke"] [data-agentic-segment-markdown="assistant"]'));
      await waitFor(() => singleNewlineHost.querySelector('p br'));
      const singleNewlineParagraph = singleNewlineHost.querySelector('p');
      const singleNewlineDocument = singleNewlineHost.querySelector('.markdown-document') || singleNewlineHost;
      const singleNewlineLineHeight = parseFloat(getComputedStyle(singleNewlineParagraph || singleNewlineHost).lineHeight || '0') || 20;
      const singleNewlineSnapshot = {
        paragraphCount: singleNewlineHost.querySelectorAll('p').length,
        brCount: singleNewlineHost.querySelectorAll('br').length,
        hostWhiteSpace: getComputedStyle(singleNewlineHost).whiteSpace,
        documentWhiteSpace: getComputedStyle(singleNewlineDocument).whiteSpace,
        paragraphWhiteSpace: getComputedStyle(singleNewlineParagraph || singleNewlineHost).whiteSpace,
        paragraphHeight: Math.round(singleNewlineParagraph?.getBoundingClientRect().height || 0),
        lineHeight: singleNewlineLineHeight,
        text: singleNewlineHost.textContent || ''
      };
      const markdownWidthTransitionText = [
        '## Width transition', '',
        'Rendered text keeps the streaming width.', '',
        '- first item', '- second item', '',
        '| Item | Status |', '| --- | --- |', '| Alpha | Ready |', '',
        '| Item | Description | Owner | Status | Evidence | Notes |',
        '| --- | --- | --- | --- | --- | --- |',
        '| Alpha | markdown_width_' + 'x'.repeat(180) + ' | Team A | Ready | Local | Width regression |'
      ].join('\\n');
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_markdown_width_transition_smoke',
        status: 'running',
        prompt: 'markdown width transition smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'text_delta', step: 1, text: markdownWidthTransitionText }
        ]
      });
      const liveWidthTransitionHost = await waitFor(() => {
        const host = document.querySelector('[data-agentic-transcript-run-id="agentic_markdown_width_transition_smoke"] [data-agentic-segment-markdown="assistant"]');
        return host?.dataset?.agenticLivePlain === 'true' ? host : null;
      });
      const liveWidthTransitionWidth = Math.round(liveWidthTransitionHost.getBoundingClientRect().width);
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_markdown_width_transition_smoke',
        status: 'completed',
        prompt: 'markdown width transition smoke',
        finalText: markdownWidthTransitionText,
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'text_delta', step: 1, text: markdownWidthTransitionText },
          { type: 'final_text', step: 1, text: markdownWidthTransitionText }
        ]
      });
      const completedWidthTransitionHost = await waitFor(() => {
        const host = document.querySelector('[data-agentic-transcript-run-id="agentic_markdown_width_transition_smoke"] [data-agentic-segment-markdown="assistant"]');
        return host?.querySelector('.markdown-document > h2') && host?.querySelectorAll('.markdown-table-wrap').length === 2 ? host : null;
      });
      const completedWidthTransitionDocument = completedWidthTransitionHost.querySelector('.markdown-document');
      const completedWidthTransitionStyle = getComputedStyle(completedWidthTransitionHost);
      const widthTransitionTables = [...completedWidthTransitionDocument.querySelectorAll('.markdown-table-wrap')];
      const markdownWidthTransitionSnapshot = {
        liveHostWidth: liveWidthTransitionWidth,
        completedHostWidth: Math.round(completedWidthTransitionHost.getBoundingClientRect().width),
        documentWidth: Math.round(completedWidthTransitionDocument?.getBoundingClientRect().width || 0),
        blockWidths: [...(completedWidthTransitionDocument?.children || [])].map((block) => Math.round(block.getBoundingClientRect().width)),
        tables: widthTransitionTables.map((table) => ({
          clientWidth: table.clientWidth,
          scrollWidth: table.scrollWidth
        })),
        wideTableHeaderLines: [...widthTransitionTables[1].querySelectorAll('th')].map((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return range.getBoundingClientRect().height / parseFloat(getComputedStyle(cell).lineHeight);
        }),
        contentMaxWidth: completedWidthTransitionStyle.getPropertyValue('--markdown-content-max-width').trim(),
        proseMaxWidth: completedWidthTransitionStyle.getPropertyValue('--markdown-prose-max-width').trim()
      };
      const debugExpectedReasoning = '### Debug Stream Reasoning\\n\\n- reason chunk 1\\n- reason chunk 2';
      const debugExpectedAnswer = '## Debug Stream Answer\\n\\n- content chunk 1\\n- content chunk 2';
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_debug_stream_parity_smoke',
        status: 'completed',
        prompt: 'debug stream parity render smoke',
        finalText: debugExpectedAnswer,
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'reasoning_delta', step: 1, reasoning: '### Debug Stream Reasoning\\n\\n- reason chunk 1' },
          { type: 'reasoning_delta', step: 1, reasoning: '\\n- reason chunk 2' },
          { type: 'text_delta', step: 1, text: '## Debug Stream Answer\\n\\n- content chunk 1' },
          { type: 'text_delta', step: 1, text: '\\n- content chunk 2' },
          { type: 'final_text', step: 1, text: debugExpectedAnswer }
        ]
      });
      const debugReasoningDetails = await waitFor(() => document.querySelector('[data-agentic-segment-kind="reasoning"] .message-think-details'));
      debugReasoningDetails.querySelector('summary').click();
      await waitFor(() => {
        const text = document.getElementById('agenticMessages')?.textContent || '';
        const reasoning = document.querySelector('[data-agentic-segment-kind="reasoning"]')?.textContent || '';
        const answerHost = document.querySelector('[data-agentic-segment-kind="assistant_text"] [data-agentic-segment-markdown="assistant"]');
        return text.includes('Debug Stream Answer') &&
          text.includes('content chunk 2') &&
          reasoning.includes('reason chunk 1') &&
          reasoning.includes('reason chunk 2') &&
          document.querySelector('[data-agentic-segment-kind="reasoning"] h3') &&
          answerHost?.querySelector('h2') &&
          answerHost?.querySelector('li') &&
          document.querySelectorAll('[data-agentic-segment-kind="assistant_text"]').length === 1;
      });
      const answerHost = document.querySelector('[data-agentic-segment-kind="assistant_text"] [data-agentic-segment-markdown="assistant"]');
      const debugParitySnapshot = {
        assistantSegments: document.querySelectorAll('[data-agentic-segment-kind="assistant_text"]').length,
        assistantMarkdownHosts: document.querySelectorAll('[data-agentic-segment-markdown="assistant"]').length,
        reasoningSegments: document.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length,
        hasExpectedAnswer: (document.getElementById('agenticMessages')?.textContent || '').includes('Debug Stream Answer') &&
          (document.getElementById('agenticMessages')?.textContent || '').includes('content chunk 2'),
        hasExpectedReasoning: (document.querySelector('[data-agentic-segment-kind="reasoning"]')?.textContent || '').includes('reason chunk 2'),
        hasAnswerHeading: Boolean(answerHost?.querySelector('h2')),
        hasAnswerList: Boolean(answerHost?.querySelector('li'))
      };
      const discardedAttemptMarker = 'DISCARDED_NATIVE_ATTEMPT_MARKER';
      const committedAttemptMarker = 'COMMITTED_FALLBACK_ATTEMPT_MARKER';
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_attempt_rollback_smoke',
        status: 'running',
        prompt: 'attempt rollback render smoke',
        agenticEvents: [{ type: 'step_start', step: 1 }]
      });
      window.__agenticSmokeRender.appendEvent({ type: 'model_attempt_start', step: 1, attemptId: 'native-attempt' });
      window.__agenticSmokeRender.appendEvent({ type: 'reasoning_delta', step: 1, attemptId: 'native-attempt', reasoning: discardedAttemptMarker });
      window.__agenticSmokeRender.appendEvent({ type: 'text_delta', step: 1, attemptId: 'native-attempt', text: discardedAttemptMarker });
      await waitFor(() => (document.getElementById('agenticMessages')?.textContent || '').includes(discardedAttemptMarker));
      window.__agenticSmokeRender.appendEvent({
        type: 'model_attempt_superseded',
        step: 1,
        attemptId: 'native-attempt',
        output: { reason: 'invalid_native_tool_call', liveOutputChars: 0, liveThinkingChars: 0 }
      });
      window.__agenticSmokeRender.appendEvent({ type: 'model_attempt_start', step: 1, attemptId: 'fallback-attempt' });
      window.__agenticSmokeRender.appendEvent({ type: 'reasoning_delta', step: 1, attemptId: 'fallback-attempt', reasoning: committedAttemptMarker });
      window.__agenticSmokeRender.appendEvent({ type: 'text_delta', step: 1, attemptId: 'fallback-attempt', text: committedAttemptMarker });
      window.__agenticSmokeRender.appendEvent({ type: 'model_attempt_commit', step: 1, attemptId: 'fallback-attempt' });
      await waitFor(() => {
        const text = document.getElementById('agenticMessages')?.textContent || '';
        return text.includes(committedAttemptMarker) && !text.includes(discardedAttemptMarker);
      });
      const attemptRollbackText = document.getElementById('agenticMessages')?.textContent || '';
      const attemptRollbackSnapshot = {
        discardedRemoved: !attemptRollbackText.includes(discardedAttemptMarker),
        committedVisible: attemptRollbackText.includes(committedAttemptMarker),
        reasoningSegments: document.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length,
        assistantSegments: document.querySelectorAll('[data-agentic-segment-kind="assistant_text"]').length
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_final_duplicate_smoke',
        status: 'completed',
        prompt: 'final text duplicate render smoke',
        finalText: 'final answer body',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'text_delta', step: 1, text: 'final answer body' },
          { type: 'final_text', step: 1, text: 'final answer body' }
        ]
      });
      await waitFor(() => document.querySelectorAll('[data-agentic-segment-kind="assistant_text"]').length === 1);
      const completedSnapshot = {
        assistantSegments: document.querySelectorAll('[data-agentic-segment-kind="assistant_text"]').length,
        text: document.getElementById('agenticMessages')?.textContent || ''
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_recovered_final_smoke',
        status: 'running',
        prompt: 'recovered candidate final render smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'text_delta', step: 1, text: '프로젝트 설정 변경을 적용했습니다.' }
        ]
      });
      await waitFor(() => (document.getElementById('agenticMessages')?.textContent || '').includes('프로젝트 설정 변경을 적용했습니다.'));
      const candidateVisibleBeforeRecovery = true;
      window.__agenticSmokeRender.appendEvent({ type: 'recovery', step: 1, output: { reason: 'action_not_executed' } });
      await waitFor(() => !(document.getElementById('agenticMessages')?.textContent || '').includes('프로젝트 설정 변경을 적용했습니다.'));
      const candidateHiddenAfterRecovery = true;
      window.__agenticSmokeRender.appendEvent({ type: 'step_finish', step: 1, output: { finishReason: 'recovery' } });
      window.__agenticSmokeRender.appendEvent({ type: 'step_start', step: 2 });
      window.__agenticSmokeRender.appendEvent({ type: 'tool_result', step: 2, tool: 'write_file', output: { ok: true } });
      window.__agenticSmokeRender.appendEvent({ type: 'step_start', step: 3 });
      window.__agenticSmokeRender.appendEvent({ type: 'text_delta', step: 3, text: '설정 변경을 실제 파일에 적용하고 검증했습니다.' });
      window.__agenticSmokeRender.appendEvent({ type: 'final_text', step: 3, text: '설정 변경을 실제 파일에 적용하고 검증했습니다.' });
      await waitFor(() => {
        const text = document.getElementById('agenticMessages')?.textContent || '';
        return text.includes('설정 변경을 실제 파일에 적용하고 검증했습니다.') &&
          document.querySelectorAll('[data-agentic-segment-kind="assistant_text"]').length === 1;
      });
      const recoveredFinalSnapshot = {
        assistantSegments: document.querySelectorAll('[data-agentic-segment-kind="assistant_text"]').length,
        candidateVisibleBeforeRecovery,
        candidateHiddenAfterRecovery,
        hasSupersededCandidate: (document.getElementById('agenticMessages')?.textContent || '').includes('프로젝트 설정 변경을 적용했습니다.'),
        hasFinal: (document.getElementById('agenticMessages')?.textContent || '').includes('설정 변경을 실제 파일에 적용하고 검증했습니다.')
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_truncation_recovery_smoke',
        status: 'running',
        prompt: 'truncation recovery should retain the streamed prefix',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'text_delta', step: 1, text: 'TRUNCATED_PREFIX' },
          { type: 'recovery', step: 1, output: { reason: 'truncation' } },
          { type: 'step_start', step: 2 },
          { type: 'text_delta', step: 2, text: 'TRUNCATED_SUFFIX' }
        ]
      });
      await waitFor(() => {
        const text = document.getElementById('agenticMessages')?.textContent || '';
        return text.includes('TRUNCATED_PREFIX') && text.includes('TRUNCATED_SUFFIX');
      });
      const truncationRecoverySnapshot = {
        assistantSegments: document.querySelectorAll('[data-agentic-segment-kind="assistant_text"]').length,
        hasPrefix: (document.getElementById('agenticMessages')?.textContent || '').includes('TRUNCATED_PREFIX'),
        hasSuffix: (document.getElementById('agenticMessages')?.textContent || '').includes('TRUNCATED_SUFFIX')
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_empty_markdown_smoke',
        status: 'running',
        prompt: 'empty markdown host smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'reasoning_delta', step: 1, reasoning: '' }
        ]
      });
      await wait(180);
      const emptyMarkdownSnapshot = {
        noContentTextVisible: (document.getElementById('agenticMessages')?.textContent || '').includes('No content.'),
        noContentBoxes: [...document.querySelectorAll('#agenticMessages .empty-note')].filter((row) => String(row.textContent || '').includes('No content')).length,
        reasoningSegments: document.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length
      };
      const longFinalTail = 'LONG_FINAL_TAIL_MARKER';
      const longFinalText = 'long final answer line\\n'.repeat(7000) + longFinalTail;
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_long_final_smoke',
        status: 'completed',
        prompt: 'long final text render smoke',
        finalText: longFinalText,
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'text_delta', step: 1, text: longFinalText.slice(0, 120000) }
        ]
      });
      await waitFor(() => (document.getElementById('agenticMessages')?.textContent || '').includes(longFinalTail));
      const longFinalSnapshot = {
        textLength: (document.getElementById('agenticMessages')?.textContent || '').length,
        hasTail: (document.getElementById('agenticMessages')?.textContent || '').includes(longFinalTail)
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_live_delta_perf_smoke',
        status: 'running',
        prompt: 'live delta performance smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 }
        ]
      });
      const livePerfBefore = window.__agenticSmokeRender.snapshot();
      const livePerfTail = 'LIVE_DELTA_TAIL_MARKER';
      const livePerfChunks = Array.from({ length: 2000 }, (_, index) => {
        const suffix = index === 1999 ? livePerfTail : '';
        return 'sentence ' + String(index).padStart(4, '0') + ' keeps streaming. ' + suffix + '\\n';
      });
      for (const chunk of livePerfChunks) {
        window.__agenticSmokeRender.appendEvent({ type: 'text_delta', step: 1, text: chunk });
      }
      await waitFor(() => (document.getElementById('agenticMessages')?.textContent || '').includes(livePerfTail));
      const livePerfHost = document.querySelector('[data-agentic-live-output="true"]');
      const livePerfAfter = window.__agenticSmokeRender.snapshot();
      const liveDeltaPerformanceSnapshot = {
        chunkCount: livePerfChunks.length,
        fullRenderDelta: Number(livePerfAfter.fullRenderCount || 0) - Number(livePerfBefore.fullRenderCount || 0),
        liveAppendDelta: Number(livePerfAfter.liveOutputAppendCount || 0) - Number(livePerfBefore.liveOutputAppendCount || 0),
        hasTail: (document.getElementById('agenticMessages')?.textContent || '').includes(livePerfTail),
        liveHostPlain: livePerfHost?.dataset?.agenticLivePlain === 'true',
        childElementCount: Number(livePerfHost?.childElementCount || 0),
        textNodeCount: [...(livePerfHost?.childNodes || [])].filter((node) => node.nodeType === Node.TEXT_NODE).length,
        textLength: (document.getElementById('agenticMessages')?.textContent || '').length
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_live_reasoning_perf_smoke',
        status: 'running',
        prompt: 'live reasoning performance smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 }
        ]
      });
      const liveReasoningBefore = window.__agenticSmokeRender.snapshot();
      const liveReasoningTail = 'LIVE_REASONING_TAIL_MARKER';
      const liveReasoningChunks = Array.from({ length: 800 }, (_, index) => (
        'reasoning sentence ' + String(index).padStart(4, '0') + (index === 799 ? ' ' + liveReasoningTail : '') + '. '
      ));
      for (const chunk of liveReasoningChunks) {
        window.__agenticSmokeRender.appendEvent({ type: 'reasoning_delta', step: 1, reasoning: chunk });
      }
      await waitFor(() => (document.getElementById('agenticMessages')?.textContent || '').includes(liveReasoningTail));
      const liveReasoningHost = document.querySelector('[data-agentic-live-thinking="true"]');
      const liveReasoningAfter = window.__agenticSmokeRender.snapshot();
      const liveReasoningPerformanceSnapshot = {
        chunkCount: liveReasoningChunks.length,
        fullRenderDelta: Number(liveReasoningAfter.fullRenderCount || 0) - Number(liveReasoningBefore.fullRenderCount || 0),
        livePatchDelta: Number(liveReasoningAfter.liveThinkingPatchCount || 0) - Number(liveReasoningBefore.liveThinkingPatchCount || 0),
        hasTail: (document.getElementById('agenticMessages')?.textContent || '').includes(liveReasoningTail),
        liveHostPlain: liveReasoningHost?.dataset?.agenticLivePlain === 'true',
        childElementCount: Number(liveReasoningHost?.childElementCount || 0),
        textNodeCount: [...(liveReasoningHost?.childNodes || [])].filter((node) => node.nodeType === Node.TEXT_NODE).length
      };
      const finalReplayRunId = 'agentic_final_replay_smoke';
      const finalReplayStreamRequestId = 'agentic-final-replay-stream';
      const finalReplayMarker = 'AGENTIC_FINAL_REPLAY_MARKER';
      const countFinalReplayMarker = (value) => String(value || '').split(finalReplayMarker).length - 1;
      window.__agenticSmokeRender.renderRun({
        runId: finalReplayRunId,
        status: 'running',
        prompt: 'final replay deduplication smoke',
        agenticEvents: []
      });
      window.__agenticSmokeRender.streamEvent({
        streamRequestId: finalReplayStreamRequestId,
        agentic: { type: 'text_delta', step: 1, text: '\\n' + finalReplayMarker }
      });
      await wait(80);
      const finalReplayProgressSnapshot = window.__agenticSmokeRender.snapshot();
      window.__agenticSmokeRender.streamEvent({
        streamRequestId: finalReplayStreamRequestId,
        delta: finalReplayMarker
      });
      await wait(80);
      const finalReplayBufferedSnapshot = window.__agenticSmokeRender.snapshot();
      window.__agenticSmokeRender.streamEvent({
        streamRequestId: finalReplayStreamRequestId,
        done: true
      });
      await wait(80);
      const finalReplayDoneSnapshot = window.__agenticSmokeRender.snapshot();
      const finalReplaySnapshot = {
        progressOccurrences: countFinalReplayMarker(finalReplayProgressSnapshot.text),
        bufferedOccurrences: countFinalReplayMarker(finalReplayBufferedSnapshot.text),
        doneOccurrences: countFinalReplayMarker(finalReplayDoneSnapshot.text),
        finalText: finalReplayDoneSnapshot.finalText
      };
      const lazyDetailsMarker = 'LAZY_DETAIL_BODY_MARKER';
      const lazyDetailsOutput = 'lazy detail head '.repeat(160) + lazyDetailsMarker + ' lazy detail tail '.repeat(160);
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_lazy_detail_smoke',
        status: 'completed',
        prompt: 'lazy folded details render smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'tool_start', step: 1, tool: 'terminal', callId: 'call_lazy_terminal', input: { command: 'node big-output.js' } },
          { type: 'tool_result', step: 1, tool: 'terminal', callId: 'call_lazy_terminal', output: { ok: true, exitCode: 0, command: 'node big-output.js', stdout: lazyDetailsOutput, stderr: '' } }
        ]
      });
      await waitFor(() => document.querySelector('#agenticMessages [data-agentic-lazy-code-host]'));
      const lazyDetails = document.querySelector('#agenticMessages .agentic-step-activity-details');
      const lazyBeforeHtml = document.getElementById('agenticMessages')?.innerHTML || '';
      lazyDetails?.setAttribute('open', '');
      lazyDetails?.dispatchEvent(new Event('toggle', { bubbles: true }));
      await waitFor(() => (document.getElementById('agenticMessages')?.innerHTML || '').includes(lazyDetailsMarker));
      const lazyOpenHtml = document.getElementById('agenticMessages')?.innerHTML || '';
      lazyDetails?.removeAttribute('open');
      lazyDetails?.dispatchEvent(new Event('toggle', { bubbles: true }));
      await waitFor(() => !(document.getElementById('agenticMessages')?.innerHTML || '').includes(lazyDetailsMarker));
      const lazyClosedAgainHtml = document.getElementById('agenticMessages')?.innerHTML || '';
      const lazyDetailsSnapshot = {
        hostCount: document.querySelectorAll('#agenticMessages [data-agentic-lazy-code-host]').length,
        markerInClosedDom: lazyBeforeHtml.includes(lazyDetailsMarker),
        markerAfterOpen: lazyOpenHtml.includes(lazyDetailsMarker),
        markerAfterClose: lazyClosedAgainHtml.includes(lazyDetailsMarker),
        codeBlocksAfterClose: document.querySelectorAll('#agenticMessages [data-agentic-lazy-code-host] .agentic-segment-code').length
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_default_fold_smoke',
        status: 'running',
        prompt: 'default folded step and activity smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'reasoning_delta', step: 1, reasoning: 'live reasoning should stay folded' },
          { type: 'model_step', step: 1, output: { finish_reason: 'tool_calls', tool_calls: 1 } },
          { type: 'tool_start', step: 1, tool: 'terminal', callId: 'call_fold_live', input: { command: 'node fold-smoke.js' } },
          { type: 'tool_delta', step: 1, tool: 'terminal', callId: 'call_fold_live', output: { stream: 'stdout', text: 'live output' } }
        ]
      });
      await waitFor(() => document.querySelector('#agenticMessages .agentic-step-activity-details') && document.querySelector('#agenticMessages .message-think-details'));
      const defaultFoldSnapshot = {
        reasoningOpenStates: [...document.querySelectorAll('#agenticMessages .message-think-details')].map((row) => row.open),
        activityOpenStates: [...document.querySelectorAll('#agenticMessages .agentic-step-activity-details')].map((row) => row.open),
        openTranscriptDetails: document.querySelectorAll('#agenticMessages .agentic-transcript details[open]').length
      };

      const stickyInitialText = Array.from({ length: 240 }, (_, index) => 'sticky initial line ' + String(index).padStart(3, '0')).join('\\n');
      window.__agenticSmokeRender.resetScroll();
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_sticky_scroll_smoke',
        status: 'running',
        prompt: 'sticky scroll smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'text_delta', step: 1, text: stickyInitialText }
        ]
      });
      let stickyScrollBox = document.getElementById('agenticMessages');
      stickyScrollBox.style.height = '240px';
      stickyScrollBox.style.minHeight = '0';
      stickyScrollBox.style.maxHeight = '240px';
      window.__agenticSmokeRender.resetScroll();
      window.__agenticSmokeRender.appendEvent({ type: 'step_start', step: 2 });
      await waitFor(() => (document.getElementById('agenticMessages')?.textContent || '').includes('sticky initial line 239'));
      await wait(320);
      stickyScrollBox = document.getElementById('agenticMessages');
      stickyScrollBox.scrollTop = stickyScrollBox.scrollHeight;
      await wait(80);
      const stickyDefault = window.__agenticSmokeRender.scrollSnapshot();
      const stickyAppendText = Array.from({ length: 80 }, (_, index) => 'sticky appended line ' + String(index).padStart(3, '0')).join('\\n') + '\\nSTICKY_APPEND_TAIL';
      window.__agenticSmokeRender.appendEvent({ type: 'text_delta', step: 1, text: stickyAppendText });
      await waitFor(() => (document.getElementById('agenticMessages')?.textContent || '').includes('STICKY_APPEND_TAIL'));
      await wait(320);
      [...stickyScrollBox.children].forEach((child) => { child.style.flexShrink = '0'; });
      const pinnedGrowth = document.createElement('div');
      pinnedGrowth.dataset.agenticStickySmokeGrowth = 'pinned';
      pinnedGrowth.style.flex = '0 0 360px';
      pinnedGrowth.style.minHeight = '360px';
      stickyScrollBox.appendChild(pinnedGrowth);
      await wait(220);
      const stickyAfterAppend = window.__agenticSmokeRender.scrollSnapshot();

      stickyScrollBox.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -180 }));
      stickyScrollBox.scrollTop = Math.max(0, stickyScrollBox.scrollHeight - stickyScrollBox.clientHeight - 180);
      stickyScrollBox.dispatchEvent(new Event('scroll'));
      await wait(220);
      const stickyUserPosition = window.__agenticSmokeRender.scrollSnapshot();
      const unpinnedGrowth = document.createElement('div');
      unpinnedGrowth.dataset.agenticStickySmokeGrowth = 'unpinned';
      unpinnedGrowth.style.flex = '0 0 320px';
      unpinnedGrowth.style.minHeight = '320px';
      stickyScrollBox.appendChild(unpinnedGrowth);
      await wait(220);
      const stickyWhileUserReading = window.__agenticSmokeRender.scrollSnapshot();

      stickyScrollBox.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 180 }));
      stickyScrollBox.scrollTop = stickyScrollBox.scrollHeight;
      stickyScrollBox.dispatchEvent(new Event('scroll'));
      await waitFor(() => window.__agenticSmokeRender.scrollSnapshot().pinned === true);
      window.__agenticSmokeRender.appendEvent({ type: 'text_delta', step: 2, text: '\\nSTICKY_RESUMED_TAIL' });
      await waitFor(() => (document.getElementById('agenticMessages')?.textContent || '').includes('STICKY_RESUMED_TAIL'));
      await wait(320);
      const stickyResumed = window.__agenticSmokeRender.scrollSnapshot();
      const stickyScrollSnapshot = {
        default: stickyDefault,
        afterAppend: stickyAfterAppend,
        userPosition: stickyUserPosition,
        whileUserReading: stickyWhileUserReading,
        resumed: stickyResumed
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_progress_no_todo_smoke',
        status: 'running',
        prompt: 'progress without todo smoke',
        agenticEvents: []
      });
      await waitFor(() => readProgressPanel().activity === '실행 준비 중');
      const progressWithoutTodo = { initial: readProgressPanel() };
      const progressEvents = [
        ['stepStart', { type: 'step_start', step: 3 }, 'Step 3 · 판단 중'],
        ['modelStep', { type: 'model_step', step: 3, output: { finish_reason: 'tool_calls', tool_calls: 1 } }, '응답 분석/도구 결정'],
        ['toolStart', { type: 'tool_start', step: 3, tool: 'terminal', callId: 'call_progress_terminal', input: { command: 'npm test' } }, 'terminal 실행 중'],
        ['toolDelta', { type: 'tool_delta', step: 3, tool: 'terminal', callId: 'call_progress_terminal', output: { stream: 'stdout', text: 'running' } }, 'terminal 실행 중'],
        ['toolResult', { type: 'tool_result', step: 3, tool: 'terminal', callId: 'call_progress_terminal', output: { ok: true, exitCode: 0 } }, 'terminal 완료'],
        ['stepFinish', { type: 'step_finish', step: 3, finishReason: 'tool-calls' }, 'Step 3 완료'],
        ['failedToolStart', { type: 'tool_start', step: 4, tool: 'read_file', callId: 'call_progress_failed', input: { path: 'missing.txt' } }, 'read_file 실행 중'],
        ['failedToolResult', { type: 'tool_result', step: 4, tool: 'read_file', callId: 'call_progress_failed', output: { ok: false, error: 'missing' } }, 'read_file 실패']
      ];
      for (const [key, event, expected] of progressEvents) {
        window.__agenticSmokeRender.appendEvent(event);
        await waitFor(() => readProgressPanel().activity === expected);
        progressWithoutTodo[key] = readProgressPanel();
      }

      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_progress_todo_preservation_smoke',
        status: 'running',
        prompt: 'progress with todo preservation smoke',
        agenticEvents: [
          {
            type: 'todo_snapshot',
            step: 2,
            output: {
              todos: [
                { id: 'progress_todo_active', content: 'Keep this task in progress', status: 'in_progress' },
                { id: 'progress_todo_pending', content: 'Keep this task pending', status: 'pending' }
              ]
            }
          },
          { type: 'step_start', step: 2 }
        ]
      });
      await waitFor(() => readProgressPanel().activity === 'Step 2 · 판단 중' && readProgressPanel().todoRows === 2);
      const todoProgressBefore = readProgressPanel();
      window.__agenticSmokeRender.appendEvent({ type: 'model_step', step: 2, output: { finish_reason: 'tool_calls', tool_calls: 1 } });
      window.__agenticSmokeRender.appendEvent({ type: 'tool_start', step: 2, tool: 'search_files', callId: 'call_progress_todo', input: { query: 'progress' } });
      window.__agenticSmokeRender.appendEvent({ type: 'tool_delta', step: 2, tool: 'search_files', callId: 'call_progress_todo', output: { stream: 'stdout', text: 'working' } });
      window.__agenticSmokeRender.appendEvent({ type: 'tool_result', step: 2, tool: 'search_files', callId: 'call_progress_todo', output: { ok: true, results: [] } });
      window.__agenticSmokeRender.appendEvent({ type: 'step_finish', step: 2, finishReason: 'tool-calls' });
      await waitFor(() => readProgressPanel().activity === 'Step 2 완료');
      const todoProgressAfter = readProgressPanel();

      const terminalProgress = {};
      for (const [key, status, expected] of [
        ['waitingApproval', 'waiting_approval', '승인 대기'],
        ['completed', 'completed', '완료 판정 미확인'],
        ['failed', 'failed', '실패']
      ]) {
        window.__agenticSmokeRender.renderRun({
          runId: 'agentic_progress_terminal_' + key,
          status,
          prompt: 'terminal progress ' + key,
          agenticEvents: [{ type: 'tool_start', step: 1, tool: 'terminal', callId: 'call_terminal_' + key }]
        });
        await waitFor(() => readProgressPanel().activity === expected && readProgressPanel().badge === expected);
        terminalProgress[key] = readProgressPanel();
      }
      const progressPanelSnapshot = {
        withoutTodo: progressWithoutTodo,
        todoBefore: todoProgressBefore,
        todoAfter: todoProgressAfter,
        terminal: terminalProgress
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_failed_smoke',
        status: 'failed',
        prompt: 'failed final text render smoke',
        finalText: 'Agentic 오류: 모델이 empty_response recovery를 3회 반복했습니다.',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'reasoning_delta', step: 1, reasoning: '### Failed Step Reasoning\\n\\n- preserved reasoning' },
          { type: 'tool_start', step: 1, tool: 'read_file', callId: 'call_failed', input: { path: 'pep 8.txt' } },
          { type: 'tool_result', step: 1, tool: 'read_file', callId: 'call_failed', output: { ok: true } }
        ]
      });
      await waitFor(() => document.querySelector('[data-agentic-segment-kind="error"]')?.textContent?.includes('empty_response'));
      const failedSnapshot = {
        errorSegments: document.querySelectorAll('[data-agentic-segment-kind="error"]').length,
        reasoningSegments: document.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length,
        text: document.getElementById('agenticMessages')?.textContent || ''
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_stream_error_preservation_smoke',
        status: 'running',
        prompt: 'preserve completed steps when the stream terminates',
        liveOutput: 'partial result before failure',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'reasoning_delta', step: 1, reasoning: 'Step one reasoning remains visible' },
          { type: 'text_delta', step: 1, text: 'partial result before failure' },
          { type: 'model_step', step: 1, output: { finish_reason: 'tool_calls', tool_calls: 1 } },
          { type: 'tool_start', step: 1, tool: 'read_file', callId: 'call_stream_error', input: { path: 'README.md' } },
          { type: 'tool_result', step: 1, tool: 'read_file', callId: 'call_stream_error', output: { ok: true, content: 'read completed' } },
          { type: 'step_finish', step: 1, finishReason: 'tool-calls' },
          { type: 'step_start', step: 2 },
          { type: 'reasoning_delta', step: 2, reasoning: 'Step two reasoning remains visible' }
        ]
      });
      await waitFor(() => {
        const transcript = document.querySelector('[data-agentic-transcript-run-id="agentic_stream_error_preservation_smoke"]');
        return transcript?.querySelectorAll('[data-agentic-activity-group]').length === 1 &&
          transcript?.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length === 1 &&
          transcript?.querySelectorAll('[data-agentic-segment-kind="assistant_text"]').length === 1;
      });
      const streamErrorEvent = {
        type: 'stream_error',
        message: 'TypeError: terminated',
        output: {
          ok: false,
          status: 'failed',
          error: 'TypeError: terminated',
          name: 'TypeError',
          cause: {
            name: 'SocketError',
            code: 'UND_ERR_SOCKET',
            message: 'other side closed',
            socket: { remoteAddress: '192.168.50.20', remotePort: 1234 }
          }
        }
      };
      window.__agenticSmokeRender.appendEvent(streamErrorEvent);
      await waitFor(() => {
        const transcript = document.querySelector('[data-agentic-transcript-run-id="agentic_stream_error_preservation_smoke"]');
        const errorSegment = transcript?.querySelector('[data-agentic-segment-kind="error"]');
        const details = errorSegment?.querySelector('details');
        if (details && !details.open) {
          details.open = true;
          details.dispatchEvent(new Event('toggle'));
        }
        return errorSegment?.textContent?.includes('UND_ERR_SOCKET');
      });
      const streamErrorCompletionState = window.__agenticSmokeRender.completeRun({
        runId: 'agentic_stream_error_preservation_smoke',
        status: 'failed',
        error: 'TypeError: terminated',
        errorDetails: {
          name: 'TypeError',
          cause: {
            name: 'SocketError',
            code: 'UND_ERR_SOCKET',
            message: 'other side closed',
            socket: { remoteAddress: '192.168.50.20', remotePort: 1234 }
          }
        },
        events: [streamErrorEvent]
      });
      await waitFor(() => {
        const transcript = document.querySelector('[data-agentic-transcript-run-id="agentic_stream_error_preservation_smoke"]');
        const errorSegment = transcript?.querySelector('[data-agentic-segment-kind="error"]');
        const details = errorSegment?.querySelector('details');
        if (details && !details.open) {
          details.open = true;
          details.dispatchEvent(new Event('toggle'));
        }
        const errorText = errorSegment?.textContent || '';
        return errorText.includes('TypeError: terminated') &&
          errorText.includes('UND_ERR_SOCKET') &&
          errorText.includes('other side closed');
      });
      const streamErrorTranscript = document.querySelector('[data-agentic-transcript-run-id="agentic_stream_error_preservation_smoke"]');
      const streamErrorBoxText = streamErrorTranscript?.querySelector('[data-agentic-segment-kind="error"]')?.textContent || '';
      const streamErrorPreservationSnapshot = {
        activityGroups: streamErrorTranscript?.querySelectorAll('[data-agentic-activity-group]').length || 0,
        reasoningSegments: streamErrorTranscript?.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length || 0,
        assistantSegments: streamErrorTranscript?.querySelectorAll('[data-agentic-segment-kind="assistant_text"]').length || 0,
        resultSegments: streamErrorTranscript?.querySelectorAll('[data-agentic-segment-kind="tool_result"]').length || 0,
        errorSegments: streamErrorTranscript?.querySelectorAll('[data-agentic-segment-kind="error"]').length || 0,
        transcriptText: streamErrorTranscript?.textContent || '',
        errorText: streamErrorBoxText,
        eventTypes: streamErrorCompletionState?.eventTypes || [],
        errorContainsPriorOutput: streamErrorBoxText.includes('partial result before failure')
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_render_todo_sidebar_smoke',
        status: 'running',
        prompt: 'todo sidebar render smoke',
        agenticEvents: [
          {
            type: 'tool_result',
            step: 1,
            tool: 'todo',
            callId: 'call_todo_old',
            output: {
              ok: true,
              todos: [
                { id: 'todo_old', content: 'Fallback TODO should not win', status: 'pending' }
              ]
            }
          },
          {
            type: 'todo_snapshot',
            step: 1,
            tool: 'todo',
            callId: 'call_todo_snapshot',
            output: {
              todos: [
                { id: 'todo_1', content: 'Snapshot TODO with evidence', status: 'completed', evidence: 'smoke evidence passed' },
                { id: 'todo_2', content: 'Snapshot TODO missing evidence', status: 'completed' },
                { id: 'todo_3', content: 'Render sidebar TODO list', status: 'in_progress' },
                { id: 'todo_4', content: 'Keep visible rows compact in the sidebar', status: 'pending' },
                { id: 'todo_5', content: 'Clamp a deliberately long task title so the sidebar height stays stable while preserving the full text in the title attribute for inspection', status: 'pending' },
                { id: 'todo_6', content: 'Hidden overflow task 1', status: 'pending' },
                { id: 'todo_7', content: 'Hidden overflow task 2', status: 'pending' },
                { id: 'todo_8', content: 'Hidden overflow task 3', status: 'pending' },
                { id: 'todo_9', content: 'Hidden overflow task 4', status: 'pending' },
                { id: 'todo_10', content: 'Hidden overflow task 5', status: 'pending' }
              ]
            }
          }
        ]
      });
      await waitFor(() => {
        const panel = document.querySelector('#view-agentic [data-agentic-todo-inspector]');
        const text = panel?.textContent || '';
        return text.includes('Snapshot TODO with evidence') &&
          text.includes('Render sidebar TODO list') &&
          panel?.querySelectorAll('.agentic-todo-row').length === 10 &&
          !panel?.querySelector('details.agentic-todo-row') &&
          !panel?.querySelector('[data-agentic-inspector-section]');
      });
      const todoSnapshot = {
        panelPresent: Boolean(document.querySelector('#view-agentic [data-agentic-todo-inspector]')),
        docsPanelPresent: Boolean(document.querySelector('#view-agentic .agentic-docs-card')),
        gitSummaryPresent: Boolean(document.querySelector('#view-agentic [data-agentic-git-summary]')),
        collapseTogglePresent: Boolean(document.querySelector('#view-agentic [data-agentic-todo-inspector] [data-agentic-inspector-section]')),
        detailsRows: document.querySelectorAll('#view-agentic [data-agentic-todo-inspector] details.agentic-todo-row').length,
        statusRows: document.querySelectorAll('#view-agentic [data-agentic-todo-inspector] .agentic-todo-state').length,
        progressText: document.querySelector('#view-agentic [data-agentic-todo-inspector] [data-agentic-todo-summary]')?.textContent || '',
        todoRows: document.querySelectorAll('#view-agentic [data-agentic-todo-inspector] .agentic-todo-list > .agentic-todo-row').length,
        itemRows: document.querySelectorAll('#view-agentic [data-agentic-todo-inspector] .agentic-todo-row').length,
        moreRows: document.querySelectorAll('#view-agentic [data-agentic-todo-inspector] .agentic-todo-more-row').length,
        hiddenCount: document.querySelector('#view-agentic [data-agentic-todo-inspector] .agentic-todo-more-row')?.dataset?.agenticTodoHiddenCount || '',
        visibleCount: document.querySelector('#view-agentic [data-agentic-todo-inspector] .agentic-todo-list')?.dataset?.agenticTodoVisibleCount || '',
        totalCount: document.querySelector('#view-agentic [data-agentic-todo-inspector] .agentic-todo-list')?.dataset?.agenticTodoTotalCount || '',
        overflowY: getComputedStyle(document.querySelector('#view-agentic [data-agentic-todo-inspector] .agentic-todo-list')).overflowY,
        evidenceRows: document.querySelectorAll('#view-agentic [data-agentic-todo-inspector] .agentic-todo-evidence').length,
        missingEvidenceRows: document.querySelectorAll('#view-agentic [data-agentic-todo-inspector] .agentic-todo-evidence.missing').length,
        text: document.querySelector('#view-agentic [data-agentic-todo-inspector]')?.textContent || ''
      };
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-followup-thread',
        selectedRunId: 'agentic_followup_second_run',
        activeRunId: 'agentic_followup_first_run',
        running: false,
        runs: [
          {
            runId: 'agentic_followup_second_run',
            threadId: 'agentic-followup-thread',
            status: 'completed',
            prompt: 'follow-up instruction with todo add',
            finalText: 'follow-up answer should render',
            agenticEvents: [
              {
                type: 'todo_snapshot',
                step: 1,
                tool: 'todo',
                callId: 'call_followup_todo',
                output: {
                  todos: [
                    { id: 'todo_followup', content: 'Follow-up TODO should appear in sidebar', status: 'in_progress' }
                  ]
                }
              }
            ]
          },
          {
            runId: 'agentic_followup_first_run',
            threadId: 'agentic-followup-thread',
            status: 'completed',
            prompt: 'first completed instruction',
            finalText: 'first answer should stay out while follow-up is selected',
            agenticEvents: [
              {
                type: 'todo_snapshot',
                step: 1,
                tool: 'todo',
                callId: 'call_first_todo',
                output: {
                  todos: [
                    { id: 'todo_first', content: 'First-run TODO should not own sidebar after follow-up', status: 'completed', evidence: 'first run done' }
                  ]
                }
              }
            ]
          }
        ]
      });
      await waitFor(() => {
        const panelText = document.querySelector('#view-agentic [data-agentic-todo-inspector]')?.textContent || '';
        const messageText = document.getElementById('agenticMessages')?.textContent || '';
        return panelText.includes('Follow-up TODO should appear in sidebar') &&
          messageText.includes('follow-up answer should render') &&
          !panelText.includes('First-run TODO should not own sidebar after follow-up');
      });
      const todoFollowupSelectionSnapshot = {
        panelText: document.querySelector('#view-agentic [data-agentic-todo-inspector]')?.textContent || '',
        messageText: document.getElementById('agenticMessages')?.textContent || ''
      };
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-current-thread-selected',
        selectedRunId: 'agentic_current_second_run',
        activeRunId: '',
        running: false,
        runs: [
          {
            runId: 'agentic_current_first_run',
            threadId: 'agentic-current-thread-selected',
            status: 'completed',
            prompt: 'first current-thread prompt should remain',
            finalText: 'first current-thread answer should remain after completion'
          },
          {
            runId: 'agentic_current_second_run',
            threadId: 'agentic-current-thread-selected',
            status: 'completed',
            prompt: 'second current-thread prompt should render',
            finalText: 'second current-thread answer should render'
          }
        ]
      });
      await waitFor(() => {
        const text = document.getElementById('agenticMessages')?.textContent || '';
        return text.includes('first current-thread answer should remain after completion') &&
          text.includes('second current-thread answer should render');
      });
      const currentThreadSelectedSnapshot = {
        messageText: document.getElementById('agenticMessages')?.textContent || ''
      };
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-current-thread',
        selectedRunId: '',
        activeRunId: '',
        running: false,
        runs: [
          {
            runId: 'agentic_history_old_run',
            threadId: 'agentic-old-thread',
            status: 'completed',
            prompt: 'old history prompt should stay only in sidebar',
            finalText: 'old history answer should not render in current conversation'
          },
          {
            runId: 'agentic_history_current_run',
            threadId: 'agentic-current-thread',
            status: 'completed',
            prompt: 'current thread prompt should render',
            finalText: 'current thread answer should render'
          }
        ]
      });
      await waitFor(() => {
        const text = document.getElementById('agenticMessages')?.textContent || '';
        return text.includes('current thread answer should render') &&
          !text.includes('old history answer should not render');
      });
      const historyCurrentThreadSnapshot = {
        messageText: document.getElementById('agenticMessages')?.textContent || '',
        runListText: document.querySelector('#view-agentic .agentic-run-list')?.textContent || ''
      };
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-new-empty-thread',
        selectedRunId: '',
        activeRunId: '',
        running: false,
        runs: [
          {
            runId: 'agentic_history_old_run',
            threadId: 'agentic-old-thread',
            status: 'completed',
            prompt: 'old history prompt should stay only in sidebar',
            finalText: 'old history answer should not render in empty new chat'
          },
          {
            runId: 'agentic_history_current_run',
            threadId: 'agentic-current-thread',
            status: 'completed',
            prompt: 'current thread prompt should stay out of empty new chat',
            finalText: 'current thread answer should stay out of empty new chat'
          }
        ]
      });
      await waitFor(() => {
        const text = document.getElementById('agenticMessages')?.textContent || '';
        const listText = document.querySelector('#view-agentic .agentic-run-list')?.textContent || '';
        return text.includes('workspace를 선택하고 작업을 입력한 뒤 agent를 실행하세요.') &&
          listText.includes('old history prompt should stay only in sidebar') &&
          listText.includes('current thread prompt should stay out of empty new chat') &&
          !text.includes('old history answer should not render in empty new chat') &&
          !text.includes('current thread answer should stay out of empty new chat');
      });
      const historyNewChatSnapshot = {
        messageText: document.getElementById('agenticMessages')?.textContent || '',
        runListText: document.querySelector('#view-agentic .agentic-run-list')?.textContent || ''
      };
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-new-empty-thread',
        selectedRunId: 'agentic_history_old_run',
        activeRunId: '',
        running: false,
        runs: [
          {
            runId: 'agentic_history_old_run',
            threadId: 'agentic-old-thread',
            status: 'completed',
            prompt: 'selected old history prompt should render',
            finalText: 'selected old history answer should render'
          },
          {
            runId: 'agentic_history_current_run',
            threadId: 'agentic-current-thread',
            status: 'completed',
            prompt: 'unselected current prompt should stay hidden',
            finalText: 'unselected current answer should stay hidden'
          }
        ]
      });
      await waitFor(() => {
        const text = document.getElementById('agenticMessages')?.textContent || '';
        return text.includes('selected old history answer should render') &&
          !text.includes('unselected current answer should stay hidden');
      });
      const historySelectedSnapshot = {
        messageText: document.getElementById('agenticMessages')?.textContent || '',
        activeItems: document.querySelectorAll('#view-agentic .agentic-run-item.active').length
      };
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-cancel-thread',
        selectedRunId: 'agentic_cancel_run',
        activeRunId: 'agentic_cancel_run',
        running: true,
        runs: [
          {
            runId: 'agentic_cancel_run',
            threadId: 'agentic-cancel-thread',
            status: 'running',
            prompt: 'cancel preservation prompt',
            liveOutput: 'partial answer before cancel',
            liveThinking: 'partial thinking before cancel',
            agenticEvents: [
              { type: 'step_start', step: 1, message: 'cancel step started' },
              { type: 'text_delta', step: 1, text: 'partial answer before cancel' }
            ]
          }
        ]
      });
      await waitFor(() => {
        const text = document.getElementById('agenticMessages')?.textContent || '';
        return text.includes('partial answer before cancel');
      });
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-cancel-thread',
        selectedRunId: 'agentic_cancel_run',
        activeRunId: '',
        running: false,
        runs: [
          {
            runId: 'agentic_cancel_run',
            threadId: 'agentic-cancel-thread',
            status: 'cancelled',
            prompt: 'cancel preservation prompt',
            error: 'client_disconnected'
          }
        ]
      });
      await waitFor(() => {
        const text = document.getElementById('agenticMessages')?.textContent || '';
        return text.includes('partial answer before cancel') && text.includes('client_disconnected');
      });
      const cancelPreservationSnapshot = {
        messageText: document.getElementById('agenticMessages')?.textContent || ''
      };
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_error_group_smoke',
        status: 'failed',
        prompt: 'group retained loop errors',
        finalText: 'failed final summary',
        error: 'terminal run failure',
        agenticEvents: [
          { type: 'step_start', step: 4 },
          { type: 'runtime_retry', step: 4, message: 'first loop failure', output: { status: 'retrying', code: 'retry_one' } },
          { type: 'runtime_retry', step: 4, message: 'second <span data-error-injection="true">loop</span> failure', output: { status: 'retrying', code: 'retry_two' } },
          { type: 'runtime_error', step: 4, message: 'terminal loop failure', output: { status: 'failed', code: 'retry_terminal' } },
          { type: 'model_step', step: 4, output: { finishReason: 'tool_calls' } },
          { type: 'step_start', step: 5 },
          { type: 'run_error', message: 'cancel summary', output: { status: 'failed', code: 'cancelled' } }
        ],
        errorLog: [
          { step: 5, type: 'stream_error', message: 'later step failure', output: { status: 'retrying', code: 'socket_closed' } }
        ]
      });
      await waitFor(() => document.querySelectorAll('[data-agentic-error-group]').length === 3);
      const errorGroups = [...document.querySelectorAll('[data-agentic-error-group]')];
      const step4ErrorGroup = document.querySelector('[data-agentic-error-group="step:4"]');
      const step5ErrorGroup = document.querySelector('[data-agentic-error-group="step:5"]');
      const runErrorGroup = document.querySelector('[data-agentic-error-group="run"]');
      const errorGroupsClosedByDefault = errorGroups.every((group) => group.querySelector('details')?.open === false);
      const step4Details = step4ErrorGroup?.querySelector('details');
      const runDetails = runErrorGroup?.querySelector('details');
      if (step4Details) {
        step4Details.open = true;
        step4Details.dispatchEvent(new Event('toggle'));
      }
      if (runDetails) {
        runDetails.open = true;
        runDetails.dispatchEvent(new Event('toggle'));
      }
      await waitFor(() => step4ErrorGroup?.querySelectorAll('[data-agentic-error-item] .agentic-segment-code').length === 3);
      await waitFor(() => runErrorGroup?.querySelectorAll('[data-agentic-error-item] .agentic-segment-code').length === 3);
      const step4ActivityGroup = document.querySelector('[data-agentic-activity-group]');
      const errorGroupSnapshot = {
        groups: errorGroups.length,
        step4Count: step4ErrorGroup?.getAttribute('data-agentic-error-count') || '',
        step5Count: step5ErrorGroup?.getAttribute('data-agentic-error-count') || '',
        runCount: runErrorGroup?.getAttribute('data-agentic-error-count') || '',
        allClosed: errorGroupsClosedByDefault,
        step4Title: step4ErrorGroup?.querySelector('.agentic-segment-title')?.textContent || '',
        step5Title: step5ErrorGroup?.querySelector('.agentic-segment-title')?.textContent || '',
        runTitle: runErrorGroup?.querySelector('.agentic-segment-title')?.textContent || '',
        step4Entries: step4ErrorGroup?.querySelectorAll('[data-agentic-error-item]').length || 0,
        step4Statuses: [...(step4ErrorGroup?.querySelectorAll('.agentic-error-group-item-head .pill') || [])]
          .map((pill) => pill.textContent || ''),
        step4EntryTexts: [...(step4ErrorGroup?.querySelectorAll('[data-agentic-error-item] .agentic-segment-code') || [])]
          .map((entry) => entry.textContent || ''),
        step4BeforeActivity: Boolean(step4ErrorGroup && step4ActivityGroup && (
          step4ErrorGroup.compareDocumentPosition(step4ActivityGroup) & Node.DOCUMENT_POSITION_FOLLOWING
        )),
        step5Status: step5ErrorGroup?.querySelector('.agentic-error-group-item-head .pill')?.textContent || '',
        runEntries: runErrorGroup?.querySelectorAll('[data-agentic-error-item]').length || 0,
        runText: runErrorGroup?.textContent || '',
        injectedElements: step4ErrorGroup?.querySelectorAll('[data-error-injection]').length || 0,
        step4Text: step4ErrorGroup?.textContent || '',
        standaloneErrorCards: document.querySelectorAll('.agentic-segment-error:not(.agentic-error-group)').length
      };
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-thinking-history-merge-thread',
        selectedRunId: 'agentic_thinking_history_merge_run',
        activeRunId: 'agentic_thinking_history_merge_run',
        running: true,
        runs: [
          {
            runId: 'agentic_thinking_history_merge_run',
            threadId: 'agentic-thinking-history-merge-thread',
            status: 'running',
            prompt: 'thinking history merge smoke',
            liveThinking: 'AB',
            agenticEvents: [
              { type: 'reasoning_delta', step: 1, reasoning: 'AB' }
            ]
          }
        ]
      });
      await waitFor(() => String(document.querySelector('[data-agentic-segment-markdown="reasoning"]')?.textContent || '').trim() === 'AB');
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-thinking-history-merge-thread',
        selectedRunId: 'agentic_thinking_history_merge_run',
        activeRunId: '',
        running: false,
        runs: [
          {
            runId: 'agentic_thinking_history_merge_run',
            threadId: 'agentic-thinking-history-merge-thread',
            status: 'completed',
            prompt: 'thinking history merge smoke',
            liveThinking: 'AB',
            agenticEvents: [
              { type: 'reasoning_delta', step: 1, reasoning: 'A' },
              { type: 'reasoning_delta', step: 1, reasoning: 'B' }
            ]
          }
        ]
      });
      await waitFor(() => document.querySelector('[data-agentic-segment-markdown="reasoning"]'));
      const thinkingHistoryMergeSnapshot = {
        text: String(document.querySelector('[data-agentic-segment-markdown="reasoning"]')?.textContent || '').trim(),
        reasoningSegments: document.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length
      };
      const layoutTodos = Array.from({ length: 10 }, (_, index) => ({
        id: 'layout_todo_' + index,
        status: index === 0 ? 'in_progress' : index === 1 ? 'done' : 'pending',
        content: 'Layout TODO row ' + (index + 1) + ' with a moderately long line for sidebar sizing',
        evidence: index === 1 ? 'layout evidence passed' : ''
      }));
      const layoutRuns = Array.from({ length: 16 }, (_, index) => ({
        runId: 'agentic_layout_run_' + index,
        threadId: index === 0 ? 'agentic-layout-thread' : 'agentic-layout-thread-' + index,
        status: index === 0 ? 'running' : 'completed',
        prompt: 'layout history item ' + String(index + 1).padStart(2, '0') + ' with a long title that should stay in one compact row',
        finalText: 'layout answer ' + (index + 1),
        agenticEvents: index === 0 ? [{ type: 'todo_snapshot', output: { todos: layoutTodos } }] : []
      }));
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-layout-thread',
        selectedRunId: 'agentic_layout_run_0',
        activeRunId: 'agentic_layout_run_0',
        running: true,
        runs: layoutRuns
      });
      await waitFor(() => document.querySelectorAll('#view-agentic .agentic-run-item').length >= layoutRuns.length);
      const rectSnapshot = (selector) => {
        const el = document.querySelector(selector);
        const rect = el?.getBoundingClientRect?.();
        return rect ? {
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        } : null;
      };
      const runList = document.querySelector('#view-agentic .agentic-run-list');
      const runPanel = document.querySelector('#view-agentic .agentic-inbox-runs');
      const sidebar = document.querySelector('#view-agentic [data-agentic-task-inbox]');
      const firstRunItem = document.querySelector('#view-agentic .agentic-run-item');
      const runHistoryLayoutSnapshot = {
        tasksPanelOpen: !document.querySelector('#view-agentic [data-agentic-todo-inspector] .agentic-todo-list')?.hasAttribute('hidden'),
        sidebarPresent: Boolean(sidebar),
        inspectorPresent: Boolean(document.querySelector('#view-agentic [data-agentic-work-inspector]')),
        sidebar: rectSnapshot('#view-agentic [data-agentic-task-inbox]'),
        workspace: rectSnapshot('#view-agentic .agentic-inbox-workspace'),
        todo: rectSnapshot('#view-agentic [data-agentic-todo-inspector]'),
        runPanel: rectSnapshot('#view-agentic .agentic-inbox-runs'),
        runList: rectSnapshot('#view-agentic .agentic-run-list'),
        firstRunItem: rectSnapshot('#view-agentic .agentic-run-item'),
        runPanelHeightStyle: getComputedStyle(runPanel).height,
        runPanelOverflow: getComputedStyle(runPanel).overflow,
        runListAlignContent: getComputedStyle(runList).alignContent,
        runListGridAutoRows: getComputedStyle(runList).gridAutoRows,
        runListOverflowY: getComputedStyle(runList).overflowY,
        runListScrollHeight: Math.round(runList?.scrollHeight || 0),
        runListClientHeight: Math.round(runList?.clientHeight || 0),
        sidebarOverflowY: getComputedStyle(sidebar).overflowY,
        sidebarScrollHeight: Math.round(sidebar?.scrollHeight || 0),
        sidebarClientHeight: Math.round(sidebar?.clientHeight || 0),
        runItemCount: document.querySelectorAll('#view-agentic .agentic-run-item[data-agentic-run-id]').length,
        gridTemplateRows: getComputedStyle(sidebar).gridTemplateRows
      };
      return {
        ok: true,
        beforeAppend,
        ...segmentSnapshot,
        debugParitySnapshot,
        attemptRollbackSnapshot,
        completedSnapshot,
        recoveredFinalSnapshot,
        truncationRecoverySnapshot,
        emptyMarkdownSnapshot,
        spacingSnapshot,
        singleNewlineSnapshot,
        markdownWidthTransitionSnapshot,
        longFinalSnapshot,
        liveDeltaPerformanceSnapshot,
        liveReasoningPerformanceSnapshot,
        finalReplaySnapshot,
        lazyDetailsSnapshot,
        defaultFoldSnapshot,
        stickyScrollSnapshot,
        progressPanelSnapshot,
        failedSnapshot,
        streamErrorPreservationSnapshot,
        todoSnapshot,
        todoFollowupSelectionSnapshot,
        currentThreadSelectedSnapshot,
        historyCurrentThreadSnapshot,
        historyNewChatSnapshot,
        historySelectedSnapshot,
        cancelPreservationSnapshot,
        errorGroupSnapshot,
        thinkingHistoryMergeSnapshot,
        commandUiSnapshot,
        agenticPromptAutoGrowSnapshot,
        runHistoryLayoutSnapshot
      };
    })();
  `;
}

function buildActivityThemeRenderExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const startedAt = Date.now();
      while (!(window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown)) {
        if (Date.now() - startedAt > 10000) throw new Error('activity_theme_render_timeout');
        await wait(80);
      }
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_activity_theme_smoke',
        status: 'completed',
        prompt: 'activity theme smoke',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'model_step', step: 1, output: { finish_reason: 'tool_calls', tool_calls: 1 } },
          { type: 'tool_start', step: 1, tool: 'read_file', callId: 'call_theme', input: { path: 'README.md' } },
          { type: 'tool_delta', step: 1, tool: 'terminal', callId: 'call_theme_console', output: { stream: 'stdout', text: 'activity theme output' } },
          { type: 'tool_result', step: 1, tool: 'read_file', callId: 'call_theme', output: { ok: true, content: 'done' } },
          { type: 'step_finish', step: 1, finishReason: 'tool-calls' }
        ]
      });
      await wait(80);
      const details = document.querySelector('.agentic-step-activity-details');
      if (!details) throw new Error('activity_theme_details_missing');
      details.open = true;
      const items = [...details.querySelectorAll('.agentic-step-activity-item')];
      return {
        title: document.title,
        url: location.href,
        detailsBackground: getComputedStyle(details).backgroundColor,
        activityPalette: (${readAgenticActivityPalette.toString()})(),
        itemBackgrounds: items.map((row) => getComputedStyle(row).backgroundColor),
        itemBorders: items.map((row) => getComputedStyle(row).borderColor),
        visibleItems: items.filter((row) => {
          const rect = row.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        }).length
      };
    })();
  `;
}

function buildDarkSurfaceAuditExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 15000) => {
        const startedAt = Date.now();
        while (Date.now() - startedAt < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await wait(80);
        }
        throw new Error('dark_surface_audit_timeout:' + label);
      };
      await waitFor('hooks', () => window.__chatSmokeRender && window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown);

      const parseColor = (value) => {
        const parts = String(value || '').match(/[\\d.]+/g)?.map(Number) || [];
        return { r: parts[0] || 0, g: parts[1] || 0, b: parts[2] || 0, a: parts.length > 3 ? parts[3] : 1 };
      };
      const composite = (foreground, background) => {
        const alpha = foreground.a + background.a * (1 - foreground.a);
        if (!alpha) return { r: 0, g: 0, b: 0, a: 0 };
        return {
          r: (foreground.r * foreground.a + background.r * background.a * (1 - foreground.a)) / alpha,
          g: (foreground.g * foreground.a + background.g * background.a * (1 - foreground.a)) / alpha,
          b: (foreground.b * foreground.a + background.b * background.a * (1 - foreground.a)) / alpha,
          a: alpha
        };
      };
      const effectiveBackground = (element) => {
        let result = parseColor(getComputedStyle(element).backgroundColor);
        let parent = element.parentElement;
        while (result.a < 0.999 && parent) {
          result = composite(result, parseColor(getComputedStyle(parent).backgroundColor));
          parent = parent.parentElement;
        }
        return result.a < 0.999 ? composite(result, { r: 12, g: 17, b: 24, a: 1 }) : result;
      };
      const luminance = (color) => {
        const channel = (value) => {
          const normalized = value / 255;
          return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
      };
      const labelFor = (element) => element.id
        ? '#' + element.id
        : element.tagName.toLowerCase() + [...element.classList].slice(0, 4).map((name) => '.' + name).join('');
      const audit = (root) => [root, ...root.querySelectorAll('*')].flatMap((element) => {
        if (element.matches('img, canvas, svg, video')) return [];
        const style = getComputedStyle(element);
        const ownBackground = parseColor(style.backgroundColor);
        const rect = element.getBoundingClientRect();
        if (
          ownBackground.a < 0.15
          || style.display === 'none'
          || style.visibility === 'hidden'
          || Number(style.opacity || 1) < 0.15
          || rect.width * rect.height < 1600
          || rect.right <= 0
          || rect.bottom <= 0
          || rect.left >= innerWidth
          || rect.top >= innerHeight
        ) return [];
        const effective = effectiveBackground(element);
        if (luminance(effective) < 0.5) return [];
        return [{
          label: labelFor(element),
          background: style.backgroundColor,
          effectiveBackground: 'rgb(' + [effective.r, effective.g, effective.b].map(Math.round).join(', ') + ')',
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        }];
      });

      document.querySelector('[data-view="workspace"]')?.click();
      await waitFor('workspace', () => document.body.dataset.activeView === 'workspace');
      window.__chatSmokeRender.renderConversation({
        threadId: 'dark-surface-audit-chat',
        messages: [{
          id: 'dark-surface-audit-answer',
          role: 'assistant',
          content: '# Dark surface audit\\n\\nCitation [D1].',
          created_at: Date.now(),
          rag_trace: { included_hits: [{ citation_id: 'D1', source_uri: 'wiki:audit/source.md', title: 'Audit source' }] }
        }]
      });
      await wait(120);
      const chat = audit(document.getElementById('view-workspace'));
      const citationPayload = {
        citationId: 'D1',
        citation: { citation_id: 'D1', source_uri: 'wiki:audit/source.md', title: 'Audit source', start_line: 1, end_line: 4 },
        doc: { path: 'wiki/audit/source.md', title: 'Audit source', body_markdown: '# Audit source\\n\\n| Key | Value |\\n| --- | --- |\\n| Theme | Dark |' }
      };
      window.__chatSmokeRender.showCitationModal(citationPayload);
      const citationModal = await waitFor('citation_modal', () => document.getElementById('chatCitationModal'));
      await wait(120);
      const paletteProbe = document.createElement('span');
      paletteProbe.hidden = true;
      document.body.append(paletteProbe);
      paletteProbe.style.backgroundColor = 'var(--v3-surface)';
      const surfaceBackground = getComputedStyle(paletteProbe).backgroundColor;
      paletteProbe.style.backgroundColor = 'var(--v3-surface-soft)';
      const softSurfaceBackground = getComputedStyle(paletteProbe).backgroundColor;
      paletteProbe.remove();
      const citation = {
        surfaceBackground,
        softSurfaceBackground,
        cardBackground: getComputedStyle(citationModal.querySelector('.chat-citation-modal-card')).backgroundColor,
        bodyBackground: getComputedStyle(citationModal.querySelector('.chat-citation-modal-body')).backgroundColor,
        metaBackgrounds: [...citationModal.querySelectorAll('.chat-citation-meta > div')].map((row) => getComputedStyle(row).backgroundColor),
        brightSurfaces: audit(citationModal)
      };
      citationModal.querySelector('[data-chat-citation-close]')?.click();

      document.querySelector('[data-view="agentic"]')?.click();
      await waitFor('agentic', () => document.body.dataset.activeView === 'agentic');
      window.__agenticSmokeRender.renderRun({
        runId: 'dark-surface-audit-agentic',
        status: 'completed',
        prompt: 'dark surface audit',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'tool_start', step: 1, tool: 'read_file', callId: 'audit-call', input: { path: 'README.md' } },
          { type: 'tool_result', step: 1, tool: 'read_file', callId: 'audit-call', output: { ok: true, content: 'done' } },
          { type: 'step_finish', step: 1, finishReason: 'tool-calls' }
        ]
      });
      const activity = await waitFor('activity', () => document.querySelector('.agentic-step-activity-details'));
      activity.open = true;
      await wait(80);
      const agentic = audit(document.getElementById('view-agentic'));

      document.querySelector('[data-view="knowledge"]')?.click();
      await waitFor('knowledge', () => document.body.dataset.activeView === 'knowledge');
      await wait(120);
      const knowledge = audit(document.getElementById('view-knowledge'));

      document.querySelector('[data-view="admin"]')?.click();
      await waitFor('admin', () => document.body.dataset.activeView === 'admin');
      await wait(120);
      const admin = audit(document.getElementById('view-admin'));

      document.querySelector('[data-view="workspace"]')?.click();
      await waitFor('workspace_final', () => document.body.dataset.activeView === 'workspace');
      window.__chatSmokeRender.showCitationModal(citationPayload);
      await waitFor('citation_modal_final', () => {
        const modal = document.getElementById('chatCitationModal');
        return modal && !modal.hidden ? modal : null;
      });
      await wait(80);

      return { title: document.title, url: location.href, chat, citation, agentic, knowledge, admin };
    })();
  `;
}

function buildErrorGroupRenderExpression() {
  const { captureErrorDiagnostics } = require('../src/errorDiagnostics');
  const cause = Object.assign(new Error('Invalid EOF state'), { code: 'HPE_INVALID_EOF_STATE' });
  cause.stack = 'HTTPParserError: Invalid EOF state\n    at onHttpSocketEnd (D:/app/node_modules/undici/client-h1.js:946:18)';
  const error = Object.assign(new Error('first loop failure', { cause }), { code: 'retry_one' });
  const diagnostics = captureErrorDiagnostics(error, {
    currentFunction: 'consumeUpstreamLlmResponse', callerFunction: 'execute',
    sourceFile: 'src/upstreamLlmClient.ts', phase: 'response_body_read', step: 4,
    runId: 'agentic_error_group_smoke', sessionId: 'diagnostic-session', model: 'smoke-model',
    previousExecution: { functionName: 'registry.execute', tool: 'read_file', callId: 'previous-read', outcome: 'completed' },
    executionHistory: [{ type: 'tool_result', step: 3, tool: 'read_file', callId: 'previous-read', outcome: 'completed' }],
    transport: { response: { 'content-encoding': 'gzip', 'transfer-encoding': 'chunked', 'x-request-id': 'upstream-42' }, receivedBytes: 66041, receivedEvents: 14, finishReason: '', doneSeen: false, toolCalls: [{ name: 'write_file', argumentsCharacters: 60000, argumentsComplete: false }] }
  });
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (predicate, timeoutMs = 10000, stepMs = 80) => {
        const startedAt = Date.now();
        while (Date.now() - startedAt < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + predicate.toString());
      };
      await waitFor(() => window.__agenticSmokeRender);
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_error_group_smoke',
        status: 'failed',
        prompt: 'group retained loop errors',
        finalText: 'failed final summary',
        error: 'terminal run failure',
        agenticEvents: [
          { type: 'step_start', step: 4 },
          { type: 'runtime_retry', step: 4, message: 'first loop failure', output: { status: 'retrying', code: 'retry_one', errorDetails: ${JSON.stringify(diagnostics)} } },
          { type: 'runtime_retry', step: 4, message: 'second <span data-error-injection="true">loop</span> failure', output: { status: 'retrying', code: 'retry_two' } },
          { type: 'runtime_error', step: 4, message: 'terminal loop failure', output: { status: 'failed', code: 'retry_terminal' } },
          { type: 'model_step', step: 4, output: { finishReason: 'tool_calls' } },
          { type: 'step_start', step: 5 },
          { type: 'run_error', message: 'cancel summary', output: { status: 'failed', code: 'cancelled' } }
        ],
        errorLog: [
          { step: 5, type: 'stream_error', message: 'later step failure', output: { status: 'retrying', code: 'socket_closed' } }
        ]
      });
      await waitFor(() => document.querySelectorAll('[data-agentic-error-group]').length === 3);
      const errorGroups = [...document.querySelectorAll('[data-agentic-error-group]')];
      const step4ErrorGroup = document.querySelector('[data-agentic-error-group="step:4"]');
      const step5ErrorGroup = document.querySelector('[data-agentic-error-group="step:5"]');
      const runErrorGroup = document.querySelector('[data-agentic-error-group="run"]');
      const errorGroupsClosedByDefault = errorGroups.every((group) => group.querySelector('details')?.open === false);
      const step4Details = step4ErrorGroup?.querySelector('details');
      const runDetails = runErrorGroup?.querySelector('details');
      if (step4Details) {
        step4Details.querySelector('summary').click();
      }
      if (runDetails) {
        runDetails.querySelector('summary').click();
      }
      await waitFor(() => step4ErrorGroup?.querySelectorAll('[data-agentic-error-item] .agentic-segment-code').length === 3);
      await waitFor(() => runErrorGroup?.querySelectorAll('[data-agentic-error-item] .agentic-segment-code').length === 3);
      const step4ActivityGroup = document.querySelector('[data-agentic-activity-group]');
      return {
        ok: true,
        errorGroupSnapshot: {
          groups: errorGroups.length,
          step4Count: step4ErrorGroup?.getAttribute('data-agentic-error-count') || '',
          step5Count: step5ErrorGroup?.getAttribute('data-agentic-error-count') || '',
          runCount: runErrorGroup?.getAttribute('data-agentic-error-count') || '',
          allClosed: errorGroupsClosedByDefault,
          step4Title: step4ErrorGroup?.querySelector('.agentic-segment-title')?.textContent || '',
          step5Title: step5ErrorGroup?.querySelector('.agentic-segment-title')?.textContent || '',
          runTitle: runErrorGroup?.querySelector('.agentic-segment-title')?.textContent || '',
          step4Entries: step4ErrorGroup?.querySelectorAll('[data-agentic-error-item]').length || 0,
          step4Statuses: [...(step4ErrorGroup?.querySelectorAll('.agentic-error-group-item-head .pill') || [])]
            .map((pill) => pill.textContent || ''),
          step4EntryTexts: [...(step4ErrorGroup?.querySelectorAll('[data-agentic-error-item] .agentic-segment-code') || [])]
            .map((entry) => entry.textContent || ''),
          step4BeforeActivity: Boolean(step4ErrorGroup && step4ActivityGroup && (
            step4ErrorGroup.compareDocumentPosition(step4ActivityGroup) & Node.DOCUMENT_POSITION_FOLLOWING
          )),
          step5Status: step5ErrorGroup?.querySelector('.agentic-error-group-item-head .pill')?.textContent || '',
          runEntries: runErrorGroup?.querySelectorAll('[data-agentic-error-item]').length || 0,
          runText: runErrorGroup?.textContent || '',
          injectedElements: step4ErrorGroup?.querySelectorAll('[data-error-injection]').length || 0,
          step4Text: step4ErrorGroup?.textContent || '',
          standaloneErrorCards: document.querySelectorAll('.agentic-segment-error:not(.agentic-error-group)').length
        }
      };
    })();
  `;
}

function buildApprovalRenderExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (predicate, timeoutMs = 5000) => {
        const startedAt = Date.now();
        while (!predicate()) {
          if (Date.now() - startedAt > timeoutMs) throw new Error('approval_render_timeout');
          await wait(25);
        }
      };
      await waitFor(() => window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown);
      const approvalEvent = {
        type: 'tool_result',
        step: 1,
        tool: 'terminal',
        input: { command: 'npm test' },
        output: {
          ok: false,
          approval_required: true,
          approvalId: 'approval_render_stale',
          operation: 'terminal'
        }
      };
      window.__agenticSmokeRender.renderRuns({
        threadId: 'approval-render-thread',
        selectedRunId: 'approval_render_stale_run',
        activeRunId: 'approval_render_stale_run',
        running: false,
        approvals: [],
        approvalsLoaded: false,
        runs: [{
          runId: 'approval_render_stale_run',
          threadId: 'approval-render-thread',
          status: 'waiting_approval',
          prompt: 'approval refresh race',
          agenticEvents: [approvalEvent]
        }]
      });
      await waitFor(() => document.querySelectorAll('[data-agentic-approval="approval_render_stale"]').length === 2);
      const refreshRaceSnapshot = window.__agenticSmokeRender.snapshot();
      window.__agenticSmokeRender.renderRuns({
        threadId: 'approval-render-thread',
        selectedRunId: 'approval_render_stale_run',
        activeRunId: 'approval_render_stale_run',
        running: false,
        approvals: [],
        approvalsLoaded: true,
        runs: [{
          runId: 'approval_render_stale_run',
          threadId: 'approval-render-thread',
          status: 'completed',
          prompt: 'approval refresh race',
          finalText: 'approval continuation completed',
          agenticEvents: []
        }]
      });
      await waitFor(() => document.querySelectorAll('[data-agentic-approval]').length === 0);
      const completedSnapshot = window.__agenticSmokeRender.snapshot();
      const runA = {
        runId: 'approval_render_run_a',
        threadId: 'approval-render-thread-a',
        status: 'waiting_approval',
        prompt: 'approval owner run',
        agenticEvents: [{
          ...approvalEvent,
          output: { ...approvalEvent.output, approvalId: 'approval_render_owned' }
        }]
      };
      const runB = {
        runId: 'approval_render_run_b',
        threadId: 'approval-render-thread-b',
        status: 'waiting_approval',
        prompt: 'unrelated selected run',
        agenticEvents: []
      };
      const approvals = [{
        id: 'approval_render_owned',
        runId: 'approval_render_run_a',
        status: 'pending',
        operation: 'terminal',
        summary: 'terminal: npm test'
      }];
      window.__agenticSmokeRender.renderRuns({
        threadId: 'approval-render-thread-b',
        selectedRunId: 'approval_render_run_b',
        activeRunId: 'approval_render_run_b',
        running: false,
        approvals,
        approvalsLoaded: true,
        runs: [runA, runB]
      });
      const unrelatedRunSnapshot = window.__agenticSmokeRender.snapshot();
      window.__agenticSmokeRender.renderRuns({
        threadId: 'approval-render-thread-a',
        selectedRunId: 'approval_render_run_a',
        activeRunId: 'approval_render_run_a',
        running: false,
        approvals,
        approvalsLoaded: true,
        runs: [runA, runB]
      });
      await waitFor(() => document.querySelectorAll('[data-agentic-approval="approval_render_owned"]').length === 2);
      const owningRunSnapshot = window.__agenticSmokeRender.snapshot();
      const owningApprovalCard = document.querySelector('[data-agentic-interrupt="approval"]');
      const owningApprovalSnapshot = {
        cardCount: document.querySelectorAll('[data-agentic-interrupt="approval"]').length,
        purpose: owningApprovalCard?.querySelector('[data-agentic-approval-purpose]')?.textContent || '',
        command: owningApprovalCard?.querySelector('[data-agentic-approval-command]')?.textContent || '',
        scope: owningApprovalCard?.querySelector('[data-agentic-approval-scope]')?.textContent || '',
        risk: owningApprovalCard?.querySelector('[data-agentic-approval-risk]')?.textContent || '',
        reason: owningApprovalCard?.querySelector('[data-agentic-approval-reason]')?.textContent || '',
        decisions: [...(owningApprovalCard?.querySelectorAll('[data-agentic-decision]') || [])].map((button) => button.textContent?.trim() || ''),
        role: owningApprovalCard?.getAttribute('role') || '',
        focused: document.activeElement === owningApprovalCard
      };
      window.__agenticSmokeRender.renderRuns({
        threadId: 'approval-render-thread-a',
        selectedRunId: 'approval_render_run_a',
        activeRunId: 'approval_render_run_a',
        running: false,
        approvals: [],
        approvalsLoaded: false,
        finalizedApprovalIds: ['approval_render_owned'],
        runs: [runA]
      });
      const finalizedSnapshot = window.__agenticSmokeRender.snapshot();
      const recoveryState = {
        threadId: 'approval-render-thread-a',
        selectedRunId: 'approval_render_run_a',
        activeRunId: 'approval_render_run_a',
        running: false,
        approvalsLoaded: true,
        runs: [runA]
      };
      window.__agenticSmokeRender.renderRuns({ ...recoveryState, approvals: [] });
      const recoveryPrompt = document.getElementById('agenticTaskPrompt');
      recoveryPrompt.value = '승인 복구 후 새 지시';
      recoveryPrompt.dispatchEvent(new Event('input', { bubbles: true }));
      const orphanSnapshot = {
        sendEnabled: !document.getElementById('startAgenticRunBtn')?.disabled,
        newTaskEnabled: !document.getElementById('newAgenticConversationBtn')?.disabled,
        banner: document.querySelector('[data-agentic-output-approval-panel]')?.textContent || ''
      };
      window.__agenticSmokeRender.renderRuns({
        ...recoveryState,
        approvals: [{ ...approvals[0], status: 'approved', resumeRequired: true }]
      });
      const resumeButton = document.querySelector('[data-agentic-decision="resume"]');
      const resumableSnapshot = {
        text: resumeButton?.textContent?.trim(),
        enabled: Boolean(resumeButton && !resumeButton.disabled),
        approveCount: document.querySelectorAll('[data-agentic-decision="approve"]').length,
        sendEnabled: !document.getElementById('startAgenticRunBtn')?.disabled
      };
      // The isolated application has no such approval. Exercise a rejected IPC
      // request to ensure that its error leaves the recovery controls usable.
      resumeButton?.click();
      await waitFor(() => document.querySelector('[data-agentic-run-status="failed"]') &&
        !document.querySelector('[data-agentic-decision="resume"]'));
      const retryFailureSnapshot = {
        staleResumeRemoved: !document.querySelector('[data-agentic-decision="resume"]'),
        sendEnabled: !document.getElementById('startAgenticRunBtn')?.disabled,
        newTaskEnabled: !document.getElementById('newAgenticConversationBtn')?.disabled,
        status: document.querySelector('[data-agentic-run-status-label]')?.getAttribute('data-agentic-run-status'),
        url: location.href,
        title: document.title,
        bodyLength: document.body.innerText.length,
        errorOverlay: Boolean(document.querySelector('vite-error-overlay, nextjs-portal [data-nextjs-dialog-overlay]'))
      };
      window.__agenticSmokeRender.renderRuns({
        ...recoveryState,
        runs: [{ ...runA, status: 'failed', error: 'approval_continuation_not_accepted' }],
        approvals: [{ ...approvals[0], status: 'approved', resumeRequired: true }]
      });
      return {
        ok: true,
        refreshRaceSnapshot,
        completedSnapshot,
        unrelatedRunSnapshot,
        owningRunSnapshot,
        owningApprovalSnapshot,
        finalizedSnapshot,
        orphanSnapshot,
        resumableSnapshot,
        retryFailureSnapshot
      };
    })();
  `;
}

function buildContextCompressionRenderExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (predicate, timeoutMs = 5000) => {
        const startedAt = Date.now();
        while (!predicate()) {
          if (Date.now() - startedAt > timeoutMs) throw new Error('context_compression_render_timeout');
          await wait(25);
        }
      };
      await waitFor(() => window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown);
      const compressionEvents = Array.from({ length: 239 }, (_, index) => ({
        type: 'context_compression',
        step: 1,
        ipcSequence: index + 1,
        output: {
          strategy: index % 17 === 0 ? 'llm' : 'deterministic',
          phase: 'completed',
          requestAttempt: index + 1,
          beforeMessageCount: 598 - Math.min(index, 500),
          afterMessageCount: Math.max(2, 42 - Math.floor(index / 8)),
          beforeEstimatedTokens: 91000 - (index * 100),
          afterEstimatedTokens: Math.max(4200, 24000 - (index * 60))
        }
      }));
      compressionEvents.push({
        type: 'context_compression',
        step: 1,
        ipcSequence: 240,
        output: {
          strategy: 'history_reset',
          phase: 'started',
          requestAttempt: 240,
          beforeMessageCount: 2,
          afterMessageCount: 2,
          beforeEstimatedTokens: 4200,
          afterEstimatedTokens: 4200
        }
      });
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_context_compression_render',
        status: 'running',
        prompt: 'context compression rendering smoke',
        finalText: 'stable markdown host for structured activity patch',
        agenticEvents: compressionEvents
      });
      await waitFor(() => document.querySelectorAll('[data-agentic-context-recovery-group]').length === 1);
      const groupBefore = document.querySelector('[data-agentic-context-recovery-group]');
      const detailsBefore = groupBefore?.querySelector('details');
      if (detailsBefore) detailsBefore.open = true;
      const markdownBefore = document.querySelector('[data-agentic-segment-markdown="assistant"]');
      const countersBefore = window.__agenticSmokeRender.snapshot();
      const patchStartedAt = performance.now();
      window.__agenticSmokeRender.receiveRunEvent({
        runId: 'agentic_context_compression_render',
        workspaceId: 'agentic-smoke-workspace',
        threadId: 'agentic-smoke-thread',
        sequence: 241,
        event: {
          type: 'context_compression',
          step: 1,
          output: {
            strategy: 'history_reset',
            phase: 'completed',
            requestAttempt: 241,
            beforeMessageCount: 2,
            afterMessageCount: 2,
            beforeEstimatedTokens: 4200,
            afterEstimatedTokens: 2100
          }
        }
      });
      const patchDurationMs = performance.now() - patchStartedAt;
      await waitFor(() => document.querySelector('[data-agentic-context-recovery-group]')?.getAttribute('data-agentic-context-recovery-count') === '241');
      const group = document.querySelector('[data-agentic-context-recovery-group]');
      const cards = [...document.querySelectorAll('[data-agentic-context-recovery-item]')];
      const activity = document.querySelector('[data-agentic-current-activity]');
      const countersAfter = window.__agenticSmokeRender.snapshot();
      return {
        ok: true,
        groupCount: document.querySelectorAll('[data-agentic-context-recovery-group]').length,
        retainedCount: Number(group?.getAttribute('data-agentic-context-recovery-count') || 0),
        detailCount: cards.length,
        omittedText: String(group?.querySelector('.agentic-group-omitted')?.textContent || '').trim(),
        groupOpen: Boolean(group?.querySelector('details')?.open),
        markdownNodePreserved: markdownBefore === document.querySelector('[data-agentic-segment-markdown="assistant"]'),
        fullRenderDelta: Number(countersAfter?.fullRenderCount || 0) - Number(countersBefore?.fullRenderCount || 0),
        partialRenderDelta: Number(countersAfter?.partialRenderCount || 0) - Number(countersBefore?.partialRenderCount || 0),
        structuredPatchDelta: Number(countersAfter?.structuredGroupPatchCount || 0) - Number(countersBefore?.structuredGroupPatchCount || 0),
        patchDurationMs,
        domNodeCount: document.querySelectorAll('#agenticMessages *').length,
        text: cards.map((card) => String(card.textContent || '').trim()).join('\\n'),
        phase: String(group?.querySelector('summary .pill')?.textContent || '').trim(),
        activity: String(activity?.textContent || '').trim()
      };
    })();
  `;
}

function buildFinalReplayExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const started = Date.now();
      while (!window.__agenticSmokeRender && Date.now() - started < 30000) {
        await wait(80);
      }
      try {
        const finalReplayRunId = 'agentic_final_replay_smoke';
        const finalReplayStreamRequestId = 'agentic-final-replay-stream';
        const finalReplayMarker = 'AGENTIC_FINAL_REPLAY_MARKER';
        const countFinalReplayMarker = (value) => String(value || '').split(finalReplayMarker).length - 1;
        window.__agenticSmokeRender.renderRun({
          runId: finalReplayRunId,
          status: 'running',
          prompt: 'final replay deduplication smoke',
          agenticEvents: []
        });
        window.__agenticSmokeRender.streamEvent({
          streamRequestId: finalReplayStreamRequestId,
          agentic: { type: 'text_delta', step: 1, text: '\\n' + finalReplayMarker }
        });
        await wait(80);
        const progressSnapshot = window.__agenticSmokeRender.snapshot();
        window.__agenticSmokeRender.streamEvent({
          streamRequestId: finalReplayStreamRequestId,
          delta: finalReplayMarker
        });
        await wait(80);
        const bufferedSnapshot = window.__agenticSmokeRender.snapshot();
        window.__agenticSmokeRender.streamEvent({
          streamRequestId: finalReplayStreamRequestId,
          done: true
        });
        await wait(80);
        const doneSnapshot = window.__agenticSmokeRender.snapshot();
        return {
          ok: true,
          progressOccurrences: countFinalReplayMarker(progressSnapshot.text),
          bufferedOccurrences: countFinalReplayMarker(bufferedSnapshot.text),
          doneOccurrences: countFinalReplayMarker(doneSnapshot.text),
          finalText: doneSnapshot.finalText
        };
      } catch (error) {
        return { ok: false, error: String(error?.stack || error?.message || error || 'unknown') };
      }
    })();
  `;
}

function buildCompletionRenderExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const started = Date.now();
      while (!window.__agenticSmokeRender && Date.now() - started < 30000) {
        await wait(80);
      }
      if (!window.__agenticSmokeRender) throw new Error('agentic_smoke_render_hook_timeout');
      window.__agenticSmokeRender.renderRuns({
        threadId: 'agentic-completion-preserve-thread',
        selectedRunId: 'agentic_current_running',
        activeRunId: 'agentic_current_running',
        running: true,
        runs: [
          {
            runId: 'agentic_prior_failed',
            threadId: 'agentic-completion-preserve-thread',
            status: 'failed',
            prompt: 'prior failed prompt',
            finalText: 'prior failed output must remain mounted'
          },
          {
            runId: 'agentic_current_running',
            threadId: 'agentic-completion-preserve-thread',
            status: 'running',
            prompt: 'current running prompt'
          }
        ]
      });
      await wait(100);
      const boxBefore = document.getElementById('agenticMessages');
      const priorBefore = [...(boxBefore?.querySelectorAll('[data-agentic-run-message-id]') || [])]
        .find((node) => node.dataset.agenticRunMessageId === 'agentic_prior_failed'
          && node.dataset.agenticRunMessageRole === 'assistant');
      if (priorBefore) priorBefore.dataset.agenticPreserveMarker = 'same-node';
      const beforeFirstDelta = window.__agenticSmokeRender.snapshot();
      window.__agenticSmokeRender.appendEvent({
        type: 'text_delta',
        step: 1,
        text: 'current partial output'
      });
      await wait(120);
      const priorAfterFirstDelta = [...(boxBefore?.querySelectorAll('[data-agentic-run-message-id]') || [])]
        .find((node) => node.dataset.agenticRunMessageId === 'agentic_prior_failed'
          && node.dataset.agenticRunMessageRole === 'assistant');
      const afterFirstDelta = window.__agenticSmokeRender.snapshot();
      const before = window.__agenticSmokeRender.snapshot();
      window.__agenticSmokeRender.completeRun({
        runId: 'agentic_current_running',
        status: 'completed',
        finalText: 'current final output',
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'final_text', step: 1, text: 'current final output' }
        ]
      });
      await wait(180);
      const boxAfter = document.getElementById('agenticMessages');
      const priorAfter = [...(boxAfter?.querySelectorAll('[data-agentic-run-message-id]') || [])]
        .find((node) => node.dataset.agenticRunMessageId === 'agentic_prior_failed'
          && node.dataset.agenticRunMessageRole === 'assistant');
      const after = window.__agenticSmokeRender.snapshot();
      const outcome = document.querySelector('[data-agentic-outcome]');
      return {
        ok: true,
        sameMessageBox: boxBefore === boxAfter,
        priorNodePreservedAfterFirstDelta: priorBefore === priorAfterFirstDelta,
        priorNodePreserved: priorBefore === priorAfter,
        priorMarker: priorAfter?.dataset.agenticPreserveMarker || '',
        firstDeltaFullRenderDelta: Number(afterFirstDelta?.fullRenderCount || 0) - Number(beforeFirstDelta?.fullRenderCount || 0),
        firstDeltaPartialRenderDelta: Number(afterFirstDelta?.partialRenderCount || 0) - Number(beforeFirstDelta?.partialRenderCount || 0),
        fullRenderDelta: Number(after?.fullRenderCount || 0) - Number(before?.fullRenderCount || 0),
        partialRenderDelta: Number(after?.partialRenderCount || 0) - Number(before?.partialRenderCount || 0),
        text: boxAfter?.innerText || '',
        streamingBadges: boxAfter?.querySelectorAll('.message-streaming').length || 0,
        outcome: {
          present: Boolean(outcome),
          status: outcome?.getAttribute('data-agentic-outcome-status') || '',
          text: outcome?.textContent || '',
          outsideTranscript: Boolean(outcome && !boxAfter?.contains(outcome))
        }
      };
    })();
  `;
}

function buildEventScrollExpression() {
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
        throw new Error('wait_timeout:' + String(predicate).replace(/\\s+/g, ' ').slice(0, 220));
      }
      await waitFor(() => window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown);
      const longText = Array.from(
        { length: 420 },
        (_, index) => 'event scroll paragraph ' + String(index).padStart(3, '0')
      ).join('\\n\\n');
      window.__agenticSmokeRender.renderRun({
        runId: 'agentic_event_scroll_smoke',
        status: 'completed',
        prompt: 'event rerender scroll preservation smoke',
        finalText: longText,
        agenticEvents: [
          { type: 'step_start', step: 1 },
          { type: 'final_text', step: 1, text: longText }
        ]
      });
      const box = document.getElementById('agenticMessages');
      box.style.height = '260px';
      box.style.minHeight = '0';
      box.style.maxHeight = '260px';
      await waitFor(() => box.isConnected && box.scrollHeight > box.clientHeight + 2000);
      let previousScrollHeight = -1;
      let stableScrollFrames = 0;
      await waitFor(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const scrollHeight = box.scrollHeight;
        stableScrollFrames = scrollHeight === previousScrollHeight ? stableScrollFrames + 1 : 0;
        previousScrollHeight = scrollHeight;
        return stableScrollFrames >= 2;
      });
      box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -240 }));
      box.scrollTop = Math.round((box.scrollHeight - box.clientHeight) * 0.55);
      box.dispatchEvent(new Event('scroll'));
      await wait(120);
      const before = window.__agenticSmokeRender.scrollSnapshot();
      const boxBefore = box;
      window.__agenticSmokeRender.appendEvent({
        type: 'runtime_error',
        step: 2,
        message: 'event scroll runtime error',
        output: {
          ok: false,
          status: 'failed',
          error: 'event scroll runtime error'
        }
      });
      await waitFor(() => (box.textContent || '').includes('event scroll runtime error'));
      await waitFor(() => {
        const current = window.__agenticSmokeRender.scrollSnapshot();
        return current.pinned === false
          && Math.abs(Number(current.scrollTop || 0) - Number(before.scrollTop || 0)) <= 12;
      }, 5000);
      const boxAfter = document.getElementById('agenticMessages');
      return {
        before,
        after: window.__agenticSmokeRender.scrollSnapshot(),
        sameScrollContainer: boxBefore === boxAfter,
        errorVisible: (boxAfter?.textContent || '').includes('event scroll runtime error')
      };
    })();
  `;
}

function assertEventScrollPreserved(snapshot) {
  snapshot = snapshot && typeof snapshot === 'object' ? snapshot : {};
  assert(snapshot.sameScrollContainer === true, `runtime events should update the existing Agentic scroll container, got ${JSON.stringify(snapshot)}`);
  assert(snapshot.errorVisible === true, `runtime event should render its error transcript, got ${JSON.stringify(snapshot)}`);
  assert(snapshot.before?.pinned === false && Number(snapshot.before?.scrollTop || 0) > 500,
    `runtime event scroll smoke should begin at an explicit reader position, got ${JSON.stringify(snapshot.before)}`);
  assert(snapshot.after?.pinned === false,
    `runtime event rerender should keep the reader unpinned, got ${JSON.stringify(snapshot.after)}`);
  assert(Math.abs(Number(snapshot.after?.scrollTop || 0) - Number(snapshot.before?.scrollTop || 0)) <= 12,
    `runtime event rerender should preserve the explicit reader position, got before=${snapshot.before?.scrollTop} after=${snapshot.after?.scrollTop}`);
}

function buildFocusedWorkspaceExpression(width) {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (predicate, label = 'condition') => {
        const started = Date.now();
        while (Date.now() - started < 10000) {
          const value = predicate();
          if (value) return value;
          await wait(40);
        }
        throw new Error('focused_workspace_wait_timeout:' + label);
      };
      await waitFor(() => window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown);
      window.__agenticSmokeRender.renderRuns({
        centerView: 'conversation',
        activeRunId: 'focused-run',
        selectedRunId: 'focused-run',
        running: true,
        gitStatus: {
          ok: true,
          isRepo: true,
          branch: 'codex/agentic-focused-workspace',
          clean: false,
          counts: { dirty: 3, staged: 1, unstaged: 2, untracked: 0 },
          files: [
            { path: 'renderer/features/agentic/view.ts', xy: ' M', unstaged: true },
            { path: 'renderer/features/agentic/git.ts', xy: 'M ', staged: true },
            { path: 'renderer/styles-v3/50-agentic.css', xy: ' M', unstaged: true }
          ]
        },
        gitDiff: { diff: 'diff --git a/renderer/features/agentic/view.ts b/renderer/features/agentic/view.ts\\n+focused workspace' },
        runs: [{
          runId: 'focused-run',
          status: 'running',
          prompt: '/design Agentic 화면을 재설계해',
          startedAt: '2026-08-08T00:00:00.000Z',
          agenticEvents: [
            { type: 'text_delta', step: 1, text: '현재 Agentic 화면은 보조 패널이 대화 영역을 압박하고 있습니다.\\n\\n- 대화 본문을 넓은 Focus Canvas로 확장\\n- 작업 히스토리는 고정 폭 오버레이로 전환\\n- Todo와 Git은 오른쪽 인스펙터에 요약\\n\\n이제 새 레이아웃을 적용하겠습니다.' },
            { type: 'todo_snapshot', output: { todos: [
              { id: '1', content: '현재 화면 분석', status: 'completed', evidence: 'renderer inspected' },
              { id: '2', content: '집중형 작업 공간 구현', status: 'in_progress' },
              { id: '3', content: '회귀 검증', status: 'pending' }
            ] } },
            { type: 'tool_start', step: 2, tool: 'write_file', input: { path: 'renderer/features/agentic/view.ts' } }
          ]
        }, {
          runId: 'admin-run',
          threadId: 'admin-thread',
          status: 'completed',
          prompt: '관리자 설정 화면 개선',
          updatedAt: '2026-08-08T00:10:00.000Z'
        }, {
          runId: 'chat-run',
          threadId: 'chat-thread',
          status: 'completed',
          prompt: 'Chat UI 전면 재검토',
          updatedAt: '2026-08-07T00:10:00.000Z'
        }, {
          runId: 'network-run',
          threadId: 'network-thread',
          status: 'failed',
          prompt: '인터넷 실패 원인 분석',
          updatedAt: '2026-08-06T00:10:00.000Z'
        }, {
          runId: 'release-run',
          threadId: 'release-thread',
          status: 'completed',
          prompt: '릴리즈 스모크 테스트',
          updatedAt: '2026-08-05T00:10:00.000Z'
        }]
      });
      const rect = (element) => {
        const bounds = element?.getBoundingClientRect();
        return bounds ? {
          left: bounds.left, right: bounds.right, width: bounds.width,
          top: bounds.top, bottom: bounds.bottom, height: bounds.height
        } : null;
      };
      const captureContentGeometry = () => {
        const runCanvas = document.querySelector('.agentic-run-canvas');
        const messages = document.getElementById('agenticMessages');
        const assistantMessage = document.querySelector('#agenticMessages > .message.assistant');
        const transcript = document.querySelector('#agenticMessages [data-agentic-transcript-run-id="focused-run"]');
        const markdownRenderer = transcript?.querySelector('.agentic-live-output');
        const composer = document.querySelector('[data-agentic-composer]');
        const messagesStyle = messages ? getComputedStyle(messages) : null;
        const transcriptStyle = transcript ? getComputedStyle(transcript) : null;
        const stepGroups = [...(transcript?.querySelectorAll(':scope > .agentic-transcript-step') || [])];
        const stepStyle = stepGroups[0] ? getComputedStyle(stepGroups[0]) : null;
        const shell = document.querySelector('[data-agentic-workspace-shell]');
        return {
          viewportHeight: innerHeight,
          shell: rect(shell),
          fontSize: Number.parseFloat(getComputedStyle(shell).fontSize),
          inspector: rect(document.querySelector('[data-agentic-work-inspector]')),
          diffDock: rect(document.querySelector('[data-agentic-diff-dock]')),
          answer: rect(document.querySelector('.agentic-answer-viewer')),
          runCanvas: rect(runCanvas),
          railLeft: runCanvas.getBoundingClientRect().left + Math.max(16, Math.min(innerWidth * .03, runCanvas.clientWidth * .06, 44), (runCanvas.clientWidth - 760) / 2),
          railRight: runCanvas.getBoundingClientRect().right - Math.max(16, Math.min(innerWidth * .03, runCanvas.clientWidth * .06, 44), (runCanvas.clientWidth - 760) / 2),
          messages: rect(messages),
          messagesPaddingInline: Math.round(
            Number.parseFloat(messagesStyle?.paddingLeft || '0') +
            Number.parseFloat(messagesStyle?.paddingRight || '0')
          ),
          messagesContentWidth: Math.round(
            Number(messages?.clientWidth || 0) -
            Number.parseFloat(messagesStyle?.paddingLeft || '0') -
            Number.parseFloat(messagesStyle?.paddingRight || '0')
          ),
          assistantMessage: rect(assistantMessage),
          transcript: rect(transcript),
          transcriptStepGap: Math.round(Number.parseFloat(transcriptStyle?.rowGap || '0')),
          transcriptSteps: stepGroups.map((group) => ({
            step: String(group.getAttribute('data-agentic-transcript-step') || ''),
            ...rect(group)
          })),
          transcriptStepGaps: stepGroups.slice(1).map((group, index) => {
            const previousBounds = stepGroups[index].getBoundingClientRect();
            const bounds = group.getBoundingClientRect();
            return Math.round(bounds.top - previousBounds.bottom);
          }),
          markdownRenderer: rect(markdownRenderer),
          narrativePaddingInline: Number.parseFloat(stepStyle?.paddingLeft || '0') + Number.parseFloat(stepStyle?.paddingRight || '0'),
          narrativeDocument: rect(markdownRenderer?.querySelector('.markdown-document')),
          copyFooter: rect(markdownRenderer?.querySelector(':scope > .message-footer')),
          copyGap: Number.parseFloat(getComputedStyle(markdownRenderer).columnGap) || 0,
          composer: rect(composer),
          canvasContainerType: runCanvas ? getComputedStyle(runCanvas).containerType : ''
        };
      };
      const landscape = innerWidth > innerHeight;
      const historyDocked = ${width} >= 761 && landscape;
      const inspectorDocked = ${width} >= 1300 && landscape;
      const toggleInspector = () => document.querySelector('[data-agentic-inspector-toggle][aria-controls="agenticWorkInspector"]').click();
      const historyToggle = () => document.getElementById('agenticTaskInboxToggle').click();
      const snapshot = () => window.__agenticSmokeRender.snapshot().workspace;
      if (historyDocked && !snapshot().taskInboxVisible) historyToggle();
      if (inspectorDocked && !snapshot().workInspectorVisible) toggleInspector();
      await waitFor(() => document.querySelector('#agenticMessages [data-agentic-transcript-run-id="focused-run"] .agentic-live-output .markdown-document'), 'render focused narrative');
      const initial = snapshot();
      const initialContentGeometry = captureContentGeometry();
      if (historyDocked) {
        historyToggle();
        await waitFor(() => !snapshot().taskInboxVisible, 'collapse docked history');
      }
      const closedHistory = snapshot();
      historyToggle();
      await waitFor(() => snapshot().taskInboxVisible, 'open history');
      const inbox = document.querySelector('[data-agentic-task-inbox]');
      const shell = document.querySelector('[data-agentic-workspace-shell]');
      await waitFor(() => Math.abs(inbox.getBoundingClientRect().left - shell.getBoundingClientRect().left) <= 1, 'history reaches shell edge');
      const openHistory = {
        ...snapshot(),
        history: rect(inbox),
        fontSize: Number.parseFloat(getComputedStyle(inbox).fontSize),
        canvas: rect(document.querySelector('.agentic-run-canvas'))
      };
      const historySearch = document.querySelector('[data-agentic-task-search]');
      historySearch.value = 'Agentic 화면';
      historySearch.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => window.__agenticSmokeRender.snapshot().workspace?.historyVisibleRows === 1);
      const filteredHistory = window.__agenticSmokeRender.snapshot().workspace;
      document.querySelector('[data-agentic-history-list] [data-agentic-run-id]').click();
      await waitFor(() => snapshot().taskInboxVisible === historyDocked, 'history selection state');
      await waitFor(() => (document.querySelector('[data-agentic-run-header] h2')?.textContent || '').includes('Agentic 화면'));
      await wait(0);
      const afterRunSelection = window.__agenticSmokeRender.snapshot().workspace;

      if (!historyDocked) historyToggle();
      await waitFor(() => snapshot().taskInboxVisible);
      if (!historyDocked) {
        await waitFor(() => Boolean(document.activeElement?.closest?.('[data-agentic-task-inbox]')), 'inbox_focus_inside');
      }
      const workspaceActionLabels = [...document.querySelectorAll('[data-agentic-workspace-actions="canvas"] button')]
        .map((item) => String(item.textContent || '').trim());
      if (historyDocked) document.querySelector('[data-agentic-history-close]').click();
      else document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await waitFor(() => !snapshot().taskInboxVisible);
      await waitFor(() => document.activeElement?.id === 'agenticTaskInboxToggle', 'inbox_focus_restored');
      const inboxFocusRestored = true;
      let inspectorFocusInside = null;
      let inspectorFocusRestored = null;
      if (historyDocked) historyToggle();
      if (!inspectorDocked) {
        toggleInspector();
        await waitFor(() => window.__agenticSmokeRender.snapshot().workspace?.workInspectorOpen);
        await waitFor(
          () => Boolean(document.activeElement?.closest?.('[data-agentic-work-inspector]')),
          'inspector_focus_inside_' + ${width}
        );
        inspectorFocusInside = true;
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await waitFor(() => !window.__agenticSmokeRender.snapshot().workspace?.workInspectorOpen);
        await waitFor(() => document.activeElement?.id === 'agenticInspectorToggle', 'inspector_focus_restored');
        inspectorFocusRestored = true;
      }
      if (!inspectorDocked) toggleInspector();
      document.querySelector('[data-agentic-review-tab="activity"]').click();
      await waitFor(() => snapshot().todoVisible, 'work tab displays the plan');
      document.querySelector('[data-agentic-review-tab="changes"]').click();
      if (!inspectorDocked) toggleInspector();
      document.getElementById('agenticCenterTab-document').click();
      await waitFor(() => window.__agenticSmokeRender.snapshot().workspace?.centerView === 'document');
      const documentPanelVisible = Boolean(document.getElementById('agenticDocumentPanel')?.getClientRects().length);
      document.getElementById('agenticCenterTab-verification').click();
      await waitFor(() => window.__agenticSmokeRender.snapshot().workspace?.centerView === 'verification');
      const verificationPanelVisible = Boolean(document.getElementById('agenticVerificationPanel')?.getClientRects().length);
      document.getElementById('agenticCenterTab-logs').click();
      await waitFor(() => window.__agenticSmokeRender.snapshot().workspace?.centerView === 'logs');
      const logsPanelVisible = Boolean(document.getElementById('agenticLogsPanel')?.getClientRects().length);
      const logRowCount = document.querySelectorAll('#agenticLogsPanel [data-agentic-log-kind]').length;
      document.getElementById('agenticCenterTab-changes').click();
      await waitFor(() => window.__agenticSmokeRender.snapshot().workspace?.centerView === 'changes');
      await waitFor(() => document.getElementById('agenticChangesPanel')?.shadowRoot?.querySelector('.toolbar'));
      return {
        width: ${width},
        initial,
        initialContentGeometry,
        openHistory,
        closedHistory,
        filteredHistory,
        afterRunSelection,
        changes: window.__agenticSmokeRender.snapshot().workspace,
        inboxFocusRestored,
        inspectorFocusInside,
        inspectorFocusRestored,
        workspaceActionLabels,
        compactGitSummary: {
          fileListPresent: Boolean(document.querySelector('[data-agentic-git-summary] .agentic-git-summary-files')),
          refreshPresent: Boolean(document.querySelector('[data-agentic-git-summary] [data-agentic-git-refresh]')),
          stageAllPresent: Boolean(document.querySelector('[data-agentic-git-summary] [data-agentic-git-all="true"]'))
        },
        documentPanelVisible,
        verificationPanelVisible,
        logsPanelVisible,
        logRowCount,
        changesPanelVisible: Boolean(document.getElementById('agenticChangesPanel')?.getClientRects().length)
      };
    })();
  `;
}

function assertFocusedWorkspaceSnapshot(snapshot, width) {
  const geometry = snapshot?.initialContentGeometry || {};
  const messagesContentWidth = Number(geometry.messagesContentWidth || 0);
  const transcriptWidth = Number(geometry.transcript?.width || 0);
  const composerWidth = Number(geometry.composer?.width || 0);
  const expectedTranscriptWidth = Number(geometry.railRight) - Number(geometry.railLeft);
  assert(snapshot?.initial?.documentOverflowX === false, `document overflow at ${width}px`);
  assert(geometry.canvasContainerType === 'inline-size', `Agentic canvas is not an inline-size container at ${width}px: ${geometry.canvasContainerType}`);
  assert(messagesContentWidth > 0, `Agentic messages have no content width at ${width}px: ${JSON.stringify(geometry)}`);
  assert(JSON.stringify((geometry.transcriptSteps || []).map((group) => group.step)) === JSON.stringify(['1', '2']), `Agentic transcript should preserve step groups at ${width}px: ${JSON.stringify(geometry.transcriptSteps)}`);
  assert(Number(geometry.transcriptStepGap) === 7, `Agentic step spacing should be 7px at ${width}px: ${JSON.stringify(geometry)}`);
  assert((geometry.transcriptStepGaps || []).every((gap) => Math.abs(Number(gap || 0) - Number(geometry.transcriptStepGap || 0)) <= 1), `Agentic step spacing is inconsistent at ${width}px: ${JSON.stringify(geometry)}`);
  assert(Math.abs(transcriptWidth - expectedTranscriptWidth) <= 2, `Agentic transcript did not fill its responsive content width at ${width}px: ${JSON.stringify(geometry)}`);
  const narrativeWidth = transcriptWidth - Number(geometry.narrativePaddingInline || 0);
  assert(Math.abs(Number(geometry.markdownRenderer?.width || 0) - narrativeWidth) <= 2, `Agent narrative copy did not fill its step content box at ${width}px: ${JSON.stringify(geometry)}`);
  const copyWidth = geometry.copyFooter?.width || 0;
  assert(copyWidth >= 30 && geometry.copyFooter.right <= geometry.markdownRenderer.right + 1,
    `Agentic copy action must fit inside the output at ${width}px`);
  assert(Math.abs(geometry.narrativeDocument.right + geometry.copyGap - geometry.copyFooter.left) <= 2,
    `Agentic prose must not overlap the copy action at ${width}px`);
  assert(Math.abs(geometry.narrativeDocument.width + geometry.copyGap + copyWidth - narrativeWidth) <= 2,
    `Agentic prose and copy action did not fill the row at ${width}px: ${JSON.stringify(geometry)}`);
  assert(composerWidth > 0 && Math.abs(composerWidth - expectedTranscriptWidth) <= 2, `Agentic composer must fill its central grid at ${width}px: ${JSON.stringify(geometry)}`);
  for (const element of [geometry.transcript, geometry.composer]) assert(Math.abs(element.left - geometry.railLeft) <= 2 && Math.abs(element.right - geometry.railRight) <= 2, `Agentic prose and composer should share the same grid at ${width}px: ${JSON.stringify(geometry)}`);
  assert(snapshot?.initial?.runHeaderTitleFullyVisible === true, `run title clipped at ${width}px`);
  assert(!String(snapshot?.initial?.runHeaderTitle || '').startsWith('/'), `slash command leaked into run title at ${width}px`);
  assert(snapshot?.initial?.cancelButtonSingleLine === true, `cancel action wrapped at ${width}px`);
  assert(Number.isFinite(snapshot?.initial?.conversationStartOffset) && snapshot.initial.conversationStartOffset <= 100, `conversation starts too low at ${width}px: ${snapshot?.initial?.conversationStartOffset}`);
  assert(snapshot?.initial?.composerVisible === true, `composer is not visible at ${width}px: ${JSON.stringify(snapshot?.initial?.composerRect || null)}`);
  assert(snapshot?.initial?.conversationFindVisible === true, `conversation find is not visible at ${width}px`);
  assert(snapshot?.initial?.commandBadgeVisible === true, `slash command badge is not visible at ${width}px`);
  assert(snapshot?.initial?.commandLogVisible === false, `command log should not consume live activity height at ${width}px`);
  const bodyHeight = Number(snapshot?.initial?.conversationBodyHeight || 0);
  assert(bodyHeight >= 400, `conversation should retain 400px below the persistent project header at ${width}px: ${bodyHeight}`);
  const composerGap = geometry.composer.top - geometry.answer.bottom;
  assert(composerGap >= -1 && composerGap <= 20, `conversation should reach the composer at ${width}px: ${composerGap}`);
  assert(snapshot?.initial?.todoPresent === true, `work plan missing from DOM at ${width}px`);
  assert(snapshot?.initial?.todoCollapseTogglePresent === false, `work plan collapse control should be removed at ${width}px`);
  assert(snapshot?.initial?.todoDetailsCount === 0, `work plan items should not render disclosure rows at ${width}px`);
  assert(String(snapshot?.initial?.todoProgressText || '').includes('완료'), `work plan progress status missing at ${width}px`);
  assert(snapshot?.initial?.gitSummaryVisible === false, `Git/folder summary should be removed from the work inspector at ${width}px`);
  assert(snapshot?.initial?.changedFileCount === 3, `Git count mismatch at ${width}px`);
  const landscape = width > geometry.viewportHeight;
  const historyDocked = width >= 761 && landscape;
  assert(snapshot?.initial?.taskInboxVisible === historyDocked, `history default differs from docking at ${width}px`);
  assert(snapshot?.openHistory?.taskInboxVisible === true, `history did not open at ${width}px`);
  const opened = snapshot.openHistory;
  const expectedWidth = !historyDocked ? Math.min(280, geometry.shell.width * .88) : width < 1160 ? 220 : Math.min(302, Math.max(248, width * .183));
  assert(Math.abs(opened.history.width - expectedWidth) <= 1,
    `history width mismatch at ${width}px: ${opened.history.width}, expected ${expectedWidth}`);
  assert(Math.abs(opened.history.left - geometry.shell.left) <= 1
    && Math.abs(opened.canvas.left - (historyDocked ? opened.history.right : geometry.shell.left)) <= 1,
    `history and conversation bounds disagree at ${width}px: ${JSON.stringify(opened.history)} ${JSON.stringify(opened.canvas)}`);
  const expectedReflow = historyDocked ? opened.history.width : 0;
  assert(Math.abs(snapshot.closedHistory.runCanvasWidth - snapshot.openHistory.runCanvasWidth - expectedReflow) <= 1, `unexpected history reflow at ${width}px`);
  assert(snapshot?.filteredHistory?.historyVisibleRows === 1, `history search did not filter to one run at ${width}px`);
  assert(snapshot?.afterRunSelection?.taskInboxVisible === historyDocked, `history selection affected the dock at ${width}px`);
  assert(snapshot?.afterRunSelection?.historySearchValue === '', `history search did not clear after run selection at ${width}px`);
  assert(snapshot?.inboxFocusRestored === true, `history focus lifecycle failed at ${width}px`);
  assert(snapshot?.workspaceActionLabels?.join('|') === '탐색기에서 열기|VS Code에서 열기|프로젝트 변경', `project menu actions mismatch at ${width}px`);
  assert(snapshot?.compactGitSummary?.fileListPresent === false, `Git file list leaked into inspector at ${width}px`);
  assert(snapshot?.compactGitSummary?.refreshPresent === false, `Git refresh leaked into inspector at ${width}px`);
  assert(snapshot?.compactGitSummary?.stageAllPresent === false, `Git stage-all leaked into inspector at ${width}px`);
  assert(snapshot?.changes?.centerView === 'changes' && snapshot?.changesPanelVisible === true, `changes view failed at ${width}px`);
  assert(snapshot?.documentPanelVisible === true, `work document view failed at ${width}px`);
  assert(snapshot?.verificationPanelVisible === true, `verification view failed at ${width}px`);
  assert(snapshot?.logsPanelVisible === true && Number(snapshot?.logRowCount || 0) > 0, `command log view failed at ${width}px`);
  assert(snapshot?.changes?.todoPresent === true, `work plan disappeared in changes view at ${width}px`);
  if (width >= 1300 && landscape) {
    const idealReview = Math.min(480, Math.max(364, width * .245));
    const rightEdge = geometry.diffDock?.width ? geometry.diffDock.left : geometry.shell.right;
    assert(snapshot.initial.workInspectorVisible && Math.abs(geometry.inspector.width - idealReview) <= 1
      && Math.abs(geometry.inspector.left - geometry.runCanvas.right) <= 1 && Math.abs(geometry.inspector.right - rightEdge) <= 1,
      `inspector does not fill its responsive column at ${width}px: ${JSON.stringify(geometry.inspector)}, expected width ${idealReview}`);
  } else {
    assert(snapshot.initial.workInspectorVisible === false, 'narrow inspector should start closed');
    assert(snapshot.inspectorFocusInside === true && snapshot.inspectorFocusRestored === true, 'inspector focus lifecycle failed');
  }
}

function buildFocusedWorkspaceStatusExpression(targetStatus = 'cancelled') {
  return `
    (async () => {
      const states = {};
      for (const [status, expectedLabel] of [
        ['waiting_approval', '승인 대기'],
        ['completed', '완료'],
        ['failed', '실패'],
        ['cancelled', '취소']
      ]) {
        const runId = 'focused-' + status;
        window.__agenticSmokeRender.renderRuns({
          centerView: 'conversation',
          activeRunId: runId,
          selectedRunId: runId,
          approvals: status === 'waiting_approval' ? [{
            id: 'focused-approval',
            runId,
            status: 'pending',
            operation: 'terminal',
            arguments: { command: 'npm.cmd run smoke:all' },
            cwd: 'D:\\study\\local_client'
          }] : [],
          gitStatus: {
            ok: true,
            isRepo: true,
            branch: 'codex/agentic-focused-workspace',
            clean: false,
            counts: { dirty: 3, staged: 1, unstaged: 2, untracked: 0 },
            files: [
              { path: 'renderer/features/agentic/view.ts', xy: ' M', unstaged: true },
              { path: 'renderer/features/agentic/git.ts', xy: 'M ', staged: true },
              { path: 'renderer/styles-v3/50-agentic.css', xy: ' M', unstaged: true }
            ]
          },
          runs: [{
            runId,
            status,
            prompt: status + ' surface',
            completionEvidence: status === 'completed' ? { status: 'inspected', taskStatus: 'complete' } : null,
            error: status === 'failed' ? 'focused failure' : '',
            finalText: status === 'completed' ? 'focused completion' : '',
            agenticEvents: [{ type: 'todo_snapshot', output: { todos: [
              { id: '1', content: '현재 화면 분석', status: 'completed', evidence: 'renderer inspected' },
              { id: '2', content: '집중형 작업 공간 구현', status: status === 'completed' ? 'completed' : 'in_progress' },
              { id: '3', content: '회귀 검증', status: status === 'completed' ? 'completed' : 'pending' }
            ] } }]
          }]
        });
        const headerText = document.querySelector('[data-agentic-run-header]')?.textContent || '';
        if (!headerText.includes(expectedLabel)) throw new Error('missing status label:' + status);
        const outcome = document.querySelector('[data-agentic-outcome]');
        const outcomeRect = outcome?.getBoundingClientRect();
        const outcomePanelRect = document.getElementById('agenticConversationPanel')?.getBoundingClientRect();
        states[status] = {
          headerText,
          approvalPresent: Boolean(document.querySelector('[data-agentic-interrupt="approval"]')),
          approvalStructured: Boolean(document.querySelector('[data-agentic-approval-command]') && document.querySelector('[data-agentic-approval-scope]')),
          outcomeStatus: outcome?.getAttribute('data-agentic-outcome-status') || '',
          outcomeVisible: Boolean(
            outcomeRect && outcomePanelRect
            && outcomeRect.width > 0 && outcomeRect.height > 0
            && outcomeRect.top >= outcomePanelRect.top
            && outcomeRect.bottom <= outcomePanelRect.bottom + 1
          )
        };
        if (status === '${targetStatus}') return states;
      }
      return states;
    })();
  `;
}

async function captureFocusedWorkspaceScreenshot(client, screenshotDir, name) {
  if (!screenshotDir) return '';
  const resolvedDir = path.isAbsolute(screenshotDir) ? screenshotDir : path.join(rootDir, screenshotDir);
  fs.mkdirSync(resolvedDir, { recursive: true });
  const result = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  const outputPath = path.join(resolvedDir, `${name}.png`);
  fs.writeFileSync(outputPath, Buffer.from(String(result?.data || ''), 'base64'));
  return outputPath;
}

function buildMobileNavExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 10000, stepMs = 80) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + String(predicate).replace(/\\s+/g, ' ').slice(0, 220));
      }
      await waitFor(() => document.readyState !== 'loading' && document.getElementById('openNavBtn') && document.getElementById('navScrim') && document.getElementById('sideNav'));
      document.body.classList.remove('nav-open');
      const button = document.getElementById('openNavBtn');
      const scrim = document.getElementById('navScrim');
      const sideNav = document.getElementById('sideNav');
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      await waitFor(() => document.body.classList.contains('nav-open') && window.getComputedStyle(scrim).pointerEvents === 'auto');
      await wait(500);
      scrim?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, clientX: Math.max(0, window.innerWidth - 10), clientY: 10, view: window }));
      scrim?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: Math.max(0, window.innerWidth - 10), clientY: 10, view: window }));
      const scrimStyle = window.getComputedStyle(scrim);
      const sideNavRect = sideNav?.getBoundingClientRect();
      const snapshot = {
        viewportWidth: Math.round(window.innerWidth || 0),
        navOpen: document.body.classList.contains('nav-open'),
        openButtonDisplay: window.getComputedStyle(button).display,
        scrimBackground: scrimStyle.backgroundColor || '',
        scrimOpacity: scrimStyle.opacity || '',
        scrimPointerEvents: scrimStyle.pointerEvents || '',
        scrimTransform: scrimStyle.transform || '',
        scrimDisabled: Boolean(scrim?.disabled),
        sideNavWidth: Math.round(sideNavRect?.width || 0),
        sideNavLeft: Math.round(sideNavRect?.left || 0),
        sideNavRight: Math.round(sideNavRect?.right || 0)
      };
      scrim?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      await waitFor(() => !document.body.classList.contains('nav-open'));
      return {
        ...snapshot,
        closedAfterScrimClick: !document.body.classList.contains('nav-open')
      };
    })();
  `;
}

function buildScrollStabilityExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (predicate, timeoutMs = 10000) => {
        const started = performance.now();
        while (performance.now() - started < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await wait(25);
        }
        throw new Error('scroll_stability_timeout');
      };
      await waitFor(() => window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown);

      let frameLabel = 'idle';
      const readFrame = () => {
        const box = document.getElementById('agenticMessages');
        const assistant = box?.querySelector(':scope > .message.assistant');
        const transcript = assistant?.querySelector('[data-agentic-transcript-run-id]');
        return {
          label: frameLabel,
          scrollTop: Math.round(Number(box?.scrollTop || 0)),
          maxTop: Math.round(Math.max(0, Number(box?.scrollHeight || 0) - Number(box?.clientHeight || 0))),
          distanceFromBottom: Math.round(Math.max(0, Number(box?.scrollHeight || 0) - Number(box?.scrollTop || 0) - Number(box?.clientHeight || 0))),
          assistantHeight: Math.round(Number(assistant?.getBoundingClientRect?.().height || 0)),
          transcriptHeight: Math.round(Number(transcript?.getBoundingClientRect?.().height || 0)),
          assistantMinHeight: String(assistant?.style?.minHeight || ''),
          livePlainCount: Number(assistant?.querySelectorAll?.('[data-agentic-live-plain="true"]')?.length || 0)
        };
      };
      const captureFrames = async (mutate, settleMs = 800) => {
        const frames = [];
        let active = true;
        const tick = () => {
          frames.push(readFrame());
          if (active) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        await mutate();
        await wait(settleMs);
        active = false;
        await new Promise((resolve) => requestAnimationFrame(resolve));
        return frames;
      };
      const summarizeFrames = (frames, baseline = null) => {
        const scrollDeltas = frames.slice(1).map((row, index) => row.scrollTop - frames[index].scrollTop).filter((delta) => Math.abs(delta) > 1);
        const maxTopDeltas = frames.slice(1).map((row, index) => row.maxTop - frames[index].maxTop).filter((delta) => Math.abs(delta) > 1);
        let directionReversals = 0;
        for (let index = 1; index < scrollDeltas.length; index += 1) {
          if (Math.sign(scrollDeltas[index]) !== Math.sign(scrollDeltas[index - 1])) directionReversals += 1;
        }
        const baselineTop = Number(baseline?.scrollTop || frames[0]?.scrollTop || 0);
        return {
          frameCount: frames.length,
          directionReversals,
          negativeScrollDeltas: scrollDeltas.filter((delta) => delta < -1),
          negativeMaxTopDeltas: maxTopDeltas.filter((delta) => delta < -1),
          negativeTransitions: frames.slice(1).map((row, index) => ({
            label: row.label,
            scrollDelta: row.scrollTop - frames[index].scrollTop,
            maxTopDelta: row.maxTop - frames[index].maxTop,
            from: frames[index],
            to: row
          })).filter((row) => row.scrollDelta < -1 || row.maxTopDelta < -1),
          maxDeviationFromBaseline: Math.max(0, ...frames.map((row) => Math.abs(row.scrollTop - baselineTop))),
          maxDistanceFromBottom: Math.max(0, ...frames.map((row) => row.distanceFromBottom)),
          start: frames[0] || null,
          end: frames[frames.length - 1] || null
        };
      };

      const longText = Array.from({ length: 260 }, (_, index) =>
        'scroll stability baseline ' + String(index).padStart(3, '0')
      ).join('\\n');
      const baseEvents = [
        { type: 'step_start', step: 1 },
        { type: 'step_text_delta', step: 1, text: longText }
      ];
      const structuralEvents = [
        { type: 'step_start', step: 2 },
        { type: 'reasoning_delta', step: 2, reasoning: '## 판단\\n\\n- 첫 번째 확인\\n- 두 번째 확인' },
        { type: 'step_text_delta', step: 2, text: '\\n\\n두 번째 단계의 LLM 응답을 추가합니다.' },
        { type: 'model_step', step: 2, output: { finish_reason: 'tool_calls', tool_calls: 1 } },
        { type: 'tool_start', step: 2, tool: 'terminal', callId: 'scroll-stability-call', input: { command: 'npm test' } },
        { type: 'tool_delta', step: 2, tool: 'terminal', callId: 'scroll-stability-call', output: { stream: 'stdout', text: 'running\\n' } },
        { type: 'tool_result', step: 2, tool: 'terminal', callId: 'scroll-stability-call', output: { ok: true, stdout: 'done' } },
        { type: 'step_finish', step: 2, finishReason: 'tool-calls' },
        { type: 'step_start', step: 3 },
        { type: 'step_text_delta', step: 3, text: '\\n\\n세 번째 단계의 LLM 응답을 append 합니다.' }
      ];
      const run = {
        runId: 'agentic_scroll_stability',
        threadId: 'agentic-scroll-stability-thread',
        status: 'running',
        prompt: 'agentic scroll stability smoke',
        agenticEvents: baseEvents
      };
      window.__agenticSmokeRender.renderRuns({
        threadId: run.threadId,
        selectedRunId: run.runId,
        activeRunId: run.runId,
        running: true,
        runs: [run]
      });
      let box = await waitFor(() => document.getElementById('agenticMessages'));
      box.style.height = '360px';
      box.style.minHeight = '0';
      box.style.maxHeight = '360px';
      await wait(300);
      window.__agenticSmokeRender.resetScroll();
      box.scrollTop = box.scrollHeight;
      box.dispatchEvent(new Event('scroll'));
      await wait(100);
      const beforeCounters = window.__agenticSmokeRender.snapshot();
      const structuralFrames = await captureFrames(async () => {
        for (const [index, event] of structuralEvents.entries()) {
          frameLabel = String(index) + ':' + event.type;
          window.__agenticSmokeRender.appendEvent(event);
          await wait(45);
        }
        frameLabel = 'structural-settle';
      }, 900);
      const afterCounters = window.__agenticSmokeRender.snapshot();

      box = document.getElementById('agenticMessages');
      box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -240 }));
      box.scrollTop = Math.round((box.scrollHeight - box.clientHeight) * 0.45);
      box.dispatchEvent(new Event('scroll'));
      await wait(150);
      const approvalBefore = readFrame();
      const approvalEvent = {
        type: 'tool_result',
        step: 3,
        tool: 'terminal',
        input: { command: 'npm test' },
        output: {
          ok: false,
          approval_required: true,
          approvalId: 'agentic_scroll_stability_approval',
          operation: 'terminal'
        }
      };
      const approvalFrames = await captureFrames(async () => {
        frameLabel = 'approval-render';
        window.__agenticSmokeRender.renderRuns({
          threadId: run.threadId,
          selectedRunId: run.runId,
          activeRunId: run.runId,
          running: false,
          preserveMessages: true,
          approvals: [{
            id: 'agentic_scroll_stability_approval',
            runId: run.runId,
            status: 'pending',
            operation: 'terminal',
            summary: 'terminal: npm test'
          }],
          approvalsLoaded: true,
          runs: [{
            ...run,
            status: 'waiting_approval',
            agenticEvents: [...baseEvents, ...structuralEvents, approvalEvent]
          }]
        });
        frameLabel = 'approval-settle';
      }, 900);
      const approvalAfter = readFrame();
      return {
        title: document.title,
        url: location.href,
        bodyTextLength: String(document.body?.innerText || '').length,
        frameworkOverlayPresent: Boolean(document.querySelector('vite-error-overlay, nextjs-portal, #webpack-dev-server-client-overlay')),
        structural: summarizeFrames(structuralFrames),
        approval: summarizeFrames(approvalFrames, approvalBefore),
        approvalBefore,
        approvalAfter,
        approvalFocused: document.activeElement?.getAttribute?.('data-agentic-approval-id') === 'agentic_scroll_stability_approval',
        partialRenderDelta: Number(afterCounters?.partialRenderCount || 0) - Number(beforeCounters?.partialRenderCount || 0),
        fullRenderDelta: Number(afterCounters?.fullRenderCount || 0) - Number(beforeCounters?.fullRenderCount || 0)
      };
    })();
  `;
}

function assertScrollStability(snapshot) {
  assert(snapshot?.title === '개인 기록', `unexpected scroll stability page title: ${snapshot?.title}`);
  assert(String(snapshot?.url || '').includes('/build/renderer/index.html'), `unexpected scroll stability page URL: ${snapshot?.url}`);
  assert(Number(snapshot?.bodyTextLength || 0) > 100, `scroll stability page should not be blank, got ${snapshot?.bodyTextLength}`);
  assert(snapshot?.frameworkOverlayPresent === false, 'framework error overlay should not be visible');
  assert((snapshot?.structural?.negativeScrollDeltas || []).length === 0,
    `append-only structural events should not move the pinned transcript upward: ${JSON.stringify(snapshot?.structural)}`);
  assert((snapshot?.structural?.negativeMaxTopDeltas || []).length === 0,
    `append-only structural events should not collapse transcript height between frames: ${JSON.stringify(snapshot?.structural)}`);
  assert(Number(snapshot?.structural?.directionReversals || 0) === 0,
    `append-only structural events should not reverse scroll direction: ${JSON.stringify(snapshot?.structural)}`);
  assert(Number(snapshot?.structural?.maxDistanceFromBottom || 0) <= 2,
    `pinned transcript should remain at the bottom while streaming: ${JSON.stringify(snapshot?.structural)}`);
  assert(Number(snapshot?.approval?.maxDeviationFromBaseline || 0) <= 2,
    `approval focus should not move an explicitly positioned reader: ${JSON.stringify(snapshot?.approval)}`);
  assert(Math.abs(Number(snapshot?.approvalAfter?.scrollTop || 0) - Number(snapshot?.approvalBefore?.scrollTop || 0)) <= 2,
    `approval render should preserve the reader position, got before=${snapshot?.approvalBefore?.scrollTop} after=${snapshot?.approvalAfter?.scrollTop}`);
  assert(snapshot?.approvalFocused === true, 'approval card should retain accessible focus without scrolling');
  assert(Number(snapshot?.fullRenderDelta || 0) === 0,
    `stream events should not trigger a full transcript render, got ${snapshot?.fullRenderDelta}`);
}

function buildArtifactPreviewExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (predicate, timeoutMs = 15000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await wait(60);
        }
        throw new Error('artifact_preview_wait_timeout');
      };
      await waitFor(() => window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderArtifacts);
      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 420;
      const context = canvas.getContext('2d');
      const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
      gradient.addColorStop(0, '#152434');
      gradient.addColorStop(1, '#244b57');
      context.fillStyle = gradient;
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#e8f1f7';
      context.font = '700 34px sans-serif';
      context.fillText('Agentic capture preview', 54, 74);
      context.fillStyle = '#7fc8bd';
      context.fillRect(54, 106, 230, 8);
      context.fillStyle = 'rgba(232, 241, 247, 0.12)';
      context.fillRect(54, 150, 852, 208);
      context.fillStyle = '#a7b8c6';
      context.font = '22px sans-serif';
      context.fillText('output/capture.png', 82, 205);
      context.fillStyle = '#7895ad';
      context.fillRect(82, 235, 670, 18);
      context.fillRect(82, 275, 540, 18);
      context.fillRect(82, 315, 410, 18);
      const previewDataUrl = canvas.toDataURL('image/png');
      const hook = window.__agenticSmokeRender;
      const run = {
        runId: 'agentic_artifact_preview_smoke',
        workspaceId: 'agentic-smoke-workspace',
        prompt: '현재 화면을 캡처해서 이미지로 보여줘'
      };
      const before = { type: 'text_delta', step: 1, callId: 'caption', text: '현재 화면을 캡처합니다. ' };
      const created = { type: 'artifact_created', step: 1, callId: 'capture-one', output: { artifact: {
        id: 'artifact-preview-one',
        kind: 'image',
        name: 'capture.png',
        relativePath: 'output/capture.png',
        mimeType: 'image/png',
        byteSize: 68,
        previewDataUrl
      } } };
      const after = { ...before, text: '화면 캡처를 완료했습니다.' };
      const findImage = () => {
        const node = document.querySelector('[data-markdown-artifact-preview] img');
        return node?.complete ? node : null;
      };
      const findHost = () => document.querySelector('#agenticMessages .agentic-artifact-host');
      const readOrder = () => {
        const host = findHost();
        const paragraphs = [...document.querySelectorAll('#agenticMessages [data-agentic-segment-markdown="assistant"]')];
        const earlier = paragraphs.find((node) => node.textContent.includes(before.text.trim()));
        const later = paragraphs.find((node) => node.textContent.includes(after.text));
        return {
          beforeImage: Boolean(earlier?.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING),
          afterImage: Boolean(host?.compareDocumentPosition(later || earlier) & Node.DOCUMENT_POSITION_FOLLOWING),
          afterCount: paragraphs.filter((node) => node.textContent.includes(after.text)).length
        };
      };
      hook.renderRun({ ...run, status: 'running' });
      const send = (event, sequence) => hook.receiveRunEvent({ ...run, threadId: 'agentic-smoke-thread', sequence, event });
      send(before, 1);
      await waitFor(() => document.querySelector('#agenticMessages [data-agentic-live-output="true"]')?.textContent.includes(before.text.trim()));
      // Deliver the image and the next delta in the same frame.
      send(created, 2);
      send(after, 3);
      await waitFor(() => findImage() && document.getElementById('agenticMessages')?.textContent.includes(after.text));
      const liveHost = findHost();
      const liveOrder = readOrder();

      const finalText = before.text + after.text;
      const agenticEvents = [before, created, after].map((event, index) => ({ ...event, ipcSequence: index + 1 }));
      send({ type: 'run_terminal', output: { status: 'completed', finalText } }, 4);
      await waitFor(findImage);
      const completedOrder = readOrder();
      const hostPreserved = findHost() === liveHost;

      hook.completeRun({ ...run, finalText, agenticEvents });
      const refreshedOrder = readOrder();
      hook.renderRun({ ...run, runId: 'agentic_artifact_preview_history_smoke', status: 'completed', finalText, agenticEvents });
      const image = await waitFor(findImage);
      const restoredOrder = readOrder();
      const host = findHost();
      const transcript = host?.closest('.message-body')?.querySelector('.agentic-transcript');
      const gallery = host?.querySelector('.markdown-artifacts');
      const artifact = host?.querySelector('[data-markdown-artifact]');
      const preview = host?.querySelector('[data-markdown-artifact-preview]');
      const link = host?.querySelector('.markdown-artifact-link');
      const rect = (node) => {
        const value = node?.getBoundingClientRect();
        return { width: Math.round(value?.width || 0), left: Math.round(value?.left || 0), right: Math.round(value?.right || 0) };
      };
      link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await waitFor(() => document.querySelector('.markdown-artifact-lightbox'));
      const lightboxVisible = Boolean(document.querySelector('.markdown-artifact-lightbox img'));
      document.querySelector('.markdown-artifact-lightbox-toolbar button')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await waitFor(() => !document.querySelector('.markdown-artifact-lightbox'));
      const scrollHost = document.getElementById('agenticMessages');
      const scrollRect = scrollHost?.getBoundingClientRect();
      const hostRect = host?.getBoundingClientRect();
      if (scrollHost && scrollRect && hostRect) {
        scrollHost.scrollTop += hostRect.top - scrollRect.top - 18;
        await wait(80);
      }
      return {
        title: document.title,
        frameworkOverlayPresent: Boolean(document.querySelector('vite-error-overlay, #webpack-dev-server-client-overlay')),
        heading: host?.querySelector('.markdown-artifacts-heading')?.textContent || '',
        linkText: link?.textContent || '',
        pathText: host?.querySelector('.markdown-artifact-path')?.textContent || '',
        actions: [...(host?.querySelectorAll('.markdown-artifact-actions button') || [])].map((button) => String(button.textContent || '').trim()),
        host: rect(host),
        transcript: rect(transcript),
        gallery: rect(gallery),
        artifact: rect(artifact),
        preview: rect(preview),
        liveOrder,
        completedOrder,
        refreshedOrder,
        restoredOrder,
        hostPreserved,
        imageNaturalWidth: Number(image.naturalWidth || 0),
        lightboxVisible,
        horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth)
      };
    })();
  `;
}

function buildTaskResetExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const started = Date.now();
      while (!window.__agenticSmokeRender || !window.ChatMarkdownViewer) {
        if (Date.now() - started > 30000) throw new Error('agentic_smoke_render_hook_timeout');
        await wait(50);
      }
      const hook = window.__agenticSmokeRender;
      const oldRun = { runId: 'reset-old-run', threadId: 'reset-old-thread', status: 'completed', prompt: 'Old task', finalText: 'OLD_TASK_ANSWER' };
      hook.renderRun(oldRun);
      await wait(100);
      const before = hook.snapshot();
      document.getElementById('newAgenticConversationBtn').click();
      const immediate = hook.snapshot();
      await wait(100);
      // Replay the old run's approval-refresh callback after the new task is visible.
      hook.refreshView({ preserveMessages: true, refreshRunId: oldRun.runId });
      await wait(100);
      const lateRefresh = hook.snapshot();
      const receive = (run, sequence, event) => hook.receiveRunEvent({
        runId: run.runId, threadId: run.threadId, workspaceId: 'agentic-smoke-workspace', sequence, event
      });
      receive(oldRun, 10, { type: 'run_terminal', output: { ok: true, status: 'completed', finalText: 'OLD_TASK_ANSWER' } });
      await wait(150);
      const lateTerminal = hook.snapshot();

      const currentRun = { runId: 'reset-current-run', threadId: immediate.draft.threadId, status: 'running', prompt: 'Current task', liveOutput: 'CURRENT_TASK_ANSWER' };
      const seed = (selectedRunId = currentRun.runId, preserveMessages = false) => hook.renderRuns({
        threadId: currentRun.threadId, activeRunId: currentRun.runId, selectedRunId,
        running: true, runs: [currentRun, oldRun], preserveMessages
      });
      // Starting a run reuses the message container that rendered the empty React view.
      seed(currentRun.runId, true);
      await wait(100);
      receive(oldRun, 20, { type: 'text_delta', text: 'STALE_TEXT_DELTA' });
      receive(oldRun, 21, { type: 'reasoning_delta', reasoning: 'STALE_REASONING_DELTA' });
      await wait(100);
      const lateStreaming = hook.snapshot();
      receive(currentRun, 1, { type: 'text_delta', text: ' CURRENT_DELTA_OK' });
      await wait(100);
      const currentStreaming = hook.snapshot();

      // Viewing another task while a run is active must not receive that run's output.
      seed(oldRun.runId);
      await wait(100);
      const historyBefore = hook.snapshot();
      receive(currentRun, 30, { type: 'text_delta', text: 'BACKGROUND_DELTA' });
      receive(currentRun, 31, { type: 'run_terminal', output: { ok: true, status: 'completed', finalText: 'BACKGROUND_FINAL' } });
      await wait(150);
      const historyAfter = hook.snapshot();
      const emptyThreadId = immediate.draft.threadId;
      hook.renderRuns({ threadId: emptyThreadId, activeRunId: '', selectedRunId: '', runs: [oldRun] });
      await wait(100);
      return {
        title: document.title, url: location.href, before: before.text,
        immediate: { text: immediate.text, draft: immediate.draft },
        lateRefresh: { text: lateRefresh.text, draft: lateRefresh.draft },
        lateTerminal: { text: lateTerminal.text, draft: lateTerminal.draft },
        lateStreaming: lateStreaming.text, currentStreaming: currentStreaming.text,
        historyBefore: historyBefore.text, historyAfter: historyAfter.text,
        finalText: hook.snapshot().text
      };
    })();
  `;
}

async function main() {
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv('local-rag-agentic-rendering-ui-');
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, ...ELECTRON_UI_SMOKE_FLAGS, '.'], {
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
    stderr = (stderr + String(chunk || '')).slice(-12000);
  });

  try {
    await waitForDebugger(port, 45000);
    const page = await pickPageTarget(port, 45000);
    const client = new CdpClient(page.webSocketDebuggerUrl, 60000);
    await client.connect();
    const rendererErrors = [];
    client.ws.addEventListener('message', (event) => {
      try {
        const payload = JSON.parse(String(event.data || '{}'));
        if (payload.method === 'Runtime.exceptionThrown') rendererErrors.push(payload.params.exceptionDetails);
        if (payload.method === 'Runtime.consoleAPICalled' && payload.params.type === 'error') rendererErrors.push(payload.params.args);
      } catch {}
    });
    try {
      await client.send('Page.enable');
      await client.send('Runtime.enable');
      await client.evaluate("window.localStorage.setItem('private-archive:agentic-smoke-render-hook', '1'); true;");
      await client.evaluate("window.localStorage.setItem('private-archive:chat-smoke-render-hook', '1'); true;");
      await client.send('Page.reload');
      await waitForEvaluation(client, 'Boolean(window.__agenticSmokeRender && window.ChatMarkdownViewer?.renderMarkdown)');
      if (process.argv.includes('--context-compression-only')) {
        await waitForEvaluation(client, 'window.__agenticSmokeRender.snapshot().runtimeModelsReady === true');
      }
      if (process.argv.includes('--reasoning-group-only') || process.argv.length === 2) {
        await waitForEvaluation(client, 'window.__agenticSmokeRender.snapshot().runtimeModelsReady === true');
        const reasoningGroupSnapshot = await client.evaluate(buildReasoningGroupingExpression());
        if (process.argv.includes('--reasoning-group-only')) {
          console.log(JSON.stringify(reasoningGroupSnapshot));
          return;
        }
      }
      if (process.argv.includes('--wait-deadline-only')) {
        let timeout = '';
        try { await client.evaluate('window.__smokePendingPromise = new Promise(() => {})', 100); }
        catch (error) { timeout = error.message; }
        assert(timeout.includes('cdp_request_timeout:Runtime.evaluate'), `a renderer promise without a result must time out in Node: ${timeout}`);
        assert(client.pending.size === 0, 'the timed-out evaluation must be released');
        assert(await client.evaluate('true'), 'later evaluations must still work');
        await client.evaluate('delete window.__smokePendingPromise; true');
        console.log(JSON.stringify({ ok: true, timeout }));
        return;
      }
      if (process.argv.includes('--execution-log-only')) {
        const { buildExecutionLogViewExpression } = require('./fixtures/agentic-execution-log');
        const result = await client.evaluate(buildExecutionLogViewExpression());
        assert(result.tabLabel === '실행 기록', `log tab must not count runtime events as calls: ${result.tabLabel}`);
        assert(result.initial.statuses[0] === '응답 대기', 'live requests must remain pending');
        assert(result.initial.count.includes('불러온 호출 2개'), `loaded count must state its scope: ${result.initial.count}`);
        assert(result.reopened.reads > 0 && result.reopened.statuses[1] === '완료', 'reopening after completion must reload records');
        assert(result.reopened.statuses[0] === '결과 미수신' && result.reopened.rawStatus === 'running', 'missing responses must be labelled without rewriting native state');
        assert(result.disconnected.statuses[0] === '상태 확인 필요' && result.disconnected.message.includes('fixture connection unavailable'), 'a failed read must show uncertainty and the read error');
        assert(result.reconnected[0] === '결과 미수신', 'a recovered connection must restore the current observation');
        assert(result.paged.includes('불러온 호출 3개'), 'pagination must count loaded records');
        assert(result.late.statuses[0] === '실패' && result.late.text.includes('native result arrived'), 'a real late result must replace the missing-result display and detail');
        assert(result.late.count.includes('불러온 호출 3개'), 'refresh must retain loaded pages');
        console.log(JSON.stringify({ ok: true, executionLog: result }));
        return;
      }
      if (process.argv.includes('--goal-only')) {
        const result = await client.evaluate(`(async () => {
          const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
          const started = Date.now();
          while (!window.__agenticSmokeRender || !window.ChatMarkdownViewer?.renderMarkdown) {
            if (Date.now() - started > 10000) throw new Error('goal_ui_not_ready');
            await wait(50);
          }
          const goal = { objective: 'LAN 토폴로지 구현과 Chrome 검증', createdAt: 1, threadId: 'fixture' };
          const pinned = () => document.querySelector('[data-agentic-composer] [data-agentic-goal]')?.innerText || '';
          const pins = {};
          const labels = {};
          for (const status of ['active', 'paused', 'blocked', 'complete']) {
            window.__agenticSmokeRender.renderRun({ runId: 'goal-ui', status: status === 'active' ? 'running' : 'completed',
              prompt: goal.objective, agenticCommand: { command: 'goal', token: '/goal' },
              finalText: status === 'complete' ? 'Goal 실행 결과를 확인했습니다.' : '',
              agenticEvents: ['active', status].map(s => ({ type: 'codex_goal', output: { engine: 'codex', goal: { ...goal, status: s } } })) });
            await wait(100);
            labels[status] = document.querySelector('[data-agentic-current-activity]')?.textContent || '';
            pins[status] = pinned();
          }
          const previous = { runId: 'previous', threadId: 'a', status: 'completed', prompt: goal.objective,
            agenticEvents: [{ type: 'codex_goal', output: { goal: { ...goal, status: 'paused' } } }] };
          for (const key of ['followUp', 'otherThread', 'clear']) {
            const threadId = key === 'otherThread' ? 'b' : 'a';
            window.__agenticSmokeRender.renderRuns({ threadId, activeRunId: key, selectedRunId: key,
              runs: [{ runId: key, threadId, status: 'completed', prompt: key,
                agenticEvents: key === 'clear' ? [{ type: 'codex_goal', output: { goal: null } }] : [] }, previous] });
            pins[key] = pinned();
          }
          const live = { runId: 'live-goal', threadId: 'live', status: 'running', prompt: '진행' };
          window.__agenticSmokeRender.renderRun(live);
          window.__agenticSmokeRender.receiveRunEvent({ ...live, workspaceId: 'agentic-smoke-workspace', sequence: 1,
            event: { type: 'codex_goal', output: { engine: 'codex', goal: { ...goal, status: 'active' } } } });
          await wait(100);
          pins.live = pinned();
          document.getElementById('attachAgenticFileBtn')?.click();
          await wait(80);
          const menuLabel = document.querySelector('[data-agentic-command="goal"]')?.textContent || '';
          document.querySelector('[data-agentic-command="goal"]')?.click();
          await wait(80);
          return { labels, pins, objective: goal.objective, menuLabel, draft: document.getElementById('agenticTaskPrompt')?.value || '' };
        })()`);
        for (const [status, label] of Object.entries({ active: 'Goal 진행 중', paused: 'Goal 일시 정지', blocked: 'Goal 진행 불가', complete: 'Goal 완료 · Codex 판정' })) {
          assert(String(result.labels[status]).includes(String(label)), `goal status ${status}: ${result.labels[status]}`);
          if (status !== 'complete') assert(result.pins[status].includes(result.objective) && result.pins[status].includes(label), `missing pinned goal: ${status}`);
        }
        assert(result.pins.followUp.includes(result.objective), 'follow-up must keep the goal');
        assert(result.pins.live.includes(result.objective), 'live goal missing');
        assert(!result.pins.complete && !result.pins.otherThread && !result.pins.clear, 'resolved or unrelated goal still pinned');
        assert(result.menuLabel.includes('Goal') && result.draft.startsWith('/goal '), `goal menu must insert the native goal command: ${JSON.stringify(result)}`);
        assert(rendererErrors.length === 0, `renderer errors: ${JSON.stringify(rendererErrors)}`);
        const screenshotDir = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR || '').trim();
        const screenshot = screenshotDir ? await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'native-goal') : '';
        console.log(JSON.stringify({ ok: true, ...result, screenshot }));
        return;
      }
      if (process.argv.includes('--task-reset-only')) {
        await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
        const result = await client.evaluate(buildTaskResetExpression());
        assert(result.title === '개인 기록' && result.url.includes('/build/renderer/index.html'), 'task reset must test the app page');
        assert(result.before.includes('OLD_TASK_ANSWER'), 'previous task must be rendered before reset');
        for (const key of ['immediate', 'lateRefresh', 'lateTerminal']) {
          assert(!result[key].text.includes('OLD_TASK_ANSWER'), `${key}: previous task output survived a new task`);
          assert(result[key].draft.threadId !== 'reset-old-thread' && !result[key].draft.activeRunId && !result[key].draft.selectedRunId, `${key}: new task selection was overwritten`);
        }
        assert(result.lateStreaming.includes('CURRENT_TASK_ANSWER') && !/STALE_|OLD_TASK_ANSWER|workspace를 선택하고 작업을 입력/.test(result.lateStreaming), 'new run must replace the empty view and exclude another task stream');
        assert(result.currentStreaming.includes('CURRENT_DELTA_OK'), 'current task must still stream');
        assert(result.historyBefore.includes('OLD_TASK_ANSWER'), 'explicitly selected history must remain viewable');
        assert(result.historyAfter.includes('OLD_TASK_ANSWER') && !/BACKGROUND_|CURRENT_TASK_ANSWER/.test(result.historyAfter), 'background completion must not overwrite history preview');
        assert(result.finalText.includes('workspace를 선택하고 작업을 입력'), 'new task must show the empty transcript');
        assert(rendererErrors.length === 0, `renderer reported errors: ${JSON.stringify(rendererErrors)}`);
        const screenshotDir = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR || '').trim();
        const screenshotPaths = screenshotDir ? [await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'task-reset-1440')] : [];
        console.log(JSON.stringify({ ok: true, result, rendererErrors, screenshotPaths }));
        return;
      }
      const completionOnly = process.argv.includes('--completion-only');
      const approvalOnly = process.argv.includes('--approval-only');
      const eventScrollOnly = process.argv.includes('--event-scroll-only');
      const scrollStabilityOnly = process.argv.includes('--scroll-stability-only');
      const errorGroupOnly = process.argv.includes('--error-group-only');
      const finalReplayOnly = process.argv.includes('--final-replay-only');
      const contextCompressionOnly = process.argv.includes('--context-compression-only');
      const activityThemeOnly = process.argv.includes('--activity-theme-only');
      const darkSurfaceAuditOnly = process.argv.includes('--dark-surface-audit-only');
      const focusedWorkspaceOnly = process.argv.includes('--focused-workspace-only');
      const artifactPreviewOnly = process.argv.includes('--artifact-preview-only');
      if (artifactPreviewOnly) {
        const snapshots = [];
        const screenshotPaths = [];
        const screenshotDir = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR || '').trim();
        for (const width of [1440, 760]) {
          await client.send('Emulation.setDeviceMetricsOverride', {
            width,
            height: 900,
            deviceScaleFactor: 1,
            mobile: false
          });
          const snapshot = await client.evaluate(buildArtifactPreviewExpression());
          for (const phase of ['liveOrder', 'completedOrder', 'refreshedOrder', 'restoredOrder']) {
            const order = snapshot?.[phase];
            assert(order?.beforeImage && order?.afterImage && order?.afterCount === 1,
              `image should stay between the surrounding text in ${phase} at ${width}px: ${JSON.stringify(order)}`);
          }
          assert(snapshot?.hostPreserved, `finishing the response should preserve the live artifact card at ${width}px`);
          assert(String(snapshot?.heading || '').includes('생성된 이미지'), `artifact heading missing at ${width}px`);
          assert(snapshot?.linkText === 'capture.png', `artifact filename link missing at ${width}px`);
          assert(snapshot?.pathText === 'output/capture.png', `artifact relative path missing at ${width}px`);
          assert(JSON.stringify(snapshot?.actions || []) === JSON.stringify(['파일 열기', '탐색기', '경로 복사']), `artifact actions changed at ${width}px: ${JSON.stringify(snapshot?.actions)}`);
          assert(Number(snapshot?.imageNaturalWidth || 0) > 0, `artifact preview image failed at ${width}px`);
          assert(snapshot?.lightboxVisible === true, `artifact lightbox failed at ${width}px`);
          assert(Math.abs(Number(snapshot?.host?.width || 0) - Number(snapshot?.transcript?.width || 0)) <= 2, `artifact host width diverged from transcript at ${width}px: ${JSON.stringify(snapshot)}`);
          assert(Math.abs(Number(snapshot?.gallery?.width || 0) - Number(snapshot?.host?.width || 0)) <= 2, `artifact gallery did not fill host at ${width}px: ${JSON.stringify(snapshot)}`);
          assert(Math.abs(Number(snapshot?.artifact?.width || 0) - Number(snapshot?.gallery?.width || 0)) <= 2, `artifact card did not fill gallery at ${width}px: ${JSON.stringify(snapshot)}`);
          assert(Math.abs(Number(snapshot?.preview?.width || 0) - Number(snapshot?.artifact?.width || 0)) <= 2, `artifact preview did not fill card at ${width}px: ${JSON.stringify(snapshot)}`);
          assert(Number(snapshot?.horizontalOverflow || 0) <= 1, `artifact UI caused horizontal overflow at ${width}px: ${snapshot?.horizontalOverflow}`);
          snapshots.push({ width, ...snapshot });
          if (screenshotDir) screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, `artifact-preview-${width}`));
        }
        await client.send('Emulation.clearDeviceMetricsOverride');
        console.log(JSON.stringify({ ok: true, artifactPreviewSnapshots: snapshots, screenshotPaths }));
        return;
      }
      if (darkSurfaceAuditOnly) {
        const snapshots = [];
        const screenshotPaths = [];
        const screenshotDir = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR || '').trim();
        for (const width of [1440, 760]) {
          await client.send('Emulation.setDeviceMetricsOverride', {
            width,
            height: 900,
            deviceScaleFactor: 1,
            mobile: false
          });
          const snapshot = await client.evaluate(buildDarkSurfaceAuditExpression());
          assert(String(snapshot?.title || '') === '개인 기록', `unexpected dark surface audit page title at ${width}px: ${snapshot?.title}`);
          assert(String(snapshot?.url || '').includes('/build/renderer/index.html'), `unexpected dark surface audit page URL at ${width}px: ${snapshot?.url}`);
          const brightSurfaceFindings = Object.entries({
            chat: snapshot?.chat || [],
            citation: snapshot?.citation?.brightSurfaces || [],
            agentic: snapshot?.agentic || [],
            knowledge: snapshot?.knowledge || [],
            admin: snapshot?.admin || []
          }).filter(([, rows]) => rows.length > 0);
          assert(brightSurfaceFindings.length === 0, `visible bright surfaces remained at ${width}px: ${JSON.stringify(brightSurfaceFindings)}`);
          assert(snapshot?.citation?.cardBackground === snapshot?.citation?.surfaceBackground, `citation modal card should use the current dark surface at ${width}px, got ${snapshot?.citation?.cardBackground}`);
          assert(snapshot?.citation?.bodyBackground === snapshot?.citation?.softSurfaceBackground, `citation modal body should use the current dark soft surface at ${width}px, got ${snapshot?.citation?.bodyBackground}`);
          assert((snapshot?.citation?.metaBackgrounds || []).length > 0, `citation metadata should render themed rows at ${width}px`);
          assert((snapshot?.citation?.metaBackgrounds || []).every((color) => color === snapshot?.citation?.softSurfaceBackground), `citation metadata should use the current dark soft surface at ${width}px, got ${JSON.stringify(snapshot?.citation?.metaBackgrounds)}`);
          snapshots.push({ width, ...snapshot });
          if (screenshotDir) screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, `citation-theme-${width}`));
        }
        await client.send('Emulation.clearDeviceMetricsOverride');
        console.log(JSON.stringify({ ok: true, darkSurfaceAuditSnapshots: snapshots, screenshotPaths }));
        return;
      }
      if (activityThemeOnly) {
        const snapshots = [];
        const screenshotPaths = [];
        const screenshotDir = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR || '').trim();
        for (const width of screenshotDir ? [1440, 760] : [1440]) {
          await client.send('Emulation.setDeviceMetricsOverride', {
            width,
            height: 900,
            deviceScaleFactor: 1,
            mobile: false
          });
          const snapshot = await client.evaluate(buildActivityThemeRenderExpression());
          assert(String(snapshot?.title || '') === '개인 기록', `unexpected Agentic page title: ${snapshot?.title}`);
          assert(String(snapshot?.url || '').includes('/build/renderer/index.html'), `unexpected Agentic page URL: ${snapshot?.url}`);
          assert(snapshot?.detailsBackground === snapshot?.activityPalette.surface, `step activity container should use the dark surface, got ${snapshot?.detailsBackground}`);
          assert((snapshot?.itemBackgrounds || []).length === 4, `expected four themed step activity items, got ${JSON.stringify(snapshot?.itemBackgrounds)}`);
          assert((snapshot?.itemBackgrounds || []).every((color) => color === snapshot.activityPalette.softSurface), `step activity items should use the dark soft surface, got ${JSON.stringify(snapshot?.itemBackgrounds)}`);
          assert((snapshot?.itemBorders || []).every((color) => color === snapshot.activityPalette.divider), `step activity item borders should use the slate divider, got ${JSON.stringify(snapshot?.itemBorders)}`);
          assert(Number(snapshot?.visibleItems || 0) === 4, `all step activity items should be visible after expansion, got ${snapshot?.visibleItems}`);
          snapshots.push({ width, ...snapshot });
          if (screenshotDir) {
            await client.evaluate("(() => { const details = document.querySelector('.agentic-step-activity-details'); if (details) details.open = true; return true; })();");
            await sleep(80);
            screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, `activity-theme-${width}`));
          }
        }
        await client.send('Emulation.clearDeviceMetricsOverride');
        console.log(JSON.stringify({ ok: true, activityThemeSnapshots: snapshots, screenshotPaths }));
        return;
      }
      if (focusedWorkspaceOnly) {
        const snapshots = [];
        const screenshotPaths = [];
        const screenshotDir = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR || '').trim();
        for (const width of [1920, 1440, 1180, 1024, 760]) {
          await client.send('Emulation.setDeviceMetricsOverride', {
            width,
            height: 900,
            deviceScaleFactor: 1,
            mobile: false
          });
          const snapshot = await client.evaluate(buildFocusedWorkspaceExpression(width));
          assertFocusedWorkspaceSnapshot(snapshot, width);
          snapshots.push(snapshot);
          if (screenshotDir) {
            if (width === 1920) {
              await client.evaluate("document.getElementById('agenticCenterTab-conversation')?.click(); true;");
              await sleep(80);
              screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'running-1920'));
            } else if (width === 1440) {
              screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'changes-1440'));
              await client.evaluate("document.getElementById('agenticCenterTab-conversation')?.click(); true;");
              await sleep(80);
              screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'running-1440'));
              await client.evaluate("document.getElementById('agenticTaskInboxToggle')?.click(); true;");
              await sleep(80);
              screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'history-1440'));
              await client.evaluate("document.querySelector('[data-agentic-drawer-scrim]')?.click(); true;");
              await sleep(80);
            } else {
              await client.evaluate("document.getElementById('agenticTaskInboxToggle')?.click(); true;");
              await sleep(80);
              screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, `history-${width}`));
              await client.evaluate("document.querySelector('[data-agentic-drawer-scrim]')?.click(); true;");
              await sleep(80);
              if (width < 1024) {
                await client.evaluate("document.getElementById('agenticInspectorToggle')?.click(); true;");
                await sleep(80);
                screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, `inspector-${width}`));
                await client.evaluate("document.querySelector('[data-agentic-drawer-scrim]')?.click(); true;");
                await sleep(80);
              }
            }
          }
        }
        if (screenshotDir) {
          await client.send('Emulation.setDeviceMetricsOverride', {
            width: 1635,
            height: 962,
            deviceScaleFactor: 1,
            mobile: false
          });
          const designQaSnapshot = await client.evaluate(buildFocusedWorkspaceExpression(1635));
          assertFocusedWorkspaceSnapshot(designQaSnapshot, 1635);
          await client.evaluate("document.getElementById('agenticCenterTab-conversation')?.click(); true;");
          await client.evaluate("document.getElementById('agenticTaskInboxToggle')?.click(); true;");
          await sleep(80);
          screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'history-reference-1635x962'));
          await client.evaluate("document.querySelector('[data-agentic-drawer-scrim]')?.click(); true;");
          await client.send('Emulation.setDeviceMetricsOverride', {
            width: 1487,
            height: 1058,
            deviceScaleFactor: 1,
            mobile: false
          });
          const referenceViewportSnapshot = await client.evaluate(buildFocusedWorkspaceExpression(1487));
          assertFocusedWorkspaceSnapshot(referenceViewportSnapshot, 1487);
          await client.evaluate("document.getElementById('agenticCenterTab-conversation')?.click(); true;");
          await sleep(80);
          screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'running-reference-1487x1058'));
          await client.evaluate("document.getElementById('agenticCenterTab-document')?.click(); true;");
          await sleep(80);
          screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'document-reference-1487x1058'));
          await client.evaluate("document.getElementById('agenticCenterTab-verification')?.click(); true;");
          await sleep(80);
          screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'verification-reference-1487x1058'));
          await client.evaluate("document.getElementById('agenticCenterTab-logs')?.click(); true;");
          await sleep(80);
          screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'logs-reference-1487x1058'));
          await client.evaluate("document.getElementById('agenticCenterTab-conversation')?.click(); true;");
        }
        await client.send('Emulation.setDeviceMetricsOverride', {
          width: 1440,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false
        });
        const terminalStates = await client.evaluate(buildFocusedWorkspaceStatusExpression());
        assert(terminalStates?.waiting_approval?.approvalPresent === true, 'approval interrupt missing from focused workspace');
        assert(terminalStates?.waiting_approval?.approvalStructured === true, 'approval interrupt is missing structured decision fields');
        assert(terminalStates?.completed?.outcomeStatus === 'completed', 'completed outcome missing from focused workspace');
        assert(terminalStates?.failed?.outcomeStatus === 'failed', 'failed outcome missing from focused workspace');
        assert(terminalStates?.cancelled?.outcomeStatus === 'cancelled', 'cancelled outcome missing from focused workspace');
        assert(terminalStates?.completed?.outcomeVisible === true, 'completed outcome is clipped from the focused workspace');
        assert(terminalStates?.failed?.outcomeVisible === true, 'failed outcome is clipped from the focused workspace');
        assert(terminalStates?.cancelled?.outcomeVisible === true, 'cancelled outcome is clipped from the focused workspace');
        await client.evaluate(buildFocusedWorkspaceStatusExpression('failed'));
        const failureLogNavigation = await client.evaluate(`
          (() => {
            document.querySelector('[data-agentic-outcome-status="failed"] [data-agentic-center-view="logs"]')?.click();
            return {
              centerView: window.__agenticSmokeRender.snapshot().workspace?.centerView || '',
              logsVisible: Boolean(document.getElementById('agenticLogsPanel')?.getClientRects().length)
            };
          })()
        `);
        assert(failureLogNavigation?.centerView === 'logs' && failureLogNavigation?.logsVisible === true, 'failed outcome did not open the command log tab');
        if (screenshotDir) {
          for (const status of ['waiting_approval', 'completed', 'failed']) {
            await client.evaluate(buildFocusedWorkspaceStatusExpression(status));
            await sleep(80);
            screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, `${status.replace('waiting_', '')}-1440`));
          }
        }
        await client.send('Emulation.clearDeviceMetricsOverride');
        console.log(JSON.stringify({ ok: true, focusedWorkspace: snapshots, terminalStates, failureLogNavigation, screenshotPaths }));
        return;
      }
      if (scrollStabilityOnly) {
        const scrollStabilitySnapshot = await client.evaluate(buildScrollStabilityExpression());
        assertScrollStability(scrollStabilitySnapshot);
        const screenshotDir = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR || '').trim();
        const screenshotPaths = screenshotDir
          ? [await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'scroll-stability-1440')]
          : [];
        console.log(JSON.stringify({ ok: true, scrollStabilitySnapshot, screenshotPaths }));
        return;
      }
      const focusedMode = process.argv.some((arg) => [
        '--approval-only',
        '--completion-only',
        '--error-group-only',
        '--event-scroll-only',
        '--scroll-stability-only',
        '--final-replay-only',
        '--context-compression-only',
        '--recovery-only',
        '--stream-error-only',
        '--task-panel-only',
        '--thinking-merge-only'
      ].includes(arg));
      let eventScrollSnapshot = null;
      if (eventScrollOnly || !focusedMode) {
        await sleep(5000);
        eventScrollSnapshot = await client.evaluate(buildEventScrollExpression());
        assertEventScrollPreserved(eventScrollSnapshot);
      }
      if (eventScrollOnly) {
        console.log(JSON.stringify({ ok: true, eventScrollSnapshot }));
        return;
      }
      const result: any = await client.evaluate(
        approvalOnly
          ? buildApprovalRenderExpression()
          : errorGroupOnly
            ? buildErrorGroupRenderExpression()
          : contextCompressionOnly
            ? buildContextCompressionRenderExpression()
          : completionOnly
            ? buildCompletionRenderExpression()
            : finalReplayOnly
              ? buildFinalReplayExpression()
              : buildRenderExpression(),
        120000
      );
      if (errorGroupOnly) {
        const snapshot = result?.errorGroupSnapshot || {};
        assert(result?.ok === true, `expected error group render result, got ${result?.error || JSON.stringify(result)}`);
        assert(snapshot.groups === 3, `retained errors should render in three step-scoped groups, got ${JSON.stringify(snapshot)}`);
        assert(snapshot.step4Count === '3', `step 4 should group three errors, got ${snapshot.step4Count}`);
        assert(snapshot.step5Count === '1', `step 5 should group one error, got ${snapshot.step5Count}`);
        assert(snapshot.runCount === '3', `run-level events and synthetic errors should remain together, got ${snapshot.runCount}`);
        assert(snapshot.allClosed === true, 'error groups should be closed by default');
        assert(String(snapshot.step4Title || '').includes('Step 4 오류'), `step 4 group title missing: ${snapshot.step4Title}`);
        assert(String(snapshot.step5Title || '').includes('Step 5 오류'), `step 5 group title missing: ${snapshot.step5Title}`);
        assert(String(snapshot.runTitle || '').includes('실행 오류'), `run-level group title missing: ${snapshot.runTitle}`);
        assert(snapshot.step4Entries === 3, `expanded step 4 should expose three distinct errors, got ${snapshot.step4Entries}`);
        assert(JSON.stringify(snapshot.step4Statuses) === JSON.stringify(['retrying', 'retrying', 'failed']), `expanded diagnostics should preserve retry status, got ${JSON.stringify(snapshot.step4Statuses)}`);
        assert(String(snapshot.step4EntryTexts?.[0] || '').includes('retry_one'), `first step error should remain distinct, got ${JSON.stringify(snapshot.step4EntryTexts)}`);
        assert(String(snapshot.step4EntryTexts?.[1] || '').includes('retry_two'), `second step error should remain distinct, got ${JSON.stringify(snapshot.step4EntryTexts)}`);
        assert(String(snapshot.step4EntryTexts?.[2] || '').includes('retry_terminal'), `terminal step error should remain distinct, got ${JSON.stringify(snapshot.step4EntryTexts)}`);
        assert(String(snapshot.step4EntryTexts?.[1] || '').includes('<span data-error-injection="true">loop</span>'), 'diagnostic HTML metacharacters should remain literal text');
        assert(snapshot.step4BeforeActivity === true, 'step error group should stay at the first error occurrence before later step activity');
        assert(snapshot.step5Status === 'retrying', `nested error-log output status should be preserved, got ${snapshot.step5Status}`);
        assert(snapshot.runEntries === 3, `expanded run group should expose event, final, and run errors, got ${snapshot.runEntries}`);
        assert(String(snapshot.runText || '').includes('cancel summary'), 'run_error event should remain in the run-level group');
        assert(String(snapshot.runText || '').includes('failed final summary'), 'failed synthetic final text should remain in the run-level group');
        assert(String(snapshot.runText || '').includes('terminal run failure'), 'synthetic run.error should remain in the run-level group');
        assert(snapshot.injectedElements === 0, `diagnostic text should not inject DOM elements, got ${snapshot.injectedElements}`);
        assert(String(snapshot.step4Text || '').includes('retry_one'), 'expanded diagnostics should preserve error codes');
        assert(String(snapshot.step4Text || '').includes('terminal loop failure'), 'expanded diagnostics should preserve error messages');
        assert(snapshot.standaloneErrorCards === 0, `grouped errors should not remain as standalone expanded cards, got ${snapshot.standaloneErrorCards}`);
        for (const field of ['원인 설명:', '현재 실행 함수: consumeUpstreamLlmResponse', '이전 실행 함수/작업:', 'previous-read', '예외 발생 위치:', 'client-h1.js:946:18', '중첩 원인', '모델 HTTP/스트리밍 진단:', 'argumentsComplete', '오류 직전 실행 이력:']) {
          assert(String(snapshot.step4EntryTexts?.[0] || '').includes(field), `expanded structured diagnostic field missing: ${field}`);
        }
        const viewportChecks = [];
        const screenshotPaths = [];
        const screenshotDir = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR || '').trim();
        for (const width of [1440, 760, 390]) {
          await client.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
          const visible = await client.evaluate(`(async () => {
            await new Promise((resolve) => setTimeout(resolve, 150));
            const group = document.querySelector('[data-agentic-error-group="step:4"]');
            const scrollHost = document.getElementById('agenticMessages');
            scrollHost.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -240 }));
            const details = group.querySelector('details');
            const summary = details.querySelector('summary');
            if (details.open) summary.click();
            const activityHeight = document.querySelector('[data-agentic-activity-group]').getBoundingClientRect().height;
            const collapsedErrorHeights = [...document.querySelectorAll('[data-agentic-error-group^="step:"]')]
              .map((errorGroup) => errorGroup.getBoundingClientRect().height);
            summary.click();
            for (let attempt = 0; attempt < 50 && !group.querySelector('.agentic-segment-code'); attempt += 1) {
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
            scrollHost.scrollTop += group.getBoundingClientRect().top - scrollHost.getBoundingClientRect().top - 18;
            scrollHost.dispatchEvent(new Event('scroll'));
            await new Promise((resolve) => setTimeout(resolve, 120));
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const rect = group.getBoundingClientRect();
            return { title: document.title, url: location.href, bodyLength: document.body.innerText.length, width: innerWidth,
              groupWidth: rect.width, groupHeight: rect.height, groupTop: rect.top, activityHeight, collapsedErrorHeights,
              expanded: details.open, diagnosticCharacters: group.querySelector('.agentic-segment-code')?.textContent.length || 0,
              horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth) };
          })()`);
          assert(visible.title === '개인 기록' && visible.url.endsWith('/renderer/index.html'), `unexpected app page: ${JSON.stringify(visible)}`);
          assert(
            visible.activityHeight > 0 && visible.collapsedErrorHeights.length === 2
              && visible.collapsedErrorHeights.every((height) => Math.abs(height - visible.activityHeight) <= 1),
            `collapsed step errors should match Activity height at ${width}px: ${JSON.stringify(visible)}`
          );
          assert(visible.bodyLength > 100 && visible.groupWidth > 150 && visible.groupHeight > 100 && visible.groupTop >= 0 && visible.expanded && visible.diagnosticCharacters > 1000, `diagnostics view must be visible and nonblank: ${JSON.stringify(visible)}`);
          assert(visible.horizontalOverflow <= 2, `diagnostics should fit the viewport: ${JSON.stringify(visible)}`);
          viewportChecks.push(visible);
          if (screenshotDir) screenshotPaths.push(await captureFocusedWorkspaceScreenshot(client, screenshotDir, `error-details-${width}`));
        }
        assert(rendererErrors.length === 0, `renderer reported errors: ${JSON.stringify(rendererErrors)}`);
        console.log(JSON.stringify({ ok: true, groups: snapshot.groups, entries: snapshot.step4Entries, diagnosticCharacters: snapshot.step4EntryTexts?.[0]?.length, viewportChecks, rendererErrors, screenshotPaths }));
        return;
      }
      if (contextCompressionOnly) {
        assert(result?.ok === true, 'expected context compression render result');
        assert(result.groupCount === 1, `context recovery should render as one summary group, got ${result.groupCount}`);
        assert(result.retainedCount === 241, `context recovery should retain all 241 events, got ${result.retainedCount}`);
        assert(result.detailCount === 24, `context recovery DOM should be capped at 24 details, got ${result.detailCount}`);
        assert(String(result.omittedText || '').includes('217'), `omitted recovery count missing: ${result.omittedText}`);
        assert(result.groupOpen === true, 'structured context patch should preserve expanded state');
        assert(result.markdownNodePreserved === true, 'structured context patch should preserve the existing markdown node');
        assert(result.fullRenderDelta === 0 && result.partialRenderDelta === 0, `structured context patch should avoid transcript rerenders: ${JSON.stringify(result)}`);
        assert(result.structuredPatchDelta === 1, `structured context patch counter should increment once, got ${result.structuredPatchDelta}`);
        assert(result.domNodeCount < 300, `bounded context activity should keep DOM below 300 nodes, got ${result.domNodeCount}`);
        assert(String(result.phase || '').includes('241회') && String(result.phase || '').includes('완료'), `context recovery summary missing: ${result.phase}`);
        assert(String(result.activity || '').includes('최소 이력 재구성 완료'), `active compaction stage missing: ${result.activity}`);
        const screenshotDir = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR || '').trim();
        if (screenshotDir) {
          result.screenshotPaths = [await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'context-activity-bounded')];
        }
        console.log(JSON.stringify(result));
        return;
      }
      if (approvalOnly) {
        assert(result?.ok === true, 'expected approval render result');
        assert(result.refreshRaceSnapshot?.approvalControlCount === 2, 'approval event should provide temporary controls while pending refresh is unresolved');
        assert(result.completedSnapshot?.approvalControlCount === 0, 'completed run should not recreate a stale approval from preserved tool_result events');
        assert(result.unrelatedRunSnapshot?.approvalControlCount === 0, 'approval controls should not render on an unrelated selected run');
        assert(result.owningRunSnapshot?.approvalControlCount === 2, 'pending approval controls should render on their owning run');
        assert((result.owningRunSnapshot?.approvalRunIds || []).every((runId) => runId === 'approval_render_run_a'), `approval controls should retain owning run id, got ${JSON.stringify(result.owningRunSnapshot?.approvalRunIds || [])}`);
        assert(result.owningApprovalSnapshot?.cardCount === 1, `selected run should render one structured approval interrupt, got ${result.owningApprovalSnapshot?.cardCount}`);
        assert(String(result.owningApprovalSnapshot?.purpose || '').includes('명령 실행'), `approval purpose missing: ${JSON.stringify(result.owningApprovalSnapshot)}`);
        assert(String(result.owningApprovalSnapshot?.command || '').includes('npm test'), `approval command missing: ${JSON.stringify(result.owningApprovalSnapshot)}`);
        assert(String(result.owningApprovalSnapshot?.scope || '').trim().length > 0, `approval scope missing: ${JSON.stringify(result.owningApprovalSnapshot)}`);
        assert(String(result.owningApprovalSnapshot?.risk || '').trim().length > 0, `approval risk missing: ${JSON.stringify(result.owningApprovalSnapshot)}`);
        assert(String(result.owningApprovalSnapshot?.reason || '').trim().length > 0, `approval reason missing: ${JSON.stringify(result.owningApprovalSnapshot)}`);
        assert(JSON.stringify(result.owningApprovalSnapshot?.decisions || []) === JSON.stringify(['승인', '거절']), `approval decisions changed: ${JSON.stringify(result.owningApprovalSnapshot?.decisions || [])}`);
        assert(result.owningApprovalSnapshot?.role === 'alert', `approval interrupt should be an alert, got ${result.owningApprovalSnapshot?.role}`);
        assert(result.owningApprovalSnapshot?.focused === true, 'new approval interrupt should receive focus once');
        assert(result.finalizedSnapshot?.approvalControlCount === 0, 'locally finalized approval should not be synthesized after a refresh failure');
        assert(result.orphanSnapshot?.sendEnabled && result.orphanSnapshot?.newTaskEnabled, 'an orphaned approval must not lock task controls');
        assert(result.orphanSnapshot?.banner.includes('대기 중인 승인이 없습니다'), 'loaded empty approvals must not show indefinite loading');
        assert(result.resumableSnapshot?.text === '계속하기' && result.resumableSnapshot?.enabled, 'approved requests must expose a usable continue button');
        assert(result.resumableSnapshot?.approveCount === 0, 'recovery must not ask to approve or replay the same action again');
        assert(result.retryFailureSnapshot?.staleResumeRemoved && result.retryFailureSnapshot?.sendEnabled && result.retryFailureSnapshot?.newTaskEnabled, 'missing approval must remove stale recovery controls and unlock new tasks');
        assert(result.retryFailureSnapshot?.status === 'failed', 'resume failure must leave approval waiting state');
        assert(result.retryFailureSnapshot?.bodyLength > 100 && !result.retryFailureSnapshot?.errorOverlay, 'approval recovery page should remain healthy');
        const screenshotDir = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR || '').trim();
        if (screenshotDir) result.screenshotPaths = [await captureFocusedWorkspaceScreenshot(client, screenshotDir, 'approval-resume-recovery')];
        console.log(JSON.stringify(result));
        return;
      }
      if (completionOnly) {
        assert(result?.ok === true, 'expected completion render result');
        assert(result.sameMessageBox === true, 'completing a run should preserve the Agentic message container');
        assert(result.priorNodePreservedAfterFirstDelta === true, 'the first current-run delta should not remount an earlier failed run');
        assert(result.firstDeltaFullRenderDelta === 0, `the first current-run delta should not trigger a full thread render, got ${result.firstDeltaFullRenderDelta}`);
        assert(result.firstDeltaPartialRenderDelta === 0, `the first current-run delta should mount only its live segment, got ${result.firstDeltaPartialRenderDelta} partial renders`);
        assert(result.priorNodePreserved === true, 'completing a run should not remount an earlier failed run');
        assert(result.priorMarker === 'same-node', 'earlier run DOM state should survive current-run completion');
        assert(result.fullRenderDelta === 0, `completion should not trigger a full thread render, got ${result.fullRenderDelta}`);
        assert(result.partialRenderDelta >= 1, `completion should render the current run in place, got ${result.partialRenderDelta}`);
        assert(String(result.text || '').includes('prior failed output must remain mounted'), 'earlier failed output should stay visible');
        assert(String(result.text || '').includes('current final output'), 'completed output should replace the current partial output');
        assert(result.streamingBadges === 0, `completed output should not keep a streaming badge, got ${result.streamingBadges}`);
        assert(result.outcome?.present === true && result.outcome?.status === 'completed', `completed outcome strip missing: ${JSON.stringify(result.outcome)}`);
        assert(result.outcome?.outsideTranscript === false, 'terminal outcome must append inside the transcript');
        assert(String(result.outcome?.text || '').includes('작업 완료'), `completed outcome title missing: ${JSON.stringify(result.outcome)}`);
        console.log(JSON.stringify({
          ok: true,
          sameMessageBox: result.sameMessageBox,
          firstDeltaFullRenderDelta: result.firstDeltaFullRenderDelta,
          firstDeltaPartialRenderDelta: result.firstDeltaPartialRenderDelta,
          priorNodePreserved: result.priorNodePreserved,
          fullRenderDelta: result.fullRenderDelta,
          partialRenderDelta: result.partialRenderDelta
        }));
        return;
      }
      if (finalReplayOnly) {
        assert(result?.ok === true, 'expected final replay render result, got ' + result?.error);
        assert(result.progressOccurrences === 1, 'Agentic progress text should render once before final replay, got ' + JSON.stringify(result));
        assert(result.bufferedOccurrences === 1, 'Agentic final replay chunks should stay buffered instead of rendering a second copy, got ' + result.bufferedOccurrences);
        assert(result.doneOccurrences === 1, 'Agentic final replay should still render exactly once after completion, got ' + result.doneOccurrences);
        assert(result.finalText === 'AGENTIC_FINAL_REPLAY_MARKER', 'Agentic final replay should be promoted to finalText on completion, got ' + result.finalText);
        console.log(JSON.stringify(result));
        return;
      }
      const streamErrorOnly = process.argv.includes('--stream-error-only');
      if (streamErrorOnly) {
        const snapshot = result?.streamErrorPreservationSnapshot || {};
        assert(result?.ok === true, 'expected render result');
        assert(snapshot.activityGroups === 1, `stream failure should preserve the activity card, got ${JSON.stringify(snapshot)}`);
        assert(snapshot.reasoningSegments === 1, `stream failure should preserve the merged reasoning segment, got ${snapshot.reasoningSegments}`);
        assert(snapshot.assistantSegments === 1, `stream failure should preserve partial assistant output, got ${snapshot.assistantSegments}`);
        assert(snapshot.resultSegments === 1, `stream failure should preserve completed tool results, got ${snapshot.resultSegments}`);
        assert(snapshot.errorSegments === 1, `stream failure should append exactly one error segment, got ${snapshot.errorSegments}`);
        assert((snapshot.eventTypes || []).filter((type) => type === 'stream_error').length === 1, `stream completion should merge the repeated terminal error event, got ${JSON.stringify(snapshot.eventTypes || [])}`);
        assert(String(snapshot.errorText || '').includes('UND_ERR_SOCKET'), 'stream error should include the cause code');
        assert(String(snapshot.errorText || '').includes('other side closed'), 'stream error should include the cause message');
        assert(snapshot.errorContainsPriorOutput === false, 'stream error box should not contain accumulated transcript output');
        console.log(JSON.stringify({ ok: true, streamErrorPreservationSnapshot: snapshot }));
        return;
      }
      const thinkingMergeOnly = process.argv.includes('--thinking-merge-only');
      if (thinkingMergeOnly) {
        assert(result?.ok === true, 'expected render result');
        assert(result.thinkingHistoryMergeSnapshot?.text === 'AB', `completed history refresh should not duplicate thinking, got ${result.thinkingHistoryMergeSnapshot?.text}`);
        assert(result.thinkingHistoryMergeSnapshot?.reasoningSegments === 1, `completed history refresh should keep one reasoning segment, got ${result.thinkingHistoryMergeSnapshot?.reasoningSegments}`);
        assert(String(result.cancelPreservationSnapshot?.messageText || '').includes('partial answer before cancel'), 'thinking merge fix should preserve cancelled local transcript output');
        assert(String(result.cancelPreservationSnapshot?.messageText || '').includes('client_disconnected'), 'thinking merge fix should preserve cancelled run errors');
        console.log(JSON.stringify({ ok: true, thinkingHistoryMergeSnapshot: result.thinkingHistoryMergeSnapshot }));
        return;
      }
      const taskPanelOnly = process.argv.includes('--task-panel-only');
      if (taskPanelOnly) {
        assert(result?.ok === true, 'expected render result');
        assert(result.runHistoryLayoutSnapshot?.tasksPanelOpen === true, 'Agentic task steps should be expanded by default');
        assert(result.todoSnapshot?.panelPresent === true, 'Agentic work inspector should render the todo plan');
        assert(result.todoSnapshot?.todoRows === 10, `expected all 10 work-plan rows, got ${result.todoSnapshot?.todoRows}`);
        assert(String(result.todoSnapshot?.text || '').includes('Render sidebar TODO list'), 'work-plan inspector should include latest todo content');
        console.log(JSON.stringify({
          ok: true,
          tasksPanelOpen: result.runHistoryLayoutSnapshot?.tasksPanelOpen,
          todoRows: result.todoSnapshot?.todoRows
        }));
        return;
      }
      const recoveryOnly = process.argv.includes('--recovery-only');
      if (recoveryOnly) {
        assert(result?.ok === true, 'expected render result');
        assert(result.recoveredFinalSnapshot?.assistantSegments === 1, `recovered candidate should leave one final assistant segment, got ${result.recoveredFinalSnapshot?.assistantSegments}`);
        assert(result.recoveredFinalSnapshot?.candidateVisibleBeforeRecovery === true && result.recoveredFinalSnapshot?.candidateHiddenAfterRecovery === true, 'recovery event should replace the live candidate transcript immediately');
        assert(result.recoveredFinalSnapshot?.hasSupersededCandidate === false, 'recovered candidate conclusion should be removed from the transcript');
        assert(result.recoveredFinalSnapshot?.hasFinal === true, 'accepted final conclusion should remain in the transcript');
        assert(result.truncationRecoverySnapshot?.assistantSegments === 2, `truncation recovery should retain both continuation segments, got ${result.truncationRecoverySnapshot?.assistantSegments}`);
        assert(result.truncationRecoverySnapshot?.hasPrefix === true && result.truncationRecoverySnapshot?.hasSuffix === true, 'truncation recovery should preserve the streamed prefix and continuation suffix');
        console.log(JSON.stringify({
          ok: true,
          recoveredFinalSnapshot: result.recoveredFinalSnapshot,
          truncationRecoverySnapshot: result.truncationRecoverySnapshot
        }));
        return;
      }
      result.eventScrollSnapshot = eventScrollSnapshot;
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: 760,
        height: 760,
        deviceScaleFactor: 1,
        mobile: false
      });
      const mobileNavResult: any = await client.evaluate(buildMobileNavExpression());
      await client.send('Emulation.clearDeviceMetricsOverride');
      assert(result?.ok === true, 'expected render result');
      assert(Number(mobileNavResult?.viewportWidth || 0) === 760, `mobile nav smoke should run at the drawer breakpoint, got ${mobileNavResult?.viewportWidth}`);
      assert(mobileNavResult?.navOpen === true, 'mobile nav menu should open from the menu button');
      assert(String(mobileNavResult?.openButtonDisplay || '') !== 'none', `menu button should be visible at the drawer breakpoint, got ${mobileNavResult?.openButtonDisplay}`);
      assert(String(mobileNavResult?.scrimBackground || '') === 'rgba(0, 0, 0, 0)', `mobile nav scrim should stay transparent instead of turning green, got ${mobileNavResult?.scrimBackground}`);
      assert(Number(mobileNavResult?.scrimOpacity || 0) >= 0.99, `mobile nav scrim should become clickable while open, got opacity ${mobileNavResult?.scrimOpacity}`);
      assert(String(mobileNavResult?.scrimPointerEvents || '') === 'auto', `mobile nav scrim should accept dismissal clicks, got ${mobileNavResult?.scrimPointerEvents}`);
      assert(String(mobileNavResult?.scrimTransform || '') === 'none', `mobile nav scrim should not inherit button hover transform, got ${mobileNavResult?.scrimTransform}`);
      assert(Number(mobileNavResult?.sideNavWidth || 0) > 0 && Number(mobileNavResult?.sideNavWidth || 0) < Number(mobileNavResult?.viewportWidth || 0), `mobile nav should be a side drawer, got width=${mobileNavResult?.sideNavWidth} viewport=${mobileNavResult?.viewportWidth}`);
      assert(mobileNavResult?.closedAfterScrimClick === true, 'mobile nav scrim should still close the drawer');
      assert(String(result.commandUiSnapshot?.badgeText || '').includes('플랜'), `command badge should render plan label, got ${result.commandUiSnapshot?.badgeText}`);
      assert(String(result.commandUiSnapshot?.historyRunText || '').includes('slash command badge render smoke'), `history should render the cleaned run title, got ${result.commandUiSnapshot?.historyRunText}`);
      assert(String(result.commandUiSnapshot?.historyRunText || '').includes('완료'), `history should render the run status, got ${result.commandUiSnapshot?.historyRunText}`);
      assert(!String(result.commandUiSnapshot?.historyRunText || '').includes('/plan'), `history should not leak the slash command token, got ${result.commandUiSnapshot?.historyRunText}`);
      assert(String(result.commandUiSnapshot?.menuLabels || '').includes('파일 첨부'), `command menu should include file attach, got ${result.commandUiSnapshot?.menuLabels}`);
      assert(String(result.commandUiSnapshot?.menuLabels || '').includes('구현/구현'), 'command menu must include the implementation draft');
      assert(String(result.commandUiSnapshot?.menuLabels || '').includes('디자인'), `command menu should include design, got ${result.commandUiSnapshot?.menuLabels}`);
      assert(String(result.commandUiSnapshot?.menuLabels || '').includes('MISRA'), `command menu should include MISRA, got ${result.commandUiSnapshot?.menuLabels}`);
      assert(Number(result.commandUiSnapshot?.menuWidth || 0) > 0 && Number(result.commandUiSnapshot?.menuWidth || 0) <= 240, `command menu should stay compact instead of covering the viewport, got width ${result.commandUiSnapshot?.menuWidth}`);
      assert(Number(result.commandUiSnapshot?.menuWidth || 0) < Number(result.commandUiSnapshot?.viewportWidth || 0), `command menu should not span the full viewport, got menu=${result.commandUiSnapshot?.menuWidth} viewport=${result.commandUiSnapshot?.viewportWidth}`);
      assert(String(result.commandUiSnapshot?.navScrimBackground || '') === 'rgba(0, 0, 0, 0)', `nav scrim should remain transparent, got ${result.commandUiSnapshot?.navScrimBackground}`);
      assert(String(result.commandUiSnapshot?.draft || '').startsWith('/design '), `design menu item should write /design draft, got ${result.commandUiSnapshot?.draft}`);
      assert(String(result.commandUiSnapshot?.misraDraft || '').startsWith('/misra '), `MISRA menu item should write /misra draft, got ${result.commandUiSnapshot?.misraDraft}`);
      assert(String(result.commandUiSnapshot?.goalDraft || '').startsWith('/goal '), 'Goal menu item should write /goal draft');
      assert(result.commandUiSnapshot?.menuClosed === true, 'command menu should close after selecting a command');
      assert(Number(result.agenticPromptAutoGrowSnapshot?.shortHeight) === 40, `Agentic short prompt should keep the compact editor minimum height, got ${result.agenticPromptAutoGrowSnapshot?.shortHeight}`);
      assert(Number(result.agenticPromptAutoGrowSnapshot?.mediumHeight || 0) > Number(result.agenticPromptAutoGrowSnapshot?.shortHeight || 0), `Agentic prompt should grow with multiline input, got short=${result.agenticPromptAutoGrowSnapshot?.shortHeight} medium=${result.agenticPromptAutoGrowSnapshot?.mediumHeight}`);
      assert(Number(result.agenticPromptAutoGrowSnapshot?.maxHeight || 0) > 0 && Number(result.agenticPromptAutoGrowSnapshot?.maxHeight || 0) <= 120, `Agentic compact prompt should use the responsive 120px cap, got ${result.agenticPromptAutoGrowSnapshot?.maxHeight}`);
      assert(Number(result.agenticPromptAutoGrowSnapshot?.cappedHeight || 0) <= Number(result.agenticPromptAutoGrowSnapshot?.maxHeight || 0) + 1, `Agentic prompt should stop growing at its cap, got height=${result.agenticPromptAutoGrowSnapshot?.cappedHeight} max=${result.agenticPromptAutoGrowSnapshot?.maxHeight}`);
      assert(Number(result.agenticPromptAutoGrowSnapshot?.scrollHeight || 0) > Number(result.agenticPromptAutoGrowSnapshot?.cappedHeight || 0), `Agentic capped prompt should retain scrollable content, got scroll=${result.agenticPromptAutoGrowSnapshot?.scrollHeight} height=${result.agenticPromptAutoGrowSnapshot?.cappedHeight}`);
      assert(Number(result.agenticPromptAutoGrowSnapshot?.scrollTop || 0) > 0, 'Agentic capped editor should allow scrolling its content');
      assert(result.reasoningSegments === 1, `expected one merged reasoning segment, got ${result.reasoningSegments}`);
      assert(result.beforeAppend?.reasoningSegments === 1, `expected one reasoning segment before append, got ${result.beforeAppend?.reasoningSegments}`);
      assert(result.beforeAppend?.liveThinkingHosts === 1, `expected one live thinking host before append, got ${result.beforeAppend?.liveThinkingHosts}`);
      assert(String(result.beforeAppend?.liveThinkingSegmentId || '').includes(':1:reasoning:'), `the first reasoning panel should remain live, got ${result.beforeAppend?.liveThinkingSegmentId}`);
      assert(result.liveThinkingHosts === 1, `expected one live thinking host, got ${result.liveThinkingHosts}`);
      assert(result.liveThinkingSegmentId === result.beforeAppend?.liveThinkingSegmentId, 'new reasoning should reuse the first panel');
      assert(result.reasoningHasHeading === false && result.reasoningHasList === false, 'live reasoning should defer markdown parsing until completion');
      assert(result.reasoningLivePlain === true && Number(result.reasoningChildElementCount || 0) === 0, 'live reasoning should remain one plain text node');
      assert(JSON.stringify(result.reasoningDetailOpenStates || []) === JSON.stringify([false]), `merged reasoning should be folded by default, got ${JSON.stringify(result.reasoningDetailOpenStates)}`);
      assert(result.reasoningText === '### Step 1 Reasoning\n\n- first item\n\n### Step 2 Reasoning\n\n- second item\n\n### Step 3 Reasoning\n\n- third item',
        'all three reasoning steps must remain in order without duplication');
      const phoneTurns = result.messageViewportWidth < 720;
      const turnGap = phoneTurns ? 1.1 * result.messageFontSize : 18;
      const turnInset = phoneTurns ? result.messageFontSize : 18;
      assert(Math.abs(Number.parseFloat(result.messageGap) - turnGap) <= .1, `Agentic conversation turn gap should be ${turnGap}px, got ${result.messageGap}`);
      assert(Math.abs(Number.parseFloat(result.messagePaddingTop) - turnInset) <= .1, `Agentic conversation top padding should be ${turnInset}px, got ${result.messagePaddingTop}`);
      assert(String(result.messageMetaMarginBottom || '') === '0px', `User timestamp should sit below the message without extra margin, got ${result.messageMetaMarginBottom}`);
      assert(result.commandSegments === 1, `expected command segment, got ${result.commandSegments}`);
      assert(result.modelSegments === 1, `expected model status segment, got ${result.modelSegments}`);
      assert(String(result.modelText || '').includes('tool call'), 'model status summary should include tool call count');
      assert(result.consoleSegments === 1, `expected console stream segment, got ${result.consoleSegments}`);
      assert(String(result.consoleText || '').includes('console line one'), 'console stream should include stdout text');
      assert(result.resultSegments === 1, `expected tool result segment, got ${result.resultSegments}`);
      assert(String(result.commandText || '').includes('prd.md'), 'command summary should include target path');
      assert(String(result.resultText || '').includes('text'), 'tool result summary should include output summary');
      assert(result.recoverySegments === 1, `expected recovery segment, got ${result.recoverySegments}`);
      assert(result.activityGroups === 1, `expected one folded step activity group, got ${result.activityGroups}`);
      assert(JSON.stringify(result.activityOpenStates || []) === JSON.stringify([false]), `completed step activity should collapse by default, got ${JSON.stringify(result.activityOpenStates)}`);
      assert(String(result.activityText || '').includes('1건') && !/실패 \d+건/.test(result.activityText), 'activity group should count the call once');
      assert(String(result.activityItemKinds || '') === 'model_status|command|tool_stream|tool_result', `step activity group should combine model, command, stream, and result rows, got ${result.activityItemKinds}`);
      assert(result.activityDetailsBackground === result.activityPalette.surface, `step activity container should use the dark surface, got ${result.activityDetailsBackground}`);
      assert((result.activityItemBackgrounds || []).length === 4, `expected four themed step activity items, got ${JSON.stringify(result.activityItemBackgrounds)}`);
      assert((result.activityItemBackgrounds || []).every((color) => color === result.activityPalette.softSurface), `step activity items should use the dark soft surface, got ${JSON.stringify(result.activityItemBackgrounds)}`);
      assert((result.activityItemBorders || []).every((color) => color === result.activityPalette.divider), `step activity item borders should use the dark divider, got ${JSON.stringify(result.activityItemBorders)}`);
      assert(result.debugParitySnapshot?.assistantSegments === 1, `debug stream text should render as one assistant segment, got ${result.debugParitySnapshot?.assistantSegments}`);
      assert(result.debugParitySnapshot?.assistantMarkdownHosts === 1, `debug stream text should expose one assistant markdown host, got ${result.debugParitySnapshot?.assistantMarkdownHosts}`);
      assert(result.debugParitySnapshot?.reasoningSegments === 1, `debug stream reasoning should render as one reasoning segment, got ${result.debugParitySnapshot?.reasoningSegments}`);
      assert(result.debugParitySnapshot?.hasExpectedAnswer === true, 'debug stream answer chunks missing from rendered transcript');
      assert(result.debugParitySnapshot?.hasAnswerHeading === true && result.debugParitySnapshot?.hasAnswerList === true, 'debug stream answer should render as markdown');
      assert(result.debugParitySnapshot?.hasExpectedReasoning === true, 'debug stream reasoning chunks missing from rendered transcript');
      assert(result.attemptRollbackSnapshot?.discardedRemoved === true, 'superseded native-attempt text and reasoning should be removed from the transcript');
      assert(result.attemptRollbackSnapshot?.committedVisible === true, 'committed fallback-attempt text and reasoning should remain visible');
      assert(result.attemptRollbackSnapshot?.reasoningSegments === 1, `attempt rollback should leave one reasoning segment, got ${result.attemptRollbackSnapshot?.reasoningSegments}`);
      assert(result.attemptRollbackSnapshot?.assistantSegments === 1, `attempt rollback should leave one assistant segment, got ${result.attemptRollbackSnapshot?.assistantSegments}`);
      assert(result.completedSnapshot?.assistantSegments === 1, `duplicate final_text should not add another assistant segment, got ${result.completedSnapshot?.assistantSegments}`);
      assert(String(result.completedSnapshot?.text || '').includes('final answer body'), 'completed run final text missing from transcript');
      assert(result.recoveredFinalSnapshot?.assistantSegments === 1, `recovered candidate should leave one final assistant segment, got ${result.recoveredFinalSnapshot?.assistantSegments}`);
      assert(result.recoveredFinalSnapshot?.candidateVisibleBeforeRecovery === true && result.recoveredFinalSnapshot?.candidateHiddenAfterRecovery === true, 'recovery event should replace the live candidate transcript immediately');
      assert(result.recoveredFinalSnapshot?.hasSupersededCandidate === false, 'recovered candidate conclusion should be removed from the transcript');
      assert(result.recoveredFinalSnapshot?.hasFinal === true, 'accepted final conclusion should remain in the transcript');
      assert(result.truncationRecoverySnapshot?.assistantSegments === 2, `truncation recovery should retain both continuation segments, got ${result.truncationRecoverySnapshot?.assistantSegments}`);
      assert(result.truncationRecoverySnapshot?.hasPrefix === true && result.truncationRecoverySnapshot?.hasSuffix === true, 'truncation recovery should preserve the streamed prefix and continuation suffix');
      assert(result.emptyMarkdownSnapshot?.reasoningSegments === 1, `empty reasoning should still preserve its foldable segment, got ${result.emptyMarkdownSnapshot?.reasoningSegments}`);
      assert(result.emptyMarkdownSnapshot?.noContentTextVisible === false, 'empty Agentic markdown hosts should not render a No content placeholder');
      assert(result.emptyMarkdownSnapshot?.noContentBoxes === 0, `empty Agentic markdown hosts should not render No content boxes, got ${result.emptyMarkdownSnapshot?.noContentBoxes}`);
      assert(result.spacingSnapshot?.hostCount === 2, `spacing smoke should render two assistant text hosts, got ${result.spacingSnapshot?.hostCount}`);
      assert(String(result.spacingSnapshot?.firstAssistantText || '').startsWith('프로젝트 코드 분석'), 'completed assistant text should not start with a blank line');
      assert(result.spacingSnapshot?.liveAssistantLeadingBlank === false, 'live assistant text should not start with a blank line');
      assert(Number(result.spacingSnapshot?.liveAssistantTrailingNewlines || 0) <= 2, `live assistant text should keep at most one blank line at the bottom, got ${result.spacingSnapshot?.liveAssistantTrailingNewlines} trailing newlines`);
      assert(Number(result.spacingSnapshot?.liveAssistantHeight || 0) <= Number(result.spacingSnapshot?.liveAssistantLineHeight || 20) * 3.25, `live assistant text should not reserve excessive vertical whitespace, got height=${result.spacingSnapshot?.liveAssistantHeight} lineHeight=${result.spacingSnapshot?.liveAssistantLineHeight}`);
      assert(Number(result.spacingSnapshot?.liveAssistantRowHeight || 0) <= Number(result.spacingSnapshot?.liveAssistantHeight || 0) + Number(result.spacingSnapshot?.liveAssistantLabelHeight || 0) + 16, `assistant transcript row should fit its label and text content, got row=${result.spacingSnapshot?.liveAssistantRowHeight} text=${result.spacingSnapshot?.liveAssistantHeight}`);
      assert(Number(result.spacingSnapshot?.gapAfterFirstText || 0) <= 24, `assistant text should sit close to the following activity block, got gap ${result.spacingSnapshot?.gapAfterFirstText}`);
      assert(Number(result.spacingSnapshot?.gapBeforeLiveText || 0) <= 24, `assistant text should sit close to the previous component block, got gap ${result.spacingSnapshot?.gapBeforeLiveText}`);
      assert(JSON.stringify((result.spacingSnapshot?.stepGroups || []).map((group) => group.step)) === JSON.stringify(['1', '1', '2', '3']), `Agentic transcript should lay out the activity card between messages, got ${JSON.stringify(result.spacingSnapshot?.stepGroups)}`);
      assert(Number(result.spacingSnapshot?.stepGroupGap) === 7, `Agentic steps should have a readable vertical gap, got ${result.spacingSnapshot?.stepGroupGap}`);
      assert((result.spacingSnapshot?.stepGroupGaps || []).every((gap) => Math.abs(Number(gap || 0) - Number(result.spacingSnapshot?.stepGroupGap || 0)) <= 1), `Agentic step gaps should be consistent, got ${JSON.stringify(result.spacingSnapshot?.stepGroupGaps)}`);
      assert(result.singleNewlineSnapshot?.paragraphCount === 1, `single-newline markdown should stay in one paragraph, got ${result.singleNewlineSnapshot?.paragraphCount}`);
      assert(result.singleNewlineSnapshot?.brCount === 2, `single-newline markdown should render exactly two line breaks, got ${result.singleNewlineSnapshot?.brCount}`);
      assert(String(result.singleNewlineSnapshot?.documentWhiteSpace || '') === 'normal', `rendered Agentic markdown should not inherit pre-wrap whitespace, got ${result.singleNewlineSnapshot?.documentWhiteSpace}`);
      assert(String(result.singleNewlineSnapshot?.paragraphWhiteSpace || '') === 'normal', `rendered Agentic markdown paragraphs should use normal whitespace, got ${result.singleNewlineSnapshot?.paragraphWhiteSpace}`);
      assert(Number(result.singleNewlineSnapshot?.paragraphHeight || 0) <= Number(result.singleNewlineSnapshot?.lineHeight || 20) * 3.35, `single-newline markdown should not double-space rendered lines, got height=${result.singleNewlineSnapshot?.paragraphHeight} lineHeight=${result.singleNewlineSnapshot?.lineHeight}`);
      assert(
        Math.abs(Number(result.markdownWidthTransitionSnapshot?.liveHostWidth || 0) - Number(result.markdownWidthTransitionSnapshot?.completedHostWidth || 0)) <= 2,
        'Agentic assistant width changed after Markdown rendering: ' + JSON.stringify(result.markdownWidthTransitionSnapshot)
      );
      assert(
        Math.abs(Math.min(960, Number(result.markdownWidthTransitionSnapshot?.completedHostWidth || 0)) - Number(result.markdownWidthTransitionSnapshot?.documentWidth || 0)) <= 2,
        'Agentic Markdown document did not respect its reading width: ' + JSON.stringify(result.markdownWidthTransitionSnapshot)
      );
      assert(
        (result.markdownWidthTransitionSnapshot?.blockWidths || []).length >= 3 &&
          (result.markdownWidthTransitionSnapshot?.blockWidths || []).every((width) =>
            Math.abs(Number(width || 0) - Number(result.markdownWidthTransitionSnapshot?.documentWidth || 0)) <= 2
          ),
        'Agentic Markdown blocks did not share the document width: ' + JSON.stringify(result.markdownWidthTransitionSnapshot)
      );
      assert(
        result.markdownWidthTransitionSnapshot?.contentMaxWidth === '100%' &&
          result.markdownWidthTransitionSnapshot?.proseMaxWidth === '100%',
        'Agentic Markdown width tokens were narrowed after rendering: ' + JSON.stringify(result.markdownWidthTransitionSnapshot)
      );
      const widthTransitionTables = result.markdownWidthTransitionSnapshot?.tables || [];
      assert(
        widthTransitionTables.length === 2 && widthTransitionTables[1].scrollWidth > widthTransitionTables[1].clientWidth,
        'Wide Agentic tables should scroll internally: ' + JSON.stringify(widthTransitionTables)
      );
      const wideTableHeaderLines = result.markdownWidthTransitionSnapshot?.wideTableHeaderLines || [];
      assert(
        wideTableHeaderLines.length === 6 && wideTableHeaderLines.every((lines) => lines > 0 && lines <= 1.1),
        'Short Agentic table headings should not wrap into letters: ' + JSON.stringify(wideTableHeaderLines)
      );
      assert(result.longFinalSnapshot?.hasTail === true, 'long final text tail should remain visible');
      assert(Number(result.longFinalSnapshot?.textLength || 0) > 120000, `long final text should not be clipped at 120000 chars, got ${result.longFinalSnapshot?.textLength}`);
      assert(result.liveDeltaPerformanceSnapshot?.hasTail === true, 'live delta stream tail should remain visible');
      assert(result.liveDeltaPerformanceSnapshot?.liveHostPlain === true, 'live assistant output should stay in plain streaming mode instead of reparsing markdown per delta');
      assert(Number(result.liveDeltaPerformanceSnapshot?.childElementCount || 0) === 0 && Number(result.liveDeltaPerformanceSnapshot?.textNodeCount || 0) === 1, 'live assistant output should remain one incremental text node');
      assert(result.liveReasoningPerformanceSnapshot?.hasTail === true, 'live reasoning stream tail should remain visible');
      assert(result.liveReasoningPerformanceSnapshot?.liveHostPlain === true, 'live reasoning should stay in plain streaming mode instead of reparsing markdown per delta');
      assert(Number(result.liveReasoningPerformanceSnapshot?.childElementCount || 0) === 0 && Number(result.liveReasoningPerformanceSnapshot?.textNodeCount || 0) === 1, 'live reasoning should remain one incremental text node');
      assert(Number(result.liveReasoningPerformanceSnapshot?.fullRenderDelta || 0) <= 2, 'live reasoning deltas should not trigger full transcript renders per chunk, got ' + result.liveReasoningPerformanceSnapshot?.fullRenderDelta);
      assert(Number(result.liveReasoningPerformanceSnapshot?.livePatchDelta || 0) >= 1, 'live reasoning deltas should patch the live thinking host at least once');
      assert(Number(result.liveReasoningPerformanceSnapshot?.livePatchDelta || 0) <= 4, 'live reasoning deltas should be coalesced by animation frame, got ' + result.liveReasoningPerformanceSnapshot?.livePatchDelta + ' patches');
      assert(result.finalReplaySnapshot?.progressOccurrences === 1, 'Agentic progress text should render once before final replay, got ' + result.finalReplaySnapshot?.progressOccurrences);
      assert(result.finalReplaySnapshot?.bufferedOccurrences === 1, 'Agentic final replay chunks should stay buffered instead of rendering a second copy, got ' + result.finalReplaySnapshot?.bufferedOccurrences);
      assert(result.finalReplaySnapshot?.doneOccurrences === 1, 'Agentic final replay should still render exactly once after completion, got ' + result.finalReplaySnapshot?.doneOccurrences);
      assert(result.finalReplaySnapshot?.finalText === 'AGENTIC_FINAL_REPLAY_MARKER', 'Agentic final replay should be promoted to finalText on completion, got ' + result.finalReplaySnapshot?.finalText);
      assert(Number(result.liveDeltaPerformanceSnapshot?.fullRenderDelta || 0) <= 2, `live text deltas should not trigger full transcript renders per chunk, got ${result.liveDeltaPerformanceSnapshot?.fullRenderDelta}`);
      assert(Number(result.liveDeltaPerformanceSnapshot?.liveAppendDelta || 0) >= 1, 'live text deltas should append to the live output host at least once');
      assert(Number(result.liveDeltaPerformanceSnapshot?.liveAppendDelta || 0) <= 4, `live text deltas should be coalesced by animation frame, got ${result.liveDeltaPerformanceSnapshot?.liveAppendDelta} appends`);
      assert(Number(result.lazyDetailsSnapshot?.hostCount || 0) >= 1, `folded command/result details should render lazy hosts, got ${result.lazyDetailsSnapshot?.hostCount}`);
      assert(result.lazyDetailsSnapshot?.markerInClosedDom === false, 'folded command/result detail body should not be present in the DOM while closed');
      assert(result.lazyDetailsSnapshot?.markerAfterOpen === true, 'folded command/result detail body should hydrate when opened');
      assert(result.lazyDetailsSnapshot?.markerAfterClose === false, 'folded command/result detail body should be removed from the DOM when closed again');
      assert(Number(result.lazyDetailsSnapshot?.codeBlocksAfterClose || 0) === 0, `folded command/result detail pre blocks should be pruned after close, got ${result.lazyDetailsSnapshot?.codeBlocksAfterClose}`);
      assert((result.defaultFoldSnapshot?.reasoningOpenStates || []).every((open) => open === false), `live reasoning should remain folded by default, got ${JSON.stringify(result.defaultFoldSnapshot?.reasoningOpenStates)}`);
      assert((result.defaultFoldSnapshot?.activityOpenStates || []).every((open) => open === false), `live activity should remain folded by default, got ${JSON.stringify(result.defaultFoldSnapshot?.activityOpenStates)}`);
      assert(Number(result.defaultFoldSnapshot?.openTranscriptDetails || 0) === 0, `Agentic transcript should not auto-open step or activity details, got ${result.defaultFoldSnapshot?.openTranscriptDetails}`);
      const stickyScroll = result.stickyScrollSnapshot || {};
      assert(stickyScroll.default?.pinned === true && Number(stickyScroll.default?.distanceFromBottom || 0) <= 24, `Agentic output should start pinned to the bottom, got ${JSON.stringify(stickyScroll.default)}`);
      assert(stickyScroll.afterAppend?.pinned === true && Number(stickyScroll.afterAppend?.distanceFromBottom || 0) <= 24, `Agentic output should follow appended events while pinned, got ${JSON.stringify(stickyScroll.afterAppend)}`);
      assert(Number(stickyScroll.afterAppend?.maxTop || 0) > Number(stickyScroll.default?.maxTop || 0), `Agentic pinned smoke should grow the rendered transcript, got before=${stickyScroll.default?.maxTop} after=${stickyScroll.afterAppend?.maxTop}`);
      assert(stickyScroll.userPosition?.pinned === false && stickyScroll.userPosition?.jumpHidden === false, `explicit reader scrolling should suspend bottom following, got ${JSON.stringify(stickyScroll.userPosition)}`);
      assert(stickyScroll.whileUserReading?.pinned === false && Number(stickyScroll.whileUserReading?.distanceFromBottom || 0) > 24, `new output should not pull an explicitly scrolled reader to the bottom, got ${JSON.stringify(stickyScroll.whileUserReading)}`);
      assert(Number(stickyScroll.whileUserReading?.maxTop || 0) > Number(stickyScroll.userPosition?.maxTop || 0), `Agentic unpinned smoke should grow the rendered transcript, got before=${stickyScroll.userPosition?.maxTop} after=${stickyScroll.whileUserReading?.maxTop}`);
      assert(Math.abs(Number(stickyScroll.whileUserReading?.scrollTop || 0) - Number(stickyScroll.userPosition?.scrollTop || 0)) <= 12, `new output should preserve the explicit reader position, got before=${stickyScroll.userPosition?.scrollTop} after=${stickyScroll.whileUserReading?.scrollTop}`);
      assert(stickyScroll.resumed?.pinned === true && stickyScroll.resumed?.jumpHidden === true && Number(stickyScroll.resumed?.distanceFromBottom || 0) <= 24, `returning to the bottom should resume sticky following, got ${JSON.stringify(stickyScroll.resumed)}`);
      const progressPanel = result.progressPanelSnapshot || {};
      const withoutTodo = progressPanel.withoutTodo || {};
      const expectedProgressActivities = {
        initial: '실행 준비 중',
        stepStart: 'Step 3 · 판단 중',
        modelStep: '응답 분석/도구 결정',
        toolStart: 'terminal 실행 중',
        toolDelta: 'terminal 실행 중',
        toolResult: 'terminal 완료',
        stepFinish: 'Step 3 완료',
        failedToolStart: 'read_file 실행 중',
        failedToolResult: 'read_file 실패'
      };
      for (const [key, expected] of Object.entries(expectedProgressActivities)) {
        const snapshot = withoutTodo[key] || {};
        assert(snapshot.activity === expected, `Agentic current activity ${key} should be ${expected}, got ${snapshot.activity}`);
        assert(snapshot.activityIsFirst === true, `Agentic current activity ${key} should stay in the run-header status region`);
        assert(snapshot.badge === '실행 중' && snapshot.badgeStatus === 'running', `Agentic running badge ${key} should show execution status, got ${JSON.stringify(snapshot)}`);
        assert(Number(snapshot.todoRows || 0) === 0, `Agentic progress events must not synthesize TODO rows for ${key}, got ${snapshot.todoRows}`);
      }
      assert(JSON.stringify(progressPanel.todoAfter?.todoContents || []) === JSON.stringify(progressPanel.todoBefore?.todoContents || []), `Agentic progress events must preserve TODO content, got before=${JSON.stringify(progressPanel.todoBefore?.todoContents)} after=${JSON.stringify(progressPanel.todoAfter?.todoContents)}`);
      assert(JSON.stringify(progressPanel.todoAfter?.todoStatuses || []) === JSON.stringify(progressPanel.todoBefore?.todoStatuses || []), `Agentic progress events must not auto-complete TODO state, got before=${JSON.stringify(progressPanel.todoBefore?.todoStatuses)} after=${JSON.stringify(progressPanel.todoAfter?.todoStatuses)}`);
      assert(progressPanel.todoAfter?.activity === 'Step 2 완료', `Agentic progress with TODO should still update current activity, got ${progressPanel.todoAfter?.activity}`);
      assert(progressPanel.todoAfter?.badge === '실행 중' && progressPanel.todoAfter?.todoRows === 2, `Agentic outer badge should show run status rather than TODO count, got ${JSON.stringify(progressPanel.todoAfter)}`);
      for (const [key, expected] of Object.entries({ waitingApproval: '승인 대기', completed: '완료 판정 미확인', failed: '실패' })) {
        const snapshot = progressPanel.terminal?.[key] || {};
        assert(snapshot.activity === expected && snapshot.badge === expected, `Agentic terminal state ${key} should render ${expected}, got ${JSON.stringify(snapshot)}`);
        assert(snapshot.badgeStatus === (key === 'waitingApproval' ? 'waiting_approval' : key), `Agentic terminal badge status ${key} is incorrect: ${snapshot.badgeStatus}`);
      }
      assert(result.failedSnapshot?.errorSegments === 1, `failed run finalText should render as one error segment, got ${result.failedSnapshot?.errorSegments}`);
      assert(result.failedSnapshot?.reasoningSegments === 1, `failed run reasoning should remain visible, got ${result.failedSnapshot?.reasoningSegments}`);
      assert(String(result.failedSnapshot?.text || '').includes('empty_response'), 'failed run finalText error missing from transcript');
      assert(result.streamErrorPreservationSnapshot?.activityGroups === 1, `stream failure should preserve the activity card, got ${result.streamErrorPreservationSnapshot?.activityGroups}`);
      assert(result.streamErrorPreservationSnapshot?.reasoningSegments === 1, `stream failure should preserve the merged reasoning segment, got ${result.streamErrorPreservationSnapshot?.reasoningSegments}`);
      assert(result.streamErrorPreservationSnapshot?.assistantSegments === 1, `stream failure should preserve partial assistant output as its own segment, got ${result.streamErrorPreservationSnapshot?.assistantSegments}`);
      assert(result.streamErrorPreservationSnapshot?.resultSegments === 1, `stream failure should preserve completed tool results, got ${result.streamErrorPreservationSnapshot?.resultSegments}`);
      assert(result.streamErrorPreservationSnapshot?.errorSegments === 1, `stream failure should append exactly one error segment, got ${result.streamErrorPreservationSnapshot?.errorSegments}`);
      assert((result.streamErrorPreservationSnapshot?.eventTypes || []).filter((type) => type === 'stream_error').length === 1, `stream completion should keep one terminal error event, got ${JSON.stringify(result.streamErrorPreservationSnapshot?.eventTypes || [])}`);
      assert(String(result.streamErrorPreservationSnapshot?.transcriptText || '').includes('partial result before failure'), 'stream failure should retain prior transcript output');
      assert(String(result.streamErrorPreservationSnapshot?.errorText || '').includes('UND_ERR_SOCKET'), 'stream error segment should include the underlying cause code');
      assert(String(result.streamErrorPreservationSnapshot?.errorText || '').includes('other side closed'), 'stream error segment should include the underlying cause message');
      assert(result.streamErrorPreservationSnapshot?.errorContainsPriorOutput === false, 'stream error box should contain only error diagnostics, not the accumulated transcript');
      assert(result.todoSnapshot?.panelPresent === true, 'Agentic work inspector should render the todo plan');
      assert(result.todoSnapshot?.docsPanelPresent === false, 'Agentic work inspector should not render the offline docs panel');
      assert(result.todoSnapshot?.gitSummaryPresent === false, 'Agentic work inspector should not render the Git/folder summary');
      assert(result.todoSnapshot?.collapseTogglePresent === false, 'Agentic work inspector should not render a work-plan collapse button');
      assert(result.todoSnapshot?.detailsRows === 0, `work-plan items should not render foldable detail rows, got ${result.todoSnapshot?.detailsRows}`);
      assert(result.todoSnapshot?.statusRows === 10, `each work-plan item should retain its status, got ${result.todoSnapshot?.statusRows}`);
      assert(String(result.todoSnapshot?.progressText || '').includes('2/10 완료'), `work-plan progress status is missing, got ${result.todoSnapshot?.progressText}`);
      assert(result.todoSnapshot?.todoRows === 10, `expected all 10 work-plan rows, got ${result.todoSnapshot?.todoRows}`);
      assert(result.todoSnapshot?.itemRows === 10, `expected all 10 work-plan items, got ${result.todoSnapshot?.itemRows}`);
      assert(result.todoSnapshot?.moreRows === 0, `expected no work-plan summary row, got ${result.todoSnapshot?.moreRows}`);
      assert(result.todoSnapshot?.hiddenCount === '', `expected no hidden work-plan items, got ${result.todoSnapshot?.hiddenCount}`);
      assert(result.todoSnapshot?.visibleCount === '10', `expected visible count 10, got ${result.todoSnapshot?.visibleCount}`);
      assert(result.todoSnapshot?.totalCount === '10', `expected total count 10, got ${result.todoSnapshot?.totalCount}`);
      assert(!['auto', 'scroll'].includes(String(result.todoSnapshot?.overflowY || '')), `work-plan list should not create its own scroll, got ${result.todoSnapshot?.overflowY}`);
      assert(result.todoSnapshot?.evidenceRows === 0, `work-plan evidence content should be hidden, got ${result.todoSnapshot?.evidenceRows}`);
      assert(result.todoSnapshot?.missingEvidenceRows === 0, `work-plan missing-evidence content should be hidden, got ${result.todoSnapshot?.missingEvidenceRows}`);
      assert(!String(result.todoSnapshot?.text || '').includes('Fallback TODO should not win'), 'work-plan inspector should prefer todo_snapshot over fallback tool_result');
      assert(!String(result.todoSnapshot?.text || '').includes('smoke evidence passed'), 'work-plan inspector should omit completion evidence content');
      assert(!String(result.todoSnapshot?.text || '').includes('완료 근거 없음'), 'work-plan inspector should omit missing-evidence content');
      assert(String(result.todoSnapshot?.text || '').includes('Render sidebar TODO list'), 'work-plan inspector should include latest todo content');
      assert(!String(result.todoSnapshot?.text || '').includes('more tasks'), 'work-plan inspector should not summarize hidden items');
      assert(String(result.todoSnapshot?.text || '').includes('Hidden overflow task 1'), 'work-plan inspector should show overflow item content');
      assert(String(result.todoFollowupSelectionSnapshot?.panelText || '').includes('Follow-up TODO should appear in sidebar'), 'selected follow-up Agentic run should own the sidebar task list');
      assert(!String(result.todoFollowupSelectionSnapshot?.panelText || '').includes('First-run TODO should not own sidebar after follow-up'), 'stale active Agentic run should not own the sidebar task list after follow-up selection');
      assert(String(result.todoFollowupSelectionSnapshot?.messageText || '').includes('follow-up answer should render'), 'follow-up Agentic run output should render while its task list is selected');
      assert(String(result.currentThreadSelectedSnapshot?.messageText || '').includes('first current-thread answer should remain after completion'), 'selected current-thread run should keep earlier Agentic conversation turns visible');
      assert(String(result.currentThreadSelectedSnapshot?.messageText || '').includes('second current-thread answer should render'), 'selected current-thread run should render latest Agentic conversation turn');
      assert(String(result.historyCurrentThreadSnapshot?.messageText || '').includes('current thread answer should render'), 'current Agentic thread output should render when no history run is selected');
      assert(!String(result.historyCurrentThreadSnapshot?.messageText || '').includes('old history answer should not render'), 'global execution history must not be rendered as current conversation output');
      assert(String(result.historyCurrentThreadSnapshot?.runListText || '').includes('old history prompt should stay only in sidebar'), 'global execution history should remain visible in the run list');
      assert(String(result.historyNewChatSnapshot?.messageText || '').includes('workspace를 선택하고 작업을 입력한 뒤 agent를 실행하세요.'), 'new Agentic conversation should show an empty output area');
      assert(String(result.historyNewChatSnapshot?.runListText || '').includes('old history prompt should stay only in sidebar'), 'new Agentic conversation should keep prior execution history in the sidebar');
      assert(!String(result.historyNewChatSnapshot?.messageText || '').includes('old history answer should not render in empty new chat'), 'new Agentic conversation should not render prior run output as chat content');
      assert(String(result.historySelectedSnapshot?.messageText || '').includes('selected old history answer should render'), 'selected execution history item should render its output');
      assert(result.historySelectedSnapshot?.activeItems === 1, `selected execution history should mark exactly one active item, got ${result.historySelectedSnapshot?.activeItems}`);
      assert(String(result.cancelPreservationSnapshot?.messageText || '').includes('partial answer before cancel'), 'cancelled Agentic refresh should preserve partial transcript output');
      assert(String(result.cancelPreservationSnapshot?.messageText || '').includes('client_disconnected'), 'cancelled Agentic refresh should keep the terminal disconnect reason without replacing transcript output');
      assert(result.errorGroupSnapshot?.groups === 3, `retained errors should render in three step-scoped groups, got ${JSON.stringify(result.errorGroupSnapshot)}`);
      assert(result.errorGroupSnapshot?.step4Count === '3', `step 4 should group three errors, got ${result.errorGroupSnapshot?.step4Count}`);
      assert(result.errorGroupSnapshot?.step5Count === '1', `step 5 should group one error, got ${result.errorGroupSnapshot?.step5Count}`);
      assert(result.errorGroupSnapshot?.runCount === '3', `run-level events and synthetic errors should remain together, got ${result.errorGroupSnapshot?.runCount}`);
      assert(result.errorGroupSnapshot?.allClosed === true, 'error groups should be closed by default');
      assert(String(result.errorGroupSnapshot?.step4Title || '').includes('Step 4 오류'), `step 4 group title missing: ${result.errorGroupSnapshot?.step4Title}`);
      assert(String(result.errorGroupSnapshot?.step5Title || '').includes('Step 5 오류'), `step 5 group title missing: ${result.errorGroupSnapshot?.step5Title}`);
      assert(String(result.errorGroupSnapshot?.runTitle || '').includes('실행 오류'), `run-level group title missing: ${result.errorGroupSnapshot?.runTitle}`);
      assert(result.errorGroupSnapshot?.step4Entries === 3, `expanded step 4 should expose three distinct errors, got ${result.errorGroupSnapshot?.step4Entries}`);
      assert(JSON.stringify(result.errorGroupSnapshot?.step4Statuses) === JSON.stringify(['retrying', 'retrying', 'failed']), `expanded diagnostics should preserve retry status, got ${JSON.stringify(result.errorGroupSnapshot?.step4Statuses)}`);
      assert(String(result.errorGroupSnapshot?.step4EntryTexts?.[0] || '').includes('retry_one'), `first step error should remain distinct, got ${JSON.stringify(result.errorGroupSnapshot?.step4EntryTexts)}`);
      assert(String(result.errorGroupSnapshot?.step4EntryTexts?.[1] || '').includes('retry_two'), `second step error should remain distinct, got ${JSON.stringify(result.errorGroupSnapshot?.step4EntryTexts)}`);
      assert(String(result.errorGroupSnapshot?.step4EntryTexts?.[2] || '').includes('retry_terminal'), `terminal step error should remain distinct, got ${JSON.stringify(result.errorGroupSnapshot?.step4EntryTexts)}`);
      assert(String(result.errorGroupSnapshot?.step4EntryTexts?.[1] || '').includes('<span data-error-injection="true">loop</span>'), 'diagnostic HTML metacharacters should remain literal text');
      assert(result.errorGroupSnapshot?.step4BeforeActivity === true, 'step error group should stay at the first error occurrence before later step activity');
      assert(result.errorGroupSnapshot?.step5Status === 'retrying', `nested error-log output status should be preserved, got ${result.errorGroupSnapshot?.step5Status}`);
      assert(result.errorGroupSnapshot?.runEntries === 3, `expanded run group should expose event, final, and run errors, got ${result.errorGroupSnapshot?.runEntries}`);
      assert(String(result.errorGroupSnapshot?.runText || '').includes('cancel summary'), 'run_error event should remain in the run-level group');
      assert(String(result.errorGroupSnapshot?.runText || '').includes('failed final summary'), 'failed synthetic final text should remain in the run-level group');
      assert(String(result.errorGroupSnapshot?.runText || '').includes('terminal run failure'), 'synthetic run.error should remain in the run-level group');
      assert(result.errorGroupSnapshot?.injectedElements === 0, `diagnostic text should not inject DOM elements, got ${result.errorGroupSnapshot?.injectedElements}`);
      assert(String(result.errorGroupSnapshot?.step4Text || '').includes('retry_one'), 'expanded diagnostics should preserve error codes');
      assert(String(result.errorGroupSnapshot?.step4Text || '').includes('terminal loop failure'), 'expanded diagnostics should preserve error messages');
      assert(result.errorGroupSnapshot?.standaloneErrorCards === 0, `grouped errors should not remain as standalone expanded cards, got ${result.errorGroupSnapshot?.standaloneErrorCards}`);
      assert(result.thinkingHistoryMergeSnapshot?.text === 'AB', `completed history refresh should not duplicate thinking, got ${result.thinkingHistoryMergeSnapshot?.text}`);
      assert(result.thinkingHistoryMergeSnapshot?.reasoningSegments === 1, `completed history refresh should keep one reasoning segment, got ${result.thinkingHistoryMergeSnapshot?.reasoningSegments}`);
      const layout = result.runHistoryLayoutSnapshot || {};
      assert(layout.tasksPanelOpen === true, 'Agentic task steps should be expanded by default');
      assert(layout.sidebarPresent === true, 'Agentic task inbox should remain mounted');
      assert(layout.inspectorPresent === true, 'Agentic work inspector should remain mounted');
      const runPanelHeight = Number(layout.runPanel?.height || 0);
      assert(runPanelHeight > 0, `task inbox execution history should be measurable, got ${runPanelHeight}`);
      assert(Number(layout.runItemCount || 0) === 16, `expected 16 execution history items in layout check, got ${layout.runItemCount}`);
      assert(Number(layout.firstRunItem?.height || 0) > 0, `execution history item rows should not collapse, got first item height ${layout.firstRunItem?.height}`);
      console.log(JSON.stringify(result));
    } catch (error) {
      const renderer = await client.evaluate(`({ readyState: document.readyState, visibility: document.visibilityState,
        focused: document.hasFocus(), smokeHookReady: Boolean(window.__agenticSmokeRender),
        scroll: window.__agenticSmokeRender?.scrollSnapshot?.() })`, 1500)
        .catch(diagnosticError => ({ unavailable: diagnosticError.message }));
      const diagnostics = { error: error.message, renderer, rendererErrors: rendererErrors.slice(-10), stderr };
      const diagnosticPath = path.join(isolated.portableDir, 'smoke-failure.json');
      fs.writeFileSync(diagnosticPath, JSON.stringify(diagnostics, null, 2));
      console.error(`UI smoke diagnostics: ${diagnosticPath}\n${JSON.stringify(renderer)}`);
      throw error;
    } finally {
      client.close();
    }
  } catch (err) {
    console.error(`SMOKE FAIL: ${err.message}`);
    if (stderr) console.error(stderr);
    process.exitCode = 1;
  } finally {
    await killElectron(child);
  }
}

main();
