function createAgenticThreadId() {
  return `agentic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createAgenticWorkspace(dependencies: any = {}) {
  const {
    state,
    composerState,
    capturePrompt,
    transcript,
    modelService,
    storage,
    getAppApi,
    resetOutputScrollState,
    refreshApprovals,
    refreshGit,
    render,
    addWorkspaceOpenEvent,
    agenticEventIpcSequence,
    openWorkspacePicker
  } = dependencies;
  const {
    agenticRunIdValue,
    agenticRunThreadId,
    agenticRunWorkspaceId,
    mergeAgenticRunPreservingLocal
  } = transcript;
  const {
    agenticCapableModelRecords,
    defaultAgenticModelId
  } = modelService;
  const {
    loadStoredAgenticWorkspaceId,
    saveStoredAgenticThreadId,
    saveStoredAgenticWorkspaceId
  } = storage;

  function agenticRunLastSequence(run) {
    const events = Array.isArray(run?.agenticEvents)
      ? run.agenticEvents
      : Array.isArray(run?.events) ? run.events : [];
    return Math.max(
      0,
      Number(run?.lastSequence || run?.last_sequence || 0) || 0,
      ...events.map((event) => agenticEventIpcSequence(event))
    );
  }

  function rebuildAgenticRunSequenceWatermarks(runs) {
    state.agenticRunLastSequenceById = Object.fromEntries(
      (Array.isArray(runs) ? runs : [])
        .map((run) => [agenticRunIdValue(run), agenticRunLastSequence(run)])
        .filter(([runId, sequence]) => runId && Number(sequence) > 0)
    );
  }

  function agenticThreadModel(threadId = state.agenticThreadId) {
    const wantedThreadId = String(threadId || '').trim();
    const currentWorkspaceId = String(state.agenticWorkspaceId || '').trim();
    if (!wantedThreadId || !currentWorkspaceId) return '';
    const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
      .find((row) => (
        agenticRunWorkspaceId(row) === currentWorkspaceId &&
        agenticRunThreadId(row) === wantedThreadId &&
        String(row?.model || '').trim()
      ));
    return String(run?.model || '').trim();
  }

  function agenticModelLocked() {
    return Boolean(agenticThreadModel());
  }

  function resolveAgenticModelSelection() {
    const lockedModel = agenticThreadModel();
    if (lockedModel) return lockedModel;
    const current = String(state.agenticModel || '').trim();
    const capable = agenticCapableModelRecords();
    return capable.find((row) => row.id === current)?.id || defaultAgenticModelId();
  }

  function agenticRunMatchesCurrentThread(run) {
    const currentThreadId = String(state.agenticThreadId || '').trim();
    return Boolean(currentThreadId && agenticRunThreadId(run) === currentThreadId);
  }

  function selectedAgenticRun(options: any = {}) {
    const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    if (!runs.length) return null;
    const selectedId = String(state.agenticSelectedRunId || state.agenticRunId || '').trim();
    if (selectedId) {
      const selected = runs.find((run) => agenticRunIdValue(run) === selectedId);
      if (selected) return selected;
    }
    return options.fallbackToFirst === true ? runs[0] || null : null;
  }

  function activeAgenticRun() {
    const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const currentId = String(state.agenticRunId || '').trim();
    return (currentId ? runs.find((run) => agenticRunIdValue(run) === currentId) : null) || selectedAgenticRun();
  }

  function explicitlySelectedAgenticRun() {
    const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const selectedId = String(state.agenticSelectedRunId || '').trim();
    if (!selectedId) return null;
    return runs.find((run) => agenticRunIdValue(run) === selectedId) || null;
  }

  function latestCurrentThreadAgenticRun() {
    const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const currentThreadId = String(state.agenticThreadId || '').trim();
    if (!currentThreadId) return null;
    return runs.find((run) => agenticRunThreadId(run) === currentThreadId) || null;
  }

  function agenticTodoPanelRun() {
    const active = activeAgenticRun();
    const activeStatus = String(active?.status || '').trim().toLowerCase();
    if (state.agenticRunning || activeStatus === 'running' || activeStatus === 'waiting_approval') return active;
    return explicitlySelectedAgenticRun() || latestCurrentThreadAgenticRun() || active;
  }

  function applyAgenticWorkspaceSelection(workspace, options = {}) {
    workspace = workspace && typeof workspace === 'object' ? workspace : {};
    const workspaceId = String(workspace.id || workspace.workspaceId || '').trim();
    if (!workspaceId) return false;
    capturePrompt?.();
    composerState?.sync();
    const previousWorkspaceId = String(state.agenticWorkspaceId || '').trim();
    const previousWorkspaceKind = String(state.agenticWorkspaceKind || 'local');
    if (previousWorkspaceId && previousWorkspaceId !== workspaceId && previousWorkspaceKind === 'ssh') {
      void getAppApi()?.disconnectAgenticWorkspace?.({ workspaceId: previousWorkspaceId }).catch(() => {});
    }
    state.agenticRunsRefreshGeneration = Math.max(0, Number(state.agenticRunsRefreshGeneration || 0)) + 1;
    state.agenticWorkspaceId = workspaceId;
    composerState?.sync();
    state.agenticWorkspaceRootLabel = String(workspace.rootLabel || workspace.root || '').trim();
    state.agenticWorkspaceDisplayName = String(workspace.displayName || workspace.name || state.agenticWorkspaceRootLabel || '').trim();
    state.agenticWorkspacePolicy = workspace.policy && typeof workspace.policy === 'object' ? workspace.policy : null;
    state.agenticWorkspaceKind = String(workspace.kind || 'local');
    state.agenticWorkspaceTargetLabel = String(workspace.targetLabel || '');
    state.agenticWorkspaceConnectionState = state.agenticWorkspaceKind === 'ssh'
      ? String(workspace.connectionState || 'disconnected')
      : '';
    state.agenticRuns = [];
    state.agenticRunId = '';
    state.agenticSelectedRunId = '';
    state.agenticRunLastSequenceById = {};
    state.agenticApprovals = [];
    state.agenticApprovalBusyIds = [];
    state.agenticFinalizedApprovalIds = [];
    state.agenticApprovalsLoaded = false;
    state.agenticApprovalsRefreshing = false;
    state.agenticApprovalsRefreshGeneration = Math.max(0, Number(state.agenticApprovalsRefreshGeneration || 0)) + 1;
    if (previousWorkspaceId !== workspaceId) {
      state.agenticWorkspaceGeneration = Number(state.agenticWorkspaceGeneration || 0) + 1;
      state.agenticGitStatus = null;
      state.agenticGitDiff = null;
      state.agenticGitWorktrees = [];
      state.agenticGitScope = 'unstaged';
      state.agenticGitDiffPath = '';
      state.agenticReviewDiffPath = '';
      state.agenticGitBusy = false;
      state.agenticGitError = '';
      state.agenticGitCommitMessage = '';
      state.agenticGitWorktreeName = '';
      state.agenticGitWorktreeBase = '';
    }
    state.agenticCenterView = 'conversation';
    state.agenticTaskInboxOpen = false;
    state.agenticTaskSearchQuery = '';
    state.agenticWorkspaceMenuOpen = '';
    state.agenticWorkInspectorOpen = false;
    saveStoredAgenticWorkspaceId(workspaceId);
    if (options.event !== false) {
      state.agenticRunEvents = [{ type: 'workspace_selected', message: state.agenticWorkspaceDisplayName }];
    }
    return true;
  }

  async function refreshAgenticRuns(options = {}) {
    const appApi = getAppApi();
    if (!state.agenticWorkspaceId || typeof appApi?.listAgenticRuns !== 'function') return;
    const workspaceId = String(state.agenticWorkspaceId || '').trim();
    const refreshGeneration = Math.max(0, Number(state.agenticRunsRefreshGeneration || 0)) + 1;
    state.agenticRunsRefreshGeneration = refreshGeneration;
    const selectedId = String(Object.prototype.hasOwnProperty.call(options, 'selectedRunId')
      ? options.selectedRunId
      : state.agenticSelectedRunId || state.agenticRunId || '').trim();
    const autoSelect = options.autoSelect !== false;
    const out = await appApi.listAgenticRuns({
      workspaceId,
      limit: 100
    });
    if (refreshGeneration !== state.agenticRunsRefreshGeneration || workspaceId !== String(state.agenticWorkspaceId || '').trim()) return;
    const localRuns = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const localRunById = new Map(localRuns.map((run) => [agenticRunIdValue(run), run]).filter(([id]) => id));
    const activeRun = state.agenticRunning ? activeAgenticRun() : null;
    let runs = Array.isArray(out?.runs) ? out.runs : [];
    runs = runs.map((run) => mergeAgenticRunPreservingLocal(run, localRunById.get(agenticRunIdValue(run))));
    if (activeRun) {
      const activeId = agenticRunIdValue(activeRun);
      if (activeId && !runs.some((run) => agenticRunIdValue(run) === activeId)) {
        runs = [activeRun, ...runs];
      }
    }
    state.agenticRuns = runs.slice(0, 100);
    rebuildAgenticRunSequenceWatermarks(state.agenticRuns);
    const lockedModel = agenticThreadModel();
    state.agenticModel = lockedModel || resolveAgenticModelSelection();
    const previousActiveId = String(state.agenticRunId || '').trim();
    const currentThreadId = String(state.agenticThreadId || '').trim();
    const runningRun = state.agenticRuns.find((run) => (
      String(run?.status || '').trim().toLowerCase() === 'running' &&
      agenticRunIdValue(run) === previousActiveId
    )) || state.agenticRuns.find((run) => (
      String(run?.status || '').trim().toLowerCase() === 'running' &&
      agenticRunThreadId(run) === currentThreadId
    )) || state.agenticRuns.find((run) => String(run?.status || '').trim().toLowerCase() === 'running');
    const activeId = agenticRunIdValue(runningRun);
    state.agenticRunning = Boolean(activeId);
    if (selectedId && state.agenticRuns.some((run) => agenticRunIdValue(run) === selectedId)) {
      state.agenticSelectedRunId = selectedId;
    } else if (activeId) {
      state.agenticSelectedRunId = activeId;
    } else if (autoSelect && !composerState?.listDrafts().some((draft) => draft.threadId === state.agenticThreadId)) {
      state.agenticSelectedRunId = agenticRunIdValue(state.agenticRuns[0] || null);
    } else {
      state.agenticSelectedRunId = '';
    }
    if (activeId) {
      state.agenticRunId = activeId;
    } else if (!previousActiveId || !state.agenticRuns.some((run) => agenticRunIdValue(run) === previousActiveId)) {
      state.agenticRunId = state.agenticSelectedRunId;
    }
    if (!activeId && state.agenticRunId === state.agenticSelectedRunId) {
      const selected = selectedAgenticRun();
      const threadId = agenticRunThreadId(selected);
      if (threadId && threadId !== state.agenticThreadId) {
        capturePrompt?.();
        composerState?.activate(threadId);
        state.agenticThreadId = threadId;
      }
    }
    if (options.render !== false) render();
  }

  function startNewAgenticConversation() {
    if (state.agenticRunning || transcript.agenticInputBlocked?.(activeAgenticRun()) || Number(state.agenticAttachmentPendingCount || 0) > 0) return;
    capturePrompt?.();
    composerState?.sync();
    const threadId = createAgenticThreadId();
    composerState?.activate(threadId);
    state.agenticThreadId = threadId;
    state.agenticCommandMenuOpen = false;
    state.agenticRunEvents = [{ type: 'conversation_new', message: threadId }];
    state.agenticRunId = '';
    state.agenticSelectedRunId = '';
    state.agenticRunLastSequenceById = {};
    state.agenticCanceling = false;
    state.agenticModel = defaultAgenticModelId();
    state.agenticFinalReplayChunksByRunId = {};
    resetOutputScrollState();
    saveStoredAgenticThreadId(threadId);
    render({ preserveMessages: false });
    const workspaceId = state.agenticWorkspaceId;
    void refreshAgenticRuns({ autoSelect: false }).catch(() => {
      if (state.agenticWorkspaceId !== workspaceId) return;
      state.agenticComposerNotice = '작업 기록을 불러오지 못했습니다. 작성 중인 초안은 유지됩니다.';
      render();
    });
  }

  function selectRun(runId) {
    if (Number(state.agenticAttachmentPendingCount || 0) > 0) return false;
    const run = (state.agenticRuns || []).find((row) => agenticRunIdValue(row) === String(runId));
    if (!run) return false;
    capturePrompt?.();
    composerState?.sync();
    const blocked = state.agenticRunning || transcript.agenticInputBlocked?.(activeAgenticRun());
    state.agenticSelectedRunId = agenticRunIdValue(run);
    if (!blocked) {
      const threadId = agenticRunThreadId(run) || state.agenticThreadId;
      composerState?.activate(threadId);
      state.agenticThreadId = threadId;
      state.agenticRunId = agenticRunIdValue(run);
      state.agenticModel = agenticThreadModel(threadId) || resolveAgenticModelSelection();
      saveStoredAgenticThreadId(threadId);
    }
    state.agenticTaskInboxOpen = false;
    state.agenticTaskSearchQuery = '';
    state.agenticWorkspaceMenuOpen = '';
    resetOutputScrollState();
    render({ preserveMessages: false });
    return true;
  }

  function selectDraft(threadId) {
    if (state.agenticRunning || transcript.agenticInputBlocked?.(activeAgenticRun()) || Number(state.agenticAttachmentPendingCount || 0) > 0) return false;
    if (!composerState?.listDrafts().some((draft) => draft.threadId === threadId)) return false;
    capturePrompt?.();
    composerState.activate(threadId);
    const run = (state.agenticRuns || []).find((row) => agenticRunThreadId(row) === threadId);
    state.agenticRunId = agenticRunIdValue(run);
    state.agenticSelectedRunId = state.agenticRunId;
    state.agenticTaskInboxOpen = false;
    state.agenticTaskSearchQuery = '';
    state.agenticModel = agenticThreadModel(threadId) || resolveAgenticModelSelection();
    saveStoredAgenticThreadId(threadId);
    resetOutputScrollState();
    render({ preserveMessages: false });
    return true;
  }

  async function selectAgenticWorkspace(options: any = {}) {
    if (options.local === true) return await selectLocalAgenticWorkspace();
    if (typeof openWorkspacePicker === 'function') return await openWorkspacePicker();
    return await selectLocalAgenticWorkspace();
  }

  async function selectLocalAgenticWorkspace() {
    const appApi = getAppApi();
    if (state.agenticRunning || Number(state.agenticAttachmentPendingCount || 0) > 0 || typeof appApi?.selectAgenticWorkspace !== 'function') return;
    try {
      const out = await appApi.selectAgenticWorkspace({
        title: 'Agentic workspace 선택',
        buttonLabel: 'workspace 선택'
      });
      if (out?.canceled) return;
      const workspace = out?.workspace && typeof out.workspace === 'object' ? out.workspace : {};
      applyAgenticWorkspaceSelection(workspace);
      await refreshApprovals();
      await refreshAgenticRuns({ render: false });
      await refreshGit({ render: false });
      render();
    } catch (err) {
      state.agenticRunEvents = [{
        type: 'workspace_error',
        message: err?.message || String(err || 'workspace_select_failed')
      }];
      render();
    }
  }

  async function openSelectedAgenticWorkspace(action) {
    const mode = action === 'vscode' ? 'vscode' : 'explorer';
    const targetLabel = mode === 'vscode' ? 'VS Code' : '탐색기';
    if (!state.agenticWorkspaceId) {
      addWorkspaceOpenEvent('workspace_open_error', 'workspace를 먼저 선택하세요.');
      return;
    }
    if (state.agenticWorkspaceKind === 'ssh' && mode === 'explorer') {
      addWorkspaceOpenEvent('workspace_open_error', '원격 workspace는 로컬 탐색기에서 열 수 없습니다. VS Code에서 열기를 사용하세요.');
      return;
    }
    const apiName = mode === 'vscode' ? 'openAgenticWorkspaceInVSCode' : 'openAgenticWorkspaceInExplorer';
    const opener = getAppApi()?.[apiName];
    if (typeof opener !== 'function') {
      addWorkspaceOpenEvent('workspace_open_error', `${targetLabel} 열기 API를 사용할 수 없습니다.`);
      return;
    }
    try {
      await opener({ workspaceId: state.agenticWorkspaceId });
      addWorkspaceOpenEvent('workspace_opened', `${targetLabel}로 workspace를 열었습니다.`);
    } catch (err) {
      addWorkspaceOpenEvent('workspace_open_error', `${targetLabel}로 열기 실패: ${err?.message || err}`);
    }
  }

  async function restoreAgenticWorkspaceSelection() {
    const appApi = getAppApi();
    if (state.agenticWorkspaceId || typeof appApi?.listAgenticWorkspaces !== 'function') return;
    try {
      const out = await appApi.listAgenticWorkspaces();
      const workspaces = Array.isArray(out?.workspaces) ? out.workspaces : [];
      const storedId = loadStoredAgenticWorkspaceId();
      const workspace = workspaces.find((row) => String(row?.id || row?.workspaceId || '').trim() === storedId) || workspaces[0];
      if (!workspace) {
        saveStoredAgenticWorkspaceId('');
        return;
      }
      if (applyAgenticWorkspaceSelection(workspace, { event: false })) {
        await refreshApprovals();
        await refreshAgenticRuns({ render: false });
        if (workspace.kind !== 'ssh') await refreshGit({ render: false });
        render();
      }
    } catch {
      // Best-effort restore only; manual selection remains available.
    }
  }

  return {
    agenticThreadModel,
    agenticModelLocked,
    resolveAgenticModelSelection,
    agenticRunMatchesCurrentThread,
    selectedAgenticRun,
    activeAgenticRun,
    explicitlySelectedAgenticRun,
    latestCurrentThreadAgenticRun,
    agenticTodoPanelRun,
    applyAgenticWorkspaceSelection,
    refreshAgenticRuns,
    startNewAgenticConversation,
    selectRun,
    selectDraft,
    selectAgenticWorkspace,
    openSelectedAgenticWorkspace,
    restoreAgenticWorkspaceSelection
  };
}

module.exports = { createAgenticWorkspace, createAgenticThreadId };
