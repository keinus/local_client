/* eslint-disable no-console */

const path = require('node:path');
const { readRendererSources } = require('./renderer-source-index');
const { rendererFunctionSource } = require('./renderer-ast');

const {
  assert,
  sleep,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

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

function assertWorkspaceStreamScrollPolicy() {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const source = rendererFunctionSource(readRendererSources(repoRoot), 'renderMessages');
  assert(
    !/const\s+shouldStickToBottom\s*=\s*hasStreamingMessage\s*;/.test(source),
    'streaming chat should not force sticky-bottom solely because a message is streaming'
  );
  assert(
    /hasStreamingMessage\s*&&\s*\([^)]*workspaceChatPinnedToBottom[^)]*shouldKeepScrollAtBottom/.test(source),
    'streaming chat should only auto-follow when the user is pinned to the bottom'
  );
}

function buildDesktopExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 30000, stepMs = 120) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout');
      }

      function setValue(selector, value) {
        const el = document.querySelector(selector);
        if (!el) throw new Error('missing_element:' + selector);
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return el;
      }

      function setRange(selector, value) {
        const el = document.querySelector(selector);
        if (!el) throw new Error('missing_element:' + selector);
        el.value = String(value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return el;
      }

      function parseCssColor(value) {
        const match = String(value || '').match(/rgba?\\(([^)]+)\\)/i);
        if (!match) return null;
        const parts = match[1].split(',').map((part) => Number(String(part).trim()));
        if (parts.length < 3 || parts.slice(0, 3).some((part) => Number.isNaN(part))) return null;
        return {
          r: Math.max(0, Math.min(255, parts[0])),
          g: Math.max(0, Math.min(255, parts[1])),
          b: Math.max(0, Math.min(255, parts[2])),
          a: parts.length >= 4 && !Number.isNaN(parts[3]) ? Math.max(0, Math.min(1, parts[3])) : 1
        };
      }

      function relativeLuminance(color) {
        if (!color) return 0;
        const values = [color.r, color.g, color.b].map((channel) => {
          const value = channel / 255;
          return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
        });
        return (0.2126 * values[0]) + (0.7152 * values[1]) + (0.0722 * values[2]);
      }

      function contrastRatio(foreground, background) {
        if (!foreground || !background) return 0;
        const first = relativeLuminance(foreground);
        const second = relativeLuminance(background);
        return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
      }

      await waitFor(() => window.appApi && typeof window.appApi.getStatus === 'function');
      document.querySelector('[data-view="workspace"]')?.click();
      await waitFor(() => document.getElementById('chatPrompt'));
      await waitFor(() => document.getElementById('sessionDocTopKRange'));
      await waitFor(() => document.getElementById('workspaceModelSelect'));
      await waitFor(() => document.querySelectorAll('#workspaceModelSelect option').length > 0);

      const chatModeBtn = document.querySelector('[data-workspace-mode="chat"]');
      if (chatModeBtn) chatModeBtn.click();
      await waitFor(() => (document.getElementById('workspaceConversationTitle')?.textContent || '').trim().length > 0);
      await waitFor(() => (document.getElementById('workspaceComposerLabel')?.textContent || '').trim().length > 0);

      const prompt = document.getElementById('chatPrompt');
      const promptStyle = window.getComputedStyle(prompt);
      const promptTextColor = promptStyle.color || '';
      const promptBackgroundColor = promptStyle.backgroundColor || '';
      const visibleHeight = (el) => Math.round(el?.getBoundingClientRect?.().height || 0);
      setValue('#chatPrompt', 'short input');
      await wait(80);
      const beforeHeight = visibleHeight(prompt);
      const beforeScrollHeight = Number(prompt.scrollHeight || 0);
      const longInput = Array.from({ length: 24 }, (_, index) => 'long input line ' + (index + 1)).join('\\n');
      setValue('#chatPrompt', longInput);
      await wait(120);
      const afterHeight = visibleHeight(prompt);
      const afterScrollHeight = Number(prompt.scrollHeight || 0);
      const promptMaxHeight = parseFloat(window.getComputedStyle(prompt).maxHeight || '0');
      const veryLongInput = Array.from({ length: 60 }, (_, index) => 'capped input line ' + (index + 1)).join('\\n');
      setValue('#chatPrompt', veryLongInput);
      await wait(120);
      const cappedHeight = visibleHeight(prompt);
      const cappedScrollHeight = Number(prompt.scrollHeight || 0);
      const cappedOverflowY = window.getComputedStyle(prompt).overflowY;

      const modelSelect = document.getElementById('workspaceModelSelect');
      const modelNotice = document.getElementById('workspaceModelNotice')?.textContent?.trim() || '';
      const controlsPanel = document.getElementById('workspaceChatControlsPanel');
      const toggle = document.getElementById('toggleWorkspaceChatControlsBtn');
      const desktopInitiallyHidden = Boolean(controlsPanel?.hidden);
      const desktopInitialExpanded = String(toggle?.getAttribute('aria-expanded') || '');
      const desktopToggleVisible = Boolean(toggle) && window.getComputedStyle(toggle).display !== 'none';
      if (controlsPanel?.hidden) {
        toggle?.click();
        await waitFor(() => controlsPanel && !controlsPanel.hidden);
      }
      setRange('#sessionDocTopKRange', 17);
      await wait(80);
      const modelCard = document.querySelector('.workspace-runtime-model-card');
      const tuningCard = document.querySelector('.workspace-runtime-tuning-card');
      const tuningHead = document.querySelector('.workspace-runtime-tuning-head');
      const tuningControls = document.querySelector('.workspace-runtime-tuning-controls');
      const runtimeControls = document.querySelector('.workspace-runtime-inline-controls');
      const topKField = document.querySelector('.workspace-range-field');
      const modelCardHeight = Math.round(modelCard?.getBoundingClientRect().height || 0);
      const tuningCardHeight = Math.round(tuningCard?.getBoundingClientRect().height || 0);
      const tuningCardGridTracks = (window.getComputedStyle(tuningCard).gridTemplateColumns || '').trim().split(/\\s+/).filter(Boolean).length;
      const tuningHeadRect = tuningHead?.getBoundingClientRect();
      const tuningControlsRect = tuningControls?.getBoundingClientRect();
      const runtimeControlsRect = runtimeControls?.getBoundingClientRect();
      const topKRect = topKField?.getBoundingClientRect();
      const topKLabel = topKField?.querySelector('span');
      const topKNumber = document.getElementById('sessionDocTopK');
      const topKRange = document.getElementById('sessionDocTopKRange');
      const topKLabelRect = topKLabel?.getBoundingClientRect();
      const topKNumberRect = topKNumber?.getBoundingClientRect();
      const topKRangeRect = topKRange?.getBoundingClientRect();

      if (window.ChatMarkdownViewer?.renderConversation) {
        window.ChatMarkdownViewer.renderConversation(document.getElementById('chatMessages'), {
          messages: [{
            role: 'user',
            content: [
              '| Input | Value |',
              '| --- | --- |',
              '| pasted [markdown](https://example.com) | \`white check\` |'
            ].join('\\n'),
            created_at: Date.now() - 1
          }, {
            role: 'assistant',
            content: [
              '# Workspace markdown',
              '',
              'Compact body text for checking the Workspace renderer scale.',
              '',
              '<mark>html-render-marker</mark>',
              '<script>window.__markdownScriptRan = true</script>',
              '<img src="x" onerror="window.__markdownOnErrorRan = true" alt="unsafe">',
              '',
              '| Column A | Column B |',
              '| --- | --- |',
              '| A1 | B1 |',
              '| A2 | B2 |',
              '',
              'Citation check [D1].'
            ].join('\\n'),
            created_at: Date.now(),
            citations: {
              D1: {
                citation_id: 'D1',
                source_uri: 'wiki:wiki/concepts/example.md',
                title: 'Example',
                wiki_path: 'wiki/concepts/example.md'
              }
            }
          }]
        });
        await wait(180);
      }
      const markdownBody = document.querySelector('#chatMessages .message.assistant .markdown-viewer');
      const markdownHeading = document.querySelector('#chatMessages .message.assistant .markdown-viewer h1');
      const markdownHtmlMark = document.querySelector('#chatMessages .message.assistant .markdown-viewer mark');
      const markdownTableWrap = document.querySelector('#chatMessages .message.assistant .markdown-table-wrap');
      const markdownTableCell = document.querySelector('#chatMessages .message.assistant .markdown-viewer td');
      const markdownTableHeader = document.querySelector('#chatMessages .message.assistant .markdown-viewer th');
      const userMarkdownTableWrap = document.querySelector('#chatMessages .message.user .markdown-table-wrap');
      const userMarkdownTableCell = document.querySelector('#chatMessages .message.user .markdown-viewer td');
      const userMarkdownTableHeader = document.querySelector('#chatMessages .message.user .markdown-viewer th');
      const userMarkdownTableLink = document.querySelector('#chatMessages .message.user .markdown-table-wrap a');
      const userMarkdownInlineCode = document.querySelector('#chatMessages .message.user .markdown-table-wrap .markdown-inline-code');
      const citationButton = document.querySelector('#chatMessages .message.assistant .markdown-citation-btn[data-rag-citation-id="D1"]');
      let citationClicked = false;
      window.addEventListener('chat:citation-click', (event) => {
        citationClicked = event?.detail?.citationId === 'D1';
      }, { once: true });
      citationButton?.click();
      await wait(80);
      const markdownLiteralHtml = (markdownBody?.textContent || '').includes('<mark>html-render-marker</mark>');
      const markdownStyle = markdownBody ? window.getComputedStyle(markdownBody) : null;
      const markdownHeadingStyle = markdownHeading ? window.getComputedStyle(markdownHeading) : null;
      const tableWrapStyle = markdownTableWrap ? window.getComputedStyle(markdownTableWrap) : null;
      const tableCellStyle = markdownTableCell ? window.getComputedStyle(markdownTableCell) : null;
      const tableHeaderStyle = markdownTableHeader ? window.getComputedStyle(markdownTableHeader) : null;
      const userTableWrapStyle = userMarkdownTableWrap ? window.getComputedStyle(userMarkdownTableWrap) : null;
      const userTableCellStyle = userMarkdownTableCell ? window.getComputedStyle(userMarkdownTableCell) : null;
      const userTableHeaderStyle = userMarkdownTableHeader ? window.getComputedStyle(userMarkdownTableHeader) : null;
      const userTableLinkStyle = userMarkdownTableLink ? window.getComputedStyle(userMarkdownTableLink) : null;
      const userInlineCodeStyle = userMarkdownInlineCode ? window.getComputedStyle(userMarkdownInlineCode) : null;
      const userTableBackground = userTableWrapStyle?.backgroundColor || '';
      const userTableTextColor = userTableCellStyle?.color || '';
      const userTableHeaderTextColor = userTableHeaderStyle?.color || '';
      const userTableLinkColor = userTableLinkStyle?.color || '';
      const userInlineCodeColor = userInlineCodeStyle?.color || '';
      const userInlineCodeBackground = userInlineCodeStyle?.backgroundColor || '';

      return {
        ok: true,
        beforeHeight,
        beforeScrollHeight,
        afterHeight,
        afterScrollHeight,
        promptMaxHeight,
        cappedHeight,
        cappedScrollHeight,
        cappedOverflowY,
        promptTextColor,
        promptBackgroundColor,
        promptTextContrast: contrastRatio(parseCssColor(promptTextColor), parseCssColor(promptBackgroundColor)),
        promptOverflowY: window.getComputedStyle(prompt).overflowY,
        sendInsideComposer: Boolean(document.querySelector('.composer-input-shell #sendChatBtn')),
        composerLabel: document.getElementById('workspaceComposerLabel')?.textContent?.trim() || '',
        docTopKNumber: document.getElementById('sessionDocTopK')?.value || '',
        docTopKRange: document.getElementById('sessionDocTopKRange')?.value || '',
        modelValue: modelSelect?.value || '',
        modelOptions: document.querySelectorAll('#workspaceModelSelect option').length,
        modelNotice,
        chatControlsToggleVisible: !!toggle && window.getComputedStyle(toggle).display !== 'none',
        desktopInitiallyHidden,
        desktopInitialExpanded,
        desktopToggleVisible,
        desktopExpandedAfterClick: !controlsPanel?.hidden,
        primaryBarPresent: Boolean(document.querySelector('.workspace-runtime-primary-bar')),
        primaryPresetCount: document.querySelectorAll('.workspace-primary-presets .session-preset').length,
        chatControlCards: document.querySelectorAll('#workspaceChatControlsPanel .workspace-runtime-card').length,
        runtimeSummaryExists: Boolean(document.getElementById('workspaceChatControlsNotice')),
        modelCardHeight,
        tuningCardHeight,
        tuningCardGridTracks,
        tuningHeadBottom: Math.round(tuningHeadRect?.bottom || 0),
        tuningControlsTop: Math.round(tuningControlsRect?.top || 0),
        runtimeControlsTop: Math.round(runtimeControlsRect?.top || 0),
        topKTop: Math.round(topKRect?.top || 0),
        topKHeight: Math.round(topKRect?.height || 0),
        topKLabelTop: Math.round(topKLabelRect?.top || 0),
        topKNumberTop: Math.round(topKNumberRect?.top || 0),
        topKRangeTop: Math.round(topKRangeRect?.top || 0),
        topKLabelCenter: Math.round((topKLabelRect?.top || 0) + ((topKLabelRect?.height || 0) / 2)),
        topKNumberCenter: Math.round((topKNumberRect?.top || 0) + ((topKNumberRect?.height || 0) / 2)),
        topKRangeCenter: Math.round((topKRangeRect?.top || 0) + ((topKRangeRect?.height || 0) / 2)),
        markdownFontSize: parseFloat(markdownStyle?.fontSize || '0'),
        markdownFontFamily: markdownStyle?.fontFamily || '',
        markdownHeadingSize: parseFloat(markdownHeadingStyle?.fontSize || '0'),
        markdownHtmlRendered: markdownHtmlMark?.textContent === 'html-render-marker',
        markdownLiteralHtml,
        markdownScriptRan: window.__markdownScriptRan === true,
        markdownOnErrorRan: window.__markdownOnErrorRan === true,
        markdownTableWrapMarginBottom: parseFloat(tableWrapStyle?.marginBottom || '0'),
        markdownTableCellBorderBottom: tableCellStyle?.borderBottomStyle || '',
        markdownTableCellBorderRightWidth: parseFloat(tableCellStyle?.borderRightWidth || '0'),
        markdownTableHeaderBorderRightWidth: parseFloat(tableHeaderStyle?.borderRightWidth || '0'),
        userMarkdownTableBackground: userTableBackground,
        userMarkdownTableTextColor: userTableTextColor,
        userMarkdownTableHeaderTextColor: userTableHeaderTextColor,
        userMarkdownTableCellContrast: contrastRatio(parseCssColor(userTableTextColor), parseCssColor(userTableBackground)),
        userMarkdownTableHeaderContrast: contrastRatio(parseCssColor(userTableHeaderTextColor), parseCssColor(userTableBackground)),
        userMarkdownTableLinkColor: userTableLinkColor,
        userMarkdownTableLinkContrast: contrastRatio(parseCssColor(userTableLinkColor), parseCssColor(userTableBackground)),
        userMarkdownInlineCodeColor: userInlineCodeColor,
        userMarkdownInlineCodeBackground: userInlineCodeBackground,
        userMarkdownInlineCodeContrast: contrastRatio(parseCssColor(userInlineCodeColor), parseCssColor(userInlineCodeBackground)),
        citationButtonExists: Boolean(citationButton),
        citationButtonDisabled: Boolean(citationButton?.disabled),
        citationClicked,
        tuningRows: document.querySelectorAll('.workspace-runtime-tuning-row').length,
        chatControlsHidden: Boolean(controlsPanel?.hidden),
        modeNoticeExists: Boolean(document.getElementById('workspaceModeNotice')),
        statusPanelExists: Boolean(document.getElementById('workspaceStatusPanel')),
        knowledgeSummary: document.getElementById('workspaceEmptyState')?.textContent || document.body.innerText
      };
    })();
  `;
}

function buildCompactExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 30000, stepMs = 120) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout');
      }

      document.querySelector('[data-view="workspace"]')?.click();
      await waitFor(() => document.getElementById('chatPrompt'));
      await waitFor(() => document.getElementById('toggleWorkspaceChatControlsBtn'));
      window.dispatchEvent(new Event('resize'));
      await wait(180);

      const toggle = document.getElementById('toggleWorkspaceChatControlsBtn');
      const panel = document.getElementById('workspaceChatControlsPanel');
      const initiallyHidden = Boolean(panel?.hidden);
      const toggleVisible = window.getComputedStyle(toggle).display !== 'none';
      const initialExpanded = String(toggle?.getAttribute('aria-expanded') || '');

      if (!toggleVisible) throw new Error('chat_toggle_not_visible');
      toggle.click();
      await waitFor(() => panel && !panel.hidden);

      const prompt = document.getElementById('chatPrompt');
      const promptRect = prompt.getBoundingClientRect();
      const promptPoint = {
        x: promptRect.left + (promptRect.width / 2),
        y: promptRect.top + (promptRect.height / 2)
      };
      document.getElementById('openNavBtn')?.click();
      await waitFor(() => document.body.classList.contains('nav-open'));
      const hitBeforeDismiss = document.elementFromPoint(promptPoint.x, promptPoint.y);
      const scrim = document.getElementById('navScrim');
      scrim.dispatchEvent(new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX: promptPoint.x,
        clientY: promptPoint.y,
        detail: 1
      }));
      await waitFor(() => !document.body.classList.contains('nav-open'));
      await wait(80);

      return {
        ok: true,
        toggleVisible,
        initiallyHidden,
        initialExpanded,
        expandedAfterClick: !panel.hidden,
        scrimHitBeforeDismiss: hitBeforeDismiss?.id || '',
        scrimTabIndex: Number(scrim?.tabIndex),
        activeAfterScrimDismiss: document.activeElement?.id || ''
      };
    })();
  `;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  assertWorkspaceStreamScrollPolicy();
  await waitForDebugger(args.port);
  const page = await pickPageTarget(args.port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();

  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false
    });

    const desktop = await client.evaluate(buildDesktopExpression());
    assert(desktop && desktop.ok === true, 'expected desktop result');
    assert(desktop.sendInsideComposer === true, 'send button should live inside composer input shell');
    assert(desktop.afterHeight > desktop.beforeHeight, `textarea should grow (${desktop.beforeHeight} -> ${desktop.afterHeight})`);
    assert(Number(desktop.promptMaxHeight || 0) >= 390, `textarea should allow a practical expanded height near 400px, got max ${desktop.promptMaxHeight}`);
    assert(Number(desktop.afterHeight || 0) >= Math.min(360, Number(desktop.promptMaxHeight || 0) - 8), `textarea should visibly expand for multi-line prompts, got height ${desktop.afterHeight} max ${desktop.promptMaxHeight}`);
    assert(Number(desktop.cappedHeight || 0) <= Number(desktop.promptMaxHeight || 0) + 2, `textarea should cap at its max height (${desktop.cappedHeight} > ${desktop.promptMaxHeight})`);
    assert(Number(desktop.cappedScrollHeight || 0) > Number(desktop.cappedHeight || 0) + 8, `textarea should keep long prompts scrollable after the cap (${desktop.cappedScrollHeight} <= ${desktop.cappedHeight})`);
    assert(String(desktop.cappedOverflowY || '') === 'auto', `textarea should switch to vertical scrolling after the cap, got ${desktop.cappedOverflowY}`);
    assert(Number(desktop.promptTextContrast || 0) >= 4.5, `chat prompt text should be readable on its input background, got contrast ${desktop.promptTextContrast} (${desktop.promptTextColor} on ${desktop.promptBackgroundColor})`);
    assert(desktop.docTopKNumber === '17', `doc top-k number should sync from range, got ${desktop.docTopKNumber}`);
    assert(desktop.docTopKRange === '17', `doc top-k range mismatch ${desktop.docTopKRange}`);
    assert(desktop.modelOptions > 0, 'workspace model selector should contain models');
    assert(String(desktop.modelValue || '').trim().length > 0, 'workspace model selector should have a value');
    assert(desktop.primaryBarPresent === true, 'workspace should render the compact primary model/preset bar');
    assert(desktop.primaryPresetCount === 3, `workspace primary bar should render 3 presets, got ${desktop.primaryPresetCount}`);
    assert(desktop.desktopToggleVisible === true, 'chat details toggle should be visible on wide layout');
    assert(desktop.desktopInitiallyHidden === true, 'chat details should start collapsed on wide layout');
    assert(desktop.desktopInitialExpanded === 'false', 'chat details toggle should start aria-collapsed on wide layout');
    assert(desktop.desktopExpandedAfterClick === true, 'chat details should expand on wide layout');
    assert(desktop.chatControlCards === 2, `expanded chat details should render 2 cards, got ${desktop.chatControlCards}`);
    assert(desktop.runtimeSummaryExists === false, 'workspace should not render duplicate top runtime summary');
    assert(desktop.tuningRows === 2, `wiki RAG settings should render 2 layout rows, got ${desktop.tuningRows}`);
    assert(desktop.tuningCardGridTracks === 1, `wiki RAG settings should use one stacked grid column, got ${desktop.tuningCardGridTracks}`);
    assert(desktop.tuningControlsTop >= desktop.tuningHeadBottom - 1, `wiki RAG controls should sit below the preset row (${desktop.tuningControlsTop} vs ${desktop.tuningHeadBottom})`);
    assert(Math.abs(desktop.runtimeControlsTop - desktop.topKTop) <= 8, `RAG toggles and Top-K should align (${desktop.runtimeControlsTop} vs ${desktop.topKTop})`);
    assert(desktop.tuningCardHeight <= 118, `Wiki RAG settings card should stay compact, got height ${desktop.tuningCardHeight}`);
    assert(desktop.topKHeight <= 34, `Wiki Top-K should render as one compact row, got height ${desktop.topKHeight}`);
    assert(Math.abs(desktop.topKLabelCenter - desktop.topKNumberCenter) <= 4, `Wiki Top-K label and number should align on one row (${desktop.topKLabelCenter} vs ${desktop.topKNumberCenter})`);
    assert(Math.abs(desktop.topKNumberCenter - desktop.topKRangeCenter) <= 4, `Wiki Top-K number and range should align on one row (${desktop.topKNumberCenter} vs ${desktop.topKRangeCenter})`);
    assert(Math.abs(desktop.modelCardHeight - desktop.tuningCardHeight) <= 24, `model and Wiki RAG cards should align (${desktop.modelCardHeight} vs ${desktop.tuningCardHeight})`);
    assert(desktop.markdownFontSize > 0 && desktop.markdownFontSize <= 14.5, `workspace markdown body should stay compact, got ${desktop.markdownFontSize}`);
    assert(desktop.markdownHeadingSize > 0 && desktop.markdownHeadingSize <= 22.5, `workspace markdown heading should stay compact, got ${desktop.markdownHeadingSize}`);
    assert(/Noto Sans KR|Malgun Gothic|Apple SD Gothic Neo/.test(String(desktop.markdownFontFamily || '')), `workspace markdown should use the app Korean font stack, got ${desktop.markdownFontFamily}`);
    assert(desktop.markdownHtmlRendered === true, 'workspace markdown should render safe inline HTML elements');
    assert(desktop.markdownLiteralHtml === false, 'workspace markdown should not leave safe HTML as literal text');
    assert(desktop.markdownScriptRan === false, 'workspace markdown should not execute script tags');
    assert(desktop.markdownOnErrorRan === false, 'workspace markdown should not execute inline HTML event handlers');
    assert(desktop.markdownTableWrapMarginBottom > 0, 'workspace markdown tables should have surrounding margin');
    assert(desktop.markdownTableCellBorderBottom === 'solid', `workspace markdown table rows should be separated, got ${desktop.markdownTableCellBorderBottom}`);
    assert(desktop.markdownTableCellBorderRightWidth > 0, `workspace markdown table columns should be separated, got ${desktop.markdownTableCellBorderRightWidth}`);
    assert(desktop.markdownTableHeaderBorderRightWidth > 0, `workspace markdown table headers should be column-separated, got ${desktop.markdownTableHeaderBorderRightWidth}`);
    assert(desktop.userMarkdownTableCellContrast >= 4.5, `user markdown table cells should be readable on their background, got contrast ${desktop.userMarkdownTableCellContrast} (${desktop.userMarkdownTableTextColor} on ${desktop.userMarkdownTableBackground})`);
    assert(desktop.userMarkdownTableHeaderContrast >= 4.5, `user markdown table headers should be readable on their background, got contrast ${desktop.userMarkdownTableHeaderContrast} (${desktop.userMarkdownTableHeaderTextColor} on ${desktop.userMarkdownTableBackground})`);
    assert(desktop.userMarkdownTableLinkContrast >= 4.5, `user markdown table links should be readable on their background, got contrast ${desktop.userMarkdownTableLinkContrast} (${desktop.userMarkdownTableLinkColor} on ${desktop.userMarkdownTableBackground})`);
    assert(desktop.userMarkdownInlineCodeContrast >= 4.5, `user markdown table inline code should be readable, got contrast ${desktop.userMarkdownInlineCodeContrast} (${desktop.userMarkdownInlineCodeColor} on ${desktop.userMarkdownInlineCodeBackground})`);
    assert(desktop.citationButtonExists === true, 'workspace markdown citation should render as a clickable button');
    assert(desktop.citationButtonDisabled === false, 'workspace markdown citation button should be enabled when citation metadata exists');
    assert(desktop.citationClicked === true, 'workspace markdown citation click should dispatch citation detail');
    assert(desktop.modeNoticeExists === false, 'workspace mode notice should be removed');
    assert(desktop.statusPanelExists === false, 'workspace status panel should be removed');
    assert(desktop.chatControlsToggleVisible === true, 'chat controls toggle should remain available on wide layout');
    assert(/wiki/i.test(String(desktop.knowledgeSummary || '')), 'workspace should render knowledge/RAG summary content');

    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 900,
      height: 1200,
      deviceScaleFactor: 1,
      mobile: false
    });
    await client.send('Page.reload');
    await evaluateWithRetry(
      client,
      "document.readyState === 'complete' && Boolean(document.getElementById('toggleWorkspaceChatControlsBtn'))"
    );

    const compact = await client.evaluate(buildCompactExpression());
    assert(compact && compact.ok === true, 'expected compact result');
    assert(compact.toggleVisible === true, 'chat controls toggle should be visible on compact layout');
    assert(compact.initiallyHidden === true, 'chat controls should start collapsed on compact layout');
    assert(compact.initialExpanded === 'false', 'chat controls toggle aria-expanded should start false');
    assert(compact.expandedAfterClick === true, 'chat controls should expand after clicking toggle');
    assert(compact.scrimHitBeforeDismiss === 'navScrim', `compact nav scrim should cover the composer before dismissal, got ${compact.scrimHitBeforeDismiss}`);
    assert(compact.scrimTabIndex === -1, `compact nav scrim should stay out of the tab order, got ${compact.scrimTabIndex}`);
    assert(compact.activeAfterScrimDismiss === 'chatPrompt', `dismissing compact nav over the composer should focus the live prompt, got ${compact.activeAfterScrimDismiss}`);

    console.log(JSON.stringify({ desktop, compact }));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
