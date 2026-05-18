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

      state.messages = Array.from({ length: 28 }, (_, index) => ({
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: '스크롤 보존 검증 메시지 ' + (index + 1) + '\\n\\n' + Array.from({ length: 5 }, () => '긴 본문 줄입니다.').join('\\n'),
        created_at: Date.now() - (28 - index) * 1000
      }));
      state.pendingMessages = [];
      renderWorkspaceConversation({ forceScrollToBottom: true });
      await wait(260);
      const messageBox = document.getElementById('chatMessages');
      if (!messageBox || messageBox.scrollHeight <= messageBox.clientHeight) throw new Error('messages_not_scrollable');
      messageBox.scrollTop = Math.max(40, Math.floor((messageBox.scrollHeight - messageBox.clientHeight) / 3));
      await wait(60);
      const scrollBeforeRerender = Math.round(messageBox.scrollTop || 0);
      state.messages = state.messages.map((msg, index) => (
        index === 3
          ? { ...msg, content: msg.content + '\\n\\n클릭으로 인한 재렌더를 가정한 추가 상태입니다.' }
          : msg
      ));
      renderWorkspaceConversation();
      await wait(260);
      const scrollAfterRerender = Math.round(messageBox.scrollTop || 0);
      messageBox.scrollTop = messageBox.scrollHeight;
      await wait(60);
      state.messages = [
        ...state.messages,
        {
          role: 'assistant',
          content: '최하단 유지 검증 메시지\\n\\n' + Array.from({ length: 5 }, () => '추가 본문 줄입니다.').join('\\n'),
          created_at: Date.now()
        }
      ];
      renderWorkspaceConversation();
      await wait(260);
      const bottomDistanceAfterImplicitRerender = Math.round(
        Math.max(0, messageBox.scrollHeight - messageBox.scrollTop - messageBox.clientHeight)
      );

      state.messages = [{
        role: 'assistant',
        content: '묶음 citation [D1, D2]와 전각 citation 【D3】, 개별 citation [D4], 없는 citation [D99]',
        created_at: Date.now(),
        metadata_json: {
          rag_trace: {
            included_hits: [1, 2, 3, 4].map((value) => ({
              citation_id: 'D' + value,
              source_uri: 'wiki:smoke/citation-' + value + '.md',
              title: 'Citation ' + value
            }))
          }
        }
      }];
      renderWorkspaceConversation({ forceScrollToBottom: true });
      await wait(260);
      const citationButtons = Array.from(document.querySelectorAll('.markdown-citation-btn'));
      const citationIds = citationButtons.map((button) => button.dataset.ragCitationId || '');
      const disabledCitationIds = citationButtons.filter((button) => button.disabled).map((button) => button.dataset.ragCitationId || '');
      state.messages = [
        ...state.messages,
        {
          role: 'assistant',
          content: 'Follow-up answer reuses a prior-turn citation [D1] without a fresh retrieval trace.',
          created_at: Date.now() + 1,
          metadata_json: {
            rag_trace: {
              included_hits: []
            }
          }
        }
      ];
      renderWorkspaceConversation({ forceScrollToBottom: true });
      await wait(260);
      const carriedCitationButtons = Array.from(document.querySelectorAll('.markdown-citation-btn[data-rag-citation-id="D1"]'));
      const carriedCitationLinked = carriedCitationButtons.length >= 2 && carriedCitationButtons.every((button) => !button.disabled);

      const markdownProbe = document.createElement('div');
      markdownProbe.style.cssText = [
        'position:fixed',
        'left:-10000px',
        'top:0',
        'width:520px',
        'height:220px',
        'overflow:auto'
      ].join(';');
      document.body.appendChild(markdownProbe);
      const markdownProbeContent = Array.from({ length: 42 }, (_, index) => (
        '## Probe Section ' + (index + 1) + '\\n\\n' +
        '마크다운 렌더러 스크롤 보존 검증 문단입니다. [D1] ' +
        Array.from({ length: 3 }, () => '긴 본문 줄입니다.').join(' ')
      )).join('\\n\\n');
      window.ChatMarkdownViewer.renderMarkdown(markdownProbe, {
        content: markdownProbeContent,
        citations: {
          D1: {
            citation_id: 'D1',
            wiki_path: 'smoke/markdown-scroll.md',
            title: 'Markdown Scroll'
          }
        },
        messageKey: 'markdown-scroll-probe'
      });
      await wait(260);
      if (markdownProbe.scrollHeight <= markdownProbe.clientHeight) throw new Error('markdown_probe_not_scrollable');
      markdownProbe.scrollTop = Math.max(48, Math.floor((markdownProbe.scrollHeight - markdownProbe.clientHeight) / 2));
      await wait(60);
      const markdownProbeBeforeClick = Math.round(markdownProbe.scrollTop || 0);
      const markdownClickTarget = markdownProbe.querySelector('.markdown-document p');
      if (!markdownClickTarget) throw new Error('markdown_probe_click_target_missing');
      markdownClickTarget.click();
      await wait(180);
      const markdownProbeAfterClick = Math.round(markdownProbe.scrollTop || 0);
      window.ChatMarkdownViewer.renderMarkdown(markdownProbe, {
        content: markdownProbeContent + '\\n\\n마지막에 추가된 재렌더 검증 문단입니다.',
        citations: {},
        messageKey: 'markdown-scroll-probe'
      });
      await wait(180);
      const markdownProbeAfterRender = Math.round(markdownProbe.scrollTop || 0);
      window.ChatMarkdownViewer.unmountMarkdown(markdownProbe);
      markdownProbe.remove();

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
        scrollBeforeRerender,
        scrollAfterRerender,
        bottomDistanceAfterImplicitRerender,
        markdownProbeBeforeClick,
        markdownProbeAfterClick,
        markdownProbeAfterRender,
        citationIds,
        disabledCitationIds,
        carriedCitationLinked,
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
      await waitFor(() => document.getElementById('workspaceConversationTitle')?.textContent?.includes('KB 생성'));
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
        bulkLayerOptions: Array.from(document.querySelectorAll('#bulkQuerySourceLayer option')).map((el) => el.textContent.trim()),
        bulkLayerValue: document.getElementById('bulkQuerySourceLayer')?.value || '',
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
    assert(Math.abs(desktop.scrollAfterRerender - desktop.scrollBeforeRerender) <= 4, `workspace scroll should stay put when not at bottom (${desktop.scrollBeforeRerender} -> ${desktop.scrollAfterRerender})`);
    assert(desktop.bottomDistanceAfterImplicitRerender > 4, `workspace rerender should not force bottom without an explicit stream/send request, distance=${desktop.bottomDistanceAfterImplicitRerender}`);
    assert(Math.abs(desktop.markdownProbeAfterClick - desktop.markdownProbeBeforeClick) <= 4, `markdown click should not force bottom scroll (${desktop.markdownProbeBeforeClick} -> ${desktop.markdownProbeAfterClick})`);
    assert(Math.abs(desktop.markdownProbeAfterRender - desktop.markdownProbeAfterClick) <= 4, `markdown rerender should keep scroll position (${desktop.markdownProbeAfterClick} -> ${desktop.markdownProbeAfterRender})`);
    assert(['D1', 'D2', 'D3', 'D4'].every((id) => desktop.citationIds.includes(id)), `grouped citation ids should render as links, got ${desktop.citationIds.join(',')}`);
    assert(!desktop.citationIds.includes('D99'), 'missing citation id should not render as a link');
    assert(desktop.disabledCitationIds.length === 0, `citation links should be enabled, disabled=${desktop.disabledCitationIds.join(',')}`);
    assert(desktop.carriedCitationLinked === true, 'follow-up citation should link to prior assistant citation metadata when current trace is empty');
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
    assert(compact.bulkLayerValue === 'all', 'bulk source layer should default to all');
    assert(compact.bulkLayerOptions.includes('Raw + Wiki'), 'bulk source layer should expose combined raw/wiki option');
    assert(compact.bulkLayerOptions.includes('Raw'), 'bulk source layer should expose raw option');
    assert(compact.bulkLayerOptions.includes('Wiki'), 'bulk source layer should expose wiki option');
    assert(compact.bulkInitiallyHidden === true, 'bulk controls should start collapsed');
    assert(compact.bulkScopeOptions.includes('선택 문서'), 'bulk scope should use user-facing labels');
    assert(compact.bulkScopeOptions.includes('전체 문서'), 'bulk scope should expose all docs label');
    assert(compact.bulkScanOptions.length === 0, 'bulk scan options should be removed');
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
