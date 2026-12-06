const { renderGenerationActivity } = require('./generation-activity-view');
const { generationCountLabel } = require('./rich-import-progress');
const {qualityBadgeLabel,renderQualitySummary,renderQualityPanel} = require('./quality-view');

function button(action, label, extra = '') {
  return `<button type="button" data-rich-action="${action}" ${extra}>${label}</button>`;
}

function renderImportForm(s) {
  const method = s.inputMethod || 'file';
  const tabs = [['file','파일'], ['url','인터넷 주소'], ['paste','붙여넣기']].map(([key, label]) =>
    `<button type="button" class="secondary" role="tab" id="wiki-import-tab-${key}" data-rich-method="${key}"
      aria-controls="wiki-import-panel" aria-selected="${key === method}" tabindex="${key === method ? 0 : -1}">${label}</button>`).join('');
  let field;
  if (method === 'url') {
    field = `<label>공개 문서 주소<input type="url" data-rich-url value="${s.esc(s.downloadUrl)}" placeholder="https://…" /></label>
      ${button('url', 'Wiki 초안 생성', s.canStartImport ? '' : 'disabled')}`;
  } else if (method === 'paste') {
    field = `<label>가져올 내용<textarea data-rich-paste rows="5" placeholder="텍스트나 Word 내용을 붙여넣으세요.">${s.esc(s.paste.text)}</textarea></label>
      ${s.paste.files?.length ? `<p class="wiki-import-hint">첨부 이미지 ${s.paste.files.length}개</p>` : ''}
      <details class="wiki-composer-extra" data-rich-paste-options ${s.pasteTags ? 'open' : ''}><summary>태그 추가</summary>
        <label><span class="sr-only">태그</span><input data-rich-entry-tags value="${s.esc(s.pasteTags || '')}" maxlength="1200" placeholder="쉼표로 구분" /></label>
      </details>${button('paste', 'Wiki 초안 생성', s.canStartImport ? '' : 'disabled')}`;
  } else {
    field = `<label class="wiki-composer-drop" data-rich-drop>
        <strong>파일 선택 또는 끌어놓기</strong><span>PDF · DOCX · Markdown · HTML · TXT · 이미지</span>
        <input type="file" multiple data-rich-file accept=".pdf,.docx,.md,.markdown,.html,.htm,.txt,.png,.jpg,.jpeg,.webp,.gif" />
      </label>
      <div class="wiki-import-folder">${button('markdown-folder', '폴더 선택', 'class="secondary"')}<span>파일마다 Wiki 초안을 만듭니다.</span></div>`;
  }
  return `<section class="wiki-composer-import">
    <div class="wiki-composer-methods" role="tablist" aria-label="가져오기 방식">${tabs}</div>
    <div class="wiki-composer-import-panel" id="wiki-import-panel" role="tabpanel" aria-labelledby="wiki-import-tab-${method}">${field}</div>
  </section>`;
}

