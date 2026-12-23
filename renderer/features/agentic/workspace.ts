const { applyAgenticFollowUpSnapshot } = require('./follow-ups');
const { ownsActiveExecution } = require('../../../src/agentic/runStatus');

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
    captureThreadScroll,
    restoreThreadScroll,
    refreshApprovals,
    refreshGit,
    render,
    renderHistory,
    addWorkspaceOpenEvent,
    agenticEventIpcSequence,
    openWorkspacePicker,
    reconnectProject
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
    saveStoredAgenticWorkspaceId
  } = storage;
  let indexRequest = null;
  let selectionGeneration = 0;
  const projects = new Map();
  const projectReads = new Map();
  const recentProjects = new Set();
  const recentHistory = { summaries: true, recentConversations: true, limit: 5 };

  function projectHidden(id, hidden?: boolean) {
    const key = 'private-archive:hidden-ssh-project:' + id;
    try {
      const preferences = globalThis.localStorage;
      if (hidden === undefined) return preferences?.getItem(key) === '1';
      if (hidden) preferences?.setItem(key, '1');
      else preferences?.removeItem(key);
    } catch {
      // The sidebar still works for this session when preferences are unavailable.
    }
    return false;
  }

  function rememberProject(record) {
    if (!record?.id) return;
    const project = projects.get(record.id) || { expanded: false };
    project.record = record;
    projects.set(record.id, project);
    state.agenticProjects = projects;
    return project;
  }

  function isOffline(record) {
    return record.kind === 'ssh' && record.connectionState !== 'connected';
  }

  async function readProjectHistory(id) {
    const project = projects.get(id);
    if (!project || isOffline(project.record) || id === state.agenticWorkspaceId) return;
    const request = {};
    projectReads.set(id, request);
    project.error = false;
    try {
      const api = getAppApi();
      const [out, pending] = await Promise.all([
        api.listAgenticRuns({ workspaceId: id, ...(project.showAll ? { historyIndex: true } : recentHistory) }),
        api.listAgenticApprovals?.({ workspaceId: id })
      ]);
      if (projectReads.get(id) !== request) return;
      if (!Array.isArray(out?.runs)) throw new Error('history_unavailable');
      project.runs = out.runs.map(row => ({ ...row, summaryOnly: true }));
      project.hasMore = out.hasMore;
      project.approvals = pending?.approvals || [];
    } catch {
      if (projectReads.get(id) === request) project.error = true;
    } finally {
      if (projectReads.get(id) === request) {
        projectReads.delete(id);
        renderHistory?.();
      }
    }
  }

  function backgroundEvent(envelope) {
    const id = envelope?.workspaceId;
    const project = projects.get(id);
    if (!project || id === state.agenticWorkspaceId) return;
    const type = envelope.event?.type || '';
    if (!/^(run_start|queued_run_started|run_terminal|approval_|codex_user_input_)/.test(type)
        && !(type === 'tool_result' && envelope.event.output?.approval_required)) return;
    clearTimeout(project.refreshTimer);
    project.refreshTimer = setTimeout(() => void readProjectHistory(id), 100);
  }

  async function removeProject(project) {
    const { id, kind } = project.record;
    if (kind !== 'ssh') return;
    project.removing = true;
    project.removeError = '';
    renderHistory?.();
    try {
      const api = getAppApi();
      if (!isOffline(project.record)) {
        const page = await api.listAgenticRuns({ workspaceId: id, summaries: true, limit: 1 });
        if ((id === state.agenticWorkspaceId && workspaceHasActiveRun()) ||
            page.runs.some(ownsActiveExecution) || page.additionalActiveRuns?.some(ownsActiveExecution)) {
          project.removeError = '실행 중인 작업을 먼저 중지하세요.';
          return;
        }
        await api.disconnectAgenticWorkspace({ workspaceId: id });
      }
    } catch {
      project.removeError = '연결을 해제하지 못했습니다. 다시 시도하세요.';
      return;
    } finally {
      project.removing = false;
      if (project.removeError) renderHistory?.();
    }
    clearTimeout(project.refreshTimer);
    projectReads.delete(id);
    recentProjects.delete(project);
    projects.delete(id);
    projectHidden(id, true);
    if (id !== state.agenticWorkspaceId) {
      renderHistory?.();
      return;
    }
    const remaining = [...projects.values()];
    const next = remaining.find(row => !row.removing && !isOffline(row.record));
    if (next) return projectAction(next.record.id, 'open');
    const offline = remaining.find(row => !row.removing);
    if (await applyAgenticWorkspaceSelection(offline?.record, { clear: !offline, event: false })) {
      state.agenticRunEvents = [];
      render({ preserveMessages: false });
    }
  }

  async function projectAction(id, action, runId = '') {
    const project = projects.get(id);
    if (!project || project.removing || Number(state.agenticAttachmentPendingCount || 0) > 0) return;
    if (action === 'remove') return removeProject(project);
    if (action === 'more') {
      project.showAll = true;
      return readProjectHistory(id);
    }
    if (action === 'toggle') {
      project.expanded = !project.expanded;
      if (!project.expanded) {
        project.showAll = false;
        if (id === state.agenticWorkspaceId && !state.agenticTaskSearchQuery) {
          state.agenticHistoryLimit = recentHistory.limit;
        }
      }
      renderHistory?.();
      if (project.expanded) await readProjectHistory(id);
      return;
    }
    if (isOffline(project.record)) {
      await reconnectProject(project.record);
      if (state.agenticWorkspaceId !== id || state.agenticWorkspaceConnectionState !== 'connected') return;
    }
    let summary = project.runs?.find(row => agenticRunIdValue(row) === runId);
    project.expanded = true;
    if (id === state.agenticWorkspaceId) {
      selectionRequest += 1;
      state.agenticTaskInboxOpen = false;
    } else {
      if (!await applyAgenticWorkspaceSelection(project.record, { runId, project })) return;
      const preview = selectedAgenticRun();
      if (runId && state.agenticSelectedRunId === runId) summary = null;
      if (action === 'new') startNewAgenticConversation();
      else render({ preserveMessages: false });
      const generation = selectionGeneration;
      void refreshGit({ background: true });
      try {
        const autoSelect = action !== 'new' && !summary;
        await Promise.all([refreshApprovals(), refreshAgenticRuns({ render: false, autoSelect })]);
      } catch {
        if (id === state.agenticWorkspaceId) render();
        return;
      }
      if (id !== state.agenticWorkspaceId || generation !== selectionGeneration) return;
      if (action === 'new') {
        render({ preserveMessages: true });
        return true;
      }
      if (preview && preview === selectedAgenticRun()) {
        render({ preserveMessages: true });
        return true;
      }
    }
    if (action === 'new') return startNewAgenticConversation();
    if (summary) {
      if (state.agenticRuns.some(row => agenticRunIdValue(row) === runId)) return selectRun(runId);
      return loadHistoryRun(summary, true);
    }
    render({ preserveMessages: false });
  }

  function resetHistorySearch(query = '', limit = query.trim() ? 100 : recentHistory.limit) {
    selectionGeneration += 1;
    state.agenticTaskSearchQuery = query;
    state.agenticHistoryLimit = limit;
    if (state.agenticHistoryPending === 'detail') state.agenticHistoryPending = '';
    if (state.agenticHistoryError?.kind === 'detail') state.agenticHistoryError = null;
  }

  async function loadHistoryIndex() {
    if (!state.agenticWorkspaceId || !state.agenticHistoryHasMore || state.agenticHistoryIndex || indexRequest) {
      renderHistory?.();
      return;
    }
    const workspaceId = state.agenticWorkspaceId;
    const request = {};
    indexRequest = request;
    state.agenticHistoryPending = 'index';
    state.agenticHistoryError = null;
    renderHistory?.();
    try {
      const out = await getAppApi().listAgenticRuns({ workspaceId, historyIndex: true });
      if (indexRequest !== request || state.agenticWorkspaceId !== workspaceId) return;
      if (out?.ok === false || !Array.isArray(out?.runs)) throw new Error('history_unavailable');
      state.agenticHistoryIndex = out.runs;
    } catch {
      if (indexRequest === request && state.agenticWorkspaceId === workspaceId) state.agenticHistoryError = { kind: 'index' };
    } finally {
      if (indexRequest === request) {
        indexRequest = null;
        if (state.agenticHistoryPending === 'index') state.agenticHistoryPending = '';
        renderHistory?.();
      }
    }
  }

  function searchHistory(query) {
    const project = projects.get(state.agenticWorkspaceId);
    if (project) project.expanded = true;
    resetHistorySearch(String(query || ''));
    if (state.agenticTaskSearchQuery.trim()) void loadHistoryIndex();
    else renderHistory?.();
  }

  function showMoreHistory() {
    state.agenticHistoryLimit = Number(state.agenticHistoryLimit || recentHistory.limit) + 100;
    return loadHistoryIndex();
  }

  function retryHistory() {
    const error = state.agenticHistoryError;
    if (error?.kind === 'detail') return selectRun(error.runId);
    if (error?.kind === 'recent') return refreshAgenticRuns().catch(() => {});
    return loadHistoryIndex();
  }
  let selectionRequest = 0;
  let preserveSelectedThread = false;
  let restoredThreadId = '';

  function agenticRunLastSequence(run) {
    const events = Array.isArray(run?.agenticEvents)
      ? run.agenticEvents
      : Array.isArray(run?.events) ? run.events : [];
    let sequence = Math.max(0, Number(run?.lastSequence || run?.last_sequence || 0) || 0);
    for (const event of events) sequence = Math.max(sequence, agenticEventIpcSequence(event));
    return sequence;
  }

  function rebuildAgenticRunSequenceWatermarks(runs) {
    const previous = state.agenticRunLastSequenceById || {};
    state.agenticRunLastSequenceById = Object.fromEntries(
      (Array.isArray(runs) ? runs : [])
        .map((run) => {
          const id = agenticRunIdValue(run);
          return [id, Math.max(previous[id] || 0, agenticRunLastSequence(run))];
        })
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
        !row.startRejected &&
        String(row?.model || '').trim()
      ));
    return String(run?.model || '').trim();
  }

  function agenticModelLocked() {
    return Boolean(state.modelOptionsLoading || state.agenticFollowUpSubmission);
  }

  function resolveAgenticModelSelection() {
    const selected = composerState?.sync?.()?.model || agenticThreadModel();
    if (selected) return selected;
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

  function runningAgenticRunInThread(threadId) {
    return state.agenticRuns?.find(run => agenticRunThreadId(run) === threadId && ownsActiveExecution(run)) || null;
  }

  function workspaceHasActiveRun() {
    return Boolean(state.agenticRunning || state.agenticRuns?.some(ownsActiveExecution));
  }

  function activateAgenticThread(threadId, runId) {
    const changed = state.agenticThreadId !== threadId;
    if (changed) state.agenticComputerSelection = null;
    if (changed) captureThreadScroll?.();
    composerState?.activate(threadId);
    state.agenticThreadId = threadId;
    const running = runningAgenticRunInThread(threadId);
    state.agenticRunId = agenticRunIdValue(running) || runId;
    state.agenticRunning = Boolean(running);
    state.agenticCanceling = Boolean(running?.cancelPending);
    state.agenticModel = resolveAgenticModelSelection();
    if (changed) {
      state.agenticCommandMenuOpen = false;
      state.agenticCenterView = 'conversation';
      const run = running || state.agenticRuns?.find(row => agenticRunIdValue(row) === runId);
      state.agenticRunEvents = (run?.agenticEvents || run?.events || []).slice(-120);
      restoreThreadScroll?.();
    }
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

  async function applyAgenticWorkspaceSelection(workspace, options = {}) {
    workspace = workspace && typeof workspace === 'object' ? workspace : {};
    const workspaceId = String(workspace.id || workspace.workspaceId || '').trim();
    if (!workspaceId && !options.clear) return false;
    capturePrompt?.();
    composerState?.sync();
    const request = ++selectionRequest;
    selectionGeneration += 1;
    indexRequest = null;
    const offline = isOffline(workspace);
    const savedThreadId = offline || options.clear ? null : await composerState?.loadWorkspace?.(workspaceId);
    if (request !== selectionRequest) return false;
    if (options.project && (options.project.removing || projects.get(workspaceId) !== options.project)) return false;
    const previousWorkspaceId = String(state.agenticWorkspaceId || '').trim();
    const previous = projects.get(previousWorkspaceId);
    if (previous && !isOffline(previous.record)) {
      const selected = selectedAgenticRun();
      const threadId = state.agenticThreadId;
      previous.approvals = state.agenticApprovals;
      recentProjects.delete(previous);
      previous.conversation = null;
      if (selected && agenticRunThreadId(selected) === threadId && !needsThreadDetail(selected)) {
        previous.conversation = {
          threadId, selectedId: agenticRunIdValue(selected),
          runs: state.agenticRuns.filter(row => agenticRunThreadId(row) === threadId || row.summaryOnly),
          hasMore: state.agenticHistoryHasMore
        };
        recentProjects.add(previous);
        if (recentProjects.size > 10) {
          const oldest = recentProjects.values().next().value;
          oldest.conversation = null;
          recentProjects.delete(oldest);
        }
      }
    }
    const project = rememberProject(workspace);
    if (workspace.kind === 'ssh' && !offline) projectHidden(workspaceId, false);
    const cached = !offline && project?.conversation;
    const restore = cached && cached.threadId === savedThreadId && (!options.runId || options.runId === cached.selectedId);
    if (project) {
      project.showAll = false;
      recentProjects.delete(project);
      project.conversation = null;
      project.expanded = true;
      projectReads.delete(workspaceId);
      clearTimeout(project.refreshTimer);
    }
    state.agenticRunsRefreshGeneration = Math.max(0, Number(state.agenticRunsRefreshGeneration || 0)) + 1;
    const needsNewThread = savedThreadId === null || (previousWorkspaceId && previousWorkspaceId !== workspaceId);
    const threadId = savedThreadId || (!needsNewThread && state.agenticThreadId) || createAgenticThreadId();
    restoredThreadId = savedThreadId || '';
    preserveSelectedThread = Boolean(savedThreadId) || savedThreadId === null;
    captureThreadScroll?.();
    if (composerState) composerState.activate(threadId, workspaceId, !offline && !options.clear);
    else {
      state.agenticWorkspaceId = workspaceId;
      state.agenticThreadId = threadId;
    }
    state.agenticWorkspaceRootLabel = String(workspace.rootLabel || workspace.root || '').trim();
    state.agenticWorkspaceDisplayName = String(workspace.displayName || workspace.name || state.agenticWorkspaceRootLabel || '').trim();
    state.agenticWorkspacePolicy = workspace.policy && typeof workspace.policy === 'object' ? workspace.policy : null;
    state.agenticWorkspaceKind = options.clear ? '' : String(workspace.kind || 'local');
    state.agenticWorkspaceTargetLabel = String(workspace.targetLabel || '');
    state.agenticWorkspaceConnectionState = state.agenticWorkspaceKind === 'ssh'
      ? String(workspace.connectionState || 'disconnected')
      : '';
    state.agenticRuns = restore ? cached.runs : !offline && project?.runs ? [...project.runs] : [];
    indexRequest = null;
    state.agenticHistoryIndex = null;
    state.agenticHistoryHasMore = restore ? cached.hasMore : Boolean(project?.hasMore);
    state.agenticHistoryPending = '';
    state.agenticHistoryError = null;
    state.agenticRunId = '';
    state.agenticSelectedRunId = '';
    state.agenticEmptyThreadId = '';
    state.agenticRunning = false;
    state.agenticCanceling = false;
    state.agenticRunLastSequenceById = {};
    state.agenticFinalReplayChunksByRunId = {};
    if (restore) {
      state.agenticSelectedRunId = cached.selectedId;
      rebuildAgenticRunSequenceWatermarks(state.agenticRuns);
      activateAgenticThread(threadId, cached.selectedId);
    }
    restoreThreadScroll?.();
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
    resetHistorySearch();
    state.agenticWorkspaceMenuOpen = '';
    state.agenticWorkInspectorOpen = false;
    saveStoredAgenticWorkspaceId(workspaceId);
    if (previous?.expanded && previousWorkspaceId !== workspaceId && !previous.runs) void readProjectHistory(previousWorkspaceId);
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
    const selectionAtRequest = selectionGeneration;
    const sequencesAtRequest = state.agenticRunLastSequenceById || {};
    state.agenticRunsRefreshGeneration = refreshGeneration;
    if (options.restoreDraft && composerState) {
      const threadId = await composerState.loadWorkspace(workspaceId);
      if (state.agenticWorkspaceId !== workspaceId || state.agenticRunsRefreshGeneration !== refreshGeneration) return;
      if (threadId && selectionGeneration === selectionAtRequest) {
        restoredThreadId = threadId;
        preserveSelectedThread = true;
        composerState.activate(threadId, workspaceId);
      }
    }
    const autoSelect = options.autoSelect !== false;
    if (!state.agenticRuns?.length) {
      state.agenticHistoryPending = 'recent';
      state.agenticHistoryError = null;
      renderHistory?.();
    }
    const threadToRestore = autoSelect && restoredThreadId === state.agenticThreadId ? restoredThreadId : '';
    const cachedThread = threadToRestore && selectedAgenticRun() && !needsThreadDetail(selectedAgenticRun());
    let restoredRun;
    let archivedChanges = false;
    let out;
    try {
      out = await appApi.listAgenticRuns({ workspaceId, ...recentHistory });
      if (out?.ok === false || !Array.isArray(out?.runs)) throw new Error('history_unavailable');
      if (threadToRestore && (out.hasMore ?? out.runs.length >= recentHistory.limit)
        && refreshGeneration === state.agenticRunsRefreshGeneration && workspaceId === state.agenticWorkspaceId) {
        if (!out.runs.some(run => agenticRunThreadId(run) === threadToRestore)) {
          const older = await appApi.listAgenticRuns({ workspaceId, threadId: threadToRestore, threadScoped: true,
            ...(cachedThread ? { historyIndex: true } : { limit: 1, summaries: true }) });
          if (older?.ok === false || !Array.isArray(older?.runs)) throw new Error('history_unavailable');
          if (cachedThread) {
            const cached = new Map(state.agenticRuns.map(row => [agenticRunIdValue(row), row]));
            archivedChanges = older.runs.some(row => {
              const local: any = cached.get(agenticRunIdValue(row));
              return !local || local.updatedAt !== row.updatedAt || local.status !== row.status;
            });
          } else {
            restoredRun = older.runs.find(run => agenticRunThreadId(run) === threadToRestore);
          }
        }
      }
    } catch (error) {
      if (refreshGeneration !== state.agenticRunsRefreshGeneration || workspaceId !== state.agenticWorkspaceId) return;
      state.agenticHistoryError = { kind: 'recent' };
      if (state.agenticHistoryPending === 'recent') state.agenticHistoryPending = '';
      renderHistory?.();
      throw error;
    }
    if (refreshGeneration !== state.agenticRunsRefreshGeneration || workspaceId !== String(state.agenticWorkspaceId || '').trim()) return;
    applyAgenticFollowUpSnapshot(state, out.followUps);
    if (threadToRestore) restoredThreadId = '';
    if (state.agenticHistoryPending === 'recent') state.agenticHistoryPending = '';
    if (state.agenticHistoryError?.kind === 'recent') state.agenticHistoryError = null;
    state.agenticHistoryHasMore = out.hasMore ?? out.runs.length >= recentHistory.limit;
    const currentProject = projects.get(workspaceId);
    if (currentProject) {
      currentProject.runs = out.runs;
      currentProject.hasMore = state.agenticHistoryHasMore;
      currentProject.error = false;
    }
    state.agenticHistoryIndex = null;
    indexRequest = null;
    if (state.agenticHistoryPending === 'index') state.agenticHistoryPending = '';
    const selectedId = String(selectionGeneration === selectionAtRequest && Object.prototype.hasOwnProperty.call(options, 'selectedRunId')
      ? options.selectedRunId
      : state.agenticSelectedRunId || state.agenticRunId || '').trim();
    const localRuns = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const localRunById = new Map(localRuns.map((run) => [agenticRunIdValue(run), run]).filter(([id]) => id));
    const page = [...out.runs, ...(out.additionalActiveRuns || [])];
    const pageIds = new Set(page.map(agenticRunIdValue));
    const arrivedDuringRefresh = row => {
      const id = agenticRunIdValue(row);
      return (state.agenticRunLastSequenceById?.[id] || 0) > (sequencesAtRequest[id] || 0);
    };
    state.agenticRuns = [
      ...localRuns.filter(row => !pageIds.has(agenticRunIdValue(row)) && (ownsActiveExecution(row) || arrivedDuringRefresh(row))),
      ...page.map(run => {
        if (!run.summaryOnly) return mergeAgenticRunPreservingLocal(run, localRunById.get(agenticRunIdValue(run)));
        const local = localRunById.get(agenticRunIdValue(run));
        return local && (arrivedDuringRefresh(local) || (local.status === run.status && local.updatedAt === run.updatedAt))
          ? local : run;
      })
    ];
    if (threadToRestore && state.agenticThreadId === threadToRestore) {
      const recentIds = new Set(state.agenticRuns.map(run => agenticRunIdValue(run)));
      if (restoredRun && !recentIds.has(agenticRunIdValue(restoredRun))) state.agenticRuns.push(restoredRun);
      if (!state.agenticRuns.some(run => agenticRunThreadId(run) === threadToRestore)) state.agenticEmptyThreadId = threadToRestore;
    }
    if (state.agenticEmptyThreadId && state.agenticRuns.some(row => agenticRunThreadId(row) === state.agenticEmptyThreadId)) {
      state.agenticEmptyThreadId = '';
    }
    const previousSelection = localRunById.get(selectedId);
    if (state.agenticHistoryHasMore && previousSelection) {
      const selectedThread = agenticRunThreadId(previousSelection);
      const runningThread = state.agenticRunning ? state.agenticThreadId : '';
      const recentIds = new Set(state.agenticRuns.map(run => agenticRunIdValue(run)));
      state.agenticRuns.push(...localRuns.filter(run => !recentIds.has(agenticRunIdValue(run))
        && (agenticRunIdValue(run) === selectedId || (selectedThread && agenticRunThreadId(run) === selectedThread)
          || (runningThread && agenticRunThreadId(run) === runningThread))));
    }
    rebuildAgenticRunSequenceWatermarks(state.agenticRuns);
    state.agenticModel = resolveAgenticModelSelection();
    const previousActiveId = String(state.agenticRunId || '').trim();
    const currentThreadId = String(state.agenticThreadId || '').trim();
    const runningRun = runningAgenticRunInThread(currentThreadId);
    const activeId = agenticRunIdValue(runningRun);
    state.agenticRunning = Boolean(activeId);
    state.agenticCanceling = Boolean(runningRun?.cancelPending);
    if (selectedId && state.agenticRuns.some((run) => agenticRunIdValue(run) === selectedId)) {
      state.agenticSelectedRunId = selectedId;
    } else if (activeId) {
      state.agenticSelectedRunId = activeId;
    } else if (autoSelect) {
      const matchingRun = state.agenticRuns.find((run) => agenticRunThreadId(run) === currentThreadId);
      const keepThread = preserveSelectedThread || composerState?.listDrafts().some((draft) => draft.threadId === currentThreadId);
      state.agenticSelectedRunId = agenticRunIdValue(matchingRun || (keepThread ? null : state.agenticRuns[0]));
    } else {
      state.agenticSelectedRunId = '';
    }
    if (activeId) {
      state.agenticRunId = activeId;
    } else if (!state.agenticRuns.some(run => agenticRunIdValue(run) === previousActiveId && agenticRunThreadId(run) === currentThreadId)) {
      state.agenticRunId = state.agenticSelectedRunId;
    }
    if (!activeId && state.agenticRunId === state.agenticSelectedRunId) {
      const selected = selectedAgenticRun();
      const threadId = agenticRunThreadId(selected);
      if (threadId && threadId !== state.agenticThreadId) {
        capturePrompt?.();
        activateAgenticThread(threadId, state.agenticSelectedRunId);
      }
    }
    if (state.agenticTaskSearchQuery?.trim() || state.agenticHistoryLimit > recentHistory.limit) {
      void loadHistoryIndex();
    }
    const selected = selectedAgenticRun();
    if (autoSelect && selected && (needsThreadDetail(selected) || archivedChanges)) {
      await loadHistoryRun(selected, true, refreshGeneration);
    }
    if (options.render !== false) render();
  }

  function startNewAgenticConversation() {
    if (!state.agenticWorkspaceId) return false;
    const current = projects.get(state.agenticWorkspaceId);
    if (current) current.expanded = true;
    resetHistorySearch();
    capturePrompt?.();
    composerState?.sync();
    const previousBlank = state.agenticEmptyThreadId;
    const previousDraft = previousBlank && composerState?.listDrafts().find(draft => draft.threadId === previousBlank);
    const reuseBlank = previousBlank && !previousDraft?.text.trim() && !previousDraft?.attachments.length && !previousDraft?.attachmentPendingCount &&
      !state.agenticRuns?.some(run => agenticRunThreadId(run) === previousBlank);
    const threadId = reuseBlank ? previousBlank : createAgenticThreadId();
    preserveSelectedThread = true;
    state.agenticEmptyThreadId = threadId;
    activateAgenticThread(threadId, '');
    if (!reuseBlank) state.agenticModel = defaultAgenticModelId();
    state.agenticRunEvents = [{ type: 'conversation_new', message: threadId }];
    state.agenticSelectedRunId = '';
    state.agenticCenterView = 'conversation';
    state.agenticTaskInboxOpen = false;
    state.agenticWorkspaceMenuOpen = '';
    render({ preserveMessages: false });
    return true;
  }

  function selectLoadedRun(run) {
    capturePrompt?.();
    composerState?.sync();
    state.agenticSelectedRunId = agenticRunIdValue(run);
    preserveSelectedThread = true;
    activateAgenticThread(agenticRunThreadId(run) || state.agenticThreadId, state.agenticSelectedRunId);
    state.agenticTaskInboxOpen = false;
    resetHistorySearch('', state.agenticTaskSearchQuery ? recentHistory.limit : state.agenticHistoryLimit);
    state.agenticWorkspaceMenuOpen = '';
    render({ preserveMessages: false });
    return true;
  }

  function needsThreadDetail(run) {
    const threadId = agenticRunThreadId(run);
    return run.summaryOnly || (threadId && state.agenticRuns?.some(row =>
      row.summaryOnly && agenticRunThreadId(row) === threadId));
  }

  function selectRun(runId) {
    const run = state.agenticRuns?.find(row => agenticRunIdValue(row) === runId);
    const summary = run || state.agenticHistoryIndex?.find(row => agenticRunIdValue(row) === runId);
    if (!summary) return false;
    const threadId = agenticRunThreadId(summary);
    const index = state.agenticHistoryIndex;
    if (needsThreadDetail(summary)) return loadHistoryRun(summary, Boolean(threadId));
    const loadedIds = new Set((state.agenticRuns || []).map(row => agenticRunIdValue(row)));
    const includeThreadContext = Boolean(threadId && (index
      ? index.some(row => agenticRunThreadId(row) === threadId && agenticRunIdValue(row) !== runId && !loadedIds.has(agenticRunIdValue(row)))
      : state.agenticHistoryHasMore));
    return run && !includeThreadContext ? selectLoadedRun(run) : loadHistoryRun(summary, includeThreadContext);
  }

  async function loadHistoryRun(summary, includeThreadContext, refreshGeneration = 0) {
    const workspaceId = state.agenticWorkspaceId;
    const runId = agenticRunIdValue(summary);
    const threadId = agenticRunThreadId(summary);
    const generation = refreshGeneration ? selectionGeneration : ++selectionGeneration;
    state.agenticHistoryPending = 'detail';
    state.agenticHistoryError = null;
    renderHistory?.();
    try {
      const out = await getAppApi().getAgenticRun({ workspaceId, threadId, runId, includeThreadContext });
      if (refreshGeneration && refreshGeneration !== state.agenticRunsRefreshGeneration) return false;
      if (selectionGeneration !== generation || state.agenticWorkspaceId !== workspaceId) return false;
      const run = out?.run;
      if (agenticRunIdValue(run) !== runId || (threadId && agenticRunThreadId(run) !== threadId)) throw new Error('history_run_missing');
      const loaded = state.agenticRuns || [];
      const context = new Map((out.threadRuns || []).filter(row => agenticRunThreadId(row) === threadId)
        .map(row => [agenticRunIdValue(row), row]));
      context.set(runId, run);
      const preferHistory = row => {
        const saved = context.get(agenticRunIdValue(row));
        if (!saved) return row;
        return ownsActiveExecution(saved) || ownsActiveExecution(row) ? mergeAgenticRunPreservingLocal(saved, row) : saved;
      };
      const recent = loaded.slice(0, 100).map(preferHistory);
      const runningThread = state.agenticRunning ? state.agenticThreadId : '';
      for (const row of loaded.slice(100)) {
        const rowThread = agenticRunThreadId(row);
        if (rowThread === threadId || ownsActiveExecution(row) || (runningThread && rowThread === runningThread) || agenticRunIdValue(row) === state.agenticRunId) {
          context.set(agenticRunIdValue(row), preferHistory(row));
        }
      }
      for (const row of recent) context.delete(agenticRunIdValue(row));
      const older = [...context.values()].sort((a, b) => String(b.completedAt || b.updatedAt || '').localeCompare(String(a.completedAt || a.updatedAt || '')));
      state.agenticRuns = [...recent, ...older];
      rebuildAgenticRunSequenceWatermarks(state.agenticRuns);
      if (refreshGeneration) {
        // The run can finish between the summary and detail reads.
        if (threadId === state.agenticThreadId) {
          const running = runningAgenticRunInThread(threadId);
          if (running) state.agenticRunId = agenticRunIdValue(running);
          state.agenticRunning = Boolean(running);
          state.agenticCanceling = Boolean(running?.cancelPending);
        }
        return true;
      }
      return selectLoadedRun(state.agenticRuns.find(row => agenticRunIdValue(row) === runId));
    } catch {
      if (selectionGeneration === generation && state.agenticWorkspaceId === workspaceId) state.agenticHistoryError = { kind: 'detail', runId };
      return false;
    } finally {
      if (selectionGeneration === generation) {
        state.agenticHistoryPending = '';
        renderHistory?.();
      }
    }
  }

  function selectDraft(threadId) {
    if (!threadId || (threadId !== state.agenticEmptyThreadId && !composerState?.listDrafts().some((draft) => draft.threadId === threadId))) return false;
    const run = state.agenticRuns?.find(row => agenticRunThreadId(row) === threadId)
      || state.agenticHistoryIndex?.find(row => agenticRunThreadId(row) === threadId);
    if (run) return selectRun(agenticRunIdValue(run));
    capturePrompt?.();
    preserveSelectedThread = true;
    activateAgenticThread(threadId, '');
    state.agenticSelectedRunId = state.agenticRunId;
    state.agenticTaskInboxOpen = false;
    resetHistorySearch();
    render({ preserveMessages: false });
    return true;
  }

  async function selectAgenticWorkspace(options: any = {}) {
    if (options.local === true) return await selectLocalAgenticWorkspace();
    if (typeof openWorkspacePicker === 'function') return await openWorkspacePicker(options.invoker);
    return await selectLocalAgenticWorkspace();
  }

  async function selectLocalAgenticWorkspace() {
    const appApi = getAppApi();
    if (Number(state.agenticAttachmentPendingCount || 0) > 0 || typeof appApi?.selectAgenticWorkspace !== 'function') return;
    try {
      const out = await appApi.selectAgenticWorkspace({
        title: 'Agentic workspace 선택',
        buttonLabel: 'workspace 선택'
      });
      if (out?.canceled) return;
      const project = rememberProject(out?.workspace);
      if (project) await projectAction(project.record.id, 'open');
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
    const request = selectionRequest;
    try {
      const out = await appApi.listAgenticWorkspaces();
      if (request !== selectionRequest || state.agenticWorkspaceId) return;
      const workspaces = (Array.isArray(out?.workspaces) ? out.workspaces : [])
        .filter(row => row.kind !== 'ssh' || !projectHidden(row.id));
      workspaces.forEach(rememberProject);
      const storedId = loadStoredAgenticWorkspaceId();
      const workspace = workspaces.find((row) => String(row?.id || row?.workspaceId || '').trim() === storedId) || workspaces[0];
      if (!workspace) {
        saveStoredAgenticWorkspaceId('');
        return;
      }
      if (await applyAgenticWorkspaceSelection(workspace, { event: false })) {
        await refreshApprovals();
        if (workspace.kind !== 'ssh' || workspace.connectionState === 'connected') {
          await refreshAgenticRuns({ render: false });
        }
        if (workspace.kind !== 'ssh') await refreshGit({ render: false });
        render();
      }
    } catch {
      // Best-effort restore only; manual selection remains available.
    }
  }

  return {
    projectAction,
    backgroundEvent,
    agenticThreadModel,
    agenticModelLocked,
    resolveAgenticModelSelection,
    agenticRunMatchesCurrentThread,
    selectedAgenticRun,
    activeAgenticRun,
    workspaceHasActiveRun,
    explicitlySelectedAgenticRun,
    latestCurrentThreadAgenticRun,
    agenticTodoPanelRun,
    applyAgenticWorkspaceSelection,
    refreshAgenticRuns,
    searchHistory,
    showMoreHistory,
    retryHistory,
    startNewAgenticConversation,
    selectRun,
    selectDraft,
    selectAgenticWorkspace,
    openSelectedAgenticWorkspace,
    restoreAgenticWorkspaceSelection
  };
}

module.exports = { createAgenticWorkspace, createAgenticThreadId };
