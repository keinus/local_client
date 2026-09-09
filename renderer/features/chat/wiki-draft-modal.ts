const { esc, escAttr } = require('../../shared/format');

function createChatWikiDraftModal({ state, buildDraft, createWikiDoc, onWikiDraftSaved, wikiTypeFromPath, showNotice }) {
  let current = null;
  let generation = 0;
  const savingMessages = new Set();

  function close({ restoreFocus = true } = {}) {
    generation += 1;
    const session = current;
    current = null;
    state.chatWikiDraft = null;
    if (!session) return;
    session.navigationObserver?.disconnect();
    const previewHost = session.modal.querySelector('#chatWikiDraftPreview');
    if (previewHost) window.ChatMarkdownViewer?.unmountMarkdown?.(previewHost);
    session.modal.remove();
    for (const [node, wasInert] of session.background) node.inert = wasInert;
    if (restoreFocus && state.view === 'workspace') {
      const origin = session.invoker?.isConnected ? session.invoker
        : Array.from(document.querySelectorAll('[data-chat-save-message-key]')).find((node) => node.dataset.chatSaveMessageKey === session.messageKey)
          || document.getElementById('chatPrompt');
      origin?.focus({ preventScroll: true });
    }
  }

  async function show(message, invoker = document.activeElement) {
    close({ restoreFocus: false });
    const token = generation;
    const messageKey = String(message.message_id || message.id || message.created_at || 'answer');
    const threadId = state.threadId;
    const modal = document.createElement('div');
    modal.id = 'chatWikiDraftModal';
    modal.className = 'knowledge-modal-backdrop chat-wiki-draft-backdrop';
    modal.innerHTML = `<section class="knowledge-modal-card chat-wiki-draft-card" role="dialog" aria-modal="true" aria-labelledby="chatWikiDraftHeading">
      <header class="chat-wiki-draft-head"><div><h2 id="chatWikiDraftHeading" tabindex="-1">Chat 답변을 Wiki에 저장</h2><p class="panel-copy">제목, 본문과 연결할 출처를 검토하세요.</p></div><button type="button" class="secondary" data-chat-wiki-draft-close>닫기</button></header>
      <div class="knowledge-modal-body chat-wiki-draft-body"><p role="status">저장할 답변과 출처를 준비하고 있습니다…</p></div>
      <footer class="chat-wiki-draft-actions"><span id="chatWikiDraftStatus" role="status"></span><button type="button" class="secondary" data-chat-wiki-draft-close>취소</button><button type="button" data-chat-wiki-draft-save disabled>검토한 내용으로 Wiki 저장</button></footer>
    </section>`;
    const background = Array.from(document.body.children).map((node) => [node, node.inert]);
    for (const [node] of background) node.inert = true;
    document.body.appendChild(modal);
    const session: any = { modal, invoker, messageKey, threadId, background, mode: 'preview', draft: null, previewContent: null };
    current = session;
    session.navigationObserver = new MutationObserver(() => {
      if (current === session && state.view !== 'workspace') close({ restoreFocus: false });
    });
    session.navigationObserver.observe(document.body, { attributes: true, attributeFilter: ['data-active-view'] });
    modal.querySelector('#chatWikiDraftHeading').focus({ preventScroll: true });
    const saveButton = modal.querySelector('[data-chat-wiki-draft-save]');
    const isCurrent = () => current === session && token === generation;

    function error(messageText, fieldId = '') {
      const host = modal.querySelector('#chatWikiDraftError');
      if (!host) return;
      host.textContent = messageText;
      host.hidden = !messageText;
      if (messageText) ((fieldId ? modal.querySelector('#' + fieldId) : null) || host).focus({ preventScroll: true });
    }

    function preview() {
      const draft = session.draft;
      if (!draft || session.mode !== 'preview' || session.previewContent === draft.bodyMarkdown) return;
      const host = modal.querySelector('#chatWikiDraftPreview');
      if (window.ChatMarkdownViewer?.renderMarkdown) {
        window.ChatMarkdownViewer.renderMarkdown(host, { content: draft.bodyMarkdown, messageKey: 'wiki-draft-' + messageKey });
      } else host.textContent = draft.bodyMarkdown;
      session.previewContent = draft.bodyMarkdown;
    }

    function setMode(mode) {
      session.mode = mode === 'markdown' ? 'markdown' : 'preview';
      modal.querySelector('#chatWikiDraftEditor').hidden = session.mode !== 'markdown';
      modal.querySelector('#chatWikiDraftPreview').hidden = session.mode !== 'preview';
      modal.querySelectorAll('[data-chat-wiki-mode]').forEach((button) => {
        const selected = button.dataset.chatWikiMode === session.mode;
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
      });
      preview();
    }

    modal.addEventListener('input', (event) => {
      if (!session.draft) return;
      const fields = { chatWikiDraftTitle: 'title', chatWikiDraftPath: 'path', chatWikiDraftSummary: 'summary', chatWikiDraftManagement: 'managementMode', chatWikiDraftBody: 'bodyMarkdown' };
      const field = fields[event.target.id];
      if (field) session.draft[field] = event.target.value;
      if (event.target.matches('[data-chat-wiki-source]')) {
        session.draft.selectedSourceKeys = Array.from(modal.querySelectorAll('[data-chat-wiki-source]:checked')).map((node) => node.dataset.chatWikiSource);
      }
    });

    modal.addEventListener('keydown', (event) => {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'Tab') {
        const controls = Array.from(modal.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')).filter((node) => node.getClientRects().length);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && (document.activeElement === first || !controls.includes(document.activeElement))) {
          event.preventDefault(); last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault(); first?.focus();
        }
      } else if (event.target.matches('[data-chat-wiki-mode]') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        setMode(event.key === 'Home' ? 'preview' : event.key === 'End' ? 'markdown' : session.mode === 'preview' ? 'markdown' : 'preview');
        modal.querySelector('[data-chat-wiki-mode="' + session.mode + '"]').focus();
      }
    });

    modal.addEventListener('click', async (event) => {
      if (event.target.closest('[data-chat-wiki-draft-close]')) { close(); return; }
      const modeButton = event.target.closest('[data-chat-wiki-mode]');
      if (modeButton) { setMode(modeButton.dataset.chatWikiMode); return; }
      if (!event.target.closest('[data-chat-wiki-draft-save]') || !session.draft || savingMessages.has(messageKey)) return;
      const draft = session.draft;
      if (!draft.title.trim()) { error('제목을 입력하세요.', 'chatWikiDraftTitle'); return; }
      if (!draft.path.trim()) { error('Wiki Path를 입력하세요.', 'chatWikiDraftPath'); return; }
      if (!draft.bodyMarkdown.trim()) { setMode('markdown'); error('본문을 입력하세요.', 'chatWikiDraftBody'); return; }
      const selectedSources = draft.sources.filter((source) => draft.selectedSourceKeys.includes(source.key));
      const rawSources = selectedSources.filter((source) => source.kind === 'raw');
      const pathValue = draft.path.trim();
      const payload = {
        layer: 'wiki', path: pathValue, title: draft.title.trim(),
        type: wikiTypeFromPath(pathValue), category: wikiTypeFromPath(pathValue),
        summary: draft.summary, tags: draft.tags, bodyMarkdown: draft.bodyMarkdown, status: 'active',
        managementMode: draft.managementMode, management_mode: draft.managementMode,
        editOrigin: 'chat_filing', changeSummary: 'file reviewed assistant answer',
        sourcePath: rawSources[0]?.path || '', sourceRevision: rawSources[0]?.sourceRevision || 1,
        sourceHash: rawSources[0]?.sourceHash || '', sourcePaths: rawSources.map((source) => source.path),
        sourceLinks: rawSources.map((source) => ({ sourcePath: source.path, sourceRevision: source.sourceRevision || 1, sourceHash: source.sourceHash || '', citationId: source.citationId, wikiPath: source.wikiPath })),
        citationSources: selectedSources
      };
      savingMessages.add(messageKey);
      saveButton.disabled = true;
      modal.querySelector('#chatWikiDraftStatus').textContent = '저장 중…';
      error('');
      try {
        const out = await createWikiDoc(payload);
        if (out?.status === 'split_required') throw new Error('Wiki 본문이 너무 큽니다. 답변을 나누어 저장하세요.');
        if (isCurrent()) {
          close();
          try { await onWikiDraftSaved(out?.path || pathValue); }
          catch (err) { showNotice('저장은 완료했지만 목록 갱신에 실패했습니다: ' + err.message, 'warning', { threadId }); }
        }
      } catch (err) {
        if (isCurrent()) error('Wiki 저장 실패: ' + err.message);
        else showNotice('Wiki 저장 실패: ' + err.message, 'danger', { threadId });
      } finally {
        savingMessages.delete(messageKey);
        if (current?.messageKey === messageKey) {
          current.modal.querySelector('[data-chat-wiki-draft-save]').disabled = false;
          current.modal.querySelector('#chatWikiDraftStatus').textContent = '';
        }
      }
    });

    try {
      const draft = await buildDraft(message);
      if (!isCurrent() || state.view !== 'workspace' || state.threadId !== threadId) {
        if (isCurrent()) close({ restoreFocus: false });
        return;
      }
      session.draft = { ...draft, selectedSourceKeys: draft.sources.map((source) => source.key) };
      state.chatWikiDraft = session.draft;
      modal.querySelector('.chat-wiki-draft-body').innerHTML = `
        <div id="chatWikiDraftError" class="notice danger" role="alert" tabindex="-1" hidden></div>
        <div class="field-grid two">
          <label class="field"><span>제목</span><input id="chatWikiDraftTitle" value="${escAttr(draft.title)}" /></label>
          <label class="field"><span>Wiki Path</span><input id="chatWikiDraftPath" value="${escAttr(draft.path)}" /></label>
          <label class="field"><span>요약</span><input id="chatWikiDraftSummary" value="${escAttr(draft.summary)}" /></label>
          <label class="field"><span>관리 방식</span><select id="chatWikiDraftManagement"><option value="hybrid">혼합 관리</option><option value="human_curated">사람 관리</option><option value="llm_managed">LLM 관리</option></select></label>
        </div>
        <section class="chat-wiki-source-review"><h3>연결 출처</h3><p class="panel-copy">연결 출처 선택은 본문 문구를 바꾸지 않습니다.</p>
        <div class="chat-wiki-source-list">${draft.sources.map((source) => `<label class="chat-wiki-source-row"><input type="checkbox" data-chat-wiki-source="${escAttr(source.key)}" checked /><span><strong>${esc(source.title)}</strong><small>${esc([source.citationId, source.kind, source.path].filter(Boolean).join(' · '))}</small></span></label>`).join('') || '<p>연결 가능한 출처가 없습니다. 독립 Wiki로 저장할 수 있습니다.</p>'}</div></section>
        <div class="chat-wiki-editor-tabs" role="tablist" aria-label="본문 표시 방식"><button id="chatWikiPreviewTab" type="button" role="tab" data-chat-wiki-mode="preview" aria-controls="chatWikiDraftPreview" aria-selected="true">미리보기</button><button id="chatWikiMarkdownTab" type="button" role="tab" data-chat-wiki-mode="markdown" aria-controls="chatWikiDraftEditor" aria-selected="false" tabindex="-1">Markdown</button></div>
        <div id="chatWikiDraftPreview" class="chat-wiki-preview" role="tabpanel" aria-labelledby="chatWikiPreviewTab" tabindex="0"></div>
        <div id="chatWikiDraftEditor" role="tabpanel" aria-labelledby="chatWikiMarkdownTab" hidden><label class="field"><span>본문 Markdown</span><textarea id="chatWikiDraftBody" spellcheck="false">${esc(draft.bodyMarkdown)}</textarea></label></div>`;
      saveButton.disabled = savingMessages.has(messageKey);
      preview();
    } catch (err) {
      if (!isCurrent()) return;
      modal.querySelector('.chat-wiki-draft-body').textContent = '저장 검토를 준비하지 못했습니다: ' + err.message;
    }
  }

  return { show, close };
}

module.exports = { createChatWikiDraftModal };
