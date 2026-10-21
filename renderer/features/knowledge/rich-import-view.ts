

function renderDocumentEntry(s) {
  const {esc} = s;
  const heading = s.inputMethod === 'url' ? '인터넷 문서 가져오기' : 'Word·텍스트 붙여넣기';
  const fields = s.inputMethod === 'url'
    ? `<label class="field"><span>공개 문서 주소</span><input type="url" data-rich-url value="${esc(s.downloadUrl)}" maxlength="8192" placeholder="https://example.com/document.pdf"></label><p>PDF, Word, 텍스트 또는 공개 웹 문서 주소를 입력하세요.</p>`
    : `<label class="field"><span>본문</span><textarea data-rich-paste rows="8" placeholder="내용을 붙여넣으세요. Word 이미지도 함께 가져옵니다.">${esc(s.paste.text)}</textarea></label>${s.paste.html || s.paste.imageHtml || s.paste.rtf || s.paste.files.length ? '<p role="status">서식과 첨부 데이터를 보관했습니다. 다음 단계에서 변환된 원문과 이미지를 확인하세요.</p>' : ''}`;
  return `<div class="knowledge-add-data-section-head"><h3 tabindex="-1" data-knowledge-add-data-step-title>${heading}</h3><p>원문을 보관하고 AI가 한국어 Wiki로 재작성·검수합니다. 결과를 확인한 뒤 저장하세요.</p></div><div class="knowledge-add-data-document-entry" data-rich-entry-method="${s.inputMethod}">${fields}<div class="knowledge-add-data-field-grid"><label class="field"><span>제목 <small>선택</small></span><input data-rich-title maxlength="200" value="${esc(s.title)}" placeholder="파일명 또는 첫 문장으로 자동 지정"></label>${s.inputMethod === 'paste' ? `<label class="field"><span>태그 <small>선택</small></span><input data-rich-entry-tags value="${esc(s.pasteTags || '')}" maxlength="1200" placeholder="쉼표로 구분하세요"></label>` : ''}</div>${s.error ? `<p role="alert" class="notice danger">${esc(s.error)}</p>` : ''}</div>`;
}

function renderImportHistory(s) {
  const names = {reviewing:'검토 중',input_review:'설정 대기',paused:'이어서 진행',committed:'저장 완료',failed:'다시 시도',discarded:'폐기됨'};
  if (!s.sessions.length) return '';
  return `<details class="knowledge-add-data-history" ${s.sessions.some((row) => !['committed','discarded'].includes(row.state)) ? 'open' : ''}><summary>이어서 작업 · 가져온 문서 ${s.sessions.length}개</summary><div class="knowledge-rich-history">${s.sessions.map((row) => `<button type="button" class="secondary" data-rich-session="${s.esc(row.id)}"><span>${s.esc(row.title)}</span><small>${names[row.state] || '처리 중'}</small></button>`).join('')}</div></details>`;
}

module.exports = {renderDocumentEntry, renderImportHistory};