// All authoring routes share the same bounded editor and save action.
function renderWikiWorkspace(s) {
  const { esc, session, busy, error } = s;
  const pages = session?.draft?.items || [];
  const reviewing = session?.state === 'reviewing';
  const input = session?.state === 'input_review';
  const manual = s.manualDraft;
  const draft = manual || (input ? {title:session.title, body:session.draft.body, ...s.inputDraft} : s.item);
  const editing = draft && (manual || input || reviewing) && !busy;
  const included = pages.filter((page) => page.included !== false);
  const fields = manual ? 'data-wiki-draft-field' : input ? 'data-wiki-input-field' : 'data-rich-field';
  const collection = session?.collectionPath || manual?.collectionPath || s.importCollectionPath || 'wiki';
  const collectionLabel = collection === 'wiki' ? '기본 컬렉션' : collection.replace(/^wiki\//, '').split('/').join(' / ');
  const panel = s.qualityOpen ? 'quality' : s.sourceVisible && session ? 'source' : s.metadataOpen ? 'metadata' : s.aiOpen ? 'ai' : '';
  const warnings = input ? session?.draft?.extraction?.warnings || [] : [];
  const unresolved = input ? session?.draft?.extraction?.unresolved || [] : [];
  const issues = (session?.coverage?.issues || []).filter((issue) => !issue.code.endsWith('_confirmation_required'));
  const quality=s.itemQuality?.[draft?.id] || session?.coverage?.itemQuality?.[draft?.id];
  const nextPage=pages[pages.findIndex(page=>page.id===draft?.id)+1];
  const agentDraft=session?.draft?.compositionVersion===5 || Boolean(manual?.doc?.sizePolicy);
  const hasQuality=Boolean(manual?.doc?.sizePolicy) || reviewing && [3,4,5].includes(session?.draft?.compositionVersion);
  const extractionIssues=session?.coverage?.qualityReport?.extractionIssues || [];
  const qualityNotice=hasQuality ? '<div data-wiki-quality-summary aria-live="polite">'+renderQualitySummary(quality,draft,agentDraft)+'</div>'+
    (reviewing && agentDraft && session?.draft?.generationComplete===false ? '<p class="wiki-composer-notice">크기 미확인 · 내용을 줄이거나 최초 모델로 다시 측정하세요.</p>' : '')+
    (s.rechecking ? '<p role="status">원문 대조 중입니다. 편집과 저장을 계속할 수 있습니다.</p>' : '')+
    (extractionIssues.length ? `<details class="wiki-composer-notice"><summary>원문 전체 · 추출 확인 ${extractionIssues.length}건</summary>${extractionIssues.map(issue=>`<p>${esc(typeof issue==='string' ? issue : issue.reason || issue.message || issue.code)}</p>`).join('')}</details>` : '') : '';
  const issueLabels = {empty_title:'제목을 입력하세요.', empty_page:'본문을 입력하세요.', page_too_large:'문서가 너무 깁니다. 내용을 줄이거나 여러 Wiki로 나눠주세요.', wiki_token_limit:'편집한 문서가 20,000토큰 이내인지 확인할 수 없습니다. 내용을 줄이거나 AI로 다시 생성하세요.', no_pages_selected:'저장할 Wiki를 선택하세요.'};
  let content = '', actions = '', editorActions = '', headerActions = '', heading = '', note = '';
  const previousDrafts=(session?.draft?.previousCompletedWikis || []).map((wiki,index)=>`<details><summary>이전 작성 조건의 초안 · ${esc(wiki.title)}</summary><button type="button" class="secondary" data-rich-previous-completed="${index}">이전 초안 편집</button><pre>${esc(wiki.body)}</pre></details>`).join('');
  if (busy) {
    heading = s.savingWiki ? 'Wiki 저장 중' : s.rechecking ? '원문 대조 중' : s.downloadId || !session?.snapshotId ? '자료 준비 중' : 'Wiki 초안 작성 중';
    if (!s.savingWiki) {
      content = `<section class="wiki-composer-state wiki-composer-scroll">
        ${s.batchProgress?.total > 1 ? `<p>자료 ${s.batchProgress.current} / ${s.batchProgress.total}</p>` : ''}
        <p data-rich-progress role="status">${esc(session?.activity?.phase || '')}</p>
        ${s.rechecking ? '' : `<p data-rich-completed-count>${esc(generationCountLabel(session))}</p>`}
        ${session?.draft?.completedWikis?.length ? `<details><summary>완료한 초안 목록</summary><ul>${session.draft.completedWikis.map(wiki=>`<li>${esc(wiki.title)}</li>`).join('')}</ul></details>` : ''}
        <div data-rich-activity>${renderGenerationActivity(session?.activity,true)}</div></section>`;
      note = '창을 닫아도 작업은 계속됩니다.';
      actions = button('cancel','작업 중지','class="secondary"');
    }
  } else if (editing) {
    heading = manual?.doc || session?.targetWiki ? 'Wiki 편집' : manual ? '새 Wiki' : input ? '가져온 내용 확인' : agentDraft ? 'Wiki 초안' : 'Wiki 검토';
    if (manual && !manual.doc) headerActions = button('import-entry','가져오기','class="secondary"');
    const list = reviewing && pages.length > 1 ? `<nav class="wiki-composer-pages" aria-label="Wiki 초안 목록">${pages.map((page, index) => `<button type="button" class="secondary" data-rich-item="${esc(page.id)}" aria-current="${page.id === draft.id ? 'page' : 'false'}"><span>${index + 1}. ${esc(page.title || '제목 없음')}</span><small data-wiki-quality-item="${esc(page.id)}">${hasQuality ? qualityBadgeLabel(s.itemQuality?.[page.id] || session?.coverage?.itemQuality?.[page.id],page) : page.included === false ? '저장 제외' : '초안'}</small></button>`).join('')}</nav>` : '';
    const optionalTool = (action, label, key) => button(action, label,
      `class="secondary" aria-expanded="${panel === key}" aria-controls="wiki-composer-tools"`);
    const previewing = s.wikiView === 'preview';
    const bodyAction = `class="secondary" data-wiki-needs-body ${manual && !draft.body?.trim() ? 'hidden' : ''}`;
    editorActions = `<div class="wiki-composer-actions wiki-composer-edit-actions">
      <button type="button" class="secondary wiki-tools-trigger" popovertarget="wiki-writing-options">작성 도구</button>
      <div id="wiki-writing-options" class="wiki-writing-options" popover aria-label="작성 도구">
        ${optionalTool('toggle-metadata','문서 정보','metadata')}${optionalTool('toggle-ai','추가 요청','ai')}
        ${hasQuality ? optionalTool('toggle-quality',agentDraft ? '원문 대조' : '내용 검수','quality') : ''}
        ${session ? optionalTool('toggle-source','가져온 내용','source') : ''}
        ${button('entry','초안 목록','class="secondary"')}
      </div>
      ${button(previewing ? 'edit' : 'preview', previewing ? '편집으로' : '미리보기', previewing ? 'class="secondary" aria-pressed="true"' : bodyAction)}
      ${input ? '' : button(manual ? 'generate-manual' : 'regenerate','AI로 정리',bodyAction)}
    </div>`;
    const extraction = (warnings.length || unresolved.length ? `<details class="wiki-composer-notice" open><summary>가져온 내용 확인</summary>${warnings.map((warning) => `<p>${esc(warning)}</p>`).join('')}${unresolved.map((image) => `<label>${esc(image.alt || '이미지')} · ${esc(image.reason)}<input type="file" accept="image/*" data-rich-resolve="${esc(image.occurrenceId)}" /></label>`).join('')}<label class="wiki-composer-check"><input type="checkbox" data-rich-extraction-accept ${s.accepted ? 'checked' : ''} />변환 내용을 확인했습니다.</label></details>` : '')+qualityNotice;
    let panelContent = '';
    if (panel === 'quality') panelContent = '<div data-wiki-quality-panel>'+renderQualityPanel({item:draft,quality,source:s.qualitySource,rechecking:s.rechecking,agentDraft})+'</div>';
    if (panel === 'ai') panelContent = `<label><span class="sr-only">AI에 추가 요청</span><textarea data-wiki-instructions rows="4" maxlength="2000" placeholder="예: 설치 절차를 중심으로 정리해줘">${esc(s.instructions || '')}</textarea></label>${draft?.body?.includes('kb-asset:') ? `<label class="wiki-composer-check"><input type="checkbox" data-rich-image-mode ${s.imageMode !== 'off' ? 'checked' : ''} />이미지 내용도 읽기</label>` : ''}${s.undoAvailable ? button('undo-generation','AI 적용 전으로 되돌리기','class="secondary"') : ''}`;
    if (panel === 'metadata') panelContent = `<label>태그<input ${fields}="tags" value="${esc((draft?.tags || []).join(', '))}" placeholder="쉼표로 구분" /></label><label>요약<textarea ${fields}="summary" rows="4" placeholder="이 Wiki를 한두 문장으로 소개하세요.">${esc(draft?.summary || '')}</textarea></label>${reviewing && pages.length > 1 ? `<label class="wiki-composer-check"><input type="checkbox" data-rich-included ${draft?.included !== false ? 'checked' : ''} />이 Wiki 저장</label>${button('merge','다음 Wiki와 합치기',`class="secondary" ${!nextPage || draft?.included===false || nextPage.included===false ? 'disabled' : ''}`)}` : ''}<div class="wiki-composer-danger-zone">${button('discard-current','초안 버리기','class="secondary"')}</div>`;
    if (panel === 'source') panelContent = `${session?.original ? button('original','파일 내려받기','class="secondary"') : ''}<div data-rich-source-preview></div>${s.sourceBusy ? '<p role="status">불러오는 중…</p>' : ''}${s.source?.total > 20000 ? `<div class="wiki-composer-actions">${button('source-prev','이전',`class="secondary" ${!s.source.offset ? 'disabled' : ''}`)}${button('source-next','다음',`class="secondary" ${s.source.offset + 20000 >= s.source.total ? 'disabled' : ''}`)}</div>` : ''}`;
    if (panel === 'source') panelContent += previousDrafts;
    const panelTitle = {quality:agentDraft ? '원문 대조' : '내용 검수', ai:'추가 요청', metadata:'문서 정보', source:'가져온 내용'}[panel];
    content = `${list}${hasQuality && !agentDraft ? `<p class="wiki-quality-total" data-wiki-quality-total>전체 저장 대상 ${included.length}개 · 확인 필요 ${included.filter(p=>(s.itemQuality?.[p.id] || session?.coverage?.itemQuality?.[p.id])?.status!=='reviewed').length}개</p>` : ''}<div class="wiki-composer-workspace ${panel ? 'has-tools' : ''}"><section class="wiki-composer-editor wiki-composer-scroll" aria-label="Wiki 본문 편집"><label class="wiki-composer-title"><span class="sr-only">Wiki 제목</span><input ${fields}="title" value="${esc(draft.title || '')}" placeholder="제목" maxlength="600" ${s.fieldErrors?.title ? 'aria-invalid="true" aria-describedby="wiki-title-error"' : ''} />${s.fieldErrors?.title ? `<span class="wiki-field-error" id="wiki-title-error">${esc(s.fieldErrors.title)}</span>` : ''}</label>${extraction}<div class="wiki-composer-body">${s.wikiView === 'preview' ? '<div data-rich-preview class="wiki-composer-preview wiki-composer-scroll" role="region" aria-label="Wiki 미리보기" tabindex="0"></div>' : `<label class="wiki-composer-body-label"><span class="sr-only">Wiki 본문</span><textarea ${fields}="body" ${s.fieldErrors?.body ? 'aria-invalid="true" aria-describedby="wiki-body-error"' : ''} spellcheck="false" placeholder="본문을 작성하세요.">${esc(draft.body || '')}</textarea>${s.fieldErrors?.body ? `<span class="wiki-field-error" id="wiki-body-error">${esc(s.fieldErrors.body)}</span>` : ''}</label>`}</div>${issues.filter((issue) => !issue.itemId || issue.itemId === draft.id).map((issue) => `<p class="wiki-composer-notice" role="alert">${esc(issueLabels[issue.code] || issue.code)}</p>`).join('')}</section><aside id="wiki-composer-tools" class="wiki-composer-tools ${panel === 'source' ? 'wiki-composer-reference' : ''}" ${panel ? '' : 'hidden'} aria-label="${panelTitle || '작성 도구'}"><div class="wiki-composer-tools-heading"><h3>${panelTitle || ''}</h3>${button('close-tools','본문으로','class="secondary" aria-label="도구 닫고 본문으로 돌아가기"')}</div><div class="wiki-composer-tools-body wiki-composer-scroll">${panelContent}</div></aside></div>`;
    const needsConfirmation = input && (warnings.length || unresolved.length) && !s.accepted;
    const saveLabel = input ? 'Wiki 생성' : reviewing && pages.length > 1 ? `${included.length}개 Wiki 저장` : 'Wiki 저장';
    actions = (s.remainingDocuments ? button('next-document',`다음 자료 (${s.remainingDocuments}개)`,'class="secondary"') : '')
      + button(manual ? 'save-manual' : input ? 'save-input' : 'apply', saveLabel,
        `class="wiki-composer-save" ${needsConfirmation || reviewing && !included.length ? 'disabled' : ''}`);
    const status = s.draftStorageError || s.statusLabel;
    note = status === error ? '' : status || '';
  } else if (session?.state === 'committed') {
    heading = 'Wiki를 저장했습니다';
    const paths = (session.receipt?.paths || []).filter(path => path.startsWith('wiki/'));
    content = `<section class="wiki-composer-state"><div class="wiki-composer-resume">${paths.map(path =>
      `<button type="button" class="secondary" data-rich-open="${esc(path)}">${esc(pages.find(page => page.path === path)?.title || (paths.length === 1 && session.title) || path.split('/').pop())}</button>`).join('')}</div></section>`;
    actions = (s.remainingDocuments ? button('next-document',`다음 자료 (${s.remainingDocuments}개)`,'class="secondary"') : '') + button('new','새 Wiki','class="secondary"') + button('close','완료');
  } else if (session) {
    heading = '이어서 작성';
    content = `<section class="wiki-composer-state">${session.title ? `<p>${esc(session.title)}</p>` : ''}${session.error ? `<p role="alert">${esc(s.readableError(session.error))}</p>` : ''}${previousDrafts}${session?.draft?.activeWiki ? `<details><summary>작성 중 보관된 내용 · ${esc(session.draft.activeWiki.title)}</summary><pre>${esc(session.draft.activeWiki.body)}</pre></details>` : ''}${session.draft?.extraction?.imageCount ? `<label class="wiki-composer-check"><input type="checkbox" data-rich-image-mode ${s.imageMode !== 'off' ? 'checked' : ''} />이미지 내용도 읽기</label><p>끄면 이미지 파일은 유지하지만 이미지 안의 내용은 검수할 수 없습니다.</p>` : ''}${(session.draft?.completedWikis || []).map((wiki,index) => `<details><summary>보관된 작성 내용 · ${esc(wiki.title)}</summary><p>완료분을 별도 초안으로 엽니다. 원래 작업은 이어서 진행할 수 있습니다.</p><button type="button" class="secondary" data-rich-completed="${index}">완료한 초안 편집</button><pre>${esc(wiki.body)}</pre></details>`).join('')}</section>`;
    actions = button('discard','초안 버리기','class="secondary"') + button('resume','이어서 진행');
  } else if (s.showImportEntry) {
    heading = '자료 가져오기';
    content = renderImportForm(s);
    headerActions = button('import-back','편집기로','class="secondary" aria-label="편집기로 돌아가기"');
  } else {
    const unfinished = (s.sessions || []).filter((row) => !['committed','discarded'].includes(row.state));
    heading = '초안 목록';
    content = `<section class="wiki-composer-state"><div class="wiki-composer-resume">${(s.savedDrafts || []).map((draft) => `<button class="secondary" type="button" data-wiki-resume-draft="${esc(draft.key)}">${esc(draft.title || '제목 없는 Wiki')}</button>`).join('')}${unfinished.map((row) => `<button class="secondary" type="button" data-rich-session="${esc(row.id)}">${esc(row.title)}</button>`).join('')}${!s.savedDrafts?.length && !unfinished.length ? '<p>보관된 초안이 없습니다.</p>' : ''}</div></section>`;
    actions = button('new-manual','새 Wiki 작성');
  }
  const footer = actions || note ? `<footer class="wiki-composer-footer">
    ${editorActions}<span data-rich-status role="status">${esc(note)}</span><div class="wiki-composer-actions wiki-composer-primary-actions">${actions}</div>
  </footer>` : '';
  if (s.footerOnly) return footer;
  const close = session?.state === 'committed' && !busy ? '' : button('close','닫기','class="secondary" aria-label="창 닫기"');
  return `<header class="wiki-composer-header">
    <div class="wiki-composer-heading"><h2 id="wiki-composer-heading" tabindex="-1" ${busy && !s.savingWiki ? 'data-rich-progress-title' : ''}>${heading}</h2>
      ${editing || s.showImportEntry && !session && !busy ? `<p title="${esc(collectionLabel)}">${esc(collectionLabel)}</p>` : ''}</div>
    <div class="wiki-composer-actions">${headerActions}${close}</div></header>
    ${error ? `<p class="wiki-composer-error" role="alert">${esc(error)}</p>` : ''}
    <div class="wiki-composer-content ${editing ? 'is-editing' : ''}">${content}</div>${footer}`;
}

module.exports = {renderWikiWorkspace};
