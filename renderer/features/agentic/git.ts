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
    const files = Array.isArray(status?.files) ? status.files.slice(0, 12) : [];
    if (!files.length) return '<p class="empty-note agentic-git-empty">변경 사항 없음</p>';
    return `
      <div class="agentic-git-file-list">
        ${files.map((file) => {
          const filePath = String(file?.path || '');
          const selected = filePath && state.agenticGitDiffPath === filePath;
          const canStage = file.unstaged || file.untracked || !file.staged;
          const canUnstage = file.staged;
          const canRevert = file.unstaged && !file.untracked;
          return `
            <div class="agentic-git-file-row ${selected ? 'active' : ''}">
              <button type="button" class="agentic-git-file-path" data-agentic-git-file="${escAttr(filePath)}" title="${escAttr(filePath)}" aria-label="${escAttr(`${file.xy || ''} ${filePath}`.trim())}" aria-current="${selected}">
                <span>${esc(file.xy || '')}</span>
                <strong>${esc(filePath)}</strong>
              </button>
              <div class="agentic-git-file-actions">
                <button type="button" class="secondary slim-btn" data-agentic-git-action="stage" data-agentic-git-path="${escAttr(filePath)}" ${canStage ? '' : 'disabled'}>+</button>
                <button type="button" class="secondary slim-btn" data-agentic-git-action="unstage" data-agentic-git-path="${escAttr(filePath)}" ${canUnstage ? '' : 'disabled'}>-</button>
                <button type="button" class="secondary slim-btn danger" data-agentic-git-action="revert" data-agentic-git-path="${escAttr(filePath)}" ${canRevert ? '' : 'disabled'}>x</button>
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
    const files = Array.isArray(status?.files) ? status.files : [];
    const repoReady = hasWorkspace && Boolean(status) && status?.isRepo !== false && status?.ok !== false;
    const expanded = state.agenticInspectorSections?.git !== false;
    return `
      <section class="agentic-git-summary" data-agentic-git-summary>
        <div class="agentic-section-head">
          <div><p class="eyebrow">GIT</p><h3>${esc(status?.branch || 'Repository')}</h3></div>
          <button type="button" class="agentic-inspector-section-toggle pill ${agenticGitStatusTone(status)}" data-agentic-inspector-section="git" aria-expanded="${expanded}">${esc(agenticGitStatusLabel(status))}</button>
        </div>
        <div class="agentic-git-summary-body" ${expanded ? '' : 'hidden'}>
          ${!hasWorkspace ? '<p class="empty-note agentic-git-empty">workspace를 선택하세요</p>' : `
            <div class="agentic-git-counts" aria-label="Git change counts">
              <span>변경 파일 ${esc(formatNumber(Number(counts.dirty || 0)))}</span>
              <span>staged ${esc(formatNumber(Number(counts.staged || 0)))}</span>
            </div>
            ${state.agenticGitError ? `<p class="notice danger agentic-git-notice">${esc(state.agenticGitError)}</p>` : ''}
            ${!status ? '<p class="empty-note agentic-git-empty">Git 상태를 불러오지 않았습니다.</p>' : status?.isRepo === false || status?.ok === false ? `
              <p class="notice ${status?.code === 'git_unavailable' ? 'danger' : 'warning'} agentic-git-notice">${status?.code === 'git_unavailable' ? 'Git 실행 파일을 사용할 수 없습니다.' : 'Git 저장소가 아닙니다'}</p>
              ${status?.isRepo === false && status?.canInit !== false ? '<button type="button" class="secondary slim-btn danger" data-agentic-git-init>Git 저장소 초기화</button>' : ''}
            ` : status.clean ? '<p class="empty-note agentic-git-empty">변경 사항 없음</p>' : `
              <div class="agentic-git-summary-files">
                ${files.slice(0, 5).map((file) => `
                  <button type="button" data-agentic-git-file="${escAttr(file.path)}" title="${escAttr(file.path)}" aria-label="${escAttr(`${file.xy || ''} ${file.path || ''}`.trim())}" aria-current="${state.agenticGitDiffPath === String(file.path || '')}">
                    <span>${esc(file.xy || '')}</span><strong>${esc(file.path)}</strong>
                  </button>
                `).join('')}
              </div>
            `}
          `}
          <div class="agentic-git-summary-actions">
            <button type="button" class="secondary slim-btn" data-agentic-git-refresh ${hasWorkspace && !state.agenticGitBusy ? '' : 'disabled'}>새로고침</button>
            <button type="button" class="secondary slim-btn" data-agentic-git-action="stage" data-agentic-git-all="true" ${repoReady && Number(counts.unstaged || 0) > 0 ? '' : 'disabled'}>Stage all</button>
            <button type="button" class="secondary slim-btn" data-agentic-git-details ${repoReady ? '' : 'disabled'}>변경 검토</button>
          </div>
        </div>
      </section>
    `;
  }

  function renderAgenticGitView(hasWorkspace) {
    const status = state.agenticGitStatus && typeof state.agenticGitStatus === 'object' ? state.agenticGitStatus : null;
    const disabled = !hasWorkspace || state.agenticGitBusy;
    const repoReady = hasWorkspace && Boolean(status) && status?.isRepo !== false && status?.ok !== false;
    const diffText = repoReady && state.agenticGitDiff?.diff
      ? String(state.agenticGitDiff.diff || '').slice(0, 12000)
      : '';
    const diffNotice = repoReady
      ? state.agenticGitDiffPath
        ? `${state.agenticGitScope} · ${state.agenticGitDiffPath}`
        : `${state.agenticGitScope} diff`
      : 'Git 저장소가 확인되면 diff를 표시합니다.';
    return `
      <section class="agentic-git-view" data-agentic-git-view aria-label="Git 변경 검토">
        <header class="agentic-git-view-head">
          <div><p class="eyebrow">GIT CHANGES</p><h3>${esc(status?.branch || 'Repository')}</h3><span>${esc(agenticGitCountSummary(status))}</span></div>
          <button type="button" class="secondary slim-btn" data-agentic-git-refresh ${state.agenticGitBusy || !hasWorkspace ? 'disabled' : ''}>새로고침</button>
        </header>
        ${!hasWorkspace ? '<p class="empty-note agentic-git-empty">workspace를 선택하세요</p>' : `
          ${state.agenticGitError ? `<p class="notice danger agentic-git-notice">${esc(state.agenticGitError)}</p>` : ''}
          ${!status ? '<p class="empty-note agentic-git-empty">Git 상태를 불러오지 않았습니다.</p>' : status?.isRepo === false || status?.ok === false ? `
            <p class="notice ${status?.code === 'git_unavailable' ? 'danger' : 'warning'} agentic-git-notice">${status?.code === 'git_unavailable' ? 'Git 실행 파일을 사용할 수 없습니다.' : 'Git 저장소가 아닙니다'}</p>
            ${status?.isRepo === false && status?.canInit !== false ? '<button type="button" class="secondary slim-btn danger" data-agentic-git-init>Git 저장소 초기화</button>' : ''}
          ` : `
            <div class="agentic-git-toolbar" aria-label="Git diff 범위">${renderAgenticGitScopeButtons(disabled)}</div>
            <div class="agentic-git-actions">
              <button type="button" class="secondary slim-btn" data-agentic-git-action="stage" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Stage all</button>
              <button type="button" class="secondary slim-btn" data-agentic-git-action="unstage" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Unstage all</button>
              <button type="button" class="secondary slim-btn danger" data-agentic-git-action="revert" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Revert all</button>
              <button type="button" class="secondary slim-btn" data-agentic-git-action="push" ${disabled ? 'disabled' : ''}>Push</button>
              <button type="button" class="secondary slim-btn" data-agentic-git-action="create_pr" ${disabled ? 'disabled' : ''}>PR</button>
            </div>
            <div class="agentic-git-commit-row">
              <input id="agenticGitCommitMessage" type="text" value="${escAttr(state.agenticGitCommitMessage || '')}" placeholder="Commit message" ${disabled ? 'disabled' : ''} />
              <button type="button" class="secondary slim-btn" data-agentic-git-action="commit" ${disabled ? 'disabled' : ''}>Commit</button>
            </div>
            <div class="agentic-git-view-layout">
              <aside class="agentic-git-files" aria-label="변경 파일">${renderAgenticGitFileRows(status)}</aside>
              <div class="agentic-git-diff-pane">
                <div class="agentic-git-diff-head"><span>${esc(diffNotice)}</span>${state.agenticGitDiffPath ? '<button type="button" class="secondary slim-btn" data-agentic-git-file="">모든 파일</button>' : ''}</div>
                <pre class="agentic-git-diff" tabindex="0">${esc(diffText || '이 범위에 diff가 없습니다.')}</pre>
              </div>
            </div>
            <section class="agentic-git-worktrees" aria-label="Git worktree">
              <div class="agentic-git-worktree-create">
                <input id="agenticGitWorktreeName" type="text" value="${escAttr(state.agenticGitWorktreeName || '')}" placeholder="Worktree name" ${disabled ? 'disabled' : ''} />
                <input id="agenticGitWorktreeBase" type="text" value="${escAttr(state.agenticGitWorktreeBase || '')}" placeholder="Base ref" ${disabled ? 'disabled' : ''} />
                <button type="button" class="secondary slim-btn" data-agentic-git-action="create_worktree" ${disabled ? 'disabled' : ''}>Add worktree</button>
              </div>
              ${renderAgenticGitWorktrees()}
            </section>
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
    if (shouldRender) render();
    try {
      const status = await appApi.getAgenticGitStatus({ workspaceId: state.agenticWorkspaceId });
      state.agenticGitStatus = status;
      if (status?.isRepo === false || status?.ok === false) {
        state.agenticGitDiff = null;
        state.agenticGitWorktrees = [];
        state.agenticGitDiffPath = '';
        state.agenticGitError = status?.code && status.code !== 'git_repo_required' ? String(status.code) : '';
        return;
      }
      if (typeof appApi?.getAgenticGitDiff === 'function') {
        state.agenticGitDiff = await appApi.getAgenticGitDiff({
          workspaceId: state.agenticWorkspaceId,
          scope: state.agenticGitScope || 'unstaged',
          path: state.agenticGitDiffPath || '',
          maxChars: 40000
        });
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
        addWorkspaceOpenEvent('git_error', 'Commit message is required.');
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
      if (out?.ok === false) throw new Error(out.error || out.stderr || out.code || 'git_action_failed');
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
      if (out?.ok === false) throw new Error(out.error || out.stderr || 'git_init_failed');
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
    refreshAgenticGit,
    runSelectedAgenticGitAction,
    initSelectedAgenticGitRepository
  };
}

module.exports = { createAgenticGit };
