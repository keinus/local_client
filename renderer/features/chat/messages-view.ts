const { createChatComposerState } = require('./composer-state');
const { createChatWikiDraftModal } = require('./wiki-draft-modal');
const { attachmentPromptAttr, safeAttachedFileContent } = require('../../shared/attachments');
const {
  esc,
  escAttr,
  formatTime,
  formatNumber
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
  composerState = createChatComposerState({ state }),
  history,
  rag,
  modelService,
  getSessionPresetLabels,
  view,
  conversationFind,
  knowledgePorts,
  showNotice: showChatNotice
}) {
  const sourcesView = createChatSourcesView(knowledgePorts.openKnowledgeDoc);
  const messageModels = new WeakMap();
  let latestCitationRequest = 0;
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
      chatSuggestionCardHtml('자료 요약하기', '중요한 내용을 간결하게', '다음 자료의 핵심을 요약하고 중요한 내용을 정리해줘.\n\n'),
      chatSuggestionCardHtml('근거 찾아보기', '질문에 맞는 출처 확인', '다음 질문에 답할 수 있는 근거를 찾아 출처와 함께 설명해줘.\n\n'),
      chatSuggestionCardHtml('내용 비교하기', '공통점과 차이점 정리', '다음 두 내용을 비교하고 공통점과 차이점을 정리해줘.\n\n')
    ].join('');

    return `
      <section class="chat-empty-state">
        <div class="chat-empty-copy-block">
          <h3 class="chat-empty-title">무엇을 도와드릴까요?</h3>
        </div>
        <details class="chat-empty-suggestions">
          <summary>질문 예시</summary>
          <div class="chat-empty-actions">${suggestions}</div>
        </details>
      </section>
    `;
  }

  function bindEmptyConversationActions(container) {
    container.querySelectorAll('[data-prompt-suggestion]').forEach((button) => {
      button.addEventListener('click', () => {
        const promptEl = workspacePromptElement();
        if (!promptEl || state.sending) return;
        const value = button.dataset.promptSuggestion || '';
        const draft = composerState.getDraft();
        promptEl.setRangeText(value, draft.selectionStart, draft.selectionEnd, 'end');
        composerState.updateText(state.threadId, promptEl.value, promptEl);
        resizeWorkspacePrompt();
        promptEl.focus();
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
        button.dataset.chatSaveMessageKey = messageKey;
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
    if (box.__chatWikiActionScheduled) return;
    box.__chatWikiActionScheduled = true;
    let frame = 0;
    const mount = () => {
      window.clearTimeout?.(timeout);
      window.cancelAnimationFrame?.(frame);
      box.__chatWikiActionScheduled = false;
      mountChatWikiSaveActions(box, box.__chatWikiActionMessages || []);
    };
    const timeout = window.setTimeout?.(mount, 100);
    frame = window.requestAnimationFrame(mount);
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

  const wikiDraftModal = createChatWikiDraftModal({ state, buildDraft: buildChatWikiDraft, createWikiDoc, onWikiDraftSaved, wikiTypeFromPath, showNotice: showChatNotice });

  function closeChatWikiDraftModal() {
    wikiDraftModal.close();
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

  function showChatWikiDraftModal(message, invoker) {
    return wikiDraftModal.show(message, invoker);
  }

  function userAttachmentPresentation(content, attachments, pendingTexts) {
    const textFiles = attachments.filter(file => file.kind === 'text');
    if (!textFiles.length) return { content, attachments };
    const texts = new Map();
    let body = content;
    if (Array.isArray(pendingTexts)) {
      textFiles.forEach((file, index) => texts.set(file, pendingTexts[index]));
    } else {
      // Match only the trailing file blocks in metadata order. Literal markup
      // in the user's question must stay in the message.
      const close = '\n</attached_file>';
      const headers = [...body.matchAll(/(?:^|\n\n)<attached_file name="([^"\n]*)" mime="[^"\n]*"(?: size="(\d+)" chars="(\d+)")?>\n/g)];
      for (const file of [...textFiles].reverse()) {
        if (!body.endsWith(close)) break;
        const end = body.length - close.length;
        const previousClose = body.lastIndexOf(close, end - 1);
        const preview = safeAttachedFileContent(file.preview);
        while (headers.length && headers.at(-1).index > previousClose) {
          const header = headers.pop();
          const start = header.index + header[0].length;
          const matchesName = header[1] === attachmentPromptAttr(file.name);
          // Saved metadata can contain a sanitized or truncated filename.
          const matchesSize = preview && Number(header[2]) === file.size && Number(header[3]) === file.textLength;
          if (!matchesName && !matchesSize) continue;
          const storedText = body.slice(start, end);
          if (file.preview && !storedText.startsWith(preview)
            && !storedText.replaceAll('<\\/attached_file>', '</attached_file>').startsWith(file.preview)) continue;
          // A stored escape can be a literal backslash. The full preview is the
          // only case where the original characters can be recovered exactly.
          texts.set(file, storedText === preview ? file.preview : storedText);
          body = body.slice(0, header.index);
          break;
        }
        if (!texts.has(file)) break;
      }
    }
    return {
      content: body,
      attachments: attachments.map(file => texts.has(file) ? { ...file, text: texts.get(file) } : file)
    };
  }

  function chatMessagePresentation(msg) {
    const role = msg.role === 'user' ? 'user' : 'assistant';
    if (role === 'user') {
      const stored = String(msg.content || '');
      const presentation = userAttachmentPresentation(stored, messageAttachments(msg), msg.pendingAttachmentTexts);
      return { role, thinking: '', ...presentation, ...(presentation.content === stored ? {} : { copyContent: stored }) };
    }
    const thinking = messageThinkingContent(msg);
    const content = stripDuplicateThinkingContent(`${agenticPrelude(msg)}${citationAuditPrelude(msg)}${String(msg.content || '')}`, thinking);
    return { role, thinking, content, attachments: [] };
  }

  function chatMessageModel(msg, index) {
    const id = chatMessageKey(msg, index);
    // History rows are reused during streaming. Do not repeatedly scan their
    // markdown, thinking and RAG traces for each token of the current answer.
    const inputs = [id, msg.role, msg.content, msg.model, msg.created_at, msg.streaming,
      msg.metadata_json, msg.metadata, msg.rag_trace, msg.attachments, msg.pendingAttachmentTexts,
      msg.thinking, msg.reasoning, msg.reasoning_content, msg.thinking_content,
      msg.agentic_events, msg.agentic_trace, msg.citation_audit];
    const cached = messageModels.get(msg);
    if (!msg.streaming && cached && inputs.every((value, i) => value === cached.inputs[i])) return cached.model;
    const ragTrace = messageRagTrace(msg);
    const presentation = chatMessagePresentation(msg);
    const model = {
      id,
      ...presentation,
      model: String(msg.model || msg.metadata_json?.model || msg.metadata?.model || ''),
      created_at: msg.created_at,
      streaming: Boolean(msg.streaming),
      citations: presentation.role === 'assistant' ? buildRagCitationMap(ragTrace, msg.content) : {}
    };
    messageModels.set(msg, { inputs, model });
    return model;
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
        displayContext: 'chat',
        messages: combined.map(chatMessageModel),
        emptyText: '첫 질문을 보내면 이곳에 대화가 쌓입니다.'
      });
    } else {
      box.innerHTML = combined
        .map((msg) => {
          const { role, content, thinking, attachments } = chatMessagePresentation(msg);
          const roleName = role === 'user' ? '나' : 'Assistant';
          const streaming = msg.streaming ? '<span class="message-streaming">streaming</span>' : '';
          const attachmentHtml = attachments.length
            ? `<div class="message-attachments">${attachments.map((attachment) => {
                if (String(attachment?.kind || '') === 'text') {
                  const label = attachment.name || 'attached text';
                  return `<details class="message-attachment message-text-file"><summary>${esc(label)}</summary><pre>${esc(attachment.text ?? attachment.preview ?? '')}</pre></details>`;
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
    modal.close();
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
      ['일치 구절의 줄 번호', citation?.start_line && citation?.end_line ? `${citation.start_line}-${citation.end_line}` : ''],
      ['Pack', citation?.pack || '']
    ].filter((row) => String(row[1] || '').trim());
    return rows.length
      ? `<dl class="chat-citation-meta">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`
      : '';
  }

  function showChatCitationModal({ citationId, citation, doc = null }) {
    closeChatCitationModal();
    const pathValue = String(doc?.path || citation?.wiki_path || '').trim();
    const title = String(doc?.title || citation?.title || citationId || '근거 문서').trim();
    const excerpt = typeof citation?.packed_excerpt === 'string' ? citation.packed_excerpt : '';
    const hasExcerpt = Boolean(excerpt.trim());
    let markdown = hasExcerpt ? excerpt : String(doc?.body_markdown || doc?.bodyMarkdown || doc?.body_text || '');
    if (hasExcerpt && ['full', 'clipped', 'compacted'].includes(citation.pack)) {
      // The packer prefixes the first passage with its section label.
      markdown = excerpt.replace(/^(?:Matched chunk|Document body):\n/, '');
    }
    const sourceLabel = hasExcerpt ? '답변 당시 근거' : pathValue ? '현재 Wiki 본문' : 'MCP 출처 정보';
    const revision = hasExcerpt && pathValue && citation.wiki_revision > 0 ? ` · Wiki v${citation.wiki_revision}` : '';
    const modal = document.createElement('dialog');
    modal.id = 'chatCitationModal';
    modal.className = 'knowledge-modal-backdrop chat-citation-backdrop';
    modal.setAttribute('aria-labelledby', 'chatCitationTitle');
    modal.innerHTML = `
      <section class="knowledge-modal-card chat-citation-modal-card">
        <div class="chat-citation-modal-head">
          <div>
            <p class="eyebrow">${esc(citationId)} · ${esc(sourceLabel)}${esc(revision)}</p>
            <h2 id="chatCitationTitle">${esc(title)}</h2>
            <p class="chat-source-feedback warning" data-chat-citation-notice role="status" hidden></p>
          </div>
          <div class="toolbar wrap">
            ${pathValue ? `<button type="button" class="secondary" data-chat-citation-open-doc="${escAttr(pathValue)}">현재 Wiki 열기</button>` : ''}
            <button type="button" class="secondary" data-chat-citation-close autofocus>닫기</button>
          </div>
        </div>
        <div class="knowledge-modal-body chat-citation-modal-body">
          ${!hasExcerpt && citation?.pack !== 'kb-generation' ? '<p class="empty-note">이 답변에는 당시 구절이 저장되어 있지 않습니다.</p>' : ''}
          <div class="wiki-markdown-render-host chat-citation-markdown" data-chat-citation-markdown></div>
          <details class="chat-citation-details"><summary>출처 정보</summary>${citationMetaHtml(citation, doc)}</details>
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

    modal.addEventListener('click', async (event) => {
      const closeTarget = event.target.closest('[data-chat-citation-close]');
      if (closeTarget) {
        closeChatCitationModal();
        return;
      }

      const openDocButton = event.target.closest('[data-chat-citation-open-doc]');
      if (!openDocButton || openDocButton.disabled) return;
      openDocButton.disabled = true;
      const notice = modal.querySelector('[data-chat-citation-notice]');
      try {
        const current = hasExcerpt ? await getWikiDoc(citation.wiki_doc_id || pathValue) : doc;
        if (document.getElementById('chatCitationModal') !== modal) return;
        if (!current?.path) {
          notice.textContent = '현재 Wiki 문서를 찾을 수 없습니다.';
          notice.hidden = false;
          return;
        }
        openKnowledgeDoc(current.path);
        closeChatCitationModal();
      } catch {
        notice.textContent = '현재 Wiki 문서를 열 수 없습니다. 다시 시도해 주세요.';
        notice.hidden = false;
      } finally {
        openDocButton.disabled = false;
      }
    });
    modal.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeChatCitationModal();
    });
    modal.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return;
      const first = modal.querySelector('.chat-citation-modal-head button:enabled');
      const last = modal.querySelector('.chat-citation-details summary');
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    });
    modal.showModal();
  }

  async function handleChatCitationClick(event) {
    const request = ++latestCitationRequest;
    const detail = event?.detail && typeof event.detail === 'object' ? event.detail : {};
    const citationId = normalizeRagCitationId(detail.citationId || detail.citation?.citation_id);
    const citation = detail.citation && typeof detail.citation === 'object' ? detail.citation : null;
    const messageKey = String(detail.messageKey || '').trim();
    if (citation?.packed_excerpt && !detail.showDetail && window.innerWidth >= 1300 &&
      !document.getElementById('workspaceSourcesPanel')?.hidden && sourcesView.reveal(messageKey, citationId)) return;
    revealChatCitationSource(citationId, messageKey);
    if (!citationId || !citation) {
      setChatCitationFeedback(citationId, '근거 정보를 찾을 수 없습니다.', 'warning', messageKey);
      return;
    }
    const wikiPath = String(citation.wiki_path || wikiPathFromCitation(citation)).trim();
    if (typeof citation.packed_excerpt === 'string' && citation.packed_excerpt.trim()) {
      setChatCitationFeedback(citationId, '', 'neutral', messageKey);
      showChatCitationModal({ citationId, citation: { ...citation, wiki_path: wikiPath } });
      return;
    }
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
      if (request !== latestCitationRequest) return;
      if (!doc) {
        setChatCitationFeedback(citationId, `${citationId} 문서를 찾을 수 없습니다: ${wikiPath}`, 'warning', messageKey);
        return;
      }
      setChatCitationFeedback(citationId, '', 'neutral', messageKey);
      showChatCitationModal({ citationId, citation: { ...citation, wiki_path: wikiPath }, doc });
    } catch (err) {
      if (request !== latestCitationRequest) return;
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
