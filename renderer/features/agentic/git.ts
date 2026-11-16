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

  function gitFailureMessage(result, fallback) {
    return [result.stderr, result.stdout, result.error, result.code]
      .map((value) => String(value || '').trim()).find(Boolean) || fallback;
  }

  function gitDiffFailed() {
    return state.agenticGitDiff?.ok === false || (!state.agenticGitDiff && Boolean(state.agenticGitError));
  }

  function agenticGitStatusLabel(status) {
    if (!state.agenticWorkspaceId) return 'workspace 없음';
    if (state.agenticGitBusy) return '새로고침 중';
    if (state.agenticGitError) return '오류';
    if (!status) return '불러오지 않음';
    if (status.isRepo === false) return 'Git 아님';
    if (status.clean) return '변경 없음';
    const counts = status.counts || {};
    return `${formatNumber(Number(counts.dirty || 0))}개 변경`;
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
    const scopes = [
      ['unstaged', 'Worktree'],
      ['staged', 'Staged'],
      ['branch', 'Branch'],
      ['last_run', 'Last run']
    ];
    return scopes.map(([scope, label]) => `
      <button type="button" class="secondary slim-btn ${state.agenticGitScope === scope ? 'active' : ''}" data-agentic-git-scope="${escAttr(scope)}" ${disabled ? 'disabled' : ''}>${esc(label)}</button>
    `).join('');
  }

  function renderAgenticGitFileRows(status) {
    const files = Array.isArray(status?.files) ? status.files : [];
    if (!files.length) return '<p class="empty-note agentic-git-empty">변경 사항 없음</p>';
    return `
      <div class="agentic-git-file-list">
        ${files.map((file) => {
          const filePath = String(file?.path || '');
          const pathParts = filePath.split(/[\\/]/);
          const fileName = pathParts.pop() || filePath;
          const parentPath = pathParts.join('/');
          const selected = filePath && state.agenticGitDiffPath === filePath;
          const canStage = file.unstaged || file.untracked || !file.staged;
          const canUnstage = file.staged;
          const canRevert = file.unstaged && !file.untracked;
          return `
            <div class="agentic-git-file-row ${selected ? 'active' : ''}">
              <button type="button" class="agentic-git-file-path" data-agentic-git-file="${escAttr(filePath)}" title="${escAttr(filePath)}" aria-label="${escAttr(`${file.xy || ''} ${filePath}`.trim())}" aria-current="${selected}">
                <span>${esc(file.xy || '')}</span>
                <strong>${esc(fileName)}${parentPath ? `<small>${esc(parentPath)}</small>` : ''}</strong>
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
    const status = state.agenticGitStatus && typeof state.agenticGitStatus === 'object' ? state.agenticGitStatus : null;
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
    return diff.split('\n').map((line) => {
      const kind = line.startsWith('@@') ? 'hunk' : line.startsWith('+') && !line.startsWith('+++') ? 'added' : line.startsWith('-') && !line.startsWith('---') ? 'removed' : 'context';
      return `<span class="agentic-diff-line ${kind}">${esc(line) || ' '}</span>`;
    }).join('\n');
  }

  function renderAgenticReviewGit(hasWorkspace) {
    const status = state.agenticGitStatus;
    const files = Array.isArray(status?.files) ? status.files : [];
    return `
      <div class="agentic-review-git-head">
        <strong>${esc(agenticGitStatusLabel(status))}</strong>
        <button type="button" class="secondary slim-btn" data-agentic-git-details ${hasWorkspace ? '' : 'disabled'}>전체 보기</button>
      </div>
      ${files.map((file) => {
        const filePath = String(file.path || '');
        const expanded = Boolean(filePath && state.agenticReviewDiffPath === filePath && state.agenticGitDiffPath === filePath);
        const diff = String(state.agenticGitDiff?.diff || '');
        const firstHunk = diff.search(/^@@/m);
        const preview = firstHunk === -1 ? diff : diff.slice(firstHunk);
        const message = state.agenticGitBusy ? '변경을 불러오는 중입니다.' : gitDiffFailed() ? '변경을 불러오지 못했습니다.' : '이 범위에 diff가 없습니다.';
        return `<div class="agentic-review-file">
          <button type="button" data-agentic-review-file="${escAttr(filePath)}" aria-expanded="${expanded}" title="${escAttr(filePath)}">
            <span class="agentic-review-file-name">${esc(filePath.split(/[\\/]/).pop() || filePath)}</span><code>${esc(file.xy || '')}</code>
          </button>
          ${expanded ? `<div class="agentic-review-file-preview">
            <small>${esc(filePath)}</small>
            ${preview ? `<pre class="agentic-git-diff" tabindex="0" aria-label="코드 변경 미리보기">${renderDiffLines(preview)}</pre>` : `<p class="empty-note" role="status">${message}</p>`}
            ${state.agenticGitDiff?.truncated ? '<p class="empty-note">일부 변경만 표시됩니다.</p>' : ''}
          </div>` : ''}
        </div>`;
      }).join('')}`;
  }

  function renderAgenticGitView(hasWorkspace) {
    const status = state.agenticGitStatus && typeof state.agenticGitStatus === 'object' ? state.agenticGitStatus : null;
    const disabled = !hasWorkspace || state.agenticGitBusy;
    const repoReady = hasWorkspace && Boolean(status) && status?.isRepo !== false && status?.ok !== false;
    const diffText = repoReady && state.agenticGitDiff?.diff
      ? String(state.agenticGitDiff.diff || '')
      : '';
    const diffNotice = repoReady
      ? state.agenticGitDiffPath
        ? `${state.agenticGitScope} · ${state.agenticGitDiffPath}`
        : `${state.agenticGitScope} diff`
      : 'Git 저장소가 확인되면 diff를 표시합니다.';
    const diffHtml = renderDiffLines(diffText || (gitDiffFailed() ? 'diff를 불러오지 못했습니다.' : '이 범위에 diff가 없습니다.'));
    return `
      <section class="agentic-git-view" data-agentic-git-view aria-label="Git 변경 검토">
        <header class="agentic-git-view-head">
          <div><p class="eyebrow">GIT CHANGES</p><h3>${esc(status?.branch || 'Repository')}</h3><span>${esc(agenticGitCountSummary(status))}</span></div>
          <button type="button" class="secondary slim-btn" data-agentic-git-refresh ${state.agenticGitBusy || !hasWorkspace ? 'disabled' : ''}>새로고침</button>
        </header>
        ${!hasWorkspace ? '<p class="empty-note agentic-git-empty">workspace를 선택하세요</p>' : `
          ${state.agenticGitError ? `<p class="notice danger agentic-git-notice" role="alert">${esc(state.agenticGitError)}</p>` : ''}
          ${!status ? '<p class="empty-note agentic-git-empty">Git 상태를 불러오지 않았습니다.</p>' : status?.isRepo === false || status?.ok === false ? `
            ${state.agenticGitError ? '' : `<p class="notice ${status?.code === 'git_unavailable' ? 'danger' : 'warning'} agentic-git-notice">${status?.code === 'git_unavailable' ? 'Git 실행 파일을 사용할 수 없습니다.' : 'Git 저장소가 아닙니다'}</p>`}
            ${status?.isRepo === false && status?.canInit !== false ? `<button type="button" class="secondary slim-btn danger" data-agentic-git-init ${disabled ? 'disabled' : ''}>Git 저장소 초기화</button>` : ''}
          ` : `
            <div class="agentic-git-toolbar" aria-label="Git diff 범위">${renderAgenticGitScopeButtons(disabled)}</div>
            <div class="agentic-git-view-layout">
              <aside class="agentic-git-files" aria-label="변경 파일">${renderAgenticGitFileRows(status)}</aside>
              <div class="agentic-git-diff-pane">
                <div class="agentic-git-diff-head"><span>${esc(diffNotice)}</span>${state.agenticGitDiffPath ? '<button type="button" class="secondary slim-btn" data-agentic-git-file="">모든 파일</button>' : ''}</div>
                <pre class="agentic-git-diff" tabindex="0" aria-label="코드 변경 내용">${diffHtml}</pre>
                ${state.agenticGitDiff?.truncated ? '<p class="empty-note">diff가 길어 일부만 표시합니다. 파일을 선택해 범위를 좁히세요.</p>' : ''}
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

  async function refreshAgenticGit(options = {}) {
    const appApi = getAppApi();
    if (!state.agenticWorkspaceId || typeof appApi?.getAgenticGitStatus !== 'function') {
      state.agenticGitStatus = null;
      state.agenticGitDiff = null;
      state.agenticGitWorktrees = [];
      state.agenticGitError = '';
      return;
    }
    const shouldRender = options.render !== false;
    state.agenticGitBusy = true;
    state.agenticGitError = '';
    state.agenticGitDiff = null;
    if (shouldRender) render();
    try {
      const status = await appApi.getAgenticGitStatus({ workspaceId: state.agenticWorkspaceId });
      state.agenticGitStatus = status;
      if (status?.isRepo === false || status?.ok === false) {
        state.agenticGitDiff = null;
        state.agenticGitWorktrees = [];
        state.agenticGitDiffPath = '';
        if (status.code === 'git_repo_outside_workspace' && status.parentRepoRoot) {
          state.agenticGitError = `상위 Git 저장소: ${status.parentRepoRoot}. 저장소 루트를 작업 공간으로 여세요.`;
        } else if (!['git_repo_required', 'git_unavailable'].includes(status.code)) {
          state.agenticGitError = gitFailureMessage(status, 'git_status_failed');
        }
        return;
      }
      if (typeof appApi?.getAgenticGitDiff === 'function') {
        state.agenticGitDiff = await appApi.getAgenticGitDiff({
          workspaceId: state.agenticWorkspaceId,
          scope: state.agenticGitScope || 'unstaged',
          path: state.agenticGitDiffPath || '',
          maxChars: 40000
        });
        if (state.agenticGitDiff?.ok === false) {
          state.agenticGitError = gitFailureMessage(state.agenticGitDiff, 'git_diff_failed');
        }
      }
      if (typeof appApi?.listAgenticGitWorktrees === 'function') {
        const worktrees = await appApi.listAgenticGitWorktrees({ workspaceId: state.agenticWorkspaceId });
        state.agenticGitWorktrees = Array.isArray(worktrees?.worktrees) ? worktrees.worktrees : [];
      }
    } catch (err) {
      state.agenticGitError = err?.message || String(err || 'git_refresh_failed');
    } finally {
      state.agenticGitBusy = false;
      if (shouldRender) render();
    }
  }

  async function runSelectedAgenticGitAction(button) {
    if (!button || !state.agenticWorkspaceId || state.agenticGitBusy) return;
    const appApi = getAppApi();
    if (typeof appApi?.runAgenticGitAction !== 'function') {
      addWorkspaceOpenEvent('git_error', 'Git action API is not available.');
      return;
    }
    const action = String(button.getAttribute('data-agentic-git-action') || '').trim();
    if (!action) return;
    const pathValue = String(button.getAttribute('data-agentic-git-path') || '').trim();
    const targetPath = String(button.getAttribute('data-agentic-git-target') || '').trim();
    const all = button.getAttribute('data-agentic-git-all') === 'true';
    if ((action === 'revert' && all) && !window.confirm('Discard all tracked working-tree changes?')) return;
    if (action === 'remove_worktree' && !window.confirm('Remove this managed worktree?')) return;
    const payload: any = {
      workspaceId: state.agenticWorkspaceId,
      action,
      ...(pathValue ? { path: pathValue } : {}),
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
    state.agenticGitBusy = true;
    render();
    try {
      const out = await appApi.runAgenticGitAction(payload);
      if (out?.ok === false) throw new Error(gitFailureMessage(out, 'git_action_failed'));
      if (action === 'commit') state.agenticGitCommitMessage = '';
      if (action === 'create_worktree') {
        state.agenticGitWorktreeName = '';
        state.agenticGitWorktreeBase = '';
      }
      addWorkspaceOpenEvent('git_action', `${action}: ok`);
      await refreshAgenticGit({ render: false });
    } catch (err) {
      state.agenticGitError = err?.message || String(err || 'git_action_failed');
      addWorkspaceOpenEvent('git_error', state.agenticGitError);
    } finally {
      state.agenticGitBusy = false;
      render();
    }
  }

  async function initSelectedAgenticGitRepository() {
    if (!state.agenticWorkspaceId || state.agenticGitBusy) return;
    const appApi = getAppApi();
    if (typeof appApi?.initAgenticGitRepository !== 'function') {
      addWorkspaceOpenEvent('git_error', 'Git init API is not available.');
      return;
    }
    state.agenticGitBusy = true;
    render();
    try {
      const out = await appApi.initAgenticGitRepository({
        workspaceId: state.agenticWorkspaceId
      });
      if (out?.canceled) return;
      if (out?.ok === false) throw new Error(gitFailureMessage(out, 'git_init_failed'));
      addWorkspaceOpenEvent('git_init', 'git init completed.');
      await refreshAgenticGit({ render: false });
    } catch (err) {
      state.agenticGitError = err?.message || String(err || 'git_init_failed');
      addWorkspaceOpenEvent('git_error', state.agenticGitError);
    } finally {
      state.agenticGitBusy = false;
      render();
    }
  }

  return {
    renderAgenticGitSummary,
    renderAgenticGitView,
    renderAgenticReviewGit,
    refreshAgenticGit,
    runSelectedAgenticGitAction,
    initSelectedAgenticGitRepository
  };
}

module.exports = { createAgenticGit };
