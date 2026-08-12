const ADD_DATA_MODES = Object.freeze(['files', 'paste', 'markdown_folder', 'kb_zip', 'blank_wiki']);
const ADD_DATA_STEPS = Object.freeze(['select', 'review', 'organize', 'wiki_review', 'progress', 'result']);
const SUPPORTED_TEXT_FILE_RE = /\.(?:md|markdown|txt)$/i;

function createKnowledgeAddData(dependencies: any = {}) {
  const { state = {}, esc = String, escAttr = String, slugifyClient = String } = dependencies;

  function initialState(mode = 'files') {
    return {
      open: true,
      step: 'select',
      mode: ADD_DATA_MODES.includes(mode) ? mode : 'files',
      candidates: [],
      paste: { title: '', bodyMarkdown: '', tags: [] },
      organization: 'wiki_draft',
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
    state.knowledgeAddData = current
      ? { ...current, open: true }
      : initialState(mode);
    return state.knowledgeAddData;
  }

  function close() {
    active().open = false;
    return active();
  }

  function setMode(mode) {
    if (!ADD_DATA_MODES.includes(mode)) throw new Error(`unsupported_add_data_mode:${mode}`);
    active().mode = mode;
    active().step = 'select';
    active().error = '';
    return active();
  }

  async function readFiles(files) {
    const rows = await Promise.all(Array.from(files || []).map(async (file: any, index) => {
      const name = String(file?.name || `file-${index + 1}`);
      if (!SUPPORTED_TEXT_FILE_RE.test(name)) {
        return { id: `file-${index}`, name, title: name, bodyMarkdown: '', tags: [], included: false, status: 'unsupported' };
      }
      const bodyMarkdown = String(await file.text());
      return {
        id: `file-${index}-${name}`,
        name,
        title: name.replace(SUPPORTED_TEXT_FILE_RE, ''),
        bodyMarkdown,
        tags: [],
        included: Boolean(bodyMarkdown.trim()),
        status: bodyMarkdown.trim() ? 'ready' : 'empty'
      };
    }));
    active().candidates = rows;
    active().mode = 'files';
    return rows;
  }

  function setPasteDraft(input) {
    active().paste = {
      title: String(input?.title || ''),
      bodyMarkdown: String(input?.bodyMarkdown || ''),
      tags: Array.isArray(input?.tags) ? input.tags : []
    };
    return active().paste;
  }

  function reviewRows(existingSources) {
    const candidates = active().mode === 'paste'
      ? [{ id: 'paste', name: active().paste.title, ...active().paste, included: true, status: active().paste.bodyMarkdown.trim() ? 'ready' : 'empty' }]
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

  function renderModeButton(mode, label, description) {
    const selected = active().mode === mode;
    return `<button type="button" class="knowledge-add-data-mode ${selected ? 'active' : ''}" data-knowledge-add-data-mode="${escAttr(mode)}" aria-pressed="${selected ? 'true' : 'false'}"><strong>${esc(label)}</strong><span>${esc(description)}</span></button>`;
  }

  function renderCandidateRows(context) {
    const rows = reviewRows(context.existingSources || []);
    return rows.map((row) => `
      <article class="knowledge-add-data-candidate status-${escAttr(row.status)}">
        <label>
          <input type="checkbox" data-knowledge-add-data-candidate="${escAttr(row.id)}" ${row.included ? 'checked' : ''} ${row.status === 'ready' ? '' : 'disabled'} />
          <strong>${esc(row.title || row.name)}</strong>
        </label>
        <span>${esc(row.status === 'ready' ? '저장 가능' : row.status === 'duplicate' ? `중복 가능성 · ${row.duplicatePath || ''}` : row.status === 'unsupported' ? '지원하지 않는 형식' : '빈 본문')}</span>
        ${row.bodyMarkdown ? `<p>${esc(row.bodyMarkdown.replace(/\s+/g, ' ').slice(0, 180))}</p>` : ''}
      </article>
    `).join('') || '<p class="empty-note">확인할 자료가 없습니다.</p>';
  }

  function renderStepBody(flow, context) {
    if (flow.step === 'select') {
      return `
        <div class="knowledge-add-data-mode-grid">
          ${renderModeButton('files', '텍스트 파일', '.md, .markdown, .txt')}
          ${renderModeButton('paste', '붙여넣기', '텍스트 또는 Markdown')}
          ${renderModeButton('markdown_folder', 'Markdown 폴더', '폴더 구조와 링크 보존')}
          ${renderModeButton('kb_zip', 'KB ZIP', '기존 Knowledge 백업 복원')}
          ${renderModeButton('blank_wiki', '빈 Wiki', '새 Wiki 직접 작성')}
        </div>
        ${flow.mode === 'files' ? '<label class="knowledge-add-data-dropzone">파일 선택<input type="file" data-knowledge-add-data-files accept=".md,.markdown,.txt" multiple /></label>' : ''}
        ${flow.mode === 'paste' ? `<div class="knowledge-add-data-paste"><label class="field"><span>제목</span><input data-knowledge-add-data-paste-title value="${escAttr(flow.paste.title)}" /></label><label class="field"><span>태그</span><input data-knowledge-add-data-paste-tags value="${escAttr(flow.paste.tags.join(', '))}" /></label><label class="field"><span>본문</span><textarea data-knowledge-add-data-paste-body>${esc(flow.paste.bodyMarkdown)}</textarea></label></div>` : ''}
        ${flow.mode === 'markdown_folder' ? `<div class="knowledge-add-data-import-entry"><button type="button" data-wiki-import-pick-folder>Markdown 폴더 선택</button><code>${esc(state.wikiImportFolderPath || '선택되지 않음')}</code><label class="field"><span>저장 위치</span><select id="wikiImportTargetMode"><option value="folder_name" ${state.wikiImportTargetMode === 'folder_name' ? 'selected' : ''}>폴더 이름 사용</option><option value="custom" ${state.wikiImportTargetMode === 'custom' ? 'selected' : ''}>직접 지정</option></select></label>${state.wikiImportTargetMode === 'custom' ? `<label class="field"><span>Wiki path</span><input id="wikiImportTargetPath" value="${escAttr(state.wikiImportTargetPath || '')}" placeholder="wiki/imports" /></label>` : ''}<label class="field"><span>충돌 처리</span><select id="wikiImportConflictPolicy"><option value="skip" ${state.wikiImportConflictPolicy === 'skip' ? 'selected' : ''}>건너뛰기</option><option value="overwrite" ${state.wikiImportConflictPolicy === 'overwrite' ? 'selected' : ''}>덮어쓰기</option><option value="rename" ${state.wikiImportConflictPolicy === 'rename' ? 'selected' : ''}>이름 변경</option></select></label>${context.importStatusHtml || ''}</div>` : ''}
        ${flow.mode === 'kb_zip' ? `<div class="knowledge-add-data-import-entry"><p>현재 KB ZIP의 raw Source와 Wiki를 기존 충돌 정책으로 복원합니다.</p>${context.kbStatusHtml || ''}</div>` : ''}
        ${flow.mode === 'blank_wiki' ? '<p class="panel-copy">데이터 저장 없이 넓은 Wiki 편집기를 엽니다.</p>' : ''}
      `;
    }
    if (flow.step === 'review') return `<div class="knowledge-add-data-candidates">${renderCandidateRows(context)}</div>`;
    if (flow.step === 'organize') {
      return `<fieldset class="knowledge-add-data-organization"><legend>정리 방식</legend><label><input type="radio" name="knowledgeAddDataOrganization" value="source_only" data-knowledge-add-data-organization ${flow.organization === 'source_only' ? 'checked' : ''} />Source만 보관</label><label><input type="radio" name="knowledgeAddDataOrganization" value="wiki_draft" data-knowledge-add-data-organization ${flow.organization === 'wiki_draft' ? 'checked' : ''} />Wiki 초안 만들기</label><label><input type="radio" name="knowledgeAddDataGrouping" value="per_source" data-knowledge-add-data-grouping ${flow.grouping === 'per_source' ? 'checked' : ''} />자료별 Wiki</label><label><input type="radio" name="knowledgeAddDataGrouping" value="combined" data-knowledge-add-data-grouping ${flow.grouping === 'combined' ? 'checked' : ''} />하나로 묶기</label>${flow.grouping === 'combined' ? `<label class="field"><span>묶음 제목</span><input data-knowledge-add-data-combined-title value="${escAttr(flow.combinedTitle || '')}" /></label>` : ''}</fieldset>`;
    }
    if (flow.step === 'wiki_review') {
      const recoveryHtml = flow.error
        ? `<p class="notice danger">${esc(flow.error)}</p>${flow.resultPaths.map((path) => `<button type="button" data-knowledge-open-add-data-result="${escAttr(path)}">${esc(path)} 열기</button>`).join('')}`
        : '';
      return `${recoveryHtml}${context.reviewHtml || '<p class="empty-note">검토할 Wiki 변경안이 없습니다.</p>'}`;
    }
    if (flow.step === 'progress') {
      const progressStatusHtml = flow.mode === 'markdown_folder'
        ? context.importStatusHtml
        : flow.mode === 'kb_zip'
          ? context.kbStatusHtml
          : '';
      return `<div class="knowledge-add-data-progress" role="status" aria-live="polite" aria-busy="${flow.busy ? 'true' : 'false'}">${progressStatusHtml || '<p>자료를 처리하고 있습니다.</p>'}${flow.error ? `<p class="notice danger">${esc(flow.error)}</p>` : ''}</div>`;
    }
    return `<div class="knowledge-add-data-result" role="status"><h3>${flow.error ? '처리를 완료하지 못했습니다.' : '데이터 추가 완료'}</h3>${flow.error ? `<p class="notice danger">${esc(flow.error)}</p>` : ''}${flow.resultPaths.map((path) => `<button type="button" data-knowledge-open-add-data-result="${escAttr(path)}">${esc(path)} 열기</button>`).join('')}</div>`;
  }

  function currentStepCanContinue(flow) {
    if (flow.step !== 'select') return true;
    if (['blank_wiki', 'kb_zip'].includes(flow.mode)) return true;
    if (flow.mode === 'markdown_folder') return Boolean(String(state.wikiImportFolderPath || '').trim());
    if (flow.mode === 'paste') return Boolean(flow.paste.title.trim() && flow.paste.bodyMarkdown.trim());
    return flow.candidates.some((row) => row.status === 'ready' && row.included);
  }

  function renderStepActions(flow) {
    if (['progress', 'result'].includes(flow.step)) return `<footer class="knowledge-add-data-actions"><button type="button" class="secondary" data-knowledge-restart-add-data>새로 시작</button>${flow.step === 'result' ? '<button type="button" data-knowledge-close-add-data>완료</button>' : ''}</footer>`;
    const submit = flow.step === 'organize';
    return `<footer class="knowledge-add-data-actions">${flow.step === 'select' ? '' : '<button type="button" class="secondary" data-knowledge-add-data-back>이전</button>'}<button type="button" ${submit ? 'data-knowledge-submit-add-data' : 'data-knowledge-add-data-next'} ${currentStepCanContinue(flow) ? '' : 'disabled'}>${submit ? '처리 시작' : '다음'}</button></footer>`;
  }

  function renderWorkspace(context: any = {}) {
    const flow = state.knowledgeAddData;
    if (!flow?.open) return '';
    const labels = ['자료 선택', 'Source 확인', '정리 방식', 'Wiki 검토'];
    return `
      <div class="knowledge-add-data-layer" data-knowledge-add-data-layer>
        <button type="button" class="knowledge-add-data-backdrop" data-knowledge-close-add-data tabindex="-1" aria-label="데이터 추가 닫기"></button>
        <section class="knowledge-add-data-workspace" role="dialog" aria-modal="true" aria-labelledby="knowledgeAddDataTitle">
          <header class="knowledge-add-data-head">
            <div><p class="eyebrow">KNOWLEDGE</p><h2 id="knowledgeAddDataTitle">데이터 추가</h2></div>
            <button type="button" class="secondary" data-knowledge-close-add-data>닫기</button>
          </header>
          <ol class="knowledge-add-data-steps" aria-label="데이터 추가 진행 단계">
            ${labels.map((label, index) => `<li class="${index === ['select', 'review', 'organize', 'wiki_review'].indexOf(flow.step) ? 'active' : ''}">${index + 1}. ${label}</li>`).join('')}
          </ol>
          <div class="knowledge-add-data-body">${renderStepBody(flow, context)}</div>
          ${renderStepActions(flow)}
        </section>
      </div>
    `;
  }

  return {
    open,
    close,
    setMode,
    readFiles,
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
    renderWorkspace
  };
}

module.exports = { createKnowledgeAddData };
