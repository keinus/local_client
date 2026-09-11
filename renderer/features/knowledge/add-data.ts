const ADD_DATA_MODES = Object.freeze(['files', 'paste', 'url', 'markdown_folder', 'kb_zip', 'blank_wiki']);
const ADD_DATA_STEPS = Object.freeze(['select', 'review', 'organize', 'wiki_review', 'progress', 'result']);
const SUPPORTED_TEXT_FILE_RE = /\.(?:md|markdown|txt)$/i;
const SUPPORTED_DOCUMENT_FILE_RE = /\.(?:pdf|docx|png|jpe?g|webp|gif)$/i;
const ADD_DATA_MODE_DETAILS = {
  files: { label: '파일', description: '문서 · 텍스트 · 이미지', icon: 'file' },
  paste: { label: '붙여넣기', description: 'Word 이미지 · 텍스트', icon: 'paste' },
  url: { label: '인터넷 주소', description: '공개 웹 문서 · 파일 URL', icon: 'link' },
  markdown_folder: { label: 'Markdown 폴더', description: '폴더 구조와 링크 유지', icon: 'folder' },
  kb_zip: { label: 'KB ZIP', description: '백업에서 복원', icon: 'archive' },
  blank_wiki: { label: '직접 작성', description: '빈 Wiki에서 시작', icon: 'edit' }
};

function addDataIcon(name) {
  const paths = {
    link: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    paste: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2"/>',
    folder: '<path d="M20 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2Z"/>',
    archive: '<rect x="3" y="3" width="18" height="4" rx="1"/><path d="M5 7v13a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7M10 11h4"/>',
    edit: '<path d="m16 3 5 5M3 21l5-1L21 7a2.1 2.1 0 0 0-5-5L3 15zM13 21h8"/>',
    upload: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M12 18v-7m-4 4 4-4 4 4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.01"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    warning: '<path d="m12 3 10 18H2zM12 9v5m0 3v.01"/>',
    progress: '<path d="M12 3a9 9 0 1 1-9 9"/>'
  };
  return `<svg class="knowledge-add-data-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.file}</svg>`;
}

