/* eslint-disable no-console */

const {
  assert,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

function buildExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 30000, stepMs = 150) {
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

      function setValue(selector, value) {
        const el = document.querySelector(selector);
        if (!el) throw new Error('missing_element:' + selector);
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return el;
      }

      await waitFor(() => window.appApi && typeof window.appApi.getStatus === 'function');
      await waitFor(() => document.getElementById('chatPrompt'));
      click('[data-workspace-mode="chat"]');
      await waitFor(() => document.getElementById('workspaceConversationTitle')?.textContent?.includes('대화'));

      const chatDraft = 'chat-draft-' + Date.now();
      const bulkDraft = 'bulk-draft-' + Date.now();
      setValue('#chatPrompt', chatDraft);

      const initial = {
        sidebarLabel: document.getElementById('workspaceSidebarSectionLabel')?.textContent?.trim() || '',
        searchLabel: document.getElementById('workspaceSidebarSearchLabel')?.textContent?.trim() || '',
        newButton: document.getElementById('newThreadBtn')?.textContent?.trim() || '',
        title: document.getElementById('workspaceConversationTitle')?.textContent?.trim() || '',
        composerLabel: document.getElementById('workspaceComposerLabel')?.textContent?.trim() || '',
        sendLabel: document.getElementById('sendChatBtn')?.textContent?.trim() || '',
        chatControlsHidden: document.getElementById('workspaceChatControls')?.classList?.contains('hidden') || false,
        bulkControlsHidden: document.getElementById('workspaceBulkControls')?.classList?.contains('hidden') || false,
        modeNoticeExists: Boolean(document.getElementById('workspaceModeNotice')),
        statusPanelExists: Boolean(document.getElementById('workspaceStatusPanel'))
      };

      click('[data-workspace-mode="bulk"]');
      await waitFor(() => document.getElementById('workspaceConversationTitle')?.textContent?.includes('대량 조회'));

      const toggle = document.getElementById('toggleWorkspaceBulkControlsBtn');
      if (!toggle) throw new Error('missing_bulk_toggle');
      if (toggle.getAttribute('aria-expanded') !== 'true') {
        toggle.click();
      }
      await waitFor(() => document.getElementById('workspaceBulkControlsPanel') && !document.getElementById('workspaceBulkControlsPanel').hidden);

      setValue('#chatPrompt', bulkDraft);

      const bulk = {
        sidebarLabel: document.getElementById('workspaceSidebarSectionLabel')?.textContent?.trim() || '',
        searchLabel: document.getElementById('workspaceSidebarSearchLabel')?.textContent?.trim() || '',
        newButton: document.getElementById('newThreadBtn')?.textContent?.trim() || '',
        title: document.getElementById('workspaceConversationTitle')?.textContent?.trim() || '',
        composerLabel: document.getElementById('workspaceComposerLabel')?.textContent?.trim() || '',
        sendLabel: document.getElementById('sendChatBtn')?.textContent?.trim() || '',
        prompt: document.getElementById('chatPrompt')?.value || '',
        chatControlsHidden: document.getElementById('workspaceChatControls')?.classList?.contains('hidden') || false,
        bulkControlsHidden: document.getElementById('workspaceBulkControls')?.classList?.contains('hidden') || false,
        bulkControlsExpanded: document.getElementById('workspaceBulkControlsPanel') ? !document.getElementById('workspaceBulkControlsPanel').hidden : false
      };

      click('[data-workspace-mode="chat"]');
      await waitFor(() => document.getElementById('workspaceConversationTitle')?.textContent?.includes('대화'));

      const backToChat = {
        sidebarLabel: document.getElementById('workspaceSidebarSectionLabel')?.textContent?.trim() || '',
        title: document.getElementById('workspaceConversationTitle')?.textContent?.trim() || '',
        composerLabel: document.getElementById('workspaceComposerLabel')?.textContent?.trim() || '',
        sendLabel: document.getElementById('sendChatBtn')?.textContent?.trim() || '',
        prompt: document.getElementById('chatPrompt')?.value || '',
        chatControlsHidden: document.getElementById('workspaceChatControls')?.classList?.contains('hidden') || false,
        bulkControlsHidden: document.getElementById('workspaceBulkControls')?.classList?.contains('hidden') || false
      };

      click('[data-workspace-mode="bulk"]');
      await waitFor(() => document.getElementById('workspaceConversationTitle')?.textContent?.includes('대량 조회'));

      const backToBulk = {
        prompt: document.getElementById('chatPrompt')?.value || '',
        bulkControlsExpanded: document.getElementById('workspaceBulkControlsPanel') ? !document.getElementById('workspaceBulkControlsPanel').hidden : false
      };

      return {
        ok: true,
        initial,
        bulk,
        backToChat,
        backToBulk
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
    const result = await client.evaluate(buildExpression());

    assert(result && result.ok === true, 'expected ok result');
    assert(result.initial.sidebarLabel === 'CONVERSATIONS', 'chat sidebar label mismatch');
    assert(result.initial.sendLabel === '보내기', 'chat send label mismatch');
    assert(result.initial.chatControlsHidden === false, 'chat controls should be visible');
    assert(result.initial.bulkControlsHidden === true, 'bulk controls should be hidden in chat mode');
    assert(result.initial.modeNoticeExists === false, 'workspace mode notice should be removed');
    assert(result.initial.statusPanelExists === false, 'workspace status panel should be removed');

    assert(result.bulk.sidebarLabel === 'BULK RUNS', 'bulk sidebar label mismatch');
    assert(result.bulk.newButton === '+ 새 Bulk Query', 'bulk new button label mismatch');
    assert(result.bulk.title === '대량 조회 작업면', 'bulk title mismatch');
    assert(result.bulk.composerLabel === '질의', 'bulk composer label mismatch');
    assert(result.bulk.sendLabel === '실행', 'bulk send label mismatch');
    assert(result.bulk.prompt.includes('bulk-draft-'), 'bulk draft should be preserved');
    assert(result.bulk.chatControlsHidden === true, 'chat controls should be hidden in bulk mode');
    assert(result.bulk.bulkControlsHidden === false, 'bulk controls should be visible in bulk mode');
    assert(result.bulk.bulkControlsExpanded === true, 'bulk controls should expand after toggle');

    assert(result.backToChat.sidebarLabel === 'CONVERSATIONS', 'chat sidebar should restore');
    assert(result.backToChat.sendLabel === '보내기', 'chat send label should restore');
    assert(result.backToChat.composerLabel === '질문', 'chat composer label should restore');
    assert(result.backToChat.prompt.includes('chat-draft-'), 'chat draft should be restored');
    assert(result.backToChat.chatControlsHidden === false, 'chat controls should restore');
    assert(result.backToChat.bulkControlsHidden === true, 'bulk controls should hide when back in chat');

    assert(result.backToBulk.prompt.includes('bulk-draft-'), 'bulk draft should survive mode switching');
    assert(result.backToBulk.bulkControlsExpanded === false, 'bulk controls should return collapsed after leaving bulk mode');

    console.log(JSON.stringify(result));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
