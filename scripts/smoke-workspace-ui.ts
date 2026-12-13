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

function buildPersistentNavigationExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (predicate, timeoutMs = 30000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          if (predicate()) return;
          await wait(100);
        }
        throw new Error('persistent_navigation_wait_timeout');
      };
      await waitFor(() => window.appApi && document.querySelectorAll('#menu [data-view]').length === 4);
      const initialWorkspaceButton = document.querySelector('[data-view="workspace"]');
      const snapshots = [];
      for (const view of ['workspace', 'agentic', 'knowledge', 'admin', 'workspace']) {
        document.querySelector('[data-view="' + view + '"]')?.click();
        await waitFor(() => document.body.dataset.activeView === view);
        await wait(50);
        snapshots.push({
          view,
          height: document.getElementById('sideNav').getBoundingClientRect().height,
          width: Math.round(document.getElementById('sideNav')?.getBoundingClientRect?.().width || 0),
          brandCopyVisible: window.getComputedStyle(document.querySelector('.brand > div:not(.brand-mark)')).display !== 'none',
          menuDetailVisible: window.getComputedStyle(document.querySelector('.menu-item-detail')).display !== 'none',
          overviewVisible: window.getComputedStyle(document.querySelector('.nav-overview')).display !== 'none',
          workspaceButtonPreserved: initialWorkspaceButton === document.querySelector('[data-view="workspace"]')
        });
      }
      return {
        ok: true,
        snapshots,
        visibleViews: [...document.querySelectorAll('.main-panel > .view:not(.hidden)')].map((element) => element.id)
      };
    })();
  `;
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
      let smokeStage = 'desktop-start';
      async function waitFor(predicate, timeoutMs = 30000, stepMs = 120) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + smokeStage);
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

      function rect(selector) {
        return document.querySelector(selector)?.getBoundingClientRect?.() || null;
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

      smokeStage = 'desktop-app-api';
      await waitFor(() => window.appApi && typeof window.appApi.getStatus === 'function');
      document.querySelector('[data-view="workspace"]')?.click();
      await waitFor(() => document.getElementById('chatPrompt'));
      await waitFor(() => document.getElementById('sessionDocTopKRange'));
      await waitFor(() => document.getElementById('workspaceModelSelect'));
      await waitFor(() => document.querySelectorAll('#workspaceModelSelect option').length > 0);
      smokeStage = 'desktop-chat-hook';
      await waitFor(() => window.__chatSmokeRender?.renderConversation);

      const chatModeBtn = document.querySelector('[data-workspace-mode="chat"]');
      if (chatModeBtn) chatModeBtn.click();
      await waitFor(() => (document.getElementById('workspaceConversationTitle')?.textContent || '').trim().length > 0);
      await waitFor(() => (document.getElementById('workspaceComposerLabel')?.textContent || '').trim().length > 0);

      const prompt = document.getElementById('chatPrompt');
      const promptStyle = window.getComputedStyle(prompt);
      prompt.focus({ preventScroll: true });
      await wait(60);
      const promptFocusOutlineWidth = getComputedStyle(prompt.closest('.composer-shell')).outlineWidth;
      const scrollHeight = () => prompt.editor.getScrollInfo().height;
      const promptTextColor = promptStyle.color || '';
      const promptBackgroundColor = promptStyle.backgroundColor || '';
      const visibleHeight = (el) => Math.round(el?.getBoundingClientRect?.().height || 0);
      setValue('#chatPrompt', 'short input');
      await wait(80);
      const beforeHeight = visibleHeight(prompt);
      const shortComposerHeight = visibleHeight(document.querySelector('.composer-shell'));
      const beforeScrollHeight = scrollHeight();
      const longInput = Array.from({ length: 24 }, (_, index) => 'long input line ' + (index + 1)).join('\\n');
      setValue('#chatPrompt', longInput);
      await wait(120);
      const afterHeight = visibleHeight(prompt);
      const afterScrollHeight = scrollHeight();
      const promptMaxHeight = parseFloat(window.getComputedStyle(prompt).maxHeight || '0');
      const veryLongInput = Array.from({ length: 60 }, (_, index) => 'capped input line ' + (index + 1)).join('\\n');
      setValue('#chatPrompt', veryLongInput);
      await wait(120);
      const cappedHeight = visibleHeight(prompt);
      const cappedScrollHeight = scrollHeight();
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
      const desktopExpandedAfterClick = !controlsPanel.hidden && toggle.getAttribute('aria-expanded') === 'true';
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
      const tuningCardGridTracks = tuningCard
        ? (window.getComputedStyle(tuningCard).gridTemplateColumns || '').trim().split(/\\s+/).filter(Boolean).length
        : 0;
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

      window.__chatSmokeRender.renderConversation({
        threadId: 'chat-smoke-thread',
        messages: [{
            role: 'user',
            content: [
              '| Input | Value |',
              '| --- | --- |',
              '| pasted [markdown](https://example.com) | \`white check\` |'
            ].join('\\n'),
            created_at: Date.now() - 2
          }, {
            role: 'assistant',
            id: 'answer-one',
            content: 'Earlier answer with its own source [D1].',
            created_at: Date.now() - 1,
            rag_trace: {
              included_hits: [{
                citation_id: 'D1',
                source_uri: 'mcp://smoke/first',
                title: 'First answer source',
                mcp_server_title: 'Smoke MCP'
              }]
            }
          }, {
            role: 'assistant',
            id: 'answer-two',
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
              'Citation check [D1] and missing document [D2].'
            ].join('\\n'),
            created_at: Date.now(),
            rag_trace: {
              included_hits: [{
                citation_id: 'D1',
                source_uri: 'mcp://smoke/second',
                title: 'Second answer source',
                mcp_server_title: 'Smoke MCP'
              }, {
                citation_id: 'D2',
                source_uri: 'wiki:smoke/missing-document.md',
                title: 'Missing document'
              }]
            }
          }]
      });
      smokeStage = 'desktop-source-strips';
      await waitFor(() => document.querySelectorAll('#chatMessages [data-chat-source-strip]').length === 2);
      const assistantArticles = [...document.querySelectorAll('#chatMessages .message.assistant')];
      const firstAssistant = assistantArticles[0];
      const secondAssistant = assistantArticles[1];
      const markdownBody = secondAssistant?.querySelector('.markdown-viewer');
      const markdownHeading = secondAssistant?.querySelector('.markdown-viewer h1');
      const markdownHtmlMark = secondAssistant?.querySelector('.markdown-viewer mark');
      const markdownTableWrap = secondAssistant?.querySelector('.markdown-table-wrap');
      const markdownTableCell = secondAssistant?.querySelector('.markdown-viewer td');
      const markdownTableHeader = secondAssistant?.querySelector('.markdown-viewer th');
      const userMarkdownTableWrap = document.querySelector('#chatMessages .message.user .markdown-table-wrap');
      const userMarkdownTableCell = document.querySelector('#chatMessages .message.user .markdown-viewer td');
      const userMarkdownTableHeader = document.querySelector('#chatMessages .message.user .markdown-viewer th');
      const userMarkdownTableLink = document.querySelector('#chatMessages .message.user .markdown-table-wrap a');
      const userMarkdownInlineCode = document.querySelector('#chatMessages .message.user .markdown-table-wrap .markdown-inline-code');
      const citationButton = secondAssistant?.querySelector('.markdown-citation-btn[data-rag-citation-id="D1"]');
      let citationClicked = false;
      let citationMessageKey = '';
      window.addEventListener('chat:citation-click', (event) => {
        citationClicked = event?.detail?.citationId === 'D1';
        citationMessageKey = String(event?.detail?.messageKey || '');
      }, { once: true });
      citationButton?.click();
      smokeStage = 'desktop-citation-modal';
      await waitFor(() => Boolean(document.getElementById('chatCitationModal')));
      const firstSource = firstAssistant?.querySelector('[data-chat-citation-id="D1"]');
      const secondSource = secondAssistant?.querySelector('[data-chat-citation-id="D1"]');
      const citationScopedToSecondAnswer = secondSource?.classList.contains('active') === true
        && firstSource?.classList.contains('active') !== true;
      const citationModal = document.getElementById('chatCitationModal');
      const citationModalCard = citationModal?.querySelector('.chat-citation-modal-card');
      const citationModalBody = citationModal?.querySelector('.chat-citation-modal-body');
      const citationMetaRows = [...(citationModal?.querySelectorAll('.chat-citation-meta > div') || [])];
      const citationSuccessText = citationModal?.textContent || '';
      const citationModalCardBackground = citationModalCard ? getComputedStyle(citationModalCard).backgroundColor : '';
      const citationModalBodyBackground = citationModalBody ? getComputedStyle(citationModalBody).backgroundColor : '';
      const citationMetaBackgrounds = citationMetaRows.map((row) => getComputedStyle(row).backgroundColor);
      document.querySelector('[data-chat-citation-close]')?.click();
      const missingSource = secondAssistant?.querySelector('[data-chat-citation-id="D2"]');
      missingSource?.click();
      smokeStage = 'desktop-missing-feedback';
      await waitFor(() => {
        const feedback = secondAssistant?.querySelector('.chat-source-feedback');
        return feedback && !feedback.hidden && String(feedback.textContent || '').trim();
      });
      const missingFeedback = secondAssistant?.querySelector('.chat-source-feedback')?.textContent?.trim() || '';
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

      setValue('#chatPrompt', 'short input');
      await wait(100);
      const globalRailRect = rect('.side-nav');
      const conversationRailRect = rect('#workspaceConversationRail');
      const transcriptRect = rect('.workspace-message-stage');
      const composerRect = rect('.composer-shell');
      const proseRect = rect('#chatMessages .message.assistant .markdown-viewer > p');
      const userRect = rect('#chatMessages .message.user .message-body');
      const assistantRect = rect('#chatMessages .message.assistant');
      const globalWorkspaceMenuButton = document.querySelector('[data-view="workspace"]');

      const threadSearch = document.getElementById('threadSearch');
      threadSearch.value = 'pasted';
      threadSearch.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => document.getElementById('threadSearch')?.value === 'pasted');
      const collapseRailButton = document.getElementById('toggleConversationRailBtn');
      const openRailButton = document.getElementById('openConversationRailBtn');
      const focusedShell = document.querySelector('.workspace-shell');
      collapseRailButton?.click();
      smokeStage = 'desktop-rail-collapse';
      await waitFor(() => focusedShell?.dataset.railCollapsed === 'true');
      const desktopRailOpenerVisibleWhenCollapsed = window.getComputedStyle(openRailButton).display !== 'none';
      const desktopRailCollapsedAria = openRailButton?.getAttribute('aria-expanded') || '';
      const desktopRailFocusAfterCollapse = document.activeElement?.id || '';
      const desktopRailQueryWhileCollapsed = document.getElementById('threadSearch')?.value || '';
      openRailButton?.click();
      smokeStage = 'desktop-rail-reopen';
      await waitFor(() => focusedShell?.dataset.railCollapsed === 'false');
      const desktopRailFocusAfterReopen = document.activeElement?.id || '';
      const desktopRailExpandedAria = openRailButton?.getAttribute('aria-expanded') || '';

      window.__chatSmokeRender.setModelOptionsError('offline');
      const contextWarningVisible = document.getElementById('toggleWorkspaceChatControlsBtn')?.classList.contains('warning') === true;
      const contextWarningDescribed = document.getElementById('toggleWorkspaceChatControlsBtn')?.getAttribute('aria-describedby') === 'workspaceModelNotice';
      const contextOwnership = document.getElementById('workspaceContextOwnership')?.textContent?.trim() || '';
      const adminRecoveryButton = document.getElementById('openChatAdminSettingsBtn');
      const adminRecoveryVisible = Boolean(adminRecoveryButton && !adminRecoveryButton.hidden);
      adminRecoveryButton?.click();
      smokeStage = 'desktop-admin-recovery';
      await waitFor(() => document.body.dataset.activeView === 'admin');
      const adminRecoveryOpenedConnection = document.querySelector('[data-admin-page="settings"]')?.getAttribute('aria-current') === 'page'
        && document.getElementById('adminBaseUrl')?.getClientRects().length > 0;
      document.querySelector('[data-view="workspace"]')?.click();
      await waitFor(() => document.body.dataset.activeView === 'workspace');
      const globalBrandCopyVisible = window.getComputedStyle(document.querySelector('.brand > div:not(.brand-mark)')).display !== 'none';
      const globalMenuDetailVisible = window.getComputedStyle(document.querySelector('.menu-item-detail')).display !== 'none';
      const globalOverviewVisible = window.getComputedStyle(document.querySelector('.nav-overview')).display !== 'none';
      const globalMenuButtonPreserved = globalWorkspaceMenuButton === document.querySelector('[data-view="workspace"]');
      const chatCanvasStyle = window.getComputedStyle(document.querySelector('.workspace-main-canvas'));
      const chatRailStyle = window.getComputedStyle(document.querySelector('.workspace-conversation-rail'));
      const chatHeaderStyle = window.getComputedStyle(document.querySelector('.conversation-stage-head'));
      const messageStageStyle = window.getComputedStyle(document.querySelector('.workspace-message-stage'));
      const composerStyle = window.getComputedStyle(document.querySelector('.composer-shell'));
      prompt.focus({ preventScroll: true });

      return {
        ok: true,
        viewport: { width: innerWidth, height: innerHeight },
        activeView: document.body.dataset.activeView || '',
        globalRailWidth: Math.round(globalRailRect?.width || 0),
        globalBrandCopyVisible,
        globalMenuDetailVisible,
        globalOverviewVisible,
        globalMenuButtonPreserved,
        chatCanvasBackground: chatCanvasStyle.backgroundColor,
        chatRailBackground: chatRailStyle.backgroundColor,
        chatHeaderBorder: chatHeaderStyle.borderBottomColor,
        messageStageBackground: messageStageStyle.backgroundColor,
        composerBackground: composerStyle.backgroundColor,
        promptFocusOutlineWidth,
        conversationRailWidth: Math.round(conversationRailRect?.width || 0),
        transcriptHeight: Math.round(transcriptRect?.height || 0),
        composerHeight: Math.round(composerRect?.height || shortComposerHeight || 0),
        proseWidth: Math.round(proseRect?.width || 0),
        userWidth: Math.round(userRect?.width || 0),
        assistantWidth: Math.round(assistantRect?.width || 0),
        duplicateStatusCards: document.querySelectorAll('.conversation-status-card, #conversationStatusStrip').length,
        persistentSessionPanel: Boolean(document.querySelector('.workspace-session-panel')),
        contextSummary: document.getElementById('workspaceContextSummary')?.textContent?.trim() || '',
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
        desktopExpandedAfterClick,
        primaryBarPresent: Boolean(document.querySelector('.workspace-runtime-primary-bar')),
        primaryPresetCount: document.querySelectorAll('#workspacePresetSelect option:not([disabled])').length,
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
        citationMessageKey,
        citationScopedToSecondAnswer,
        citationSuccessText,
        citationModalCardBackground,
        citationModalBodyBackground,
        citationMetaBackgrounds,
        missingFeedback,
        desktopRailOpenerVisibleWhenCollapsed,
        desktopRailCollapsedAria,
        desktopRailFocusAfterCollapse,
        desktopRailFocusAfterReopen,
        desktopRailExpandedAria,
        desktopRailQueryWhileCollapsed,
        contextWarningVisible,
        contextWarningDescribed,
        contextOwnership,
        adminRecoveryVisible,
        adminRecoveryOpenedConnection,
        tuningRows: document.querySelectorAll('.workspace-runtime-tuning-row').length,
        chatControlsHidden: Boolean(controlsPanel?.hidden),
        modeNoticeExists: Boolean(document.getElementById('workspaceModeNotice')),
        statusPanelExists: Boolean(document.getElementById('workspaceStatusPanel')),
        knowledgeSummary: document.getElementById('workspaceEmptyState')?.textContent || document.body.innerText
      };
    })();
  `;
}

function buildFocusedLayoutExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      let smokeStage = 'compact-start';
      async function waitFor(predicate, timeoutMs = 30000, stepMs = 120) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + smokeStage);
      }

      document.querySelector('[data-view="workspace"]')?.click();
      await waitFor(() => document.getElementById('chatPrompt'));
      await waitFor(() => document.getElementById('toggleWorkspaceChatControlsBtn'));
      smokeStage = 'compact-chat-hook';
      await waitFor(() => window.__chatSmokeRender?.renderConversation && window.__chatSmokeRender?.showCitationModal);
      smokeStage = 'compact-bootstrap-settle';
      await waitFor(() => document.querySelectorAll('#workspaceModelSelect option').length > 0);
      await wait(1200);
      window.__chatSmokeRender.renderConversation({
        threadId: 'compact-chat-thread',
        messages: [{
          role: 'user',
          content: 'Compact touch target prompt',
          created_at: Date.now() - 1
        }, {
          role: 'assistant',
          id: 'compact-answer',
          content: 'Compact source answer [D1].',
          created_at: Date.now(),
          rag_trace: {
            included_hits: [{
              citation_id: 'D1',
              source_uri: 'mcp://smoke/compact',
              title: 'Compact source'
            }]
          }
        }]
      });
      smokeStage = 'compact-source-strip';
      await waitFor(() => document.querySelectorAll('#chatMessages [data-chat-source-strip]').length === 1);
      window.dispatchEvent(new Event('resize'));
      await wait(180);

      const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect?.() || null;
      const shell = document.querySelector('.workspace-shell');
      const prompt = document.getElementById('chatPrompt');
      const promptRect = prompt.getBoundingClientRect();
      const promptPoint = {
        x: promptRect.left + (promptRect.width / 2),
        y: promptRect.top + (promptRect.height / 2)
      };

      const openRailButton = document.getElementById('openConversationRailBtn');
      const rail = document.getElementById('workspaceConversationRail');
      const workspaceScrim = document.getElementById('workspaceRailScrim');
      const openRailTarget = rect('#openConversationRailBtn');
      openRailButton?.click();
      smokeStage = 'compact-rail-open';
      await waitFor(() => shell?.dataset.railOpen === 'true');
      const railRect = rail?.getBoundingClientRect();
      const workspaceScrimPoint = {
        x: Math.min(innerWidth - 12, (railRect?.right || 0) + 24),
        y: Math.max(80, innerHeight / 2)
      };
      const workspaceScrimHit = document.elementFromPoint(workspaceScrimPoint.x, workspaceScrimPoint.y)?.id || '';
      const closeRailTarget = rect('#toggleConversationRailBtn');
      const newThreadTarget = rect('#newThreadBtn');
      const threadTarget = rect('#threadList [data-thread-id][aria-current="true"]');
      const threadSearch = document.getElementById('threadSearch');
      threadSearch.value = 'compact';
      threadSearch.dispatchEvent(new Event('input', { bubbles: true }));
      smokeStage = 'compact-current-thread-filter';
      await waitFor(() => document.querySelector('#threadList [data-thread-id][aria-current="true"]'));
      document.querySelector('#threadList [data-thread-id][aria-current="true"]')?.click();
      smokeStage = 'compact-current-thread-close';
      await waitFor(() => shell?.dataset.railOpen === 'false');
      const currentThreadFocus = document.activeElement?.id || '';
      const railInertAfterCurrentThread = Boolean(rail?.inert);
      const railAriaHiddenAfterCurrentThread = rail?.getAttribute('aria-hidden') || '';
      const threadQueryAfterCurrentThread = document.getElementById('threadSearch')?.value || '';

      openRailButton?.click();
      smokeStage = 'compact-rail-reopen';
      await waitFor(() => shell?.dataset.railOpen === 'true');
      document.getElementById('view-workspace')?.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true
      }));
      smokeStage = 'compact-rail-escape';
      await waitFor(() => shell?.dataset.railOpen === 'false');
      const railFocusAfterEscape = document.activeElement?.id || '';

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
      const activeAfterScrimDismiss = document.activeElement?.id || '';
      document.querySelector('[data-chat-source-toggle]')?.click();
      smokeStage = 'compact-source-open';
      await waitFor(() => document.querySelector('.chat-source-strip-body')?.hidden === false);
      document.getElementById('toggleWorkspaceChatControlsBtn')?.click();
      smokeStage = 'compact-context-open';
      await waitFor(() => document.getElementById('workspaceChatControlsPanel')?.hidden === false);
      document.querySelector('.chat-advanced-settings > summary').click();
      smokeStage = 'compact-advanced-open';
      await waitFor(() => document.getElementById('workspacePresetSelect')?.getClientRects().length);

      const inlineCitationTarget = rect('.markdown-citation-btn[data-rag-citation-id="D1"]');
      window.__chatSmokeRender.showCitationModal({
        citationId: 'D1',
        citation: {
          citation_id: 'D1',
          wiki_path: 'wiki/smoke/compact-source.md',
          title: 'Compact Wiki source'
        },
        doc: {
          path: 'wiki/smoke/compact-source.md',
          title: 'Compact Wiki source',
          body_markdown: '# Compact Wiki source'
        }
      });
      smokeStage = 'compact-citation-modal-open';
      await waitFor(() => document.getElementById('chatCitationModal'));

      const measuredTargets = (selectors) => [...new Set(selectors.flatMap((selector) => [
        ...document.querySelectorAll(selector)
      ]))]
        .filter((element) => window.getComputedStyle(element).display !== 'none')
        .map((element) => {
          const box = element.getBoundingClientRect();
          return {
            name: element.id || element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 32) || element.className,
            width: Math.round(box.width || 0),
            height: Math.round(box.height || 0)
          };
        });

      const addTarget = rect('#attachChatImageBtn');
      const sendTarget = rect('#sendChatBtn');
      const contextTarget = rect('#toggleWorkspaceChatControlsBtn');
      const sourceContextTarget = rect('.chat-knowledge-toggle');
      const modeContextTarget = rect('#workspacePresetSelect');
      const expandTarget = rect('#expandChatComposerBtn');
      const sourceToggleTarget = rect('[data-chat-source-toggle]');
      const sourceRowTarget = rect('[data-chat-citation-id="D1"]');
      const contextControlTargets = measuredTargets([
        '#workspacePresetSelect',
        '#workspaceChatControlsPanel summary',
        '#workspaceModelSelect',
        '#workspaceChatControlsPanel .workspace-runtime-toggle-field',
        '#sessionDocTopK',
        '#sessionDocTopKRange',
        '#workspaceChatControlsPanel button:not([hidden])'
      ]);
      const expandControlTargets = measuredTargets(['#expandChatComposerBtn']);
      const citationModalActionTargets = measuredTargets([
        '#chatCitationModal [data-chat-citation-close]',
        '#chatCitationModal [data-chat-citation-open-doc]'
      ]);
      document.querySelector('#chatCitationModal [data-chat-citation-close]')?.click();

      return {
        ok: true,
        viewport: { width: innerWidth, height: innerHeight },
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        transcriptHeight: Math.round(rect('.workspace-message-stage')?.height || 0),
        railPosition: window.getComputedStyle(rail).position,
        railTriggerWidth: Math.round(openRailButton?.getBoundingClientRect?.().width || 0),
        railTriggerColor: window.getComputedStyle(openRailButton).color,
        railOpenAfterEscape: shell?.dataset.railOpen || '',
        railTriggerVisible: window.getComputedStyle(openRailButton).display !== 'none',
        railTriggerExpandedAfterEscape: openRailButton?.getAttribute('aria-expanded') || '',
        workspaceScrimHit,
        workspaceScrimTabIndex: Number(workspaceScrim?.tabIndex),
        railFocusAfterEscape,
        currentThreadFocus,
        railInertAfterCurrentThread,
        railAriaHiddenAfterCurrentThread,
        threadQueryAfterCurrentThread,
        openRailTarget: { width: Math.round(openRailTarget?.width || 0), height: Math.round(openRailTarget?.height || 0) },
        closeRailTarget: { width: Math.round(closeRailTarget?.width || 0), height: Math.round(closeRailTarget?.height || 0) },
        newThreadTarget: { width: Math.round(newThreadTarget?.width || 0), height: Math.round(newThreadTarget?.height || 0) },
        threadTarget: { width: Math.round(threadTarget?.width || 0), height: Math.round(threadTarget?.height || 0) },
        addTarget: { width: Math.round(addTarget?.width || 0), height: Math.round(addTarget?.height || 0) },
        sendTarget: { width: Math.round(sendTarget?.width || 0), height: Math.round(sendTarget?.height || 0) },
        contextTarget: { width: Math.round(contextTarget?.width || 0), height: Math.round(contextTarget?.height || 0) },
        sourceContextTarget: { width: Math.round(sourceContextTarget?.width || 0), height: Math.round(sourceContextTarget?.height || 0) },
        modeContextTarget: { width: Math.round(modeContextTarget?.width || 0), height: Math.round(modeContextTarget?.height || 0) },
        expandTarget: { width: Math.round(expandTarget?.width || 0), height: Math.round(expandTarget?.height || 0) },
        sourceToggleTarget: { width: Math.round(sourceToggleTarget?.width || 0), height: Math.round(sourceToggleTarget?.height || 0) },
        sourceRowTarget: { width: Math.round(sourceRowTarget?.width || 0), height: Math.round(sourceRowTarget?.height || 0) },
        inlineCitationTarget: { width: Math.round(inlineCitationTarget?.width || 0), height: Math.round(inlineCitationTarget?.height || 0) },
        contextControlTargets,
        expandControlTargets,
        citationModalActionTargets,
        scrimHitBeforeDismiss: hitBeforeDismiss?.id || '',
        scrimTabIndex: Number(scrim?.tabIndex),
        activeAfterScrimDismiss
      };
    })();
  `;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const navigationOnly = process.argv.includes('--navigation-only');
  assertWorkspaceStreamScrollPolicy();
  await waitForDebugger(args.port);
  const page = await pickPageTarget(args.port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  let originalTheme = null;

  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    originalTheme = await client.evaluate("window.localStorage.getItem('private-archive-theme');");
    await client.evaluate("window.localStorage.setItem('private-archive-theme', 'dark'); window.localStorage.setItem('personal-archive:chat-smoke-render-hook', '1'); true;");
    await client.send('Page.reload');
    await evaluateWithRetry(client, "document.readyState === 'complete' && Boolean(window.__chatSmokeRender)");
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    });

    const navigation = await client.evaluate(buildPersistentNavigationExpression());
    assert(navigation && navigation.ok === true, 'expected persistent navigation result');
    for (const snapshot of navigation.snapshots || []) {
      assert(snapshot.width === 1440 && snapshot.height === 48, `global navigation width changed in ${snapshot.view}: ${snapshot.width}`);
      assert(snapshot.brandCopyVisible === true, `global brand copy hidden in ${snapshot.view}`);
      assert(snapshot.menuDetailVisible === false, `global menu detail should stay hidden in ${snapshot.view}`);
      assert(snapshot.overviewVisible === false, `global overview should stay hidden in ${snapshot.view}`);
      assert(snapshot.workspaceButtonPreserved === true, `global menu DOM rebuilt in ${snapshot.view}`);
    }
    assert(JSON.stringify(navigation.visibleViews) === JSON.stringify(['view-workspace']),
      `workspace visibility changed after navigation loop: ${JSON.stringify(navigation.visibleViews)}`);
    if (navigationOnly) {
      console.log(JSON.stringify({ navigation }));
      return;
    }

    const desktop = await client.evaluate(buildDesktopExpression());
    assert(desktop && desktop.ok === true, 'expected desktop result');
    assert(desktop.viewport.width === 1440 && desktop.viewport.height === 900, 'desktop viewport changed');
    assert(desktop.activeView === 'workspace', 'Chat should publish the active Shell view');
    assert(desktop.globalRailWidth === desktop.viewport.width, `global navigation width changed: ${desktop.globalRailWidth}`);
    assert(desktop.globalBrandCopyVisible === true, 'Chat hid global brand copy');
    assert(desktop.globalMenuDetailVisible === false, 'Chat should keep global menu detail hidden');
    assert(desktop.globalOverviewVisible === false, 'Chat should keep global overview hidden');
    assert(desktop.globalMenuButtonPreserved === true, 'top-level navigation rebuilt the global menu DOM');
    assert(desktop.chatCanvasBackground === 'rgb(23, 26, 32)', `Chat canvas color changed: ${desktop.chatCanvasBackground}`);
    assert(desktop.chatRailBackground === 'rgb(18, 21, 27)', `Chat rail color changed: ${desktop.chatRailBackground}`);
    assert(desktop.chatHeaderBorder === 'rgb(48, 53, 64)', `Chat command bar border changed: ${desktop.chatHeaderBorder}`);
    assert(desktop.composerBackground !== 'rgb(255, 255, 255)', 'Chat composer returned to a light surface');
    assert(desktop.promptFocusOutlineWidth === '2px', `Chat prompt focus outline changed: ${desktop.promptFocusOutlineWidth}`);
    assert(desktop.conversationRailWidth === 246,
      `Chat conversation navigation width changed: ${desktop.conversationRailWidth}`);
    assert(desktop.transcriptHeight >= 580, `Desktop transcript too short: ${desktop.transcriptHeight}`);
    assert(desktop.composerHeight <= 120, `Short composer too tall: ${desktop.composerHeight}`);
    assert(desktop.proseWidth > 0 && desktop.proseWidth <= 880, `Assistant prose too wide: ${desktop.proseWidth}`);
    assert(
      desktop.userWidth > 0 && desktop.userWidth <= desktop.assistantWidth * 0.88 + 2,
      `User bubble escaped the responsive answer measure: ${desktop.userWidth}/${desktop.assistantWidth}`
    );
    assert(desktop.duplicateStatusCards === 0, 'Duplicate Chat status cards remain');
    assert(desktop.persistentSessionPanel === false, 'Persistent Chat session panel remains');
    assert(/내 지식 사용|일반 대화|첨부 자료/.test(desktop.contextSummary), `Context summary is missing mode: ${desktop.contextSummary}`);
    assert(desktop.afterHeight > desktop.beforeHeight, `textarea should grow (${desktop.beforeHeight} -> ${desktop.afterHeight})`);
    assert(Number(desktop.promptMaxHeight || 0) >= 160 && Number(desktop.promptMaxHeight || 0) <= 240, `textarea max height should stay within 160-240px, got ${desktop.promptMaxHeight}`);
    assert(Number(desktop.cappedHeight || 0) <= Number(desktop.promptMaxHeight || 0) + 2, `textarea should cap at its max height (${desktop.cappedHeight} > ${desktop.promptMaxHeight})`);
    assert(Number(desktop.cappedScrollHeight || 0) > Number(desktop.cappedHeight || 0) + 8, `textarea should keep long prompts scrollable after the cap (${desktop.cappedScrollHeight} <= ${desktop.cappedHeight})`);
    assert(String(desktop.cappedOverflowY || '') === 'auto', `textarea should switch to vertical scrolling after the cap, got ${desktop.cappedOverflowY}`);
    assert(Number(desktop.promptTextContrast || 0) >= 4.5, `chat prompt text should be readable on its input background, got contrast ${desktop.promptTextContrast} (${desktop.promptTextColor} on ${desktop.promptBackgroundColor})`);
    assert(desktop.docTopKNumber === '17', `doc top-k number should sync from range, got ${desktop.docTopKNumber}`);
    assert(desktop.docTopKRange === '17', `doc top-k range mismatch ${desktop.docTopKRange}`);
    assert(desktop.modelOptions > 0, 'workspace model selector should contain models');
    assert(String(desktop.modelValue || '').trim().length > 0, 'workspace model selector should have a value');
    assert(desktop.primaryPresetCount === 3, `Context should render 3 presets, got ${desktop.primaryPresetCount}`);
    assert(desktop.desktopToggleVisible === true, 'Context control should be visible on wide layout');
    assert(desktop.desktopInitiallyHidden === true, 'Context should start collapsed on wide layout');
    assert(desktop.desktopInitialExpanded === 'false', 'Context control should start aria-collapsed');
    assert(desktop.desktopExpandedAfterClick === true, 'Context should expand after clicking its control');
    assert(desktop.markdownFontSize >= 14 && desktop.markdownFontSize <= 17, `workspace markdown body should remain readable, got ${desktop.markdownFontSize}`);
    assert(desktop.markdownHeadingSize > desktop.markdownFontSize, `workspace markdown heading hierarchy changed: ${desktop.markdownHeadingSize}`);
    assert(/Pretendard|Noto Sans KR|Malgun Gothic|Segoe UI/.test(String(desktop.markdownFontFamily || '')), `workspace markdown should use the app Korean font stack, got ${desktop.markdownFontFamily}`);
    assert(desktop.markdownHtmlRendered === true, 'workspace markdown should render safe inline HTML elements');
    assert(desktop.markdownLiteralHtml === false, 'workspace markdown should not leave safe HTML as literal text');
    assert(desktop.markdownScriptRan === false, 'workspace markdown should not execute script tags');
    assert(desktop.markdownOnErrorRan === false, 'workspace markdown should not execute inline HTML event handlers');
    assert(desktop.markdownTableWrapMarginBottom > 0, 'workspace markdown tables should have surrounding margin');
    assert(desktop.markdownTableCellBorderBottom === 'solid', `workspace markdown table rows should be separated, got ${desktop.markdownTableCellBorderBottom}`);
    assert(desktop.markdownTableCellBorderRightWidth === 0, `workspace markdown table columns should have no vertical lines, got ${desktop.markdownTableCellBorderRightWidth}`);
    assert(desktop.markdownTableHeaderBorderRightWidth === 0, `workspace markdown table headers should have no vertical lines, got ${desktop.markdownTableHeaderBorderRightWidth}`);
    assert(desktop.userMarkdownTableCellContrast >= 4.5, `user markdown table cells should be readable on their background, got contrast ${desktop.userMarkdownTableCellContrast} (${desktop.userMarkdownTableTextColor} on ${desktop.userMarkdownTableBackground})`);
    assert(desktop.userMarkdownTableHeaderContrast >= 4.5, `user markdown table headers should be readable on their background, got contrast ${desktop.userMarkdownTableHeaderContrast} (${desktop.userMarkdownTableHeaderTextColor} on ${desktop.userMarkdownTableBackground})`);
    assert(desktop.userMarkdownTableLinkContrast >= 4.5, `user markdown table links should be readable on their background, got contrast ${desktop.userMarkdownTableLinkContrast} (${desktop.userMarkdownTableLinkColor} on ${desktop.userMarkdownTableBackground})`);
    assert(desktop.userMarkdownInlineCodeContrast >= 4.5, `user markdown table inline code should be readable, got contrast ${desktop.userMarkdownInlineCodeContrast} (${desktop.userMarkdownInlineCodeColor} on ${desktop.userMarkdownInlineCodeBackground})`);
    assert(desktop.citationButtonExists === true, 'workspace markdown citation should render as a clickable button');
    assert(desktop.citationButtonDisabled === false, 'workspace markdown citation button should be enabled when citation metadata exists');
    assert(desktop.citationClicked === true, 'workspace markdown citation click should dispatch citation detail');
    assert(desktop.citationMessageKey === 'answer-two', `workspace citation lost answer ownership: ${desktop.citationMessageKey}`);
    assert(desktop.citationScopedToSecondAnswer === true, 'duplicate D1 citation selected the wrong answer source strip');
    assert(String(desktop.citationSuccessText || '').includes('Second answer source'), 'MCP citation success path did not open the selected answer source');
    assert(desktop.citationModalCardBackground === 'rgb(30, 34, 43)', `citation modal card should use the dark surface, got ${desktop.citationModalCardBackground}`);
    assert(desktop.citationModalBodyBackground === 'rgb(28, 32, 41)', `citation document body should use the dark soft surface, got ${desktop.citationModalBodyBackground}`);
    assert((desktop.citationMetaBackgrounds || []).length > 0, 'citation metadata should render at least one themed row');
    assert((desktop.citationMetaBackgrounds || []).every((color) => color === 'rgb(28, 32, 41)'), `citation metadata rows should use the dark soft surface, got ${JSON.stringify(desktop.citationMetaBackgrounds)}`);
    assert(/D2.*(찾을 수 없|열기 실패)/.test(String(desktop.missingFeedback || '')), `missing Wiki citation feedback changed: ${desktop.missingFeedback}`);
    assert(desktop.desktopRailOpenerVisibleWhenCollapsed === true, 'collapsed desktop conversation rail has no restore control');
    assert(desktop.desktopRailCollapsedAria === 'false', 'collapsed desktop rail trigger should report collapsed state');
    assert(desktop.desktopRailFocusAfterCollapse === 'openConversationRailBtn', 'desktop rail collapse should move focus to its restore control');
    assert(desktop.desktopRailFocusAfterReopen === 'threadSearch', 'desktop rail reopen should move focus to the history search');
    assert(desktop.desktopRailExpandedAria === 'true', 'reopened desktop rail trigger should report expanded state');
    assert(desktop.desktopRailQueryWhileCollapsed === 'pasted', 'desktop rail collapse lost the conversation query');
    assert(desktop.contextWarningVisible === true, 'Context trigger should surface model-loading failures');
    assert(desktop.contextWarningDescribed === true, 'Context warning should reference its recovery notice');
    assert(String(desktop.contextOwnership || '').includes('다음 질문부터 적용'), 'Context ownership guidance is missing');
    assert(desktop.adminRecoveryVisible === true, 'Context model failure should reveal Admin recovery');
    assert(desktop.adminRecoveryOpenedConnection === true, 'Context recovery should open Admin connection settings');
    assert(desktop.modeNoticeExists === false, 'workspace mode notice should be removed');
    assert(desktop.statusPanelExists === false, 'workspace status panel should be removed');
    assert(desktop.chatControlsToggleVisible === true, 'chat controls toggle should remain available on wide layout');

    const compact = [];
    for (const width of [760, 600]) {
      await client.send('Emulation.setDeviceMetricsOverride', {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false
      });
      await client.send('Page.reload');
      await evaluateWithRetry(
        client,
        "document.readyState === 'complete' && Boolean(document.getElementById('openConversationRailBtn'))"
      );
      const result = await client.evaluate(buildFocusedLayoutExpression());
      assert(result && result.ok === true, `expected focused layout result at ${width}px`);
      assert(result.viewport.width === width && result.viewport.height === 900, `focused viewport changed at ${width}px`);
      assert(result.overflowX === 0, `Horizontal overflow at ${width}px: ${result.overflowX}`);
      assert(result.transcriptHeight >= 460, `Transcript too short at ${width}px: ${result.transcriptHeight}`);
      assert(result.railPosition === 'absolute', `Conversation rail should be an overlay at ${width}px`);
      assert(result.railTriggerVisible === true, `Conversation rail trigger should be visible at ${width}px`);
      assert(result.railTriggerWidth <= 96, `Conversation rail trigger is too wide at ${width}px: ${result.railTriggerWidth}`);
      assert(result.railTriggerColor !== 'rgb(255, 255, 255)', `Conversation rail trigger should not use primary-button styling at ${width}px`);
      assert(result.workspaceScrimHit === 'workspaceRailScrim', `Conversation scrim missed at ${width}px: ${result.workspaceScrimHit}`);
      assert(result.workspaceScrimTabIndex === -1, `Conversation scrim should stay out of tab order at ${width}px`);
      assert(result.railOpenAfterEscape === 'false', `Escape did not close conversation rail at ${width}px`);
      assert(result.railTriggerExpandedAfterEscape === 'false', `Conversation trigger aria state changed at ${width}px`);
      assert(result.railFocusAfterEscape === 'openConversationRailBtn', `Conversation trigger focus did not return at ${width}px`);
      assert(result.currentThreadFocus === 'chatPrompt', `Current thread selection did not move focus outside the drawer at ${width}px`);
      assert(result.railInertAfterCurrentThread === true, `Closed conversation rail remained tabbable at ${width}px`);
      assert(result.railAriaHiddenAfterCurrentThread === 'true', `Closed conversation rail remained exposed to assistive tech at ${width}px`);
      assert(result.threadQueryAfterCurrentThread === 'compact', `Current thread selection lost the rail query at ${width}px`);
      for (const [name, target] of Object.entries({
        openRail: result.openRailTarget,
        closeRail: result.closeRailTarget,
        newThread: result.newThreadTarget,
        thread: result.threadTarget,
        attach: result.addTarget,
        sources: result.sourceContextTarget,
        mode: result.modeContextTarget,
        expand: result.expandTarget,
        send: result.sendTarget,
        context: result.contextTarget,
        sourceToggle: result.sourceToggleTarget,
        sourceRow: result.sourceRowTarget,
        inlineCitation: result.inlineCitationTarget
      })) {
        assert(target.width >= 44 && target.height >= 44, `${name} target is too small at ${width}px: ${JSON.stringify(target)}`);
      }
      for (const target of [...result.contextControlTargets, ...result.expandControlTargets, ...result.citationModalActionTargets]) {
        assert(target.width >= 44 && target.height >= 44, `opened ${target.name} target is too small at ${width}px: ${JSON.stringify(target)}`);
      }
      assert(result.contextControlTargets.length >= 9, `Context target coverage is incomplete at ${width}px`);
      assert(result.expandControlTargets.length >= 1, `Composer expand target coverage is incomplete at ${width}px`);
      assert(result.citationModalActionTargets.length === 2, `Citation modal action coverage is incomplete at ${width}px`);
      assert(result.addTarget.width >= 44 && result.addTarget.height >= 44, `Attachment target is too small at ${width}px: ${JSON.stringify(result.addTarget)}`);
      assert(result.sendTarget.width >= 44 && result.sendTarget.height >= 44, `Send target is too small at ${width}px: ${JSON.stringify(result.sendTarget)}`);
      assert(result.contextTarget.width >= 44 && result.contextTarget.height >= 44, `Context target is too small at ${width}px: ${JSON.stringify(result.contextTarget)}`);
      assert(result.scrimHitBeforeDismiss === 'navScrim', `Global nav scrim missed at ${width}px: ${result.scrimHitBeforeDismiss}`);
      assert(result.scrimTabIndex === -1, `Global nav scrim should stay out of tab order at ${width}px`);
      assert(result.activeAfterScrimDismiss === 'chatPrompt', `Global nav dismissal should focus Chat prompt at ${width}px`);
      compact.push(result);
    }

    console.log(JSON.stringify({ desktop, compact }));
  } finally {
    const restoreTheme = originalTheme === null
      ? "window.localStorage.removeItem('private-archive-theme');"
      : `window.localStorage.setItem('private-archive-theme', ${JSON.stringify(originalTheme)});`;
    await client.evaluate(`${restoreTheme} window.localStorage.removeItem('personal-archive:chat-smoke-render-hook'); delete window.__chatSmokeRender; true;`).catch(() => undefined);
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
