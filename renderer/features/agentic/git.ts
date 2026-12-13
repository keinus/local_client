function createAgenticGit(dependencies: any = {}) {
  const {
    state,
    esc,
    escAttr,
    formatNumber,
    getAppApi,
    render,
    addWorkspaceOpenEvent
  } = dependencies;

  let activeRefresh = null;
  const writingWorkspaces = new Set();
  const scopeLabels = { unstaged: 'Worktree', staged: 'Staged', branch: 'Branch', head: '마지막 커밋 이후' };

  function normalizeGitScope(scope) {
    return scope === 'last_run' ? 'head' : scope || 'unstaged';
  }

  function isSelectedWorkspace(workspaceId, generation) {
    return workspaceId === state.agenticWorkspaceId && generation === state.agenticWorkspaceGeneration;
  }

  function syncGitBusy() {
    const workspaceId = state.agenticWorkspaceId;
    const reading = activeRefresh && isSelectedWorkspace(activeRefresh.workspaceId, activeRefresh.generation);
    state.agenticGitBusy = Boolean(workspaceId && (reading || writingWorkspaces.has(workspaceId)));
  }

  function renderGit(keepDiffScroll = false, gitOnly = false) {
    const doc = globalThis.document;
    const active = doc?.activeElement;
    const pane = active?.closest?.('#view-agentic') && active.parentElement?.closest('[id]');
    const attributes = pane ? [...active.attributes].filter(attr => attr.name.startsWith('data-agentic-') || attr.name === 'aria-label') : [];
    const offsets = [];
    if (keepDiffScroll && doc) {
      for (const panel of ['#agenticChangesPanel', '#agenticWorkInspector', '[data-agentic-diff-dock]']) {
        const selector = `${panel} pre.agentic-git-diff`;
        const code = doc.querySelector(selector);
        if (code && (code.scrollTop || code.scrollLeft) && !code.closest('[hidden], [inert]') && code.getClientRects().length) {
          offsets.push({ selector, top: code.scrollTop, left: code.scrollLeft });
        }
      }
    }
    render({ preserveMessages: true, gitOnly });
    for (const { selector, top, left } of offsets) doc.querySelector(selector)?.scrollTo(left, top);
    if (!pane || active.isConnected || doc.activeElement !== doc.body) return;
    const replacement = active.id ? doc.getElementById(active.id) : attributes.length
      && [...(doc.getElementById(pane.id)?.querySelectorAll(active.tagName) || [])]
        .find(node => attributes.every(attr => node.getAttribute(attr.name) === attr.value));
    if (replacement && !replacement.disabled && !replacement.closest('[hidden], [inert]') && replacement.getClientRects().length) {
      replacement.focus({ preventScroll: true });
    }
  }

  function selectedGitDiff() {
    const diff = state.agenticGitDiff;
    if (!diff || (diff.workspaceId && diff.workspaceId !== state.agenticWorkspaceId)) return null;
    if (diff.scope && normalizeGitScope(diff.scope) !== normalizeGitScope(state.agenticGitScope)) return null;
    return (diff.requestedPath || '') === (state.agenticGitDiffPath || '') ? diff : null;
  }

  function selectedGitStatus() {
    const status = state.agenticGitStatus;
    return status && (!status.workspaceId || status.workspaceId === state.agenticWorkspaceId) ? status : null;
  }

  function filePathspec(filePath) {
    return filePath.startsWith(':') || /[*?[\]\\]/.test(filePath) ? `:(literal)${filePath}` : filePath;
  }

  function diffScopeLabel(diff) {
    if (diff?.note === 'unborn_HEAD_using_empty_tree') return '첫 커밋 전 · 빈 트리와 현재 작업 공간의 추적 파일 비교';
    const scope = normalizeGitScope(state.agenticGitScope);
    if (scope === 'head' || diff?.note === 'last_run_baseline_unavailable_using_HEAD') return `${scopeLabels.head} · 현재 작업 공간의 추적 파일`;
    return scopeLabels[scope] || scopeLabels.unstaged;
  }

  function splitGitPath(path) {
    const parts = path.replace(/\/$/, '').split('/');
    const name = parts.pop() || path;
    return { name, directory: parts.join('/') };
  }

  function gitFailureMessage(result, fallback) {
    return [result.stderr, result.stdout, result.error, result.code]
      .map((value) => String(value || '').trim()).find(Boolean) || fallback;
  }

  function diffNotice(hasWorkspace, diff) {
    if (!hasWorkspace) return '작업 공간을 선택하세요.';
    if (!diff && state.agenticGitBusy) return '변경을 불러오는 중입니다.';
    if (diff?.ok === false || (!diff && state.agenticGitError)) return '변경을 불러오지 못했습니다.';
    const status = selectedGitStatus();
    if (!status) return 'Git 상태를 아직 불러오지 않았습니다.';
    if (status.code === 'git_unavailable') return 'Git 실행 파일을 사용할 수 없습니다.';
    if (status.isRepo === false) return 'Git 저장소가 아닙니다.';
    if (status.ok === false) return 'Git 상태를 불러오지 못했습니다.';
    if (!diff) return '변경을 아직 불러오지 않았습니다.';
    const path = state.agenticGitDiffPath;
    const files = Array.isArray(status.files) ? status.files : [];
    const selected = path ? files.filter(file => file.path === path) : files;
    if (selected.length && selected.every(file => file.untracked)) {
      return '추적되지 않은 파일은 스테이징한 뒤 Staged 또는 ‘마지막 커밋 이후’에서 확인할 수 있습니다.';
    }
    if ((state.agenticGitScope || 'unstaged') === 'unstaged' && selected.some(file => file.staged) && !selected.some(file => file.unstaged)) {
      return '스테이징된 변경은 Staged에서 볼 수 있습니다.';
    }
    return '이 범위에 diff가 없습니다.';
  }

  function agenticGitStatusLabel(status) {
    if (!state.agenticWorkspaceId) return 'workspace 없음';
    if (state.agenticGitBusy) return '새로고침 중';
    if (state.agenticGitError) return '오류';
    if (!status) return '불러오지 않음';
    if (status.isRepo === false) return 'Git 아님';
    if (status.clean) return '변경 없음';
    const count = Array.isArray(status.files) ? status.files.length : Number(status.counts?.files ?? status.counts?.dirty ?? 0);
    return `${formatNumber(count)}개 변경`;
  }

  function agenticGitStatusTone(status) {
    if (!state.agenticWorkspaceId) return 'warning';
    if (state.agenticGitError || status?.ok === false) return status?.code === 'git_repo_required' ? 'warning' : 'danger';
    if (state.agenticGitBusy) return 'neutral';
    return status?.clean ? 'good' : 'warning';
  }

  function agenticGitCountSummary(status) {
    const counts = status?.counts || {};
    return [
      `${formatNumber(Number(counts.staged || 0))} staged`,
      `${formatNumber(Number(counts.unstaged || 0))} unstaged`,
      `${formatNumber(Number(counts.untracked || 0))} untracked`
    ].join(' / ');
  }

  function renderAgenticGitScopeButtons(disabled) {
    const selected = normalizeGitScope(state.agenticGitScope);
    return Object.entries(scopeLabels).map(([scope, label]) => `
      <button type="button" class="secondary slim-btn ${selected === scope ? 'active' : ''}" data-agentic-git-scope="${escAttr(scope)}" aria-pressed="${selected === scope}" ${disabled ? 'disabled' : ''}>${esc(label)}</button>
    `).join('');
  }

  function renderAgenticGitFileRows(status) {
    const files = Array.isArray(status?.files) ? status.files : [];
    if (!files.length) return '<p class="empty-note agentic-git-empty">변경 사항 없음</p>';
    return `
      <div class="agentic-git-file-list">
        ${files.map((file) => {
          const filePath = String(file?.path || '');
          const { name, directory } = splitGitPath(filePath);
          const selected = filePath && state.agenticGitDiffPath === filePath;
          const canStage = file.unstaged || file.untracked || !file.staged;
          const canUnstage = file.staged;
          const canRevert = file.unstaged && !file.untracked;
          return `
            <div class="agentic-git-file-row ${selected ? 'active' : ''}">
              <button type="button" class="agentic-git-file-path" data-agentic-git-file="${escAttr(filePath)}" title="${escAttr(filePath)}" aria-label="${escAttr(`${file.xy || ''} ${filePath}`.trim())}" aria-current="${selected}">
                <span>${esc(file.xy || '')}</span>
                <strong>${esc(name)}${directory ? `<small>${esc(directory)}</small>` : ''}</strong>
              </button>
              <div class="agentic-git-file-actions">
                <button type="button" class="secondary slim-btn" data-agentic-git-action="stage" data-agentic-git-path="${escAttr(filePath)}" aria-label="${escAttr(filePath)} 스테이지" title="스테이지" ${canStage ? '' : 'disabled'}>+</button>
                <button type="button" class="secondary slim-btn" data-agentic-git-action="unstage" data-agentic-git-path="${escAttr(filePath)}" aria-label="${escAttr(filePath)} 스테이지 해제" title="스테이지 해제" ${canUnstage ? '' : 'disabled'}>−</button>
                <button type="button" class="secondary slim-btn danger" data-agentic-git-action="revert" data-agentic-git-path="${escAttr(filePath)}" aria-label="${escAttr(filePath)} 변경 되돌리기" title="변경 되돌리기" ${canRevert ? '' : 'disabled'}>↶</button>
              </div>
            </div>
          `;
        }).join('')}
        ${(Array.isArray(status?.files) ? status.files.length : 0) > files.length ? `<p class="empty-note agentic-git-more">+${esc(formatNumber(status.files.length - files.length))} more files</p>` : ''}
      </div>
    `;
  }

  function renderAgenticGitWorktrees() {
    const worktrees = Array.isArray(state.agenticGitWorktrees) ? state.agenticGitWorktrees : [];
    if (!worktrees.length) return '<p class="empty-note agentic-git-empty">No worktrees.</p>';
    return `
      <div class="agentic-git-worktree-list">
        ${worktrees.slice(0, 4).map((row) => {
          const targetPath = String(row?.path || '');
          const managed = /[\\/]agentic[\\/]worktrees[\\/]/i.test(targetPath);
          return `
            <div class="agentic-git-worktree-row">
              <span title="${escAttr(targetPath)}">${esc(row?.branch || row?.head || targetPath)}</span>
              <button type="button" class="secondary slim-btn danger" data-agentic-git-action="remove_worktree" data-agentic-git-target="${escAttr(targetPath)}" ${managed ? '' : 'disabled'}>Remove</button>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderAgenticGitSummary(hasWorkspace) {
    const status = selectedGitStatus();
    const counts = status?.counts || {};
    const expanded = state.agenticInspectorSections?.git !== false;
    const branch = String(status?.branch || 'Repository');
    const gitSummaryText = !hasWorkspace
      ? 'workspace를 선택하세요.'
      : state.agenticGitError
        ? String(state.agenticGitError)
        : status?.code === 'git_unavailable'
          ? 'Git 실행 파일을 사용할 수 없습니다.'
          : status?.isRepo === false || status?.ok === false
            ? 'Git 저장소가 아닙니다.'
            : !status
              ? 'Git 상태를 불러오지 않았습니다.'
              : `변경 ${formatNumber(Number(counts.dirty || 0))} · staged ${formatNumber(Number(counts.staged || 0))}`;
    return `
      <section class="agentic-git-summary" data-agentic-git-summary>
        <div class="agentic-section-head">
          <div><p class="eyebrow">GIT</p><h3 title="${escAttr(branch)}">${esc(branch)}</h3></div>
          <button type="button" class="agentic-inspector-section-toggle pill ${agenticGitStatusTone(status)}" data-agentic-inspector-section="git" aria-expanded="${expanded}">${esc(agenticGitStatusLabel(status))}</button>
        </div>
        <div class="agentic-git-compact-row" ${expanded ? '' : 'hidden'}>
          <span title="${escAttr(gitSummaryText)}">${esc(gitSummaryText)}</span>
          <button type="button" class="secondary slim-btn" data-agentic-git-details ${hasWorkspace ? '' : 'disabled'}>보기</button>
        </div>
      </section>
    `;
  }

  function renderDiffLines(diff) {
    let oldLine = 0;
    let newLine = 0;
    let inHunk = false;
    let added = 0;
    let removed = 0;
    const html = diff.split('\n').map((line) => {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      let kind = 'context';
      let numbers = '';
      if (hunk) {
        inHunk = true;
        oldLine = Number(hunk[1]);
        newLine = Number(hunk[2]);
        kind = 'hunk';
      } else if (line.startsWith('diff --')) {
        inHunk = false;
      } else if (inHunk && /^[ +\-]/.test(line)) {
        const before = line[0] !== '+' ? oldLine++ : '';
        const after = line[0] !== '-' ? newLine++ : '';
        numbers = ` data-old-line="${before}" data-new-line="${after}"`;
        if (line[0] === '+') { kind = 'added'; added++; }
        if (line[0] === '-') { kind = 'removed'; removed++; }
      }
      return `<span class="agentic-diff-line ${kind}"${numbers}>${esc(line)}</span>`;
    }).join('\n');
    return { html, added, removed };
  }

  function renderDiffPreviewContent(hasWorkspace) {
    const path = hasWorkspace ? String(state.agenticGitDiffPath || '') : '';
    const diff = hasWorkspace ? selectedGitDiff() : null;
    const text = diff?.ok === false ? '' : String(diff?.diff || '');
    const scope = diffScopeLabel(diff);
    const firstHunk = path && text ? text.search(/^@@/m) : -1;
    const patch = text ? renderDiffLines(firstHunk < 0 ? text : text.slice(firstHunk)) : null;
    return `<div class="agentic-review-file-preview" data-agentic-diff-preview>
      <div class="agentic-diff-preview-head">
        <strong>${esc(path ? splitGitPath(path).name : '현재 작업 공간')}</strong>
        ${patch && (patch.added || patch.removed) ? `<span class="agentic-diff-count" aria-label="표시된 줄 중 추가 ${patch.added}, 삭제 ${patch.removed}"><b>+${patch.added}</b> <em>−${patch.removed}</em></span>` : ''}
        ${path ? `<button type="button" class="secondary slim-btn agentic-expand-diff" data-agentic-git-details="${escAttr(path)}" aria-label="${escAttr(path)} 전체 비교" title="전체 비교 열기"></button>` : ''}
      </div>
      <div class="agentic-diff-preview-meta"><span class="agentic-diff-scope">${esc(scope)}</span>${path ? ` <span class="agentic-diff-path">${esc(path)}</span>` : ''}</div>
      ${patch ? `<pre class="agentic-git-diff" tabindex="0" aria-label="코드 변경 미리보기">${patch.html}</pre>` : `<p class="empty-note" role="status">${esc(diffNotice(hasWorkspace, diff))}</p>`}
      ${diff?.truncated ? '<p class="empty-note">일부 변경만 표시됩니다.</p>' : ''}
    </div>`;
  }

  function renderAgenticDiffPreview(hasWorkspace) {
    return `<header class="agentic-diff-dock-head"><h2>프로젝트 전체 변경 미리보기</h2></header>${renderDiffPreviewContent(hasWorkspace)}`;
  }

  function renderAgenticReviewGit(hasWorkspace, { inlinePreview = true } = {}) {
    const status = hasWorkspace ? selectedGitStatus() : null;
    const files = Array.isArray(status?.files) ? status.files : [];
    const preview = inlinePreview && files.some(file => file.path && file.path === state.agenticGitDiffPath)
      ? renderDiffPreviewContent(hasWorkspace) : '';
    return `
      <div class="agentic-review-git-head">
        <strong>프로젝트 전체 Git 변경 ${status?.isRepo && status.ok !== false ? `<span class="agentic-file-count">${esc(formatNumber(files.length))}</span>` : ''}</strong>
        <button type="button" class="secondary slim-btn" data-agentic-git-details ${hasWorkspace ? '' : 'disabled'}>전체 보기</button>
      </div>
      ${!files.length ? `<p class="empty-note" role="status">${esc(agenticGitStatusLabel(status))}</p>` : ''}
      ${files.map((file) => {
        const filePath = String(file.path || '');
        const selected = filePath !== '' && state.agenticGitDiffPath === filePath;
        const { name, directory } = splitGitPath(filePath);
        const xy = String(file.xy || '').trim();
        const extension = /\.([a-z0-9]{1,3})$/i.exec(name)?.[1]?.toUpperCase();
        return `<div class="agentic-review-file">
          <button type="button" data-agentic-review-file="${escAttr(filePath)}" aria-label="${escAttr(xy ? `${xy} ${filePath}` : filePath)}"
            aria-pressed="${selected}" ${inlinePreview ? `aria-expanded="${selected}"` : ''} title="${escAttr(filePath)}">
            ${extension ? `<span class="agentic-file-type" aria-hidden="true">${esc(extension)}</span>` : ''}
            <span class="agentic-review-file-name">${esc(name)}${directory ? `<small class="agentic-review-file-path">${esc(directory)}</small>` : ''}</span><code data-agentic-file-status="${escAttr(xy)}">${esc(xy)}</code>
          </button>
          ${selected && files.length > 5 ? preview : ''}
        </div>`;
      }).join('')}
      ${files.length <= 5 ? preview : ''}
      ${status?.truncated ? '<p class="empty-note">변경 파일 목록의 일부만 표시됩니다.</p>' : ''}`;
  }

  function renderAgenticGitView(hasWorkspace) {
    const status = selectedGitStatus();
    const disabled = !hasWorkspace || state.agenticGitBusy;
    const repoReady = hasWorkspace && Boolean(status) && status?.isRepo !== false && status?.ok !== false;
    const diff = repoReady ? selectedGitDiff() : null;
    const diffText = diff?.ok !== false ? String(diff?.diff || '') : '';
    const diffTitle = repoReady
      ? state.agenticGitDiffPath
        ? `${diffScopeLabel(diff)} · ${state.agenticGitDiffPath}`
        : `${diffScopeLabel(diff)} diff`
      : 'Git 저장소가 확인되면 diff를 표시합니다.';
    const diffHtml = diffText ? renderDiffLines(diffText).html : esc(diffNotice(hasWorkspace, diff));
    return `
      <section class="agentic-git-view" data-agentic-git-view aria-label="Git 변경 검토">
        <header class="agentic-git-view-head">
          <div><p class="eyebrow">현재 작업 공간의 Git 변경</p><h3>${esc(status?.branch || 'Repository')}</h3><span>${esc(agenticGitCountSummary(status))}</span></div>
          <button type="button" class="secondary slim-btn" data-agentic-git-refresh ${state.agenticGitBusy || !hasWorkspace ? 'disabled' : ''}>새로고침</button>
        </header>
        ${!hasWorkspace ? '<p class="empty-note agentic-git-empty">workspace를 선택하세요</p>' : `
          ${state.agenticGitError ? `<p class="notice danger agentic-git-notice" role="alert">${esc(state.agenticGitError)}</p>` : ''}
          ${!status ? `<p class="empty-note agentic-git-empty" role="status">${state.agenticGitBusy ? 'Git 상태를 불러오는 중입니다.' : 'Git 상태를 불러오지 않았습니다.'}</p>` : status?.isRepo === false || status?.ok === false ? `
            ${state.agenticGitError ? '' : `<p class="notice ${status?.code === 'git_unavailable' ? 'danger' : 'warning'} agentic-git-notice">${status?.code === 'git_unavailable' ? 'Git 실행 파일을 사용할 수 없습니다.' : 'Git 저장소가 아닙니다'}</p>`}
            ${status?.isRepo === false && status?.canInit !== false ? `<button type="button" class="secondary slim-btn danger" data-agentic-git-init ${disabled ? 'disabled' : ''}>Git 저장소 초기화</button>` : ''}
          ` : `
            <div class="agentic-git-toolbar" aria-label="Git diff 범위">${renderAgenticGitScopeButtons(writingWorkspaces.has(state.agenticWorkspaceId))}</div>
            <div class="agentic-git-view-layout">
              <aside class="agentic-git-files" aria-label="변경 파일">${renderAgenticGitFileRows(status)}</aside>
              <div class="agentic-git-diff-pane">
                <div class="agentic-git-diff-head"><span>${esc(diffTitle)}</span>${state.agenticGitDiffPath ? '<button type="button" class="secondary slim-btn" data-agentic-git-file="">파일 선택 해제</button>' : ''}</div>
                <pre class="agentic-git-diff" tabindex="0" aria-label="코드 변경 내용">${diffHtml}</pre>
                ${diff?.truncated ? '<p class="empty-note">diff가 길어 일부만 표시합니다. 파일을 선택해 범위를 좁히세요.</p>' : ''}
              </div>
            </div>
            ${Number(status?.counts?.dirty || 0) > 0 && !Number(status?.counts?.staged || 0) ? '<p class="helper agentic-git-notice">커밋할 파일을 + 또는 Stage all로 먼저 스테이징하세요.</p>' : ''}
            <div class="agentic-git-commit-row">
              <button type="button" class="secondary slim-btn" data-agentic-git-action="stage" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Stage all</button>
              <input id="agenticGitCommitMessage" type="text" value="${escAttr(state.agenticGitCommitMessage || '')}" aria-label="커밋 메시지" placeholder="커밋 메시지" ${disabled ? 'disabled' : ''} />
              <button type="button" class="secondary slim-btn" data-agentic-git-action="commit" ${disabled ? 'disabled' : ''}>Commit</button>
            </div>
            <details class="agentic-git-management"><summary>Git 작업 · worktree 관리</summary>
            <div class="agentic-git-actions">
              <button type="button" class="secondary slim-btn" data-agentic-git-action="unstage" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Unstage all</button>
              <button type="button" class="secondary slim-btn danger" data-agentic-git-action="revert" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Revert all</button>
              <button type="button" class="secondary slim-btn" data-agentic-git-action="push" ${disabled ? 'disabled' : ''}>Push</button>
              <button type="button" class="secondary slim-btn" data-agentic-git-action="create_pr" ${disabled ? 'disabled' : ''}>PR</button>
            </div>
            <section class="agentic-git-worktrees" aria-label="Git worktree">
              <div class="agentic-git-worktree-create">
                <input id="agenticGitWorktreeName" type="text" value="${escAttr(state.agenticGitWorktreeName || '')}" placeholder="Worktree name" ${disabled ? 'disabled' : ''} />
                <input id="agenticGitWorktreeBase" type="text" value="${escAttr(state.agenticGitWorktreeBase || '')}" placeholder="Base ref" ${disabled ? 'disabled' : ''} />
                <button type="button" class="secondary slim-btn" data-agentic-git-action="create_worktree" ${disabled ? 'disabled' : ''}>Add worktree</button>
              </div>
              ${renderAgenticGitWorktrees()}
            </section>
            </details>
          `}
        `}
      </section>
    `;
  }

  async function refreshAgenticGit(options: any = {}) {
    const appApi = getAppApi();
    const workspaceId = state.agenticWorkspaceId;
    if (!workspaceId || typeof appApi?.getAgenticGitStatus !== 'function') {
      activeRefresh = null;
      state.agenticGitStatus = null;
      state.agenticGitDiff = null;
      state.agenticGitWorktrees = [];
      state.agenticGitError = '';
      syncGitBusy();
      return;
    }
    const previousStatus = selectedGitStatus();
    const previousRead = activeRefresh && isSelectedWorkspace(activeRefresh.workspaceId, activeRefresh.generation) ? activeRefresh : null;
    state.agenticGitScope = normalizeGitScope(state.agenticGitScope);
    const request = {
      workspaceId,
      generation: state.agenticWorkspaceGeneration,
      path: state.agenticGitDiffPath || '',
      scope: state.agenticGitScope,
      diffOnly: Boolean(options.diffOnly && previousStatus?.ok && (!previousRead || previousRead.diffOnly)),
      renderOnFinish: options.render !== false || previousRead?.renderOnFinish
    };
    const isCurrent = () => activeRefresh === request && isSelectedWorkspace(workspaceId, request.generation)
      && request.path === (state.agenticGitDiffPath || '') && request.scope === (state.agenticGitScope || 'unstaged');
    activeRefresh = request;
    syncGitBusy();
    state.agenticGitError = '';
    if (!options.background) {
      state.agenticGitDiff = null;
      if (options.render !== false) renderGit();
    }
    let receivedDiff = false;
    try {
      const status = request.diffOnly ? previousStatus : await appApi.getAgenticGitStatus({ workspaceId });
      if (!isCurrent()) return;
      state.agenticGitStatus = request.diffOnly ? previousStatus : status && { ...status, workspaceId };
      if (status?.isRepo === false || status?.ok === false) {
        state.agenticGitDiff = null;
        state.agenticGitWorktrees = [];
        state.agenticGitDiffPath = '';
        state.agenticReviewDiffPath = '';
        if (status.code === 'git_repo_outside_workspace' && status.parentRepoRoot) {
          state.agenticGitError = `상위 Git 저장소: ${status.parentRepoRoot}. 저장소 루트를 작업 공간으로 여세요.`;
        } else if (!['git_repo_required', 'git_unavailable'].includes(status.code)) {
          state.agenticGitError = gitFailureMessage(status, 'git_status_failed');
        }
        return;
      }
      const files = Array.isArray(status?.files) ? status.files : [];
      if (!previousStatus && !request.path && request.scope === 'unstaged' && files.some(file => file.staged) && !files.some(file => file.unstaged)) {
        state.agenticGitScope = request.scope = 'staged';
      }
      if (typeof appApi?.getAgenticGitDiff === 'function') {
        const diff = await appApi.getAgenticGitDiff({
          workspaceId,
          scope: request.scope,
          path: filePathspec(request.path),
          maxChars: 40000
        });
        if (!isCurrent()) return;
        receivedDiff = true;
        state.agenticGitDiff = diff && { ...diff, workspaceId, scope: request.scope, requestedPath: request.path };
        if (diff?.ok === false) {
          state.agenticGitError = gitFailureMessage(diff, 'git_diff_failed');
        }
      } else state.agenticGitDiff = null;
      if (!request.diffOnly && typeof appApi?.listAgenticGitWorktrees === 'function') {
        const worktrees = await appApi.listAgenticGitWorktrees({ workspaceId });
        if (!isCurrent()) return;
        state.agenticGitWorktrees = Array.isArray(worktrees?.worktrees) ? worktrees.worktrees : [];
      }
    } catch (err) {
      if (isCurrent()) {
        if (!receivedDiff) state.agenticGitDiff = null;
        state.agenticGitError = err?.message || String(err || 'git_refresh_failed');
      }
    } finally {
      if (activeRefresh === request) {
        const keepDiffScroll = options.background && isCurrent() && receivedDiff && state.agenticGitDiff?.ok !== false;
        activeRefresh = null;
        syncGitBusy();
        if (isSelectedWorkspace(workspaceId, request.generation) && request.renderOnFinish) renderGit(keepDiffScroll, options.background === true);
      }
    }
  }

  async function runSelectedAgenticGitAction(button) {
    if (!button || !state.agenticWorkspaceId || state.agenticGitBusy || writingWorkspaces.has(state.agenticWorkspaceId)) return;
    const appApi = getAppApi();
    if (typeof appApi?.runAgenticGitAction !== 'function') {
      addWorkspaceOpenEvent('git_error', 'Git action API is not available.');
      return;
    }
    const action = String(button.getAttribute('data-agentic-git-action') || '').trim();
    if (!action) return;
    const pathValue = String(button.getAttribute('data-agentic-git-path') || '');
    const targetPath = String(button.getAttribute('data-agentic-git-target') || '').trim();
    const all = button.getAttribute('data-agentic-git-all') === 'true';
    if ((action === 'revert' && all) && !window.confirm('Discard all tracked working-tree changes?')) return;
    if (action === 'remove_worktree' && !window.confirm('Remove this managed worktree?')) return;
    const payload: any = {
      workspaceId: state.agenticWorkspaceId,
      action,
      ...(pathValue ? { path: filePathspec(pathValue) } : {}),
      ...(targetPath ? { targetPath } : {}),
      ...(all ? { all: true } : {})
    };
    if (action === 'commit') {
      payload.message = String(state.agenticGitCommitMessage || '').trim();
      if (!payload.message) {
        state.agenticGitError = '커밋 메시지를 입력하세요.';
        addWorkspaceOpenEvent('git_error', state.agenticGitError);
        return;
      }
    }
    if (action === 'create_worktree') {
      payload.name = String(state.agenticGitWorktreeName || '').trim();
      payload.base = String(state.agenticGitWorktreeBase || '').trim() || 'HEAD';
    }
    const generation = state.agenticWorkspaceGeneration;
    writingWorkspaces.add(payload.workspaceId);
    syncGitBusy();
    render({ preserveMessages: true });
    try {
      const out = await appApi.runAgenticGitAction(payload);
      if (!isSelectedWorkspace(payload.workspaceId, generation)) return;
      if (out?.ok === false) throw new Error(gitFailureMessage(out, 'git_action_failed'));
      if (action === 'commit') state.agenticGitCommitMessage = '';
      if (action === 'create_worktree') {
        state.agenticGitWorktreeName = '';
        state.agenticGitWorktreeBase = '';
      }
      addWorkspaceOpenEvent('git_action', `${action}: ok`);
      await refreshAgenticGit({ render: false });
    } catch (err) {
      if (!isSelectedWorkspace(payload.workspaceId, generation)) return;
      state.agenticGitError = err?.message || String(err || 'git_action_failed');
      addWorkspaceOpenEvent('git_error', state.agenticGitError);
    } finally {
      writingWorkspaces.delete(payload.workspaceId);
      syncGitBusy();
      if (isSelectedWorkspace(payload.workspaceId, generation)) render({ preserveMessages: true });
      else if (payload.workspaceId === state.agenticWorkspaceId) await refreshAgenticGit();
    }
  }

  async function initSelectedAgenticGitRepository() {
    if (!state.agenticWorkspaceId || state.agenticGitBusy || writingWorkspaces.has(state.agenticWorkspaceId)) return;
    const appApi = getAppApi();
    if (typeof appApi?.initAgenticGitRepository !== 'function') {
      addWorkspaceOpenEvent('git_error', 'Git init API is not available.');
      return;
    }
    const workspaceId = state.agenticWorkspaceId;
    const generation = state.agenticWorkspaceGeneration;
    writingWorkspaces.add(workspaceId);
    syncGitBusy();
    render({ preserveMessages: true });
    try {
      const out = await appApi.initAgenticGitRepository({ workspaceId });
      if (!isSelectedWorkspace(workspaceId, generation)) return;
      if (out?.canceled) return;
      if (out?.ok === false) throw new Error(gitFailureMessage(out, 'git_init_failed'));
      addWorkspaceOpenEvent('git_init', 'git init completed.');
      await refreshAgenticGit({ render: false });
    } catch (err) {
      if (!isSelectedWorkspace(workspaceId, generation)) return;
      state.agenticGitError = err?.message || String(err || 'git_init_failed');
      addWorkspaceOpenEvent('git_error', state.agenticGitError);
    } finally {
      writingWorkspaces.delete(workspaceId);
      syncGitBusy();
      if (isSelectedWorkspace(workspaceId, generation)) render({ preserveMessages: true });
      else if (workspaceId === state.agenticWorkspaceId) await refreshAgenticGit();
    }
  }

  return {
    renderAgenticGitSummary,
    renderAgenticGitView,
    renderAgenticReviewGit,
    renderAgenticDiffPreview,
    refreshAgenticGit,
    runSelectedAgenticGitAction,
    initSelectedAgenticGitRepository
  };
}

module.exports = { createAgenticGit };
