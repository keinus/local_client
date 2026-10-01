const {esc} = require('../../shared/format');

function renderGenerationActivity(activity, busy, failed = false) {
  if (!activity?.entries?.length) return '';
  const elapsed = Math.max(0, Math.floor(((busy ? Date.now() : activity.updatedAt) - activity.startedAt) / 1000));
  const quiet = Math.max(0, Math.floor((Date.now() - activity.updatedAt) / 1000));
  const entries = activity.entries;
  const lastRequest = entries.filter((entry) => entry.prompt).at(-1)?.id;
  return `<details class="knowledge-generation-activity" data-rich-activity-details data-rich-activity-key="all" ${busy || failed ? 'open' : ''}>
    <summary>${busy ? '생성 과정' : failed ? '중단된 생성 과정' : '생성 과정 · 요청과 응답'} <small>${activity.calls}회 호출 · ${Math.floor(elapsed/60)}분 ${elapsed%60}초</small></summary>
    ${busy ? `<p class="knowledge-generation-current" role="status">${esc(activity.phase)}${quiet >= 10 ? ` · 모델 응답 대기 ${quiet}초` : ''}</p>` : ''}
    <div class="knowledge-generation-messages">${activity.omitted ? `<p class="knowledge-rich-muted">최근 ${entries.length}개 기록을 표시합니다. 앞선 ${activity.omitted}개 기록은 표시 한도로 생략했습니다.</p>` : ''}${entries.map((entry) => {
      if (entry.status === 'note') return `<p class="knowledge-generation-note">${esc(entry.phase)} · ${esc(entry.content)}</p>`;
      const active = busy && entry.id === lastRequest;
      const status = entry.status === 'running' ? (busy ? '응답 수신 중' : '중단됨') : entry.status === 'error' ? '요청 실패' : '응답 수신';
      return `<details class="knowledge-generation-turn" data-rich-activity-turn="${esc(entry.id)}" data-rich-activity-key="${esc(entry.id)}" ${active ? 'open' : ''}>
        <summary>${esc(entry.phase)} <small>${esc(entry.model)} · ${entry.attempt}번째 시도 · ${status}</small></summary>
        <div class="knowledge-generation-message is-request"><strong>모델에 보낸 요청</strong><pre>${esc(entry.prompt)}</pre></div>
        ${entry.reasoning ? `<details class="knowledge-generation-reasoning" data-rich-activity-key="${esc(entry.id)}-reasoning" ${active ? 'open' : ''}><summary>모델 reasoning</summary><pre>${esc(entry.reasoning)}</pre></details>` : ''}
        <div class="knowledge-generation-message is-response"><strong>모델 응답</strong><pre>${esc(entry.content || (busy ? '모델 응답을 기다리고 있습니다…' : '수신한 응답이 없습니다.'))}</pre></div>
      </details>`;
    }).join('')}</div></details>`;
}
module.exports = {renderGenerationActivity};
