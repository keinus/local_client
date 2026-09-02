const {
  esc,
  escAttr,
  formatTime,
  formatNumber,
  formatCharsCompact
} = require('../../shared/format');
const {
  normalizeRagCitationId,
  wikiPathFromCitation,
  buildRagCitationMap
} = require('../../shared/citations');
const { shouldKeepScrollAtBottom } = require('../../shared/dom');
const { conversationSourceGroups, createChatSourcesView } = require('./sources-view');

function createChatMessagesView({
  state,
  history,
  rag,
  modelService,
  getSessionPresetLabels,
  view,
  conversationFind,
  knowledgePorts,
  showNotice: showChatNotice
}) {
  const sourcesView = createChatSourcesView();
  const { pendingMessagesForThread } = history;
  const {
    messageRagTrace,
    messageThinkingContent,
    messageAttachments,
    stripDuplicateThinkingContent,
    agenticPrelude,
    ragTracePrelude,
    citationAuditPrelude
  } = rag;
  const {
    chatSuggestionCardHtml,
    workspacePromptElement,
    resizeWorkspacePrompt,
    afterConversationRender,
    workspaceChatScrollElement,
    workspaceChatScrollTopBeforeRender,
    restoreWorkspaceChatScrollAfterRender
  } = view;
  const { conversationFindState, syncConversationFindHighlights } = conversationFind;
  const {
    wikiDocSourceLinks,
    slugifyClient,
    wikiTypeFromPath,
    getWikiDoc,
    createWikiDoc,
    onWikiDraftSaved,
    openKnowledgeDoc
  } = knowledgePorts;

  function emptyConversationHtml() {
    const suggestions = [
      chatSuggestionCardHtml(
        'Wiki 요약',
        '승인된 Wiki 페이지를 기준으로 핵심만 빠르게 정리합니다.',
        '현재 Wiki를 기준으로 핵심 주제, 중요한 근거, 아직 비어 있는 부분을 5줄로 요약해줘.'
      ),
      chatSuggestionCardHtml(
        '근거 찾기',
        '답변에 필요한 Wiki 페이지와 raw source를 먼저 좁힙니다.',
        '이 질문과 관련된 Wiki 페이지와 원본 근거를 찾아서 어떤 근거를 읽어야 하는지 정리해줘.'
      ),
      chatSuggestionCardHtml(
        '수정 후보',
        '답변 후 Wiki에 반영할 만한 빈틈을 찾습니다.',
        '현재 Wiki 기준으로 보강하면 좋을 페이지, 빠진 개념, 추가 원본 후보를 제안해줘.'
      )
    ].join('');

    return `
      <section class="chat-empty-state">
        <div class="chat-empty-copy-block">
          <h3 class="chat-empty-title">무엇을 함께 정리할까요?</h3>
          <p class="chat-empty-copy">Wiki 근거를 찾아 요약하거나, 보강할 내용을 바로 시작할 수 있습니다.</p>
        </div>
        <div class="chat-empty-actions">
          ${suggestions}
        </div>
      </section>
    `;
  }

  function bindEmptyConversationActions(container) {
    container.querySelectorAll('[data-prompt-suggestion]').forEach((button) => {
      button.addEventListener('click', () => {
        const promptEl = workspacePromptElement();
        if (!promptEl || state.sending) return;
        const value = button.dataset.promptSuggestion || '';
        state.chatDraft = value;
        promptEl.value = value;
        resizeWorkspacePrompt();
        promptEl.focus();
        promptEl.setSelectionRange(promptEl.value.length, promptEl.value.length);
      });
    });
  }

  function chatMessageKey(message, index) {
    const role = message?.role === 'user' ? 'user' : 'assistant';
    return String(message?.message_id || message?.id || `${message?.created_at || 'msg'}-${role}-${index}`);
  }

  function mutationAddsChatMessage(records) {
    return Array.from(records || []).some((record) => Array.from(record?.addedNodes || []).some((node) => (
      node?.nodeType === 1 && (
        node.matches?.('article.message') ||
        node.querySelector?.('article.message')
      )
    )));
  }

  function mountChatWikiSaveActions(box, messages) {
    if (!box) return;
    if (!box.__chatWikiActionObserver && typeof MutationObserver === 'function') {
      const observer = new MutationObserver((records) => {
        if (!mutationAddsChatMessage(records)) return;
        scheduleChatWikiSaveActions(box, box.__chatWikiActionMessages || []);
      });
      observer.observe(box, { childList: true, subtree: true });
      box.__chatWikiActionObserver = observer;
    }
    const articles = Array.from(box.querySelectorAll('article.message'));
    (Array.isArray(messages) ? messages : []).forEach((message, index) => {
      if (message?.role !== 'assistant' || message?.streaming || !String(message?.content || '').trim()) return;
      const article = articles[index];
      if (!article) return;
      const messageKey = chatMessageKey(message, index);
      if (
        article.dataset.chatWikiActionsReady === messageKey &&
        article.querySelector('[data-chat-save-wiki]')
      ) return;
      article.dataset.chatMessageKey = messageKey;
      let footer = article.querySelector('.message-footer');
      if (!footer) {
        footer = document.createElement('div');
        footer.className = 'message-footer';
        article.appendChild(footer);
      }
      if (!article.querySelector('[data-chat-save-wiki]')) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'message-action chat-save-wiki-action';
        button.dataset.chatSaveWiki = String(index);
        button.textContent = 'Wiki에 저장';
        footer.prepend(button);
      }
      if (!article.querySelector('[data-chat-source-strip]')) {
        const citations = Object.values(buildRagCitationMap(messageRagTrace(message), message?.content));
        if (citations.length) {
          const strip = document.createElement('section');
          strip.className = 'chat-source-strip';
          strip.dataset.chatSourceStrip = String(index);
          strip.dataset.chatMessageKey = messageKey;
          strip.setAttribute('aria-label', `답변 근거 ${citations.length}개`);
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'chat-source-strip-toggle';
          toggle.dataset.chatSourceToggle = '';
          toggle.textContent = `출처 ${citations.length}개 보기`;
          toggle.setAttribute('aria-expanded', 'false');
          const body = document.createElement('div');
          body.id = `chatSourceStripBody-${index}`;
          body.className = 'chat-source-strip-body';
          body.hidden = true;
          toggle.setAttribute('aria-controls', body.id);
          const list = document.createElement('div');
          list.className = 'chat-source-strip-list';
          citations.forEach((citation) => {
            const citationId = normalizeRagCitationId(citation?.citation_id);
            if (!citationId) return;
            const sourceButton = document.createElement('button');
            sourceButton.type = 'button';
            sourceButton.className = 'message-source-chip';
            sourceButton.dataset.chatCitationId = citationId;
            sourceButton.dataset.chatMessageKey = messageKey;
            sourceButton.setAttribute('aria-pressed', 'false');
            const sourceId = document.createElement('span');
            sourceId.className = 'message-source-id';
            sourceId.textContent = citationId;
            const sourceCopy = document.createElement('span');
            sourceCopy.className = 'message-source-copy';
            const sourceTitle = document.createElement('strong');
            sourceTitle.textContent = citation?.title || citation?.wiki_path || '검색 근거';
            const sourceMeta = document.createElement('small');
            sourceMeta.textContent = citation?.wiki_path || citation?.source_uri || citation?.section_path || '연결된 Wiki 근거';
            sourceCopy.append(sourceTitle, sourceMeta);
            sourceButton.append(sourceId, sourceCopy);
            sourceButton.title = citation?.wiki_path || citation?.source_uri || citation?.section_path || citation?.title || citationId;
            sourceButton.addEventListener('click', () => {
              window.dispatchEvent(new CustomEvent('chat:citation-click', {
                detail: { citationId, citation, messageKey }
              }));
            });
            list.appendChild(sourceButton);
          });
          const feedback = document.createElement('p');
          feedback.className = 'chat-source-feedback neutral';
          feedback.setAttribute('role', 'status');
          feedback.hidden = true;
          body.append(list, feedback);
          toggle.addEventListener('click', () => {
            const expanded = toggle.getAttribute('aria-expanded') === 'true';
            toggle.setAttribute('aria-expanded', String(!expanded));
            body.hidden = expanded;
          });
          strip.append(toggle, body);
          article.insertBefore(strip, footer);
        }
      }
      article.dataset.chatWikiActionsReady = messageKey;
    });
  }

  function scheduleChatWikiSaveActions(box, messages) {
    if (!box) return;
    box.__chatWikiActionMessages = Array.isArray(messages) ? messages : [];
    if (box.__chatWikiActionFrame) return;
    box.__chatWikiActionFrame = window.requestAnimationFrame(() => {
      box.__chatWikiActionFrame = 0;
      mountChatWikiSaveActions(box, box.__chatWikiActionMessages || []);
    });
  }

  function revealChatCitationSource(citationId, messageKey = '') {
    const normalized = normalizeRagCitationId(citationId);
    if (!normalized) return null;
    const normalizedMessageKey = String(messageKey || '').trim();
    const chatMessages = document.getElementById('chatMessages');
    const owner = normalizedMessageKey
      ? Array.from(chatMessages?.querySelectorAll('article.message') || [])
        .find((article) => String(article.dataset.chatMessageKey || '') === normalizedMessageKey)
      : chatMessages;
    if (!owner) return null;
    const sources = Array.from(owner.querySelectorAll('[data-chat-citation-id]'));
    const source = sources.find((node) => normalizeRagCitationId(node.dataset.chatCitationId) === normalized) || null;
    const strip = source?.closest('[data-chat-source-strip]');
    const body = strip?.querySelector('.chat-source-strip-body');
    const toggle = strip?.querySelector('[data-chat-source-toggle]');
    if (body) body.hidden = false;
    toggle?.setAttribute('aria-expanded', 'true');
    strip?.querySelectorAll('[data-chat-citation-id]').forEach((node) => {
      const active = node === source;
      node.classList.toggle('active', active);
      node.setAttribute('aria-pressed', String(active));
    });
    return source;
  }

  function setChatCitationFeedback(citationId, text, tone = 'neutral', messageKey = '') {
    const group = Array.from(document.querySelectorAll('[data-chat-source-message-key]'))
      .find((node) => node.dataset.chatSourceMessageKey === messageKey);
    const panelFeedback = group?.querySelector('.chat-source-feedback');
    if (panelFeedback) {
      panelFeedback.textContent = String(text || '');
      panelFeedback.hidden = !text;
      panelFeedback.className = `chat-source-feedback ${['warning', 'danger'].includes(tone) ? tone : 'neutral'}`;
    }
    const source = revealChatCitationSource(citationId, messageKey);
    const strip = source?.closest('[data-chat-source-strip]')
      || (!String(messageKey || '').trim() ? document.querySelector('#chatMessages [data-chat-source-strip]') : null);
    const feedback = strip?.querySelector('.chat-source-feedback');
    if (!feedback) return null;
    const normalizedTone = ['warning', 'danger'].includes(tone) ? tone : 'neutral';
    const nextText = String(text || '').trim();
    feedback.textContent = nextText;
    feedback.className = `chat-source-feedback ${normalizedTone}`;
    feedback.hidden = !nextText;
    return feedback;
  }

  function chatWikiDraftTitle(message) {
    const content = String(message?.content || '').trim();
    const heading = content.match(/^#{1,3}\s+(.+)$/m)?.[1]?.trim();
    if (heading) return heading.slice(0, 100);
    const firstLine = content.split(/\r?\n/).map((line) => line.replace(/^[-*>#\s]+/, '').trim()).find(Boolean) || 'Chat Wiki';
    return firstLine.slice(0, 100);
  }

  function closeChatWikiDraftModal() {
    document.getElementById('chatWikiDraftModal')?.remove();
    state.chatWikiDraft = null;
  }

  async function buildChatWikiDraft(message) {
    const citationMap = buildRagCitationMap(messageRagTrace(message), message?.content);
    const citations = Object.values(citationMap);
    const citationDocs = await Promise.all(citations.map(async (citation) => {
      const pathValue = String(citation?.wiki_path || wikiPathFromCitation(citation)).trim();
      if (!pathValue || typeof getWikiDoc !== 'function') return { citation, doc: null };
      try {
        return { citation, doc: await getWikiDoc(pathValue) };
      } catch {
        return { citation, doc: null };
      }
    }));
    const sources = [];
    citationDocs.forEach(({ citation, doc }) => {
      const wikiPath = String(doc?.path || citation?.wiki_path || '').trim();
      const rawLinks = wikiDocSourceLinks(doc);
      if (rawLinks.length) {
        rawLinks.forEach((link) => sources.push({
          key: `raw:${link.raw_path}`,
          path: link.raw_path,
          title: link.title || link.raw_path,
          kind: 'raw',
          sourceRevision: Number(link.raw_revision || link.source_revision || link.raw?.source_revision || 1),
          sourceHash: String(link.raw_hash || link.source_hash || link.raw?.content_hash || ''),
          citationId: citation?.citation_id || '',
          wikiPath
        }));
      } else if (wikiPath) {
        sources.push({
          key: `wiki:${wikiPath}`,
          path: wikiPath,
          title: doc?.title || citation?.title || wikiPath,
          kind: 'wiki',
          citationId: citation?.citation_id || '',
          wikiPath
        });
      }
    });
    const uniqueSources = [...new Map(sources.map((source) => [source.key, source])).values()];
    const title = chatWikiDraftTitle(message);
    const citationRefs = [...new Map(uniqueSources
      .filter((source) => source.wikiPath)
      .map((source) => [source.wikiPath, source])).values()]
      .map((source) => `- [[${source.wikiPath}|${source.title || source.wikiPath}]]${source.citationId ? ` (${source.citationId})` : ''}`);
    const answerBody = String(message?.content || '').trim();
    return {
      title,
      path: `wiki/chat/${slugifyClient(title, `chat-${Date.now()}`)}.md`,
      bodyMarkdown: citationRefs.length ? `${answerBody}\n\n## 근거 Wiki\n\n${citationRefs.join('\n')}` : answerBody,
      summary: title,
      tags: ['chat-filing'],
      managementMode: 'hybrid',
      sources: uniqueSources
    };
  }

  async function showChatWikiDraftModal(message) {
    closeChatWikiDraftModal();
    try {
      const draft = await buildChatWikiDraft(message);
      state.chatWikiDraft = draft;
      const modal = document.createElement('div');
      modal.id = 'chatWikiDraftModal';
      modal.className = 'knowledge-modal-backdrop chat-wiki-draft-backdrop';
      modal.innerHTML = `
        <section class="knowledge-modal-card chat-wiki-draft-card" role="dialog" aria-modal="true" aria-label="Chat 답변을 Wiki에 저장" tabindex="-1">
          <header class="chat-wiki-draft-head">
            <div><p class="eyebrow">선택적 Wiki filing</p><h2>Chat 답변을 Wiki에 저장</h2><p class="panel-copy">자동 저장하지 않습니다. 제목, 경로, 본문과 연결할 citation Source를 검토하세요.</p></div>
            <button type="button" class="secondary" data-chat-wiki-draft-close>닫기</button>
          </header>
          <div class="knowledge-modal-body chat-wiki-draft-body">
            <div class="field-grid two">
              <label class="field"><span>제목</span><input id="chatWikiDraftTitle" value="${escAttr(draft.title)}" /></label>
              <label class="field"><span>Wiki Path</span><input id="chatWikiDraftPath" value="${escAttr(draft.path)}" /></label>
              <label class="field"><span>요약</span><input id="chatWikiDraftSummary" value="${escAttr(draft.summary)}" /></label>
              <label class="field"><span>관리 방식</span><select id="chatWikiDraftManagement"><option value="hybrid" selected>혼합 관리</option><option value="human_curated">사람 관리</option><option value="llm_managed">LLM 관리</option></select></label>
            </div>
            <section class="chat-wiki-source-review">
              <div class="knowledge-markdown-head"><span>연결 citation Source</span><span class="pill subtle">${esc(formatNumber(draft.sources.length))}</span></div>
              ${draft.sources.length ? `<div class="chat-wiki-source-list">${draft.sources.map((source, index) => `
                <label class="chat-wiki-source-row">
                  <input type="checkbox" data-chat-wiki-source="${escAttr(String(index))}" checked />
                  <span><strong>${esc(source.title)}</strong><small>${esc([source.citationId, source.kind, source.path].filter(Boolean).join(' · '))}</small></span>
                </label>
              `).join('')}</div>` : '<p class="empty-note compact">이 답변에는 연결 가능한 citation Source가 없습니다. 독립 Wiki로 저장할 수 있습니다.</p>'}
            </section>
            <label class="field knowledge-modal-editor-field"><span>본문 Markdown</span><textarea id="chatWikiDraftBody" spellcheck="false">${esc(draft.bodyMarkdown)}</textarea></label>
          </div>
          <footer class="toolbar wrap chat-wiki-draft-actions">
            <button type="button" class="secondary" data-chat-wiki-draft-close>취소</button>
            <button type="button" data-chat-wiki-draft-save>검토한 내용으로 Wiki 저장</button>
          </footer>
        </section>
      `;
      document.body.appendChild(modal);
      modal.querySelector('.chat-wiki-draft-card')?.focus();
      modal.addEventListener('click', (event) => {
        if (event.target.closest('[data-chat-wiki-draft-close]')) {
          closeChatWikiDraftModal();
          return;
        }
        if (event.target.closest('[data-chat-wiki-draft-save]')) {
          const title = document.getElementById('chatWikiDraftTitle')?.value?.trim() || '';
          const pathValue = document.getElementById('chatWikiDraftPath')?.value?.trim() || '';
          const summary = document.getElementById('chatWikiDraftSummary')?.value || '';
          const bodyMarkdown = document.getElementById('chatWikiDraftBody')?.value || '';
          const managementMode = document.getElementById('chatWikiDraftManagement')?.value || 'hybrid';
          const selectedSources = Array.from(modal.querySelectorAll('[data-chat-wiki-source]:checked'))
            .map((checkbox) => draft.sources[Number(checkbox.dataset.chatWikiSource || -1)])
            .filter(Boolean);
          if (!title || !pathValue || !bodyMarkdown.trim()) {
            showChatNotice('제목, Wiki Path, 본문을 확인하세요.', 'warning');
            return;
          }
          const saveButton = modal.querySelector('[data-chat-wiki-draft-save]');
          if (saveButton) saveButton.disabled = true;
          void (async () => {
            try {
              const rawSources = selectedSources.filter((source) => source.kind === 'raw');
              const out = await createWikiDoc({
                layer: 'wiki',
                path: pathValue,
                title,
                type: wikiTypeFromPath(pathValue),
                category: wikiTypeFromPath(pathValue),
                summary,
                tags: draft.tags,
                bodyMarkdown,
                status: 'active',
                managementMode,
                management_mode: managementMode,
                editOrigin: 'chat_filing',
                changeSummary: 'file reviewed assistant answer',
                sourcePath: rawSources[0]?.path || '',
                sourceRevision: rawSources[0]?.sourceRevision || 1,
                sourceHash: rawSources[0]?.sourceHash || '',
                sourcePaths: rawSources.map((source) => source.path),
                sourceLinks: rawSources.map((source) => ({
                  sourcePath: source.path,
                  sourceRevision: source.sourceRevision || 1,
                  sourceHash: source.sourceHash || '',
                  citationId: source.citationId,
                  wikiPath: source.wikiPath
                })),
                citationSources: selectedSources
              });
              if (out?.status === 'split_required') {
                throw new Error('Wiki 본문이 너무 큽니다. 답변을 나누어 저장하세요.');
              }
              closeChatWikiDraftModal();
              await onWikiDraftSaved(out?.path || pathValue);
            } catch (err) {
              showChatNotice(`Wiki 저장 실패: ${err.message}`, 'danger');
              if (saveButton) saveButton.disabled = false;
            }
          })();
        }
      });
      modal.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeChatWikiDraftModal();
      });
    } catch (err) {
      showChatNotice(`Wiki draft 생성 실패: ${err.message}`, 'danger');
    }
  }

  function renderMessages(options = {}) {
    const box = document.getElementById('chatMessages');
    if (!box) return;

    const scrollEl = workspaceChatScrollElement(box);
    const forceScrollToBottom = Boolean(options.forceScrollToBottom) &&
      (Boolean(options.forceScrollFromAnyPosition) || shouldKeepScrollAtBottom(scrollEl, 24));
    const combined = [...state.messages, ...pendingMessagesForThread(state.threadId)];
    sourcesView.render(conversationSourceGroups(combined, messageRagTrace, chatMessageKey));
    const hasStreamingMessage = combined.some((msg) => Boolean(msg?.streaming));
    const shouldStickToBottom = hasStreamingMessage &&
      (state.workspaceChatPinnedToBottom || shouldKeepScrollAtBottom(scrollEl, 24));
    const previousScrollTop = workspaceChatScrollTopBeforeRender(scrollEl);

    if (!combined.length) {
      window.ChatMarkdownViewer?.unmountConversation?.(box);
      box.innerHTML = emptyConversationHtml();
      bindEmptyConversationActions(box);
    } else if (window.ChatMarkdownViewer?.renderConversation) {
      window.ChatMarkdownViewer.renderConversation(box, {
        messages: combined.map((msg, index) => {
          const role = msg.role === 'user' ? 'user' : 'assistant';
          const ragTrace = messageRagTrace(msg);
          const thinking = role === 'assistant' ? messageThinkingContent(msg) : '';
          const content = role === 'assistant'
            ? stripDuplicateThinkingContent(`${agenticPrelude(msg)}${ragTracePrelude(msg)}${citationAuditPrelude(msg)}${String(msg.content || '')}`, thinking)
            : String(msg.content || '');
          return {
            id: chatMessageKey(msg, index),
            role,
            content,
            thinking,
            created_at: msg.created_at,
            streaming: Boolean(msg.streaming),
            attachments: role === 'user' ? messageAttachments(msg) : [],
            citations: role === 'assistant' ? buildRagCitationMap(ragTrace, msg.content) : {}
          };
        }),
        emptyText: '첫 질문을 보내면 이곳에 대화가 쌓입니다.'
      });
    } else {
      box.innerHTML = combined
        .map((msg) => {
          const role = msg.role === 'user' ? 'user' : 'assistant';
          const roleName = role === 'user' ? '나' : 'Assistant';
          const streaming = msg.streaming ? '<span class="message-streaming">streaming</span>' : '';
          const thinking = role === 'assistant' ? messageThinkingContent(msg) : '';
          const content = role === 'assistant'
            ? stripDuplicateThinkingContent(`${agenticPrelude(msg)}${ragTracePrelude(msg)}${citationAuditPrelude(msg)}${String(msg.content || '')}`, thinking)
            : String(msg.content || '');
          const attachments = role === 'user' ? messageAttachments(msg) : [];
          const attachmentHtml = attachments.length
            ? `<div class="message-attachments">${attachments.map((attachment) => {
                if (String(attachment?.kind || '') === 'text') {
                  const label = attachment.name || 'attached text';
                  const detail = `${attachment.mime || 'text'}${attachment.textLength ? ` · ${formatCharsCompact(attachment.textLength)}` : ''}`;
                  return `
                    <figure class="message-attachment text-attachment">
                      <span class="message-attachment-icon" aria-hidden="true">TXT</span>
                      <figcaption><span title="${escAttr(label)}">${esc(label)}</span><small>${esc(detail)}</small></figcaption>
                    </figure>
                  `;
                }
                const src = attachment.thumbnailDataUrl || '';
                if (!src) return '';
                return `<figure class="message-attachment"><img src="${escAttr(src)}" alt="${escAttr(attachment.name || 'attached image')}" /></figure>`;
              }).join('')}</div>`
            : '';
          const thinkingHtml = thinking
            ? `<details class="message-think-details"><summary class="message-think-summary"><span class="message-think-title">Thinking</span></summary><div class="message-think-body"><pre>${esc(thinking)}</pre></div></details>`
            : '';
          return `
            <article class="message ${role}">
              <span class="message-meta"><span class="message-role">${roleName}</span><span>${esc(formatTime(msg.created_at))}</span>${streaming}</span>
              <div class="message-body">${attachmentHtml}${thinkingHtml}${esc(content)}</div>
            </article>
          `;
        })
        .join('');
    }

    scheduleChatWikiSaveActions(box, combined);

    restoreWorkspaceChatScrollAfterRender(workspaceChatScrollElement(box), {
      forceScrollToBottom,
      shouldStickToBottom,
      previousScrollTop,
      scrollFrameCount: 2
    });
    const find = conversationFindState('workspace');
    if (find.open && String(find.query || '').trim()) {
      afterConversationRender(() => syncConversationFindHighlights('workspace', { scroll: false }), 2);
    }
  }

  function closeChatCitationModal() {
    const modal = document.getElementById('chatCitationModal');
    if (!modal) return;
    modal.querySelectorAll('[data-chat-citation-markdown]').forEach((host) => {
      if (window.ChatMarkdownViewer?.unmountMarkdown) {
        window.ChatMarkdownViewer.unmountMarkdown(host);
      }
    });
    modal.remove();
  }

  function citationMetaHtml(citation, doc) {
    const rows = [
      ['Citation', citation?.citation_id || ''],
      ['Path', doc?.path || citation?.wiki_path || ''],
      ['Source', citation?.source_uri || ''],
      ['MCP server', citation?.mcp_server_title || citation?.mcp_server_id || ''],
      ['MCP tool', citation?.mcp_tool_name || ''],
      ['Result', citation?.matched_child_id || ''],
      ['Lines', citation?.start_line && citation?.end_line ? `${citation.start_line}-${citation.end_line}` : ''],
      ['Pack', citation?.pack || '']
    ].filter((row) => String(row[1] || '').trim());
    return rows.length
      ? `<dl class="chat-citation-meta">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`
      : '';
  }

  function showChatCitationModal({ citationId, citation, doc }) {
    closeChatCitationModal();
    const pathValue = String(doc?.path || citation?.wiki_path || '').trim();
    const title = String(doc?.title || citation?.title || citationId || '근거 문서').trim();
    const markdown = String(doc?.body_markdown || doc?.bodyMarkdown || doc?.body_text || '').trim();
    const modal = document.createElement('div');
    modal.id = 'chatCitationModal';
    modal.className = 'knowledge-modal-backdrop chat-citation-backdrop';
    modal.innerHTML = `
      <section class="knowledge-modal-card chat-citation-modal-card" role="dialog" aria-modal="true" aria-label="${escAttr(`${citationId} 근거 문서`)}" tabindex="-1">
        <div class="chat-citation-modal-head">
          <div>
            <p class="eyebrow">${esc(citationId)}</p>
            <h2>${esc(title)}</h2>
          </div>
          <div class="toolbar wrap">
            ${pathValue ? `<button type="button" class="secondary" data-chat-citation-open-doc="${escAttr(pathValue)}">Knowledge에서 열기</button>` : ''}
            <button type="button" class="secondary" data-chat-citation-close>닫기</button>
          </div>
        </div>
        ${citationMetaHtml(citation, doc)}
        <div class="knowledge-modal-body chat-citation-modal-body">
          <div class="wiki-markdown-render-host chat-citation-markdown" data-chat-citation-markdown></div>
        </div>
      </section>
    `;
    document.body.appendChild(modal);

    const markdownHost = modal.querySelector('[data-chat-citation-markdown]');
    if (window.ChatMarkdownViewer?.renderMarkdown && markdownHost) {
      window.ChatMarkdownViewer.renderMarkdown(markdownHost, {
        content: markdown,
        emptyText: '본문이 없습니다.'
      });
    } else if (markdownHost) {
      markdownHost.innerHTML = markdown
        ? `<pre class="knowledge-code-block wiki-markdown-fallback">${esc(markdown)}</pre>`
        : '<p class="empty-note">본문이 없습니다.</p>';
    }

    modal.addEventListener('click', (event) => {
      const closeTarget = event.target.closest('[data-chat-citation-close]');
      if (closeTarget) {
        closeChatCitationModal();
        return;
      }

      const openDocButton = event.target.closest('[data-chat-citation-open-doc]');
      if (openDocButton) {
        const nextPath = String(openDocButton.dataset.chatCitationOpenDoc || '').trim();
        closeChatCitationModal();
        if (!nextPath) return;
        void openKnowledgeDoc(nextPath);
      }
    });
    const modalCard = modal.querySelector('.chat-citation-modal-card');
    if (modalCard && typeof modalCard.focus === 'function') {
      try {
        modalCard.focus({ preventScroll: true });
      } catch {
        modalCard.focus();
      }
    }
  }

  async function handleChatCitationClick(event) {
    const detail = event?.detail && typeof event.detail === 'object' ? event.detail : {};
    const citationId = normalizeRagCitationId(detail.citationId || detail.citation?.citation_id);
    const citation = detail.citation && typeof detail.citation === 'object' ? detail.citation : null;
    const messageKey = String(detail.messageKey || '').trim();
    revealChatCitationSource(citationId, messageKey);
    if (!citationId || !citation) {
      setChatCitationFeedback(citationId, '근거 정보를 찾을 수 없습니다.', 'warning', messageKey);
      return;
    }
    const wikiPath = String(citation.wiki_path || wikiPathFromCitation(citation)).trim();
    if (!wikiPath) {
      if (String(citation.source_uri || '').startsWith('mcp://')) {
        const mcpSummary = [
          `# ${citation.title || `${citationId} MCP 근거`}`,
          '',
          '> 이 근거는 Chat 요청 시 읽기 전용 MCP 검색에서 가져왔으며 Wiki에 영구 복사하지 않았습니다.',
          '',
          `- Source: ${citation.source_uri}`,
          citation.mcp_server_title || citation.mcp_server_id ? `- Server: ${citation.mcp_server_title || citation.mcp_server_id}` : '',
          citation.mcp_tool_name ? `- Tool: ${citation.mcp_tool_name}` : '',
          citation.section_path ? `- Section: ${citation.section_path}` : ''
        ].filter(Boolean).join('\n');
        setChatCitationFeedback(citationId, '', 'neutral', messageKey);
        showChatCitationModal({
          citationId,
          citation,
          doc: { title: citation.title || `${citationId} MCP 근거`, body_markdown: mcpSummary }
        });
        return;
      }
      setChatCitationFeedback(citationId, `${citationId}는 열 수 있는 Wiki 문서가 아닙니다.`, 'warning', messageKey);
      return;
    }

    try {
      const doc = await getWikiDoc(wikiPath);
      if (!doc) {
        setChatCitationFeedback(citationId, `${citationId} 문서를 찾을 수 없습니다: ${wikiPath}`, 'warning', messageKey);
        return;
      }
      setChatCitationFeedback(citationId, '', 'neutral', messageKey);
      showChatCitationModal({ citationId, citation: { ...citation, wiki_path: wikiPath }, doc });
    } catch (err) {
      setChatCitationFeedback(citationId, `근거 문서 열기 실패: ${err.message}`, 'danger', messageKey);
    }
  }

  return {
    emptyConversationHtml,
    bindEmptyConversationActions,
    mountChatWikiSaveActions,
    chatWikiDraftTitle,
    closeChatWikiDraftModal,
    buildChatWikiDraft,
    showChatWikiDraftModal,
    renderMessages,
    closeChatCitationModal,
    citationMetaHtml,
    showChatCitationModal,
    revealChatCitationSource,
    setChatCitationFeedback,
    handleChatCitationClick
  };
}

module.exports = { createChatMessagesView };
