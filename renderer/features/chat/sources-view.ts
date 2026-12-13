const { esc, escAttr } = require('../../shared/format');
const { buildRagCitationMap } = require('../../shared/citations');
const sourceGroupCache = new WeakMap();

// Citation IDs are local to each answer, so never resolve a source by D1 alone.
function conversationSourceGroups(messages, messageRagTrace, messageKey) {
  let answerNumber = 0;
  return messages.flatMap((message, index) => {
    if (message?.role !== 'assistant') return [];
    answerNumber += 1;
    const trace = messageRagTrace(message);
    const audit = message.metadata_json?.citation_audit || message.metadata?.citation_audit || message.citation_audit;
    if (!trace && !audit) return [];
    const key = messageKey(message, index);
    const cached = sourceGroupCache.get(message);
    if (cached && cached.content === message.content && cached.trace === trace && cached.audit === audit &&
      cached.group.messageKey === key && cached.group.answerNumber === answerNumber) return [cached.group];
    const citations = Object.values(buildRagCitationMap(trace, message.content));
    if (cached && cached.trace === trace && cached.audit === audit && cached.group.messageKey === key &&
      cached.group.answerNumber === answerNumber && cached.group.citations.length === citations.length &&
      citations.every((citation, i) => citation.citation_id === cached.group.citations[i].citation_id)) {
      cached.content = message.content;
      return [cached.group];
    }
    const search = Array.isArray(trace?.included_hits) ? {
      ...trace,
      included_hits: trace.included_hits.map(hit => {
        if (!hit?.packed_excerpt) return hit;
        const { packed_excerpt, ...metadata } = hit;
        return metadata;
      })
    } : trace;
    const diagnostics = search || audit ? { ...(search ? { search } : {}), ...(audit ? { citations: audit } : {}) } : null;
    const group = { messageKey: key, citations, diagnostics, answerNumber };
    sourceGroupCache.set(message, { content: message.content, trace, audit, group });
    return [group];
  });
}

