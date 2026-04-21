/* eslint-disable no-console */

const {
  assert,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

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
        return el;
      }

      function setRange(selector, value) {
        const el = document.querySelector(selector);
        if (!el) throw new Error('missing_element:' + selector);
        el.value = String(value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return el;
      }

      await waitFor(() => window.appApi && typeof window.appApi.getStatus === 'function');
      const workspaceViewBtn = document.querySelector('[data-view="workspace"]');
      if (workspaceViewBtn) workspaceViewBtn.click();
      await waitFor(() => document.getElementById('chatPrompt'));
      await waitFor(() => document.getElementById('sessionDocTopKRange'));
      const chatModeBtn = document.querySelector('[data-workspace-mode="chat"]');
      if (chatModeBtn) chatModeBtn.click();
      await waitFor(() => document.getElementById('workspaceConversationTitle')?.textContent?.includes('대화'));
      await waitFor(() => document.getElementById('workspaceComposerLabel')?.textContent?.trim() === '질문');

      const prompt = document.getElementById('chatPrompt');
      setValue('#chatPrompt', '짧은 입력');
      await wait(80);
      const beforeHeight = Math.max(
        Math.round(prompt.getBoundingClientRect().height || 0),
        Number(prompt.scrollHeight || 0)
      );
      const longInput = Array.from({ length: 14 }, (_, index) => '긴 입력 줄 ' + (index + 1)).join('\\n');
      setValue('#chatPrompt', longInput);
      await wait(120);
      const afterHeight = Math.max(
        Math.round(prompt.getBoundingClientRect().height || 0),
        Number(prompt.scrollHeight || 0)
      );

      setRange('#sessionDocTopKRange', 17);
      await wait(60);

      return {
        ok: true,
        beforeHeight,
        afterHeight,
        promptOverflowY: window.getComputedStyle(prompt).overflowY,
        sendInsideComposer: Boolean(document.querySelector('.composer-input-shell #sendChatBtn')),
        composerLabel: document.getElementById('workspaceComposerLabel')?.textContent?.trim() || '',
        docTopKNumber: document.getElementById('sessionDocTopK')?.value || '',
        docTopKRange: document.getElementById('sessionDocTopKRange')?.value || '',
        chatControlsToggleVisible: !!document.getElementById('toggleWorkspaceChatControlsBtn') && window.getComputedStyle(document.getElementById('toggleWorkspaceChatControlsBtn')).display !== 'none',
        chatControlCards: document.querySelectorAll('#workspaceChatControlsPanel .workspace-runtime-card').length,
        modeNoticeExists: Boolean(document.getElementById('workspaceModeNotice')),
        statusPanelExists: Boolean(document.getElementById('workspaceStatusPanel'))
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

      function click(selector) {
        const el = document.querySelector(selector);
        if (!el) throw new Error('missing_element:' + selector);
        el.click();
        return el;
      }

      const chatModeBtn = document.querySelector('[data-workspace-mode="chat"]');
      if (chatModeBtn) chatModeBtn.click();
      await waitFor(() => document.getElementById('workspaceConversationTitle')?.textContent?.includes('대화'));
      await waitFor(() => document.getElementById('workspaceComposerLabel')?.textContent?.trim() === '질문');
      await waitFor(() => document.getElementById('toggleWorkspaceChatControlsBtn'));
      window.dispatchEvent(new Event('resize'));
      await wait(180);

      const toggle = document.getElementById('toggleWorkspaceChatControlsBtn');
      const panel = document.getElementById('workspaceChatControlsPanel');
      const initiallyHidden = Boolean(panel?.hidden);
      const toggleVisible = window.getComputedStyle(toggle).display !== 'none';
      const initialExpanded = String(toggle?.getAttribute('aria-expanded') || '');

      if (!toggleVisible) throw new Error('chat_toggle_not_visible');
      click('#toggleWorkspaceChatControlsBtn');
      await waitFor(() => panel && !panel.hidden);
      const expandedAfterClick = !panel.hidden;

      click('[data-workspace-mode="bulk"]');
      await waitFor(() => document.getElementById('workspaceConversationTitle')?.textContent?.includes('대량 조회'));
      const bulkToggle = document.getElementById('toggleWorkspaceBulkControlsBtn');
      if (!bulkToggle) throw new Error('missing_bulk_toggle');
      const bulkPanel = document.getElementById('workspaceBulkControlsPanel');
      const bulkInitiallyHidden = Boolean(bulkPanel?.hidden);
      if (bulkToggle.getAttribute('aria-expanded') !== 'true') {
        bulkToggle.click();
      }
      await waitFor(() => bulkPanel && !bulkPanel.hidden);
      bulkToggle.click();
      await waitFor(() => bulkPanel && bulkPanel.hidden);
      const collapsedAfterSecondClick = Boolean(bulkPanel?.hidden);
      bulkToggle.click();
      await waitFor(() => bulkPanel && !bulkPanel.hidden);

      return {
        ok: true,
        toggleVisible,
        initiallyHidden,
        initialExpanded,
        expandedAfterClick,
        bulkComposerLabel: document.getElementById('workspaceComposerLabel')?.textContent?.trim() || '',
        bulkInitiallyHidden,
        bulkScopeOptions: Array.from(document.querySelectorAll('#bulkQueryScope option')).map((el) => el.textContent.trim()),
        bulkScanOptions: Array.from(document.querySelectorAll('#bulkQueryScanUnit option')).map((el) => el.textContent.trim()),
        bulkHintsRemoved: !document.getElementById('bulkQueryOutputFormatHint') && !document.getElementById('bulkQueryScanUnitHint') && !document.getElementById('bulkQueryScopeHint') && !document.getElementById('bulkQuerySaveModeHint'),
        bulkRuntimeCopyRemoved: !document.getElementById('bulkQueryRuntimeCopy'),
        bulkSummaryRemoved: !document.getElementById('bulkQuerySummary'),
        collapsedAfterSecondClick,
        bulkSaveButtonLabel: document.getElementById('workspaceSaveResultBtn')?.textContent?.trim() || ''
      };
    })();
  `;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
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
    assert(desktop.composerLabel === '질문', 'desktop composer label mismatch');
    assert(desktop.docTopKNumber === '17', `doc top-k number should sync from range, got ${desktop.docTopKNumber}`);
    assert(desktop.docTopKRange === '17', `doc top-k range mismatch ${desktop.docTopKRange}`);
    assert(desktop.chatControlCards === 2, `chat controls should render 2 main cards, got ${desktop.chatControlCards}`);
    assert(desktop.modeNoticeExists === false, 'workspace mode notice should be removed');
    assert(desktop.statusPanelExists === false, 'workspace status panel should be removed');
    assert(desktop.chatControlsToggleVisible === false, 'chat controls toggle should stay hidden on wide layout');

    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 900,
      height: 1200,
      deviceScaleFactor: 1,
      mobile: false
    });
    await client.send('Page.reload');

    const compact = await client.evaluate(buildCompactExpression());
    assert(compact && compact.ok === true, 'expected compact result');
    assert(compact.toggleVisible === true, 'chat controls toggle should be visible on compact layout');
    assert(compact.initiallyHidden === true, 'chat controls should start collapsed on compact layout');
    assert(compact.initialExpanded === 'false', 'chat controls toggle aria-expanded should start false');
    assert(compact.expandedAfterClick === true, 'chat controls should expand after clicking toggle');
    assert(compact.bulkComposerLabel === '질의', 'bulk composer label mismatch');
    assert(compact.bulkInitiallyHidden === true, 'bulk controls should start collapsed');
    assert(compact.bulkScopeOptions.includes('선택 문서'), 'bulk scope should use user-facing labels');
    assert(compact.bulkScopeOptions.includes('전체 문서'), 'bulk scope should expose all docs label');
    assert(compact.bulkScanOptions.includes('단락 기준'), 'bulk scan option should use simplified wording');
    assert(compact.bulkScanOptions.includes('조문/항목 기준'), 'bulk scan option should include article wording');
    assert(compact.bulkHintsRemoved === true, 'bulk select hints should be removed');
    assert(compact.bulkRuntimeCopyRemoved === true, 'bulk runtime copy should be removed');
    assert(compact.bulkSummaryRemoved === true, 'bulk summary grid should be removed');
    assert(compact.collapsedAfterSecondClick === true, 'bulk controls should collapse after second toggle click');
    assert(compact.bulkSaveButtonLabel === '문서로 저장', 'bulk save button label mismatch');

    console.log(JSON.stringify({ desktop, compact }));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
