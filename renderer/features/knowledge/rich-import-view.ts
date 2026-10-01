const {renderGenerationActivity} = require('./generation-activity-view');

function renderDocumentEntry(s) {
  const {esc} = s;
  const heading = s.inputMethod === 'url' ? '인터넷 문서 가져오기' : 'Word·텍스트 붙여넣기';
  const fields = s.inputMethod === 'url'
    ? `<label class="field"><span>공개 문서 주소</span><input type="url" data-rich-url value="${esc(s.downloadUrl)}" maxlength="8192" placeholder="https://example.com/document.pdf"></label><p>PDF, Word, 텍스트 또는 공개 웹 문서 주소를 입력하세요.</p>`
    : `<label class="field"><span>본문</span><textarea data-rich-paste rows="8" placeholder="내용을 붙여넣으세요. Word 이미지도 함께 가져옵니다.">${esc(s.paste.text)}</textarea></label>${s.paste.html || s.paste.imageHtml || s.paste.rtf || s.paste.files.length ? '<p role="status">서식과 첨부 데이터를 보관했습니다. 다음 단계에서 변환된 원문과 이미지를 확인하세요.</p>' : ''}`;
  return `<div class="knowledge-add-data-section-head"><h3 tabindex="-1" data-knowledge-add-data-step-title>${heading}</h3><p>원문을 확인한 뒤 Source로 보관하거나 Wiki를 만듭니다.</p></div><div class="knowledge-add-data-document-entry" data-rich-entry-method="${s.inputMethod}">${fields}<div class="knowledge-add-data-field-grid"><label class="field"><span>제목 <small>선택</small></span><input data-rich-title maxlength="200" value="${esc(s.title)}" placeholder="파일명 또는 첫 문장으로 자동 지정"></label>${s.inputMethod === 'paste' ? `<label class="field"><span>태그 <small>선택</small></span><input data-rich-entry-tags value="${esc(s.pasteTags || '')}" maxlength="1200" placeholder="쉼표로 구분하세요"></label>` : ''}</div>${s.error ? `<p role="alert" class="notice danger">${esc(s.error)}</p>` : ''}</div>`;
}

function renderImportHistory(s) {
  const names = {reviewing:'검토 중',input_review:'설정 대기',paused:'이어서 진행',committed:'저장 완료',failed:'다시 시도',discarded:'폐기됨'};
  if (!s.sessions.length) return '';
  return `<details class="knowledge-add-data-history" ${s.sessions.some((row) => !['committed','discarded'].includes(row.state)) ? 'open' : ''}><summary>이어서 작업 · 가져온 문서 ${s.sessions.length}개</summary><div class="knowledge-rich-history">${s.sessions.map((row) => `<button type="button" class="secondary" data-rich-session="${s.esc(row.id)}"><span>${s.esc(row.title)}</span><small>${names[row.state] || '처리 중'}</small></button>`).join('')}</div></details>`;
}