function createChatSourcesView(openKnowledgeDoc) {
  let signatures = [];
  const groupSignatures = new WeakMap();
  let previousGroups = [];
  let previousPanel = null;

  function unmountExcerpt(container) {
    const host = container.querySelector('.source-excerpt');
    if (host) window.ChatMarkdownViewer?.unmountMarkdown?.(host);
  }

  function selectCitation(group, citation, reveal = false) {
    const panel = document.getElementById('workspaceSourcesPanel');
    const preview = panel?.querySelector('.source-preview');
    if (!preview || !citation) return;
    const label = citation.title || citation.wiki_path || '검색 근거';
    const excerpt = String(citation.packed_excerpt || '').trim();
    const location = citation.wiki_path || citation.source_uri || citation.section_path || '';
    const groupIndex = previousGroups.indexOf(group);
    panel.dataset.activeMessage = group.messageKey;
    panel.dataset.activeCitation = citation.citation_id;
    if (!panel.hidden) window.ChatMarkdownViewer?.setActiveCitation?.(group.messageKey, citation.citation_id);
    panel.querySelectorAll('[data-source-pick]').forEach((button) => {
      const active = Number(button.dataset.group) === groupIndex && button.dataset.sourcePick === citation.citation_id;
      button.setAttribute('aria-pressed', String(active));
      if (active && reveal) button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    unmountExcerpt(preview);
    preview.innerHTML = `
      <p class="source-location">${esc(location)}</p>
      <h3>${esc(label)}</h3>
      <p class="source-version">${excerpt ? '답변에 사용된 발췌문' : '저장된 발췌문이 없습니다.'}</p>
      ${excerpt ? '<div class="source-excerpt"></div>' : ''}
      <div class="source-actions">
        ${citation.wiki_path ? '<button type="button" class="secondary slim-btn" data-source-wiki>지식에서 열기</button>' : ''}
        <button type="button" class="secondary slim-btn" data-source-detail>근거 자세히 보기</button>
      </div>`;
    const host = preview.querySelector('.source-excerpt');
    if (host) {
      if (window.ChatMarkdownViewer?.renderMarkdown) {
        window.ChatMarkdownViewer.renderMarkdown(host, { content: excerpt, messageKey: group.messageKey + '-' + citation.citation_id });
      } else {
        host.textContent = excerpt;
      }
    }
    preview.querySelector('[data-source-wiki]')?.addEventListener('click', () => openKnowledgeDoc(citation.wiki_path));
    preview.querySelector('[data-source-detail]').addEventListener('click', () => openDetail(group, citation));
    if (reveal) panel.scrollTop = 0;
  }

  function openDetail(group, citation) {
    window.dispatchEvent(new CustomEvent('chat:citation-click', {
      detail: { citationId: citation.citation_id, citation, messageKey: group.messageKey, showDetail: true }
    }));
  }

  function reveal(messageKey, citationId) {
    const group = previousGroups.find((item) => item.messageKey === messageKey);
    const citation = group?.citations.find((item) => item.citation_id === citationId);
    if (!citation) return false;
    selectCitation(group, citation, true);
    return true;
  }

  function render(groups) {
    const panel = document.getElementById('workspaceSourcesPanel');
    const count = groups.reduce((total, group) => total + group.citations.length, 0);
    const label = document.getElementById('workspaceSourcesCount');
    if (label) label.textContent = String(count);
    if (!panel) return;
    const samePanel = panel === previousPanel;
    if (samePanel && panel.childElementCount && groups.length === previousGroups.length &&
      groups.every((group, index) => group === previousGroups[index])) return;
    previousGroups = groups;
    previousPanel = panel;
    const nextSignatures = groups.map((group) => {
      if (!groupSignatures.has(group)) groupSignatures.set(group, JSON.stringify(group));
      return groupSignatures.get(group);
    });
    if (samePanel && signatures.length === nextSignatures.length && signatures.every((value, index) => value === nextSignatures[index]) && panel.childElementCount) return;
    signatures = nextSignatures;
    unmountExcerpt(panel);
    delete panel.dataset.activeMessage;
    delete panel.dataset.activeCitation;
    panel.innerHTML = groups.length ? `
      <div class="workspace-sources-content">
        ${count ? `
          <div class="source-picks" role="group" aria-label="근거 선택">
            ${groups.map((group, index) => group.citations.map((citation) => `
              <button type="button" data-group="${index}" data-source-pick="${escAttr(citation.citation_id)}" title="${escAttr(citation.title || citation.wiki_path)}">
                ${groups.length > 1 ? '답변 ' + group.answerNumber + ' · ' : ''}${esc(citation.citation_id)} ${esc(citation.title || citation.wiki_path || '검색 근거')}
              </button>`).join('')).join('')}
          </div>
          <article class="source-preview" aria-live="polite"></article>
        ` : ''}
        <h3>대화에 사용된 출처</h3>
        ${groups.map((group, groupIndex) => `
          <section class="workspace-source-group" data-chat-source-message-key="${escAttr(group.messageKey)}">
            ${groups.length > 1 ? `<h4>답변 ${group.answerNumber || groupIndex + 1}</h4>` : ''}
            ${!group.citations.length ? '<p class="chat-source-note">이 답변에 인용된 출처가 없습니다. 중요한 내용은 원문을 확인해 주세요.</p>' : ''}
            ${group.citations.map((citation, citationIndex) => `
              <button type="button" class="workspace-source-row" data-source-group="${groupIndex}" data-source-index="${citationIndex}">
                <span class="workspace-source-id">[${esc(citation.citation_id)}]</span>
                <span><strong>${esc(citation.title || citation.wiki_path || '검색 근거')}</strong><small>${esc(citation.wiki_path || citation.source_uri || citation.section_path)}</small></span>
                <span class="workspace-source-open">근거 보기</span>
              </button>
            `).join('')}
            ${group.diagnostics ? `<details class="chat-source-diagnostics"><summary>검색 진단 정보</summary><pre>${esc(JSON.stringify(group.diagnostics, null, 2))}</pre></details>` : ''}
            <p class="chat-source-feedback" role="status" hidden></p>
          </section>
        `).join('')}
      </div>` : '<div class="workspace-sources-empty"><h3>아직 표시할 출처가 없습니다</h3><p>답변에 인용된 근거가 있으면 여기에 모아 보여드립니다.</p></div>';
    const latest = groups.slice().reverse().find((group) => group.citations.length);
    if (latest) selectCitation(latest, latest.citations[0], true);
    panel.querySelectorAll('[data-source-pick]').forEach((button) => {
      button.addEventListener('click', () => reveal(groups[Number(button.dataset.group)].messageKey, button.dataset.sourcePick));
    });
    panel.querySelectorAll('[data-source-group]').forEach((button) => {
      button.addEventListener('click', () => {
        const group = groups[Number(button.dataset.sourceGroup)];
        const citation = group?.citations[Number(button.dataset.sourceIndex)];
        if (!citation) return;
        selectCitation(group, citation, true);
        openDetail(group, citation);
      });
    });
  }

  return { render, reveal };
}

module.exports = { conversationSourceGroups, createChatSourcesView };
