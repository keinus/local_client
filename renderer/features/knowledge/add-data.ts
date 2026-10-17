// Folder import and archive restore share this small progress dialog.
// File, paste and URL authoring live exclusively in the Wiki workspace.
const ADD_DATA_MODES = Object.freeze(['markdown_folder', 'kb_zip']);
const ADD_DATA_STEPS = Object.freeze(['select', 'organize', 'progress', 'result']);
function addDataIcon(name) {
  const paths = {
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    folder: '<path d="M20 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2Z"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.01"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
    warning: '<path d="m12 3 10 18H2zM12 9v5m0 3v.01"/>',
  };
  return `<svg class="knowledge-add-data-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.file}</svg>`;
}
function createKnowledgeAddData(dependencies: any = {}) {
  const {state = {}, esc = String, escAttr = String} = dependencies;
  function initialState(mode = 'markdown_folder') {
    if (!ADD_DATA_MODES.includes(mode)) throw new Error('unsupported_add_data_mode:' + mode);
    return {open:true, step:'select', mode, resultPaths:[], jobId:'', error:'', busy:false, returnFocusSelector:'[data-knowledge-add-data]'};
  }
  function active() {return state.knowledgeAddData ||= initialState();}
  function open(mode = 'markdown_folder') {
    if (!ADD_DATA_MODES.includes(mode)) throw new Error('unsupported_add_data_mode:' + mode);
    if (!state.knowledgeAddData || !ADD_DATA_MODES.includes(state.knowledgeAddData.mode)) state.knowledgeAddData = initialState(mode);
    else state.knowledgeAddData.open = true;
    return active();
  }
  function close() {if (state.knowledgeAddData) state.knowledgeAddData.open = false;}
  function goTo(step) {
    if (!ADD_DATA_STEPS.includes(step)) throw new Error(`unsupported_add_data_step:${step}`);
    active().step = step;
    active().busy = false;
    active().error = '';
    return active();
  }
  function back() {return goTo('select');}
  function markProgress(input: any = {}) {
    active().step = 'progress';
    active().busy = true;
    active().error = String(input.error || '');
    return active();
  }
  function markResult(input: any = {}) {
    active().step = 'result';
    active().busy = false;
    active().resultPaths = Array.isArray(input.paths) ? input.paths.filter(Boolean) : [];
    active().error = String(input.error || '');
    return active();
  }
  function renderSectionHeading(title, description) {
    return `<div class="knowledge-add-data-section-head"><h3 tabindex="-1" data-knowledge-add-data-step-title>${esc(title)}</h3><p>${esc(description)}</p></div>`;
  }
  function renderHint(text, warning = false) {
    return `<p class="knowledge-add-data-hint ${warning ? 'is-warning' : ''}">${addDataIcon(warning ? 'warning' : 'info')}<span>${esc(text)}</span></p>`;
  }
  function renderFolderFields() {
    return `<div class="knowledge-add-data-import-entry">
      <div class="knowledge-add-data-folder-picker">${addDataIcon('folder')}<div><strong>${state.wikiImportFolderPath ? '선택한 폴더' : '가져올 폴더를 선택하세요'}</strong><span>${esc(state.wikiImportFolderPath || '하위 폴더의 Markdown 파일도 함께 가져옵니다.')}</span></div><button type="button" class="secondary" data-wiki-import-pick-folder>${state.wikiImportFolderPath ? '변경' : '폴더 선택'}</button></div>
      <div class="knowledge-add-data-field-grid">
        <label class="field"><span>저장 위치</span><select id="wikiImportTargetMode"><option value="folder_name" ${state.wikiImportTargetMode !== 'custom' ? 'selected' : ''}>폴더 이름 사용</option><option value="custom" ${state.wikiImportTargetMode === 'custom' ? 'selected' : ''}>직접 지정</option></select></label>
        <label class="field"><span>같은 경로의 문서가 있으면</span><select id="wikiImportConflictPolicy"><option value="skip" ${!state.wikiImportConflictPolicy || state.wikiImportConflictPolicy === 'skip' ? 'selected' : ''}>기존 문서 유지</option><option value="overwrite" ${state.wikiImportConflictPolicy === 'overwrite' ? 'selected' : ''}>덮어쓰기</option><option value="rename" ${state.wikiImportConflictPolicy === 'rename' ? 'selected' : ''}>새 이름으로 가져오기</option></select></label>
      </div>
      ${state.wikiImportTargetMode === 'custom' ? `<label class="field"><span>Wiki 저장 경로 <small>필수</small></span><input id="wikiImportTargetPath" value="${escAttr(state.wikiImportTargetPath || '')}" placeholder="wiki/imports" required aria-describedby="knowledgeAddDataFolderHint" /><small id="knowledgeAddDataFolderHint">wiki/ 아래의 폴더 경로를 입력하세요.</small></label>` : ''}
      ${renderHint('폴더 구조와 문서 링크를 유지하여 Wiki로 가져옵니다.')}
    </div>`;
  }
  function renderSelection(flow) {
    return flow.mode === 'markdown_folder'
      ? renderSectionHeading('Markdown 폴더 가져오기', '폴더 구조와 문서 링크를 유지하여 Wiki로 가져옵니다.') + renderFolderFields()
      : renderSectionHeading('KB 백업 복원', 'Wiki, 첨부 자료와 연결 정보를 백업에서 가져옵니다.') + renderHint('같은 경로의 문서는 백업 내용으로 덮어씁니다.', true);
  }
  function renderResultPaths(paths) {
    return `<div class="knowledge-add-data-result-paths">${paths.map((path) => `<button type="button" class="secondary" data-knowledge-open-add-data-result="${escAttr(path)}">${addDataIcon('file')}<span>${esc(path)}</span>${addDataIcon('arrow')}</button>`).join('')}</div>`;
  }
  function renderStepBody(flow, context) {
    if (flow.step === 'select') return renderSelection(flow);
    if (flow.step === 'organize') {
      const folderName = String(state.wikiImportFolderPath || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();
      const destination = state.wikiImportTargetMode === 'custom' ? state.wikiImportTargetPath : 'wiki/' + (folderName || 'imports');
      const policy = {skip:'기존 문서 유지',overwrite:'덮어쓰기',rename:'새 이름으로 가져오기'}[state.wikiImportConflictPolicy || 'skip'];
      return renderSectionHeading('가져오기 설정을 확인하세요', '선택한 Markdown 문서를 Wiki에 추가합니다.') + '<dl class="knowledge-add-data-import-summary"><div><dt>선택한 폴더</dt><dd>' + esc(state.wikiImportFolderPath) + '</dd></div><div><dt>저장 위치</dt><dd>' + esc(destination) + '</dd></div><div><dt>같은 경로의 문서</dt><dd>' + esc(policy) + '</dd></div></dl>';
    }
    if (flow.step === 'progress') return '<div role="status">' + renderSectionHeading('자료를 처리하고 있습니다.', '창을 닫아도 작업은 계속됩니다.') + (flow.mode === 'markdown_folder' ? context.importStatusHtml || '' : context.kbStatusHtml || '') + '</div>';
    return '<div role="status">' + renderSectionHeading(flow.error ? '처리를 완료하지 못했습니다.' : '작업 완료', flow.error || '저장된 문서를 열어 확인하세요.') + renderResultPaths(flow.resultPaths) + '</div>';
  }
  function currentStepCanContinue(flow) {
    if (flow.busy || ['progress','result'].includes(flow.step)) return false;
    return flow.mode === 'kb_zip' || Boolean(String(state.wikiImportFolderPath || '').trim()) && (state.wikiImportTargetMode !== 'custom' || Boolean(String(state.wikiImportTargetPath || '').trim()));
  }
  function actionHint(flow = active()) {
    if (flow.step === 'progress') return '창을 닫아도 작업은 계속 진행됩니다.';
    if (flow.step === 'result') return flow.error ? '안내를 확인하고 다시 시도하세요.' : '저장된 자료를 확인하세요.';
    return flow.mode === 'kb_zip' ? 'ZIP 파일을 선택하면 복원을 시작합니다.' : currentStepCanContinue(flow) ? '저장 위치와 문서 처리 방식을 확인하세요.' : '가져올 폴더와 저장 경로를 선택하세요.';
  }
  function renderStepActions(flow) {
    const hint = '<p class="knowledge-add-data-action-hint" data-knowledge-add-data-action-hint aria-live="polite">' + esc(actionHint(flow)) + '</p>';
    if (flow.step === 'progress' || flow.step === 'result') return '<footer class="knowledge-add-data-actions">' + hint + '<button type="button" data-knowledge-close-add-data>' + (flow.step === 'progress' ? '백그라운드에서 계속' : '완료') + '</button></footer>';
    return '<footer class="knowledge-add-data-actions">' + hint + (flow.step === 'organize' ? '<button type="button" class="secondary" data-knowledge-add-data-back>이전</button>' : '') + '<button type="button" data-knowledge-add-data-next ' + (currentStepCanContinue(flow) ? '' : 'disabled') + '>' + (flow.mode === 'kb_zip' ? 'ZIP 선택 및 복원' : flow.step === 'organize' ? '가져오기 시작' : '설정 확인') + '</button></footer>';
  }
  function renderSteps(flow) {return '<p class="knowledge-add-data-steps">' + esc(flow.mode === 'kb_zip' ? '백업 선택 → 복원' : '폴더 선택 → 설정 확인 → 가져오기') + '</p>';}
  function renderWorkspace(context: any = {}) {
    const flow = state.knowledgeAddData;
    if (!flow?.open) return '';
    return `
      <div class="knowledge-add-data-layer" data-knowledge-add-data-layer>
        <button type="button" class="knowledge-add-data-backdrop" data-knowledge-close-add-data tabindex="-1" aria-label="지식 추가 닫기"></button>
        <section class="knowledge-add-data-workspace" role="dialog" aria-modal="true" aria-labelledby="knowledgeAddDataTitle" aria-describedby="knowledgeAddDataDescription">
          <header class="knowledge-add-data-head">
            <div><h2 id="knowledgeAddDataTitle">지식 추가</h2><p id="knowledgeAddDataDescription">자료를 가져와 나만의 지식으로 정리하세요.</p></div>
            <button type="button" class="secondary knowledge-add-data-icon-button" data-knowledge-close-add-data aria-label="지식 추가 닫기" title="닫기 (Esc)">${addDataIcon('close')}</button>
          </header>
          ${renderSteps(flow)}
          <div class="knowledge-add-data-body" data-add-data-step="${escAttr(flow.step)}">${renderStepBody(flow, context)}</div>
          ${renderStepActions(flow, context)}
        </section>
      </div>
    `;
  }
  return {open,close,active,goTo,back,markProgress,markResult,canContinue:()=>currentStepCanContinue(active()),actionHint,renderWorkspace};
}
module.exports = {createKnowledgeAddData};
