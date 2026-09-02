const { esc, escAttr } = require('../../shared/format');
const { buildRagCitationMap } = require('../../shared/citations');

// Citation IDs are local to each answer, so never resolve a source by D1 alone.
function conversationSourceGroups(messages, messageRagTrace, messageKey) {
  return messages.flatMap((message, index) => {
    if (message?.role !== 'assistant') return [];
    const citations = Object.values(buildRagCitationMap(messageRagTrace(message), message.content));
    return citations.length ? [{ messageKey: messageKey(message, index), citations }] : [];
  });
}

function createChatSourcesView() {
  let signature = '';

  function render(groups) {
    const panel = document.getElementById('workspaceSourcesPanel');
    const count = groups.reduce((total, group) => total + group.citations.length, 0);
    const label = document.getElementById('workspaceSourcesCount');
    if (label) label.textContent = String(count);
    if (!panel) return;
    const nextSignature = JSON.stringify(groups);
    if (signature === nextSignature && panel.childElementCount) return;
    signature = nextSignature;
    panel.innerHTML = count ? `
      <div class="workspace-sources-content">
        <h3>대화에 사용된 출처</h3>
        ${groups.map((group, groupIndex) => `
          <section class="workspace-source-group" data-chat-source-message-key="${escAttr(group.messageKey)}">
            ${groups.length > 1 ? `<h4>답변 ${groupIndex + 1}</h4>` : ''}
            ${group.citations.map((citation, citationIndex) => `
              <button type="button" class="workspace-source-row" data-source-group="${groupIndex}" data-source-index="${citationIndex}">
                <span class="workspace-source-id">[${esc(citation.citation_id)}]</span>
                <span><strong>${esc(citation.title || citation.wiki_path || '검색 근거')}</strong><small>${esc(citation.wiki_path || citation.source_uri || citation.section_path)}</small></span>
                <span class="workspace-source-open">원문 보기</span>
              </button>
            `).join('')}
            <p class="chat-source-feedback" role="status" hidden></p>
          </section>
        `).join('')}
      </div>` : '<div class="workspace-sources-empty"><h3>아직 표시할 출처가 없습니다</h3><p>답변에 인용된 근거가 있으면 여기에 모아 보여드립니다.</p></div>';
    panel.querySelectorAll('[data-source-group]').forEach((button) => {
      button.addEventListener('click', () => {
        const group = groups[Number(button.dataset.sourceGroup)];
        const citation = group?.citations[Number(button.dataset.sourceIndex)];
        if (!citation) return;
        window.dispatchEvent(new CustomEvent('chat:citation-click', {
          detail: { citationId: citation.citation_id, citation, messageKey: group.messageKey }
        }));
      });
    });
  }

  return { render };
}

module.exports = { conversationSourceGroups, createChatSourcesView };