function renderImportWorkspace(s) {
  const {esc, session, item, source, busy, error} = s;
  const button = (action, text, extra = '') => `<button type="button" data-rich-action="${action}" ${extra}>${text}</button>`;
  const reviewing = session?.state === 'reviewing' && !busy;
  const hasSource = Boolean(session?.snapshotId || session?.draft?.body);
  const extraction = session?.draft?.extraction || {};
  const issues = session?.coverage?.issues || [];
  const itemIssues = issues.filter((issue) => issue.itemId === item?.id);
  const pages = session?.draft?.items || [];
  const ready = pages.filter((page) => !issues.some((issue) => issue.itemId === page.id)).length;
  const included = pages.filter((page) => page.included !== false).length;
  const position = pages.findIndex((page) => page.id === item?.id);
  const length = (page) => (page.body?.length || 0).toLocaleString('ko-KR') + '자';
  const pageStatus = (page) => issues.some((issue) => issue.itemId === page.id) ? '확인 필요' : page.included === false ? '제외' : '저장 준비';
  const step = reviewing || session?.state === 'committed' ? 2 : hasSource ? 1 : 0;
  const stepper = `<ol class="knowledge-rich-steps" aria-label="가져오기 단계">${['가져오기','생성 설정','검토 · 저장'].map((text,i) =>
    `<li class="${i === step ? 'is-current' : i < step ? 'is-complete' : ''}" ${i === step ? 'aria-current="step"' : ''}><span>${i+1}</span>${text}</li>`).join('')}</ol>`;
  const sourceInfo = session ? [session.title, extraction.pageCount ? 'PDF ' + extraction.pageCount + '페이지' : '', extraction.imageCount ? '이미지 ' + extraction.imageCount + '개' : ''].filter(Boolean).map(esc).join(' · ') : '파일, 인터넷 주소 또는 붙여넣기로 시작하세요.';
  const collectionLabel = session?.collectionPath ? session.collectionPath.replace(/^wiki\/?/, '').split('/').filter(Boolean).join(' › ') || '기본 컬렉션' : 'imported (자동 분류)';
  const header = `<header class="knowledge-rich-header"><div><p class="knowledge-rich-eyebrow">Knowledge</p><h2>지식 추가</h2><p class="knowledge-rich-file-name">${sourceInfo}</p>${session && s.organization !== 'source_only' && session.receipt?.kind !== 'source_only' ? `<p class="knowledge-rich-file-name" data-rich-collection>저장 컬렉션: ${esc(collectionLabel)}</p>` : ''}</div><div class="knowledge-rich-header-actions">${stepper}<div class="knowledge-rich-actions">${session?.original ? button('original','원본 다운로드','class="secondary"') : ''}${s.unified ? button('entry','추가 방식 · 작업 목록',`class="secondary" ${busy ? 'disabled' : ''}`) : button('new','가져오기 목록',`class="secondary" ${busy ? 'disabled' : ''}`)}${button('close','닫기','class="secondary" aria-label="지식 추가 닫기"')}</div></div></header>`;
  function history() {
    const names = {reviewing:'검토 중',input_review:'설정 대기',paused:'이어서 진행',committed:'저장 완료',failed:'다시 시도',discarded:'폐기됨'};
    return `<aside class="knowledge-rich-history"><h3>이어서 작업</h3><p>진행 중인 가져오기는 자동으로 보관됩니다.</p>${s.sessions.length ? s.sessions.map((row) => `<button type="button" class="secondary" data-rich-session="${esc(row.id)}"><span>${esc(row.title)}</span><small>${names[row.state] || '처리 중'}</small></button>`).join('') : '<p class="knowledge-rich-empty">아직 가져온 문서가 없습니다.</p>'}</aside>`;
  }
  function input() {
    return `<div class="knowledge-rich-entry"><section><h3>어떤 문서를 가져올까요?</h3><p>원문과 이미지를 보관하고, 필요한 내용을 Wiki로 정리합니다.</p>
      <div class="knowledge-rich-methods" role="tablist" aria-label="가져오기 방식">${[['file','파일'],['url','인터넷 주소'],['paste','붙여넣기']].map(([key,label]) =>
        `<button type="button" role="tab" id="rich-method-${key}" aria-selected="${s.inputMethod === key}" aria-controls="rich-input-${key}" tabindex="${s.inputMethod === key ? 0 : -1}" data-rich-method="${key}">${label}</button>`).join('')}</div>
      <div role="tabpanel" id="rich-input-file" aria-labelledby="rich-method-file" ${s.inputMethod !== 'file' ? 'hidden' : ''}>
        <div class="knowledge-rich-drop" data-rich-drop><span class="knowledge-rich-file-icon" aria-hidden="true"></span><h4>파일을 여기에 놓으세요</h4><p>PDF · Word · 텍스트 · 이미지</p>${button('pick','파일 선택')}<input type="file" data-rich-file hidden accept=".pdf,.docx,.md,.markdown,.txt,.png,.jpg,.jpeg,.webp,.gif"><small>원본 파일과 포함된 이미지를 함께 가져옵니다.</small></div>
      </div>
      <div role="tabpanel" id="rich-input-url" aria-labelledby="rich-method-url" ${s.inputMethod !== 'url' ? 'hidden' : ''}>
        <label>인터넷 문서 주소<input type="url" data-rich-url value="${esc(s.downloadUrl)}" maxlength="8192" placeholder="https://example.com/document.pdf"></label><p>공개된 PDF, Word 또는 웹 문서 주소를 입력하세요.</p>${button('url','주소에서 가져오기')}
      </div>
      <div role="tabpanel" id="rich-input-paste" aria-labelledby="rich-method-paste" ${s.inputMethod !== 'paste' ? 'hidden' : ''}>
        <label>Word 또는 텍스트 붙여넣기<textarea data-rich-paste rows="8" placeholder="내용을 붙여넣으세요. Word 이미지도 함께 가져옵니다.">${esc(s.paste.text)}</textarea></label>
        ${s.paste.html || s.paste.rtf || s.paste.files.length ? '<p class="knowledge-rich-note">붙여넣은 서식과 첨부 데이터를 수집했습니다. 내용 확인에서 실제 이미지와 변환 결과를 확인하세요.</p>' : ''}${button('paste','내용 확인')}
      </div>
      <details class="knowledge-rich-details"><summary>문서 제목 지정</summary><label>제목<input data-rich-title maxlength="200" value="${esc(s.title)}" placeholder="파일명 또는 첫 문장으로 자동 지정"></label></details>
      </section>${history()}</div>`;
  }
  function sourcePane() {
    const total = source?.total || 0, offset = source?.offset || 0;
    return `<section class="knowledge-rich-pane knowledge-rich-source-pane" aria-label="원문 Source" ${s.mobilePane !== 'source' ? 'data-mobile-hidden' : ''}>
      <div class="knowledge-rich-pane-header"><h3>원문 <span>Source</span></h3><div class="knowledge-rich-actions">
      ${reviewing ? `<select data-rich-source-scope aria-label="원문 표시 범위"><option value="item" ${s.sourceScope === 'item' ? 'selected' : ''}>연결된 원문</option><option value="all" ${s.sourceScope === 'all' ? 'selected' : ''}>전체 원문</option></select>` : '<span class="knowledge-rich-muted">변환된 원문</span>'}
      ${total > 20000 ? `<span class="knowledge-rich-pagination">${button('source-prev','이전',`class="secondary" aria-label="이전 원문 구간" ${offset === 0 || s.sourceBusy ? 'disabled' : ''}`)}<small data-rich-source-page>${Math.floor(offset/20000)+1} / ${Math.ceil(total/20000)}</small>${button('source-next','다음',`class="secondary" aria-label="다음 원문 구간" ${offset+20000 >= total || s.sourceBusy ? 'disabled' : ''}`)}</span>` : ''}</div></div>
      <div class="knowledge-rich-pane-scroll"><div class="knowledge-source-paper" data-rich-source-preview ${!reviewing ? 'data-rich-preview' : ''} aria-busy="${s.sourceBusy}"></div>
      ${s.sourceBusy ? '<p role="status">원문을 불러오고 있습니다…</p>' : !source ? button('retry-source','원문 다시 불러오기','class="secondary"') : ''}</div>
    </section>`;
  }
  function choices(attribute, values, selected, disabled = false) {
    return values.map(([value,label,description]) => `<label class="knowledge-rich-choice"><input type="radio" name="${attribute}" data-rich-${attribute} value="${value}" ${value === selected ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span><strong>${label}</strong>${description ? `<small>${description}</small>` : ''}</span></label>`).join('');
  }
  function settings() {
    const sourceOnly = !session.snapshotId && s.organization === 'source_only';
    const noVision = sourceOnly || s.mode === 'structure';
    const sizing = session.draft?.autoSizing;
    return `<section class="knowledge-rich-pane knowledge-rich-settings-pane" ${s.mobilePane === 'source' ? 'data-mobile-hidden' : ''}>
      <div class="knowledge-rich-pane-header"><h3>Wiki 생성 설정</h3><span class="knowledge-rich-muted">원본 보관 후 생성</span></div>
      <div class="knowledge-rich-pane-scroll knowledge-rich-settings">
      <label class="knowledge-rich-tag-input">Source 태그<input data-rich-source-tags value="${esc(s.sourceTags)}" maxlength="1200" placeholder="시스템 운영, 인프라" ${session.snapshotId ? 'readonly' : ''}><small>쉼표로 구분하세요. 이미지 설명을 생성할 때 문맥으로 사용합니다.</small></label>
      ${session.snapshotId ? '' : `<fieldset><legend>저장 방식</legend>${choices('organization',[['wiki_draft','Wiki 초안 만들기','AI가 주제를 묶고 본문을 작성한 뒤 원문과 대조합니다.'],['source_only','Source만 보관','모델을 호출하지 않고 원본과 태그를 저장합니다.']],s.organization)}</fieldset>`}
      ${sourceOnly ? '' : `<div class="knowledge-rich-auto-note" data-rich-auto-sizing><span class="knowledge-rich-eyebrow">AI 문서 구성</span><strong>내용에 맞는 Wiki 구성을 AI가 정합니다</strong><p>주제별로 규칙·예외·예제를 함께 정리합니다. 생성한 본문과 제외한 내용을 원문과 비교한 뒤 저장하세요. 원본은 Source에 보관합니다.</p>${extraction.imageCount ? '<small>이미지 설명이 켜져 있으면 AI가 내용 이해에 필요한 이미지를 선택해 읽습니다.</small>' : ''}${s.mode !== 'auto' ? '<small>이전에 시작한 작업은 저장된 생성 설정으로 이어집니다.</small>' : ''}</div>`}
      <label class="knowledge-rich-switch"><span><strong>이미지 설명 생성</strong><small>${sourceOnly ? 'Source만 보관할 때는 모델을 호출하지 않습니다.' : s.mode === 'structure' ? '이전 작업에 저장된 이미지 분석 제외 설정입니다.' : '이미지 입력 모델로 이미지와 태그를 함께 읽습니다.'}</small></span><input type="checkbox" role="switch" data-rich-image-mode ${s.imageMode === 'auto' ? 'checked' : ''} ${noVision ? 'disabled' : ''}></label>
      ${extraction.source ? `<p class="knowledge-rich-source-url">출처: ${esc(extraction.source.requestedUrl)}</p>` : ''}
      ${warnings()}
      ${session.error ? `<p class="knowledge-rich-warning">${esc(s.readableError(session.error))}</p>` : ''}
      <div data-rich-activity>${renderGenerationActivity(session.activity,false,Boolean(session.error))}</div>
      </div></section>`;
  }
  function warnings() {
    const warnings = extraction.warnings || [], unresolved = extraction.unresolved || [];
    if (!warnings.length && !unresolved.length) return '';
    return `<details class="knowledge-rich-details knowledge-rich-warning-details" ${unresolved.length ? 'open' : ''}><summary>변환 내용 확인 · ${warnings.length + unresolved.length}건</summary>
      ${warnings.map((text) => `<p>${esc(text)}</p>`).join('')}
      ${unresolved.map((image) => `<div class="knowledge-rich-warning"><strong>${esc(image.alt)}</strong><p>${esc(image.reason)}</p><label>이미지 연결<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-rich-resolve="${esc(image.occurrenceId)}"></label>
      ${s.clipboardImages.length ? `<select data-rich-clipboard-resolve="${esc(image.occurrenceId)}" aria-label="클립보드 이미지 연결"><option value="">이미지 선택</option>${s.clipboardImages.map((image) => `<option value="${esc(image.captureId)}">${esc(image.name)}</option>`).join('')}</select>` : ''}</div>`).join('')}</details>
      ${!session.snapshotId ? `<label class="knowledge-rich-accept"><input type="checkbox" data-rich-extraction-accept ${s.accepted ? 'checked' : ''}><span>변환 경고와 이미지 연결 상태를 확인했습니다.</span></label>` : ''}`;
  }
  function wikiPane() {
    const boundaries = session.draft?.compositionVersion ? [] : (session.blocks || []).filter((block) => block.ordinal > item.first && block.ordinal <= item.last);
    const labels = {composition_confirmation_required:'AI가 작성한 본문과 원문에서 제외한 내용을 확인하세요.',image_analysis_confirmation_required:'AI 이미지 설명과 판독 결과를 확인하세요.',edit_confirmation_required:'편집한 본문을 확인하세요.',exclusion_confirmation_required:'원문 제외를 확인하세요.',page_too_large:'본문이 저장 상한을 초과합니다. 본문을 편집하세요.',empty_page:'본문을 입력하세요.',empty_title:'제목을 입력하세요.'};
    return `<section class="knowledge-rich-pane knowledge-rich-wiki-pane" aria-label="Wiki 초안" ${s.mobilePane === 'source' ? 'data-mobile-hidden' : ''}>
      <div class="knowledge-rich-pane-header"><h3>Wiki ${position + 1} / ${pages.length} <span class="${itemIssues.length ? 'knowledge-rich-review-needed' : ''}">${pageStatus(item)}</span></h3>
        <div class="knowledge-rich-methods" aria-label="Wiki 표시 방식">${button('preview','보기',`class="secondary" aria-pressed="${s.wikiView === 'preview'}"`)}${button('edit','편집',`class="secondary" aria-pressed="${s.wikiView === 'edit'}"`)}</div></div>
      <div class="knowledge-rich-pane-scroll">
      <div data-rich-activity>${renderGenerationActivity(session.activity,false)}</div>
      <div class="knowledge-rich-document-meta"><h2 class="knowledge-rich-title-preview" ${s.wikiView !== 'preview' ? 'hidden' : ''}>${esc(item.title)}</h2><label ${s.wikiView === 'preview' ? 'hidden' : ''}>제목<input class="knowledge-rich-wiki-title" data-rich-field="title" value="${esc(item.title)}" aria-label="Wiki 제목"></label><div class="knowledge-rich-tags">${item.tags.map((tag) => `<span>${esc(tag)}</span>`).join('')}</div>
      <details class="knowledge-rich-details" ${s.metadataOpen ? 'open' : ''} data-rich-metadata><summary>문서 정보 · 분할 편집</summary>
        <label>태그<input data-rich-field="tags" value="${esc(item.tags.join(', '))}"></label><label>요약<input data-rich-field="summary" value="${esc(item.summary)}"></label>
        <label>저장 경로<input data-rich-field="path" value="${esc(item.path)}"></label><label class="knowledge-rich-accept"><input type="checkbox" data-rich-included ${item.included !== false ? 'checked' : ''}>이 Wiki를 저장에 포함</label>
        <div class="knowledge-rich-actions">${button('merge','다음 Wiki와 합치기',`class="secondary" ${item.id === pages.at(-1)?.id ? 'disabled' : ''}`)}
        ${boundaries.length ? `<select data-rich-split-boundary aria-label="나눌 원문 블록">${boundaries.map((block) => `<option value="${block.ordinal}">${esc(block.heading || block.preview || '원문 구간 ' + (block.ordinal+1))}</option>`).join('')}</select>${button('split','선택 구간 앞에서 나누기','class="secondary"')}` : ''}</div></details></div>
      ${item.reason ? `<p class="knowledge-rich-muted" data-rich-composition-reason>${esc(item.reason)}</p>` : ''}
      ${(item.uncertainties || []).length ? `<div class="knowledge-rich-warning" role="note">${item.uncertainties.map((value) => `<p>${esc(value)}</p>`).join('')}</div>` : ''}
      ${(session.draft?.excludedSources || []).length ? `<details class="knowledge-rich-details" data-rich-composition-exclusions><summary>Wiki에서 제외한 원문 · ${session.draft.excludedSources.length}개 구간</summary>${session.draft.excludedSources.map((range) => `<p>원문 구간 ${range.first+1}–${range.last+1}: ${esc(range.reason)}</p>`).join('')}<p>왼쪽 원문에서 전체 보기를 선택하면 제외한 내용도 확인할 수 있습니다.</p></details>` : ''}
      <div data-rich-preview class="knowledge-rich-wiki-preview" ${s.wikiView !== 'preview' ? 'hidden' : ''}></div>
      <label class="knowledge-rich-body-editor" ${s.wikiView !== 'edit' ? 'hidden' : ''}>본문 편집<textarea rows="18" data-rich-field="body" spellcheck="false">${esc(item.body)}</textarea></label>
      ${itemIssues.length ? `<div class="knowledge-rich-review-note" role="note">${itemIssues.map((issue) => `<p>${esc(labels[issue.code] || issue.code)}</p>`).join('')}</div>` : ''}
      </div></section>`;
  }
  function progress() {
    return `<section class="knowledge-rich-pane" ${s.mobilePane === 'source' ? 'data-mobile-hidden' : ''}><div class="knowledge-rich-pane-header"><h3>${hasSource ? 'Wiki 생성 중' : '문서 가져오는 중'}</h3></div><div class="knowledge-rich-pane-scroll"><div class="knowledge-rich-progress"><span class="knowledge-rich-pulse" aria-hidden="true"></span><h3>${hasSource ? '원문을 읽고 Wiki를 정리하고 있습니다' : '문서와 이미지를 가져오고 있습니다'}</h3><p data-rich-progress role="status">${esc(s.downloadId ? '다운로드 준비' : session?.activity?.phase || s.progressLabel(session?.phase))}</p><p>${hasSource ? '완료하면 생성 과정을 접고 Wiki 초안을 표시합니다.' : '완료하면 원문을 확인하고 생성 방식을 선택하세요.'}</p></div><div data-rich-activity>${renderGenerationActivity(session?.activity,true)}</div></div></section>`;
  }
  function waiting() {
    return `<section class="knowledge-rich-pane"><div class="knowledge-rich-pane-header"><h3>문서 가져오기</h3></div><div class="knowledge-rich-progress"><h3>문서 가져오기를 이어서 진행하세요</h3><p>${session.error ? esc(s.readableError(session.error)) : '가져온 원문을 준비한 뒤 생성 방식을 설정할 수 있습니다.'}</p></div></section>`;
  }
  function footer() {
    let actions = '', note = '원본과 이미지는 그대로 보관됩니다.';
    if (busy) actions = button('cancel','작업 중지','class="secondary"');
    else if (reviewing) {
      note = '저장 준비 ' + ready + ' / ' + pages.length + ' · Source 원본 유지';
      if (itemIssues.length) actions += button('confirm-edit','확인하고 다음',s.saving ? 'disabled' : '');
      else if (!session.coverage.valid) actions += button('next-review','확인이 필요한 Wiki 보기');
      actions += button('apply',pages.filter((page) => page.included !== false).length + '개 Wiki 저장',`${!session.coverage.valid || s.saving ? 'class="secondary" disabled title="생성 내용과 변경 사항을 먼저 확인하세요."' : ''}`);
    } else if (session?.state === 'input_review') actions = button('save-source',s.organization === 'source_only' ? 'Source 저장' : 'Wiki 초안 만들기');
    else if (session && session.state !== 'committed' && session.state !== 'discarded') actions = button('discard','미적용 초안 폐기','class="secondary"') + button('resume',session.snapshotId ? 'Wiki 초안 만들기' : '이어서 진행');
    else if (!session) note = '가져온 문서는 설정 후 Source로 저장됩니다.';
    if (!busy && ['committed','discarded'].includes(session?.state) && s.remainingDocuments) actions += button('next-document', '다음 문서 확인 (' + s.remainingDocuments + '개)');
    return `<footer class="knowledge-rich-footer"><div><span>${note}</span><small data-rich-status role="status">${esc(s.statusLabel)}</small></div><div class="knowledge-rich-actions">${reviewing ? button('close','나중에 이어서','class="secondary"') : ''}${actions}</div></footer>`;
  }
  if (s.footerOnly) return footer();
  let content;
  if (!session && !busy) content = s.unified
    ? `<div class="knowledge-rich-entry"><section>${renderDocumentEntry({...s, error: ''})}${button(s.inputMethod === 'url' ? 'url' : 'paste', '내용 확인')}</section></div>`
    : input();
  else if (session?.state === 'committed' && !busy) content = `<div class="knowledge-rich-complete"><p class="knowledge-rich-eyebrow">저장 완료</p><h3>${session.receipt.kind === 'source_only' ? 'Source를 보관했습니다' : session.receipt.wikiIds?.length + '개 Wiki를 저장했습니다'}</h3><p>${session.receipt.kind === 'source_only' ? '원하는 때에 이 Source로 Wiki를 만들 수 있습니다.' : '원문 순서대로 정리했습니다. 문서를 열어 이어서 읽어 보세요.'}</p><ol class="knowledge-rich-saved-list">${(session.receipt.paths || []).map((value,index) => {const page = pages.find((page) => page.path === value); return `<li><button class="secondary" data-rich-open="${esc(value)}"><span class="knowledge-rich-page-number">${String(index+1).padStart(2,'0')}</span><span><strong>${esc(page?.title || session.title)}</strong>${page?.summary ? `<span>${esc(page.summary)}</span>` : ''}<small>${page ? length(page) + ' · Wiki' : 'Source'} · 저장됨</small></span><span aria-hidden="true">↗</span></button></li>`;}).join('')}</ol><div class="knowledge-rich-actions">${session.receipt.kind !== 'source_only' && session.receipt.sourcePath ? `<button class="secondary" data-rich-open-source="${esc(session.receipt.sourcePath)}">원문 Source 열기</button>` : ''}${session.sourceDocId ? button('from-source','이 Source로 Wiki 생성','class="secondary"') : ''}${button('new','다른 문서 가져오기')}</div></div>`;
  else if (session?.state === 'discarded') content = `<div class="knowledge-rich-complete"><h3>초안을 폐기했습니다</h3>${button('new','다른 문서 가져오기')}</div>`;
  else {
    const list = reviewing ? `<aside class="knowledge-rich-wiki-index ${s.wikiListOpen ? 'is-open' : ''}" id="rich-wiki-index"><div class="knowledge-rich-index-heading"><strong>Wiki 목록</strong><small>원문 순서</small></div><nav class="knowledge-rich-wiki-list" aria-label="생성된 Wiki 목록">${pages.map((page,index) => `<button type="button" class="secondary" data-rich-item="${esc(page.id)}" aria-current="${page.id === item.id ? 'page' : 'false'}"><span class="knowledge-rich-page-number">${String(index+1).padStart(2,'0')}</span><span><strong>${esc(page.title)}</strong><small>${length(page)} · <span class="${pageStatus(page) === '확인 필요' ? 'knowledge-rich-review-needed' : ''}">${pageStatus(page)}</span></small></span></button>`).join('')}</nav><p>각 Wiki를 선택해 연결된 원문과 비교하세요.</p></aside>` : '';
    const summary = reviewing ? `<div class="knowledge-rich-batch-summary"><div><strong>${pages.length}개 Wiki 초안</strong><span>저장에 포함 ${included}개 · 확인 필요 ${pages.length - ready}개</span></div><div class="knowledge-rich-actions">${button('wiki-list','목록 ' + (position+1) + '/' + pages.length,`class="secondary knowledge-rich-list-toggle" aria-expanded="${s.wikiListOpen}" aria-controls="rich-wiki-index"`)}${button('wiki-prev','이전',`class="secondary" aria-label="이전 Wiki" ${position === 0 ? 'disabled' : ''}`)}${button('wiki-next','다음',`class="secondary" aria-label="다음 Wiki" ${position === pages.length-1 ? 'disabled' : ''}`)}</div></div>` : '';
    const mobile = hasSource ? `<div class="knowledge-rich-mobile-tabs" aria-label="작업 영역">${button('mobile-source','원문',`class="secondary" aria-pressed="${s.mobilePane === 'source'}"`)}${button('mobile-wiki',busy ? '생성 과정' : reviewing ? 'Wiki 초안' : '생성 설정',`class="secondary" aria-pressed="${s.mobilePane !== 'source'}"`)}</div>` : '';
    const workbench = `<div class="knowledge-rich-workbench" style="--rich-source-width:${s.paneRatio}%">${hasSource ? sourcePane() + '<div class="knowledge-rich-divider" data-rich-divider role="separator" tabindex="0" aria-label="원문과 Wiki 영역 너비" aria-orientation="vertical" aria-valuemin="30" aria-valuemax="70" aria-valuenow="' + s.paneRatio + '"></div>' : ''}${busy ? progress() : reviewing ? wikiPane() : hasSource ? settings() : waiting()}</div>`;
    content = reviewing ? summary + `<div class="knowledge-rich-review-shell">${list}<div class="knowledge-rich-review-main">${mobile}${workbench}</div></div>` : mobile + workbench;
  }
  const recovered = session?.draft?.planningWarnings || [];
  const recoveryNotice = reviewing && recovered.length ? `<p role="status" class="knowledge-rich-warning" data-rich-plan-recovery>${recovered.some((warning) => warning.code === 'structure_fallback')
    ? '일부 모델 응답을 검증할 수 없어 해당 구간을 원문 경계로 나눴습니다.' : '경계 재검토에 실패한 구간은 앞서 검증한 분할을 유지했습니다.'} 원문과 이미지를 모두 보존했습니다. 분할 위치를 확인한 뒤 저장하세요.</p>` : '';
  return header + `<div class="knowledge-rich-content">${error ? `<p role="alert" class="knowledge-rich-warning knowledge-rich-error">${esc(error)}</p>` : ''}${recoveryNotice}${content}</div>` + footer();
}
module.exports = {renderImportWorkspace, renderDocumentEntry, renderImportHistory};