function createKnowledgeAddData(dependencies: any = {}) {
  const { state = {}, esc = String, escAttr = String, slugifyClient = String } = dependencies;
  let nextCandidateId = 0;
  let fileReadSequence = 0;

  function initialState(mode = 'files') {
    return {
      open: true,
      step: 'select',
      mode: ADD_DATA_MODES.includes(mode) ? mode : 'files',
      candidates: [],
      paste: { title: '', bodyMarkdown: '', tags: [], included: true },
      readingFiles: false,
      organization: 'wiki_draft',
      generation: 'rewrite',
      grouping: 'per_source',
      combinedTitle: '',
      changeSetIds: [],
      changeSetResults: {},
      resultPaths: [],
      jobId: '',
      error: '',
      busy: false,
      returnFocusSelector: '[data-knowledge-add-data]'
    };
  }

  function active() {
    if (!state.knowledgeAddData) state.knowledgeAddData = initialState();
    return state.knowledgeAddData;
  }

  function open(mode = 'files') {
    const current = state.knowledgeAddData;
    if (current) current.open = true;
    else state.knowledgeAddData = initialState(mode);
    return state.knowledgeAddData;
  }

  function close() {
    active().open = false;
    return active();
  }

  function setMode(mode) {
    if (!ADD_DATA_MODES.includes(mode)) throw new Error(`unsupported_add_data_mode:${mode}`);
    fileReadSequence += 1;
    active().readingFiles = false;
    active().mode = mode;
    active().step = 'select';
    active().error = '';
    return active();
  }

  async function readFiles(files) {
    const flow = active();
    const sequence = ++fileReadSequence;
    flow.readingFiles = true;
    const rows = await Promise.all(Array.from(files || []).map(async (file: any, index) => {
      const name = String(file?.name || `file-${index + 1}`);
      const base = { id: `file-${++nextCandidateId}`, name, title: name.replace(/\.[^.]+$/, ''), bodyMarkdown: '', tags: [], included: false, file };
      if (SUPPORTED_DOCUMENT_FILE_RE.test(name)) {
        return { ...base, rich: true, included: file.size > 0, status: file.size > 0 ? 'ready' : 'empty' };
      }
      if (!SUPPORTED_TEXT_FILE_RE.test(name)) {
        return { ...base, status: 'unsupported' };
      }
      try {
        const bodyMarkdown = String(await file.text());
        return { ...base, bodyMarkdown, included: Boolean(bodyMarkdown.trim()), status: bodyMarkdown.trim() ? 'ready' : 'empty' };
      } catch {
        return { ...base, status: 'unreadable' };
      }
    }));
    if (state.knowledgeAddData !== flow || sequence !== fileReadSequence) return rows;
    flow.candidates = [...flow.candidates, ...rows.filter((row) => !flow.candidates.some((existing) => existing.name === row.name && existing.bodyMarkdown === row.bodyMarkdown && existing.status === row.status && (!row.rich || existing.file === row.file)))];
    flow.mode = 'files';
    flow.readingFiles = false;
    return rows;
  }

  function removeCandidate(id) {
    active().candidates = active().candidates.filter((row) => row.id !== id);
    return active().candidates;
  }

  function setPasteDraft(input) {
    active().paste = {
      included: active().paste.included !== false,
      title: String(input?.title || ''),
      bodyMarkdown: String(input?.bodyMarkdown || ''),
      tags: Array.isArray(input?.tags) ? input.tags : []
    };
    return active().paste;
  }

  function reviewRows(existingSources) {
    const candidates = active().mode === 'paste'
      ? [{ id: 'paste', name: active().paste.title, ...active().paste, included: active().paste.included !== false, status: active().paste.bodyMarkdown.trim() ? 'ready' : 'empty' }]
      : active().candidates;
    return candidates.map((candidate) => {
      if (!['ready', 'duplicate'].includes(candidate.status)) return candidate;
      const slug = slugifyClient(candidate.title || candidate.name || 'source');
      const duplicate = (Array.isArray(existingSources) ? existingSources : []).find((row) => {
        const titleMatch = String(row.title || '').trim().toLocaleLowerCase('ko') === String(candidate.title || '').trim().toLocaleLowerCase('ko');
        return titleMatch || String(row.path || '') === `raw/${slug}.md`;
      });
      return duplicate ? { ...candidate, included: false, status: 'duplicate', duplicatePath: duplicate.path } : candidate;
    });
  }

  function setCandidateIncluded(id, included) {
    if (active().mode === 'paste' && id === 'paste') active().paste.included = Boolean(included);
    active().candidates = active().candidates.map((row) => row.id === id ? { ...row, included: Boolean(included) } : row);
    return active().candidates;
  }

  function goTo(step) {
    if (!ADD_DATA_STEPS.includes(step)) throw new Error(`unsupported_add_data_step:${step}`);
    active().step = step;
    active().busy = false;
    active().error = '';
    return active();
  }

  function back() {
    if (active().mode === 'markdown_folder') return goTo('select');
    const order = ['select', 'review', 'organize', 'wiki_review'];
    const index = Math.max(0, order.indexOf(active().step));
    return goTo(order[Math.max(0, index - 1)]);
  }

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

  function setOrganization(value) {
    active().organization = value === 'source_only' ? 'source_only' : 'wiki_draft';
    return active().organization;
  }

  function setGrouping(value) {
    active().grouping = value === 'combined' ? 'combined' : 'per_source';
    return active().grouping;
  }

  function setCombinedTitle(value) {
    active().combinedTitle = String(value || '').trim();
    return active().combinedTitle;
  }

  function rememberChangeSetResult(id, status, paths = []) {
    const key = String(id || '').trim();
    if (!key) return active().changeSetResults;
    active().changeSetResults = {
      ...(active().changeSetResults || {}),
      [key]: { status: String(status || ''), paths: Array.isArray(paths) ? paths.filter(Boolean) : [] }
    };
    return active().changeSetResults;
  }

  function renderModeButton(mode) {
    const selected = active().mode === mode;
    const { label, description, icon } = ADD_DATA_MODE_DETAILS[mode];
    return `<button type="button" class="knowledge-add-data-mode ${selected ? 'active' : ''}" data-knowledge-add-data-mode="${escAttr(mode)}" aria-pressed="${selected ? 'true' : 'false'}" aria-controls="knowledgeAddDataInput">${addDataIcon(icon)}<span class="knowledge-add-data-mode-copy"><strong>${esc(label)}</strong><span>${esc(description)}</span></span></button>`;
  }

  function renderSectionHeading(title, description) {
    return `<div class="knowledge-add-data-section-head"><h3 tabindex="-1" data-knowledge-add-data-step-title>${esc(title)}</h3><p>${esc(description)}</p></div>`;
  }

  function renderHint(text, warning = false) {
    return `<p class="knowledge-add-data-hint ${warning ? 'is-warning' : ''}">${addDataIcon(warning ? 'warning' : 'info')}<span>${esc(text)}</span></p>`;
  }

  function candidateStatus(row) {
    if (row.status === 'ready') return row.included ? '추가 가능' : '선택 해제';
    if (row.status === 'duplicate') return '이미 있는 자료';
    if (row.status === 'unsupported') return '지원하지 않는 형식';
    if (row.status === 'unreadable') return '파일을 읽지 못했습니다';
    return '내용이 없는 파일';
  }

  function renderSelectedFiles(flow) {
    if (!flow.candidates.length) return '';
    return `<div class="knowledge-add-data-file-list" aria-label="선택한 파일"><div class="knowledge-add-data-list-head"><strong>선택한 파일</strong><span>${flow.candidates.length}개</span></div>${flow.candidates.map((row) => `
      <div class="knowledge-add-data-file-row ${row.status === 'ready' ? '' : 'is-warning'}">
        ${addDataIcon(row.status === 'ready' ? 'file' : 'warning')}
        <div><strong title="${escAttr(row.name)}">${esc(row.name)}</strong><span>${esc(row.status === 'ready' ? row.rich ? `${Math.ceil(row.file.size / 1024).toLocaleString('ko-KR')} KB · 원문과 이미지 확인` : `${row.bodyMarkdown.length.toLocaleString('ko-KR')}자` : candidateStatus(row))}</span></div>
        <button type="button" class="secondary knowledge-add-data-icon-button" data-knowledge-remove-add-data-file="${escAttr(row.id)}" aria-label="${escAttr(row.name)} 제거" title="파일 제거">${addDataIcon('close')}</button>
      </div>`).join('')}</div>`;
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
    let inputHtml = '';
    if (flow.mode === 'files') {
      inputHtml = `${renderSectionHeading('파일 가져오기', '여러 파일을 선택한 뒤 보관 방식과 Wiki 생성 방식을 정하세요.')}
        <label class="knowledge-add-data-dropzone ${flow.candidates.length ? 'has-files' : ''}" data-knowledge-add-data-dropzone>
          <input class="knowledge-add-data-file-input" type="file" data-knowledge-add-data-files accept=".pdf,.docx,.md,.markdown,.txt,.png,.jpg,.jpeg,.webp,.gif" multiple aria-label="파일 선택" aria-describedby="knowledgeAddDataFormats" ${flow.readingFiles ? 'disabled' : ''} />
          ${addDataIcon('upload')}<strong>${flow.readingFiles ? '파일을 읽고 있습니다.' : flow.candidates.length ? '파일을 더 추가하세요' : '파일을 여기에 놓으세요'}</strong><span>또는 클릭하여 파일 선택</span><small id="knowledgeAddDataFormats">PDF · DOCX · Markdown · TXT · PNG · JPEG · WebP · GIF</small>
        </label>
        ${renderSelectedFiles(flow)}
        ${renderHint('원본을 보관하거나 Wiki 초안으로 정리할 수 있습니다.')}`;
    } else if (['paste', 'url'].includes(flow.mode) && dependencies.renderDocumentEntry) {
      inputHtml = dependencies.renderDocumentEntry(flow.mode);
    } else if (flow.mode === 'paste') {
      inputHtml = `${renderSectionHeading('텍스트 붙여넣기', '메모나 복사한 내용을 새로운 자료로 추가하세요.')}
        <div class="knowledge-add-data-paste">
          <div class="knowledge-add-data-field-grid">
          <label class="field"><span>제목 <small>필수</small></span><input data-knowledge-add-data-paste-title value="${escAttr(flow.paste.title)}" placeholder="나중에 찾기 쉬운 제목" required /></label>
          <label class="field"><span>태그 <small>선택</small></span><input data-knowledge-add-data-paste-tags value="${escAttr(flow.paste.tags.join(', '))}" placeholder="예: 리서치, 회의록" aria-describedby="knowledgeAddDataTagsHint" /><small id="knowledgeAddDataTagsHint">쉼표로 구분해 입력하세요.</small></label>
          </div>
          <label class="field"><span class="knowledge-add-data-field-label">본문 <small>필수</small><output data-knowledge-add-data-character-count>${flow.paste.bodyMarkdown.length.toLocaleString('ko-KR')}자</output></span><textarea data-knowledge-add-data-paste-body placeholder="텍스트 또는 Markdown을 붙여넣으세요." required>${esc(flow.paste.bodyMarkdown)}</textarea></label>
        </div>`;
    } else if (flow.mode === 'markdown_folder') {
      inputHtml = `${renderSectionHeading('Markdown 폴더 가져오기', '폴더에 모아 둔 문서를 한 번에 Wiki로 가져오세요.')}${renderFolderFields()}`;
    } else if (flow.mode === 'kb_zip') {
      inputHtml = `${renderSectionHeading('KB 백업 복원', '내보낸 KB ZIP 파일에서 지식을 다시 가져오세요.')}<div class="knowledge-add-data-entry-summary">${addDataIcon('archive')}<h4>Source와 Wiki를 함께 복원</h4><p>원문, Wiki 문서와 연결 정보를 백업에서 가져옵니다.</p><span>Private Archive에서 내보낸 .zip 파일</span></div>${renderHint('같은 경로의 문서는 백업 내용으로 덮어씁니다.', true)}`;
    } else {
      inputHtml = `${renderSectionHeading('새 Wiki 직접 작성', '빈 문서에서 나만의 지식을 작성하세요.')}<div class="knowledge-add-data-entry-summary">${addDataIcon('edit')}<h4>생각을 바로 기록하세요</h4><p>제목과 본문을 자유롭게 작성하는 Wiki 편집기를 엽니다.</p><span>작성한 문서는 저장할 때 KB에 추가됩니다.</span></div>`;
    }
    return `<div class="knowledge-add-data-selection"><nav class="knowledge-add-data-methods" aria-label="자료 추가 방식"><p>추가 방식</p><div class="knowledge-add-data-mode-grid">${ADD_DATA_MODES.map(renderModeButton).join('')}</div></nav><div class="knowledge-add-data-input" id="knowledgeAddDataInput">${inputHtml}${dependencies.renderImportHistory?.() || ''}</div></div>`;
  }

  function renderCandidateRows(context) {
    const rows = reviewRows(context.existingSources || []);
    const included = rows.filter((row) => row.status === 'ready' && row.included).length;
    const excluded = rows.filter((row) => row.status !== 'ready').length;
    return `${renderSectionHeading('추가할 내용을 확인하세요', '선택한 자료만 다음 단계에서 저장합니다.')}<div class="knowledge-add-data-review-summary"><strong>${included}개 선택</strong><span>전체 ${rows.length}개${excluded ? ` · 추가할 수 없는 자료 ${excluded}개` : ''}</span></div><div class="knowledge-add-data-candidates">${rows.map((row) => `
      <article class="knowledge-add-data-candidate status-${escAttr(row.status)} ${row.included ? 'is-included' : ''}">
        <div class="knowledge-add-data-candidate-head"><label><input type="checkbox" data-knowledge-add-data-candidate="${escAttr(row.id)}" ${row.included ? 'checked' : ''} ${row.status === 'ready' ? '' : 'disabled'} />${addDataIcon('file')}<strong>${esc(row.title || row.name)}</strong></label><span class="knowledge-add-data-candidate-status">${esc(candidateStatus(row))}</span></div>
        ${row.status === 'duplicate' ? `<p class="knowledge-add-data-candidate-reason">같은 제목이나 경로의 Source가 있어 제외했습니다. <span>${esc(row.duplicatePath || '')}</span></p>` : ''}
        ${row.bodyMarkdown ? `<p class="knowledge-add-data-candidate-preview">${esc(row.bodyMarkdown.replace(/\s+/g, ' ').slice(0, 180))}</p>` : ''}
      </article>`).join('') || '<p class="empty-note">확인할 자료가 없습니다.</p>'}</div>`;
  }

  function renderStepBody(flow, context) {
    if (flow.step === 'select') return renderSelection(flow);
    if (flow.step === 'review') return renderCandidateRows(context);
    if (flow.step === 'organize') {
      if (flow.mode === 'markdown_folder') {
        const folderName = String(state.wikiImportFolderPath || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();
        const destination = state.wikiImportTargetMode === 'custom' ? state.wikiImportTargetPath : `wiki/${folderName || 'imports'}`;
        const policy = { skip: '기존 문서 유지', overwrite: '덮어쓰기', rename: '새 이름으로 가져오기' }[state.wikiImportConflictPolicy || 'skip'];
        return `${renderSectionHeading('가져오기 설정을 확인하세요', '선택한 폴더의 Markdown 문서를 Wiki에 추가합니다.')}<dl class="knowledge-add-data-import-summary"><div><dt>선택한 폴더</dt><dd>${esc(state.wikiImportFolderPath || '')}</dd></div><div><dt>저장 위치</dt><dd>${esc(destination)}</dd></div><div><dt>같은 경로의 문서</dt><dd>${esc(policy)}</dd></div></dl>${renderHint('폴더 구조와 문서 링크를 유지하여 Wiki로 가져옵니다.')}`;
      }
      const count = reviewRows(context.existingSources || []).filter((row) => row.included && row.status === 'ready').length;
      return `${renderSectionHeading('자료를 어떻게 정리할까요?', `선택한 ${count}개 자료의 보관 방식과 저장 단위를 정하세요.`)}
        <fieldset class="knowledge-add-data-organization"><legend>보관 방식</legend>
          <label class="knowledge-add-data-choice"><input type="radio" name="knowledgeAddDataOrganization" value="source_only" data-knowledge-add-data-organization ${flow.organization === 'source_only' ? 'checked' : ''} /><span><strong>Source만 보관</strong><span>원문을 저장하고 필요할 때 Wiki로 정리합니다.</span></span></label>
          <label class="knowledge-add-data-choice"><input type="radio" name="knowledgeAddDataOrganization" value="wiki_draft" data-knowledge-add-data-organization ${flow.organization === 'wiki_draft' ? 'checked' : ''} /><span><strong>Wiki 초안 만들기</strong><span>원문을 보관하고 AI가 정리한 초안을 검토합니다.</span></span></label>
        </fieldset>
        ${flow.organization === 'wiki_draft' ? `<fieldset class="knowledge-add-data-organization"><legend>Wiki 생성 방식</legend>
          <label class="knowledge-add-data-choice"><input type="radio" name="knowledgeAddDataGeneration" value="rewrite" data-knowledge-add-data-generation ${flow.generation !== 'split' ? 'checked' : ''} /><span><strong>AI로 정리</strong><span>내용을 정리한 Wiki 초안을 검토합니다.</span></span></label>
          <label class="knowledge-add-data-choice"><input type="radio" name="knowledgeAddDataGeneration" value="split" data-knowledge-add-data-generation ${flow.generation === 'split' ? 'checked' : ''} /><span><strong>원문을 나누어 Wiki 만들기</strong><span>원문을 보존하고 다음 단계에서 분할 기준과 크기를 선택합니다.</span></span></label>
        </fieldset>` : ''}
        <fieldset class="knowledge-add-data-grouping"><legend>저장 단위</legend><div class="knowledge-add-data-field-grid">
          <label class="knowledge-add-data-choice"><input type="radio" name="knowledgeAddDataGrouping" value="per_source" data-knowledge-add-data-grouping ${flow.grouping === 'per_source' ? 'checked' : ''} /><span><strong>자료별로 저장</strong><span>각 자료를 개별 Source로 보관</span></span></label>
          <label class="knowledge-add-data-choice"><input type="radio" name="knowledgeAddDataGrouping" value="combined" data-knowledge-add-data-grouping ${flow.grouping === 'combined' ? 'checked' : ''} /><span><strong>하나로 묶기</strong><span>모든 내용을 하나의 Source로 보관</span></span></label>
        </div>${flow.grouping === 'combined' ? `<label class="field knowledge-add-data-combined-field"><span>묶음 제목 <small>필수</small></span><input data-knowledge-add-data-combined-title value="${escAttr(flow.combinedTitle || '')}" placeholder="함께 보관할 자료의 제목" required /></label>` : ''}</fieldset>
        ${renderHint(flow.organization === 'wiki_draft' ? flow.generation === 'split' ? '다음 단계에서 원문을 확인하고 분할 기준과 크기를 선택합니다.' : '만들어진 Wiki 초안은 다음 단계에서 검토하고 반영합니다.' : '저장한 자료는 KB의 Source 목록에서 확인할 수 있습니다.')}`;
    }
    if (flow.step === 'wiki_review') {
      const recoveryHtml = flow.error
        ? `<p class="notice danger" role="alert">${esc(flow.error)}</p>${renderResultPaths(flow.resultPaths)}`
        : '';
      return `${renderSectionHeading('Wiki 초안을 검토하세요', '내용을 확인하고 반영하면 KB에 저장됩니다.')}${recoveryHtml}${context.reviewHtml || '<p class="empty-note">검토할 Wiki 변경안이 없습니다.</p>'}`;
    }
    if (flow.step === 'progress') {
      const progressStatusHtml = flow.mode === 'markdown_folder'
        ? context.importStatusHtml
        : flow.mode === 'kb_zip'
          ? context.kbStatusHtml
          : '';
      return `<div class="knowledge-add-data-progress" role="status" aria-live="polite"><div class="knowledge-add-data-state-icon is-processing">${addDataIcon('progress')}</div><h3 tabindex="-1" data-knowledge-add-data-step-title>자료를 처리하고 있습니다.</h3><p>잠시만 기다려 주세요. 창을 닫아도 작업은 계속됩니다.</p>${progressStatusHtml || ''}${flow.error ? `<p class="notice danger">${esc(flow.error)}</p>` : ''}</div>`;
    }
    return `<div class="knowledge-add-data-result" role="status"><div class="knowledge-add-data-state-icon ${flow.error ? 'is-error' : 'is-success'}">${addDataIcon(flow.error ? 'warning' : 'check')}</div><h3 tabindex="-1" data-knowledge-add-data-step-title>${flow.error ? '처리를 완료하지 못했습니다.' : flow.resultPaths.length ? '지식 추가 완료' : '작업 완료'}</h3>${flow.error ? `<p class="notice danger">${esc(flow.error)}</p>` : `<p>${flow.resultPaths.length ? '자료를 열어 저장된 내용을 확인해 보세요.' : '새로 저장된 문서는 없습니다.'}</p>`}${flow.resultPaths.length ? `<p>${flow.error ? '저장된 자료는 그대로 보관됩니다.' : `${flow.resultPaths.length}개 문서가 준비되었습니다.`}</p>${renderResultPaths(flow.resultPaths)}` : ''}</div>`;
  }

  function renderResultPaths(paths) {
    return `<div class="knowledge-add-data-result-paths">${paths.map((path) => `<button type="button" class="secondary" data-knowledge-open-add-data-result="${escAttr(path)}">${addDataIcon('file')}<span>${esc(path)}</span>${addDataIcon('arrow')}</button>`).join('')}</div>`;
  }

  function currentStepCanContinue(flow, context: any = {}) {
    if (flow.readingFiles || flow.busy || ['progress', 'result', 'wiki_review'].includes(flow.step)) return false;
    if (['blank_wiki', 'kb_zip'].includes(flow.mode)) return true;
    if (flow.step === 'select' && ['paste', 'url'].includes(flow.mode) && dependencies.canStartDocument) return dependencies.canStartDocument(flow.mode);
    if (flow.mode === 'markdown_folder') return Boolean(String(state.wikiImportFolderPath || '').trim()) && (state.wikiImportTargetMode !== 'custom' || Boolean(String(state.wikiImportTargetPath || '').trim()));
    if (flow.step !== 'select') {
      const included = reviewRows(context.existingSources || []).some((row) => row.status === 'ready' && row.included);
      return included && (flow.step !== 'organize' || flow.grouping !== 'combined' || Boolean(flow.combinedTitle.trim()));
    }
    if (flow.mode === 'paste') return Boolean(flow.paste.title.trim() && flow.paste.bodyMarkdown.trim());
    return flow.candidates.some((row) => row.status === 'ready' && row.included);
  }

  function actionHint(flow = active(), context: any = {}) {
    if (flow.readingFiles) return '파일을 읽고 있습니다.';
    if (flow.step === 'progress') return '창을 닫아도 작업은 계속 진행됩니다.';
    if (flow.step === 'result') return flow.error ? '안내 내용을 확인한 뒤 다시 시도할 수 있습니다.' : '계속해서 다른 자료를 추가할 수 있습니다.';
    if (flow.step === 'wiki_review') return '각 초안에서 내용을 검토한 뒤 반영하세요.';
    if (flow.mode === 'blank_wiki') return '편집기에서 문서를 작성하고 저장하세요.';
    if (flow.mode === 'kb_zip') return 'ZIP 파일을 선택하면 복원을 시작합니다.';
    if (flow.mode === 'markdown_folder') return currentStepCanContinue(flow) ? '저장 위치와 문서 처리 방식을 확인하세요.' : state.wikiImportFolderPath ? 'Wiki 저장 경로를 입력하세요.' : '먼저 가져올 폴더를 선택하세요.';
    if (flow.step === 'select') {
      if (['paste', 'url'].includes(flow.mode) && dependencies.canStartDocument) return flow.mode === 'url' ? '공개 문서 주소를 입력한 뒤 내용을 확인하세요.' : 'Word 이미지와 텍스트를 함께 가져옵니다. 제목은 자동으로 지정할 수 있습니다.';
      if (flow.mode === 'paste') return currentStepCanContinue(flow) ? '입력한 내용을 다음 단계에서 확인하세요.' : '제목과 본문을 입력하세요.';
      return currentStepCanContinue(flow) ? `${flow.candidates.length}개 파일의 내용을 확인하세요.` : flow.candidates.length ? '추가 가능한 텍스트 파일을 1개 이상 선택하세요.' : '파일을 선택하면 다음 단계로 이동할 수 있습니다.';
    }
    if (flow.step === 'organize' && flow.grouping === 'combined' && !flow.combinedTitle.trim()) return '자료를 함께 보관할 묶음 제목을 입력하세요.';
    if (flow.step === 'organize' && flow.organization === 'wiki_draft' && flow.generation === 'split') return '원문을 확인한 뒤 분할 방식과 저장할 Wiki를 정합니다.';
    return currentStepCanContinue(flow, context) ? (flow.step === 'review' ? '선택한 자료만 추가됩니다.' : flow.organization === 'source_only' ? '선택한 자료를 Source로 저장합니다.' : '원문 저장 후 Wiki 초안을 만듭니다.') : '추가할 수 있는 자료를 1개 이상 선택하세요.';
  }

  function renderStepActions(flow, context) {
    const hint = `<p class="knowledge-add-data-action-hint" data-knowledge-add-data-action-hint aria-live="polite">${esc(actionHint(flow, context))}</p>`;
    if (flow.step === 'progress') return `<footer class="knowledge-add-data-actions">${hint}<div class="knowledge-add-data-action-buttons"><button type="button" class="secondary" data-knowledge-close-add-data>백그라운드에서 계속</button></div></footer>`;
    if (flow.step === 'wiki_review') return `<footer class="knowledge-add-data-actions">${hint}<div class="knowledge-add-data-action-buttons"><button type="button" class="secondary" data-knowledge-close-add-data>나중에 검토</button></div></footer>`;
    if (flow.step === 'result') return `<footer class="knowledge-add-data-actions">${hint}<div class="knowledge-add-data-action-buttons"><button type="button" class="secondary" data-knowledge-restart-add-data>다른 자료 추가</button><button type="button" data-knowledge-close-add-data>완료</button></div></footer>`;
    if (flow.step === 'select' && ['paste', 'url'].includes(flow.mode) && dependencies.renderDocumentEntry) {
      return `<footer class="knowledge-add-data-actions">${hint}<div class="knowledge-add-data-action-buttons"><button type="button" class="secondary" data-knowledge-close-add-data>취소</button><button type="button" data-rich-action="${flow.mode}" ${currentStepCanContinue(flow, context) ? '' : 'disabled'}>내용 확인${addDataIcon('arrow')}</button></div></footer>`;
    }
    const submit = flow.step === 'organize';
    const nextLabel = submit
      ? (flow.mode === 'markdown_folder' ? '가져오기 시작' : flow.organization === 'source_only' ? 'Source 저장' : flow.generation === 'split' ? '분할 설정' : 'Wiki 초안 만들기')
      : flow.step === 'review' ? '정리 방식 선택' : { files: '내용 확인', paste: '내용 확인', markdown_folder: '설정 확인', kb_zip: 'ZIP 선택 및 복원', blank_wiki: '편집기 열기' }[flow.mode];
    return `<footer class="knowledge-add-data-actions">${hint}<div class="knowledge-add-data-action-buttons">${flow.step === 'select' ? '<button type="button" class="secondary" data-knowledge-close-add-data>취소</button>' : '<button type="button" class="secondary" data-knowledge-add-data-back>이전</button>'}<button type="button" ${submit ? 'data-knowledge-submit-add-data' : 'data-knowledge-add-data-next'} ${currentStepCanContinue(flow, context) ? '' : 'disabled'}><span>${esc(nextLabel)}</span>${addDataIcon('arrow')}</button></div></footer>`;
  }

  function renderSteps(flow) {
    const steps = (flow.mode === 'url' || flow.mode === 'paste' && flow.step === 'select') && dependencies.renderDocumentEntry
      ? [['select', '자료 선택'], ['organize', '생성 설정'], ['result', '검토 · 저장']]
      : flow.mode === 'markdown_folder' ? [['select', '폴더 선택'], ['organize', '설정 확인'], ['result', '가져오기 완료']]
      : flow.mode === 'kb_zip' ? [['select', '백업 선택'], ['result', '복원 완료']]
        : flow.mode === 'blank_wiki' ? [['select', '작성 방식'], ['result', '편집기 열기']]
          : [['select', '자료 선택'], ['review', '내용 확인'], ['organize', '정리 방식'], [flow.organization === 'source_only' ? 'result' : 'wiki_review', flow.organization === 'source_only' ? '완료' : 'Wiki 검토']];
    const current = flow.step === 'progress' ? steps.length - 1 : flow.step === 'result' ? steps.length - (flow.error ? 1 : 0) : Math.max(0, steps.findIndex(([step]) => step === flow.step));
    return `<ol class="knowledge-add-data-steps" style="--knowledge-add-step-count: ${steps.length}" aria-label="지식 추가 진행 단계">${steps.map(([_step, label], index) => `<li class="${index < current ? 'is-complete' : index === current ? 'active' : ''}" ${index === current ? 'aria-current="step"' : ''}><span class="knowledge-add-data-step-number">${index < current ? addDataIcon('check') : index + 1}</span><span>${esc(flow.step === 'progress' && index === current ? '처리 중' : label)}</span></li>`).join('')}</ol>`;
  }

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

  return {
    open,
    close,
    setMode,
    readFiles,
    removeCandidate,
    setPasteDraft,
    reviewRows,
    setCandidateIncluded,
    goTo,
    back,
    markProgress,
    markResult,
    setOrganization,
    setGrouping,
    setCombinedTitle,
    rememberChangeSetResult,
    active,
    canContinue: (context = {}) => currentStepCanContinue(active(), context),
    actionHint,
    renderWorkspace
  };
}

module.exports = { createKnowledgeAddData };
