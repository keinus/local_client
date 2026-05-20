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
      setValue('#chatPrompt', 'short input');
      await wait(80);
      const beforeHeight = Math.max(
        Math.round(prompt.getBoundingClientRect().height || 0),
        Number(prompt.scrollHeight || 0)
      );
      const longInput = Array.from({ length: 14 }, (_, index) => 'long input line ' + (index + 1)).join('\\n');
      setValue('#chatPrompt', longInput);
      await wait(120);
      const afterHeight = Math.max(
        Math.round(prompt.getBoundingClientRect().height || 0),
        Number(prompt.scrollHeight || 0)
      );

      setRange('#sessionDocTopKRange', 17);
      await wait(80);

      const modelSelect = document.getElementById('workspaceModelSelect');
      const modelNotice = document.getElementById('workspaceModelNotice')?.textContent?.trim() || '';
      const controlsPanel = document.getElementById('workspaceChatControlsPanel');
      const toggle = document.getElementById('toggleWorkspaceChatControlsBtn');

      return {
        ok: true,
        beforeHeight,
        afterHeight,
        promptOverflowY: window.getComputedStyle(prompt).overflowY,
        sendInsideComposer: Boolean(document.querySelector('.composer-input-shell #sendChatBtn')),
        composerLabel: document.getElementById('workspaceComposerLabel')?.textContent?.trim() || '',
        docTopKNumber: document.getElementById('sessionDocTopK')?.value || '',
        docTopKRange: document.getElementById('sessionDocTopKRange')?.value || '',
        modelValue: modelSelect?.value || '',
        modelOptions: document.querySelectorAll('#workspaceModelSelect option').length,
        modelNotice,
        chatControlsToggleVisible: !!toggle && window.getComputedStyle(toggle).display !== 'none',
        chatControlCards: document.querySelectorAll('#workspaceChatControlsPanel .workspace-runtime-card').length,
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

      return {
        ok: true,
        toggleVisible,
        initiallyHidden,
        initialExpanded,
        expandedAfterClick: !panel.hidden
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
    assert(desktop.docTopKNumber === '17', `doc top-k number should sync from range, got ${desktop.docTopKNumber}`);
    assert(desktop.docTopKRange === '17', `doc top-k range mismatch ${desktop.docTopKRange}`);
    assert(desktop.modelOptions > 0, 'workspace model selector should contain models');
    assert(String(desktop.modelValue || '').trim().length > 0, 'workspace model selector should have a value');
    assert(desktop.chatControlCards === 2, `chat controls should render 2 main cards, got ${desktop.chatControlCards}`);
    assert(desktop.modeNoticeExists === false, 'workspace mode notice should be removed');
    assert(desktop.statusPanelExists === false, 'workspace status panel should be removed');
    assert(desktop.chatControlsToggleVisible === false, 'chat controls toggle should stay hidden on wide layout');
    assert(/wiki/i.test(String(desktop.knowledgeSummary || '')), 'workspace should render knowledge/RAG summary content');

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

    console.log(JSON.stringify({ desktop, compact }));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
