const { mergeRunStatus, ownsActiveExecution } = require('../../../src/agentic/runStatus');
const { failedAgenticInput, recoverAgenticAttachments } = require('./failure-recovery');
const { currentAgenticFollowUpQueue, activeAgenticFollowUpScope, applyAgenticFollowUpSnapshot } = require('./follow-ups');

function createAgenticRunController(dependencies: any = {}) {
  const {
    state,
    composerState,
    transcript,
    transcriptView,
    workspace,
    git,
    view,
    modelService,
    attachments,
    events,
    getAppApi,
    withUiBusy,
    nextPaintFrame,
    appendAgenticReasoningChunk,
    showNotice,
    createThreadId
  } = dependencies;
  const {
    canonicalAgenticCommandName,
    agenticCommandToken,
    agenticCommandFromPrompt,
    agenticRunIdValue,
    agenticRunThreadId,
    agenticEventOutputText,
    agenticEventRequiresApproval,
    agenticEventNeedsTranscriptRender,
    agenticEventCanPatchLiveTranscript,
    agenticStreamErrorEvent
  } = transcript;
  const {
    scheduleMessagesRender: scheduleAgenticMessagesRender,
    flushMessagesRender: flushAgenticMessagesRender,
    renderRunMessagesFromState: renderAgenticRunMessagesFromState,
    renderMessages: renderAgenticMessages,
    appendLiveOutput: appendAgenticLiveOutput,
    appendLiveThinking: appendAgenticLiveThinking,
    patchStructuredEventGroup: patchAgenticStructuredEventGroup,
    discardLiveAttempt: discardAgenticLiveAttempt,
    resetOutputScrollState: resetAgenticOutputScrollState
  } = transcriptView;
  const {
    activeAgenticRun,
    selectedAgenticRun,
    agenticThreadModel,
    resolveAgenticModelSelection,
    refreshAgenticRuns
  } = workspace;
  const { refreshAgenticGit } = git;
  const {
    render: renderAgenticView,
    resizePrompt: resizeAgenticPrompt,
    renderAttachmentPreview: renderAgenticAttachmentPreview
  } = view;
  const { agenticCapableModelRecords, defaultAgenticModelId } = modelService;
  const {
    CHAT_ATTACHMENT_MAX_COUNT,
    CHAT_IMAGE_DEFAULT_PROMPT,
    CHAT_TEXT_DEFAULT_PROMPT,
    prepareChatImageAttachment,
    chatAttachmentMetadata,
    chatAttachmentMetadataList,
    chatAttachmentDuplicateKey,
    buildUserMessageContent,
    isChatImageFile,
    buildPromptWithTextAttachments,
    prepareChatTextAttachment
  } = attachments;
  const {
    agenticEventErrorMessage,
    agenticEventIpcSequence,
    mergeAgenticRunEventList,
    mergeAgenticFinalEventList
  } = events;
  const recoveringRuns = new Set();
  let liveGitRefreshTimer: ReturnType<typeof setTimeout>;
  const startingRuns = new Map<string, Promise<any>>();
  const eventsDuringHydration = new Map<string, any[]>();

  function runById(id) {
    return state.agenticRuns?.find(run => agenticRunIdValue(run) === id);
  }

  function renderRunUpdate(workspaceId, threadId, runId = '') {
    if (workspaceId !== state.agenticWorkspaceId) return;
    if (threadId === state.agenticThreadId) {
      renderAgenticView({ preserveMessages: true, ...(runId ? { refreshRunId: runId } : {}) });
    } else {
      view.renderHistoryListMount?.();
    }
  }

  function retainOpenConversationRuns(runs) {
    if (runs.length <= 100) return runs;
    const selectedId = state.agenticSelectedRunId;
    const selectedRun = runs.find(run => agenticRunIdValue(run) === selectedId);
    const threads = new Set([state.agenticThreadId, agenticRunThreadId(selectedRun)].filter(Boolean));
    return runs.filter((run, index) => index < 100 || agenticRunIdValue(run) === selectedId || threads.has(agenticRunThreadId(run))
      || ['running', 'waiting_approval', 'queued', 'pending'].includes(run.status) || run.cancelPending || run.approvalResumePendingId);
  }

  function agenticFollowUpScope() {
    if (typeof getAppApi()?.updateAgenticFollowUps !== 'function') return null;
    return activeAgenticFollowUpScope(state, activeAgenticRun(), selectedAgenticRun());
  }

  function followUpSending() {
    const pending = state.agenticFollowUpSubmission;
    return pending && pending.key === composerState?.keyFor();
  }

  function scheduleLiveGitRefresh(workspaceId) {
    clearTimeout(liveGitRefreshTimer);
    liveGitRefreshTimer = setTimeout(() => {
      if (state.agenticWorkspaceId === workspaceId) void refreshAgenticGit({ background: true });
    }, 180);
  }

  function hasDuplicateAgenticAttachment(attachment) {
    const key = chatAttachmentDuplicateKey(attachment);
    if (!key) return false;
    return (Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [])
      .some((row) => chatAttachmentDuplicateKey(row) === key);
  }

  async function addAgenticAttachmentFiles(fileList) {
    if (followUpSending() || (state.agenticRunning && !agenticFollowUpScope())) return;
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    const operation = composerState?.beginAttachment();
    const inCurrentComposer = () => !operation || operation.key === composerState.keyFor();
    const current = Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [];
    const room = Math.max(0, CHAT_ATTACHMENT_MAX_COUNT - current.length);
    if (!room) {
      state.agenticComposerNotice = `첨부는 최대 ${CHAT_ATTACHMENT_MAX_COUNT}개까지 가능합니다.`;
      state.agenticRunEvents = [
        ...state.agenticRunEvents,
        { type: 'attachment_error', message: `첨부는 최대 ${CHAT_ATTACHMENT_MAX_COUNT}개까지 가능합니다.` }
      ];
      renderAgenticView();
      return;
    }
    let added = 0;
    const errors = [];
    if (operation) composerState.changeAttachmentPending(operation.key, 1);
    else state.agenticAttachmentPendingCount = Math.max(0, Number(state.agenticAttachmentPendingCount || 0)) + 1;
    renderAgenticAttachmentPreview();
    try {
      for (const file of files.slice(0, room)) {
        try {
          if (!composerState && (Array.isArray(state.agenticAttachments) ? state.agenticAttachments : []).length >= CHAT_ATTACHMENT_MAX_COUNT) break;
          if (isChatImageFile(file)) {
            const prepared = await prepareChatImageAttachment(file);
            const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(prepared.dataUrl));
            const nextAttachment = {
              ...chatAttachmentMetadata(prepared),
              id: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''),
              kind: 'image',
              dataUrl: prepared.dataUrl,
              clientId: `${Date.now()}-${Math.random().toString(16).slice(2)}`
            };
            if (composerState) {
              if (!composerState.addAttachment(operation, nextAttachment)) continue;
            } else {
              if (hasDuplicateAgenticAttachment(nextAttachment)) continue;
              state.agenticAttachments.push(nextAttachment);
            }
          } else {
            const prepared = await prepareChatTextAttachment(file);
            const nextAttachment = {
              ...chatAttachmentMetadata(prepared),
              text: prepared.text,
              clientId: `${Date.now()}-${Math.random().toString(16).slice(2)}`
            };
            if (composerState) {
              if (!composerState.addAttachment(operation, nextAttachment)) continue;
            } else {
              if (hasDuplicateAgenticAttachment(nextAttachment)) continue;
              state.agenticAttachments.push(nextAttachment);
            }
          }
          added += 1;
          if (inCurrentComposer()) renderAgenticAttachmentPreview();
          await nextPaintFrame();
        } catch (err) {
          errors.push(err.message || '첨부에 실패했습니다.');
        }
      }
    } finally {
      if (operation) composerState.changeAttachmentPending(operation.key, -1);
      else state.agenticAttachmentPendingCount = Math.max(0, Number(state.agenticAttachmentPendingCount || 0) - 1);
      if (inCurrentComposer()) renderAgenticAttachmentPreview();
    }
    if (files.length > room) {
      errors.push(`최대 ${CHAT_ATTACHMENT_MAX_COUNT}개까지만 첨부했습니다.`);
    }
    if (added || errors.length) {
      if (!inCurrentComposer()) {
        if (added) view.renderHistoryListMount?.();
        return;
      }
      state.agenticComposerNotice = errors.join(' ');
      state.agenticRunEvents = [
        ...state.agenticRunEvents,
        ...(added ? [{ type: 'attachment_added', message: `첨부 ${added}개를 추가했습니다.` }] : []),
        ...errors.map((message) => ({ type: 'attachment_error', message }))
      ];
      renderAgenticView();
    }
  }

  function removeAgenticAttachment(clientId) {
    const id = String(clientId || '').trim();
    if (composerState) composerState.removeAttachment(id);
    else state.agenticAttachments = (Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [])
      .filter((row) => String(row?.clientId || row?.id || '') !== id);
    renderAgenticAttachmentPreview();
  }

  function applyAgenticCommandDraft(commandName) {
    const command = canonicalAgenticCommandName(commandName);
    const token = agenticCommandToken(command);
    if (!token || (state.agenticRunning && !agenticFollowUpScope())) return;
    const promptEl = document.getElementById('agenticTaskPrompt');
    const current = String(promptEl?.value || state.agenticTaskDraft || '');
    const parsed = agenticCommandFromPrompt(current);
    const body = String(parsed ? parsed.prompt : current).trimStart();
    const next = body ? `${token} ${body}` : `${token} `;
    const draftKey = composerState?.keyFor();
    state.agenticTaskDraft = next;
    state.agenticCommandMenuOpen = false;
    renderAgenticView();
    setTimeout(() => {
      if (draftKey !== composerState?.keyFor()) return;
      const nextPromptEl: any = document.getElementById('agenticTaskPrompt');
      if (!nextPromptEl) return;
      nextPromptEl.focus();
      nextPromptEl.value = next;
      const end = next.length;
      if (typeof nextPromptEl.setSelectionRange === 'function') {
        nextPromptEl.setSelectionRange(end, end);
      }
      resizeAgenticPrompt(nextPromptEl);
    }, 0);
  }

  function updateAgenticRun(runId, patch) {
    const id = String(runId || '').trim();
    if (!id) return;
    state.agenticRuns = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).map((run) => (
      agenticRunIdValue(run) === id ? { ...run, ...(patch || {}) } : run
    ));
  }

  function appendAgenticRunOutput(runId, text) {
    const id = String(runId || '').trim();
    const chunk = String(text || '');
    if (!id || !chunk) return;
    const run = runById(id);
    const previous = String(run?.liveOutput || '');
    updateAgenticRun(id, {
      liveOutput: `${previous}${chunk}`,
      updatedAt: new Date().toISOString()
    });
  }

  function appendAgenticRunThinking(runId, text) {
    const id = String(runId || '').trim();
    const chunk = String(text || '');
    if (!id || !chunk) return;
    const run = runById(id);
    const previous = String(run?.liveThinking || run?.thinking || run?.reasoning || '');
    updateAgenticRun(id, {
      liveThinking: appendAgenticReasoningChunk(previous, chunk),
      updatedAt: new Date().toISOString()
    });
  }

  function appendAgenticRunEvent(runId, event) {
    const id = String(runId || '').trim();
    if (!id || !event || typeof event !== 'object') return;
    const run = runById(id);
    if (!run) return;
    const events = mergeAgenticRunEventList(
      Array.isArray(run?.agenticEvents) ? run.agenticEvents : Array.isArray(run?.events) ? run.events : [],
      event
    );
    updateAgenticRun(id, {
      agenticEvents: events,
      updatedAt: new Date().toISOString()
    });
    if (state.agenticRunId === id) state.agenticRunEvents = [...(state.agenticRunEvents || []), event].slice(-120);
  }

  function appendAgenticFinalReplayChunk(runId, text) {
    const id = String(runId || '').trim();
    const chunk = String(text || '');
    if (!id || !chunk) return;
    const buffers = state.agenticFinalReplayChunksByRunId || {};
    const chunks = Array.isArray(buffers[id]) ? buffers[id] : [];
    chunks.push(chunk);
    buffers[id] = chunks;
    state.agenticFinalReplayChunksByRunId = buffers;
  }

  function takeAgenticFinalReplayText(runId) {
    const id = String(runId || '').trim();
    if (!id) return '';
    const buffers = state.agenticFinalReplayChunksByRunId || {};
    const chunks = Array.isArray(buffers[id]) ? buffers[id] : [];
    delete buffers[id];
    state.agenticFinalReplayChunksByRunId = buffers;
    return chunks.join('');
  }

  function clearAgenticFinalReplay(runId) {
    const id = String(runId || '').trim();
    if (!id || !state.agenticFinalReplayChunksByRunId?.[id]) return;
    const buffers = state.agenticFinalReplayChunksByRunId || {};
    delete buffers[id];
    state.agenticFinalReplayChunksByRunId = buffers;
  }

  function recordedApprovalRunId(id) {
    const owner = state.agenticRuns?.find(run => (run.agenticEvents || run.events || []).some(event =>
      agenticEventRequiresApproval(event) && (event.output?.approvalId || event.output?.approval_id) === id));
    return agenticRunIdValue(owner);
  }

  function pendingApprovalIds(run) {
    const pending = new Set();
    for (const event of run?.agenticEvents || run?.events || []) {
      const id = event.output?.approvalId || event.output?.approval_id;
      if (!id) continue;
      if (event.type === 'approval_resolved') pending.delete(id);
      else if (agenticEventRequiresApproval(event)) pending.add(id);
    }
    return pending;
  }

  async function refreshAgenticApprovals(ownerThreadId = '') {
    const appApi = getAppApi();
    const workspaceId = String(state.agenticWorkspaceId || '').trim();
    const refreshGeneration = Math.max(0, Number(state.agenticApprovalsRefreshGeneration || 0)) + 1;
    state.agenticApprovalsRefreshGeneration = refreshGeneration;
    if (!workspaceId || typeof appApi?.listAgenticApprovals !== 'function') {
      state.agenticApprovals = [];
      state.agenticApprovalsLoaded = Boolean(workspaceId);
      state.agenticApprovalsRefreshing = false;
      return;
    }
    const previous = state.agenticApprovals || [];
    const wasLoaded = state.agenticApprovalsLoaded;
    state.agenticApprovalsRefreshing = true;
    try {
      const out = await appApi.listAgenticApprovals({ workspaceId });
      if (refreshGeneration !== state.agenticApprovalsRefreshGeneration || workspaceId !== String(state.agenticWorkspaceId || '').trim()) return;
      state.agenticApprovals = [
        ...(Array.isArray(out?.approvals) ? out.approvals : []),
        ...(Array.isArray(out?.resumableApprovals) ? out.resumableApprovals : [])
      ];
      state.agenticApprovalsLoaded = true;
    } catch {
      if (refreshGeneration !== state.agenticApprovalsRefreshGeneration || workspaceId !== String(state.agenticWorkspaceId || '').trim()) return;
      state.agenticApprovals = [];
      state.agenticApprovalsLoaded = false;
    } finally {
      if (refreshGeneration === state.agenticApprovalsRefreshGeneration && workspaceId === String(state.agenticWorkspaceId || '').trim()) {
        state.agenticApprovalsRefreshing = false;
        // A workspace-wide response can supersede the selected thread's own request.
        if (ownerThreadId && ownerThreadId !== state.agenticThreadId && state.agenticRunId) {
          const selected = runById(state.agenticRunId);
          const ids = pendingApprovalIds(selected);
          const owned = rows => rows.filter(row => {
            const owner = row.runId || row.run_id;
            return owner ? owner === state.agenticRunId : ids.has(row.id);
          });
          if ((selected?.status === 'waiting_approval' && wasLoaded !== state.agenticApprovalsLoaded) ||
            JSON.stringify(owned(previous)) !== JSON.stringify(owned(state.agenticApprovals))) {
            renderRunUpdate(workspaceId, state.agenticThreadId, state.agenticRunId);
          }
        }
      }
    }
  }

  function refreshApprovalsForRun(workspaceId, threadId, runId = '') {
    void refreshAgenticApprovals(threadId).then(() => {
      if (workspaceId === state.agenticWorkspaceId && threadId === state.agenticThreadId) renderRunUpdate(workspaceId, threadId, runId);
    });
  }

  async function decideAgenticApproval(approvalId, approved, approvalRunId = '') {
    const appApi = getAppApi();
    const id = String(approvalId || '').trim();
    if (!id || typeof appApi?.decideAgenticApproval !== 'function') return;
    if ((Array.isArray(state.agenticApprovalBusyIds) ? state.agenticApprovalBusyIds : []).includes(id)) return;
    const listedApproval = (Array.isArray(state.agenticApprovals) ? state.agenticApprovals : [])
      .find((row) => String(row?.id || '').trim() === id);
    let approvedDecision = approved === true && listedApproval?.status === 'approved' && listedApproval?.resumeRequired === true
      ? listedApproval
      : null;
    const targetRunId = String(approvalRunId || listedApproval?.runId || listedApproval?.run_id || recordedApprovalRunId(id)).trim();
    const listedRunId = listedApproval?.runId || listedApproval?.run_id;
    if (!targetRunId || (listedRunId && listedRunId !== targetRunId)) return;
    const targetRun = runById(targetRunId);
    const targetThreadId = agenticRunThreadId(targetRun) || (targetRunId === state.agenticRunId
      ? String(state.agenticThreadId || '').trim()
      : '');
    const workspaceId = state.agenticWorkspaceId;
    const sameWorkspace = () => workspaceId === state.agenticWorkspaceId;
    const targetModel = String(
      targetRun?.model ||
      agenticThreadModel(targetThreadId) ||
      (targetThreadId && targetThreadId === state.agenticThreadId ? state.agenticModel : '') ||
      ''
    ).trim();
    if (approved === true) {
      updateAgenticRun(targetRunId, { approvalResumePendingId: id });
      if (state.agenticRunId === targetRunId) state.agenticRunning = true;
      const marker = '\n\n[승인됨] Agentic 작업을 이어서 진행합니다...\n\n';
      appendAgenticRunOutput(targetRunId, marker);
    }
    state.agenticApprovalBusyIds = [...new Set([...(Array.isArray(state.agenticApprovalBusyIds) ? state.agenticApprovalBusyIds : []), id])];
    appendAgenticRunEvent(targetRunId, { type: approved ? 'approval_approving' : 'approval_rejecting', message: id });
    renderRunUpdate(workspaceId, targetThreadId, targetRunId);
    try {
      if (!approvedDecision) {
        const out = await appApi.decideAgenticApproval({
          approvalId: id,
          approved: approved === true,
          continue: false
        });
        if (out?.ok === false) throw new Error(String(out.error || 'approval_failed'));
        if (approved === true) {
          approvedDecision = {
            ...(listedApproval || {}), ...(out?.approval || {}),
            id, runId: targetRunId, status: 'approved', resumeRequired: true
          };
        }
      }
      if (sameWorkspace()) {
        state.agenticFinalizedApprovalIds = [...new Set([...(state.agenticFinalizedApprovalIds || []), id])].slice(-500);
        await refreshAgenticApprovals(targetThreadId);
      }
      const continuation = approved === true && typeof appApi?.resumeAgenticRun === 'function'
        ? await appApi.resumeAgenticRun({
            approvalId: id,
            runId: targetRunId,
            ...(targetThreadId ? { threadId: targetThreadId } : {}),
            model: targetModel
          })
        : null;
      if (approved === true && continuation?.accepted !== true) {
        throw new Error(String(continuation?.error || 'approval_continuation_not_accepted'));
      }
      if (!sameWorkspace()) return;
      if (approved === true) {
        const responseSequence = Number(continuation?.lastSequence || 0);
        const currentSequence = Number(state.agenticRunLastSequenceById?.[targetRunId] || 0);
        if (responseSequence >= currentSequence) {
          const current = runById(targetRunId);
          const remaining = pendingApprovalIds(current);
          remaining.delete(id);
          const reported = String(continuation?.status || 'running');
          const status = reported === 'running' && remaining.size ? 'waiting_approval' : reported;
          updateAgenticRun(targetRunId, { ...mergeRunStatus(current, { status }), error: '', completedAt: continuation?.completedAt || '' });
          if (state.agenticRunId === targetRunId) state.agenticRunning = ownsActiveExecution(runById(targetRunId));
        }
      }
      if (approved !== true && !id.startsWith('codex_')) {
        updateAgenticRun(targetRunId, { status: 'rejected', completedAt: new Date().toISOString() });
        if (state.agenticRunId === targetRunId) state.agenticRunning = false;
      }
      appendAgenticRunEvent(targetRunId, { type: approved ? 'approval_approved' : 'approval_rejected', message: id });
      if (continuation) appendAgenticRunEvent(targetRunId, {
        type: 'approval_continuation', message: continuation.runId || ''
      });
    } catch (err) {
      if (!sameWorkspace()) return;
      const errorMessage = err?.message || String(err || 'approval_failed');
      if (errorMessage.includes('approval_already_decided') || errorMessage.includes('approval_not_found')) {
        state.agenticFinalizedApprovalIds = [...new Set([
          ...(Array.isArray(state.agenticFinalizedApprovalIds) ? state.agenticFinalizedApprovalIds : []),
          id
        ])].slice(-500);
        await refreshAgenticApprovals(targetThreadId);
        if (!sameWorkspace()) return;
        appendAgenticRunEvent(targetRunId, { type: 'approval_stale', message: id });
      } else {
        appendAgenticRunEvent(targetRunId, { type: 'approval_error', message: errorMessage,
          output: { ok: false, error: errorMessage, approvalId: id } });
      }
      if (approved === true) {
        const currentRun = runById(targetRunId);
        const currentStatus = String(currentRun?.status || '').trim().toLowerCase();
        if (['running', 'waiting_approval'].includes(currentStatus)) {
          updateAgenticRun(targetRunId, {
            status: 'failed',
            error: errorMessage,
            completedAt: new Date().toISOString()
          });
        }
        if (String(state.agenticRunId || '') === targetRunId) state.agenticRunning = false;
      }
      if (approvedDecision && !errorMessage.includes('approval_not_found') && !errorMessage.includes('approval_not_approved')) {
        state.agenticApprovals = [
          ...(Array.isArray(state.agenticApprovals) ? state.agenticApprovals : []).filter((row) => row.id !== id),
          approvedDecision
        ];
      }
    } finally {
      if (sameWorkspace()) {
        if (runById(targetRunId)?.approvalResumePendingId === id) updateAgenticRun(targetRunId, { approvalResumePendingId: '' });
        state.agenticApprovalBusyIds = (state.agenticApprovalBusyIds || []).filter(row => row !== id);
        renderRunUpdate(workspaceId, targetThreadId, targetRunId);
        await refreshAgenticGit({ background: true });
      }
    }
  }

  function handleAgenticApprovalClick(button) {
    if (!button) return false;
    const approvalId = button.getAttribute('data-agentic-approval');
    const approvalRunId = button.getAttribute('data-agentic-approval-run-id');
    const approved = ['approve', 'resume'].includes(button.getAttribute('data-agentic-decision'));
    void decideAgenticApproval(approvalId, approved, approvalRunId);
    return true;
  }

  async function recoverAgenticRun(runId, mode) {
    const run = selectedAgenticRun();
    const recordedWorkspaceId = transcript.agenticRunWorkspaceId(run);
    const workspaceId = recordedWorkspaceId || state.agenticWorkspaceId;
    const threadId = agenticRunThreadId(run);
    const generation = state.agenticWorkspaceGeneration;
    const stillSelected = () => {
      const selected = selectedAgenticRun();
      return state.view === 'agentic' && runId === agenticRunIdValue(selected) && ['failed', 'error'].includes(selected?.status) &&
        workspaceId && workspaceId === state.agenticWorkspaceId && threadId && threadId === state.agenticThreadId &&
        generation === state.agenticWorkspaceGeneration && !transcript.agenticInputBlocked(activeAgenticRun()) &&
        !Number(state.agenticAttachmentPendingCount || 0);
    };
    if (!['retry', 'restore'].includes(mode) || !stillSelected() || recoveringRuns.has(runId)) return;
    let original = failedAgenticInput(run);
    if (!original.prompt.trim()) return;
    recoveringRuns.add(runId);
    try {
      if (run.workspaceAttachments && !run.submittedAttachments) {
        const saved = await getAppApi().getAgenticRun({ workspaceId, threadId, runId, includeAttachments: true }).catch(() => null);
        if (Array.isArray(saved?.attachments)) original = failedAgenticInput({ ...run, submittedAttachments: saved.attachments });
        else original.canRetry = false;
      }
      const { attachments, missing } = await recoverAgenticAttachments(original.files, runId, getAppApi());
      if (!stillSelected()) return;
      const lockedModel = agenticThreadModel(threadId);
      const modelMatches = !lockedModel || lockedModel === original.model;
      const pendingQuestion = transcript.agenticThreadUserInput(threadId);
      if (mode === 'retry' && original.canRetry && recordedWorkspaceId && modelMatches && !missing.length && !pendingQuestion) {
        await startAgenticRun({ retryInput: { text: original.prompt, model: original.model, attachments } });
        return;
      }
      view.capturePrompt?.();
      const draft = composerState.sync();
      const notices = [];
      if (draft.text.length || draft.attachments.length) {
        notices.push('작성 중인 초안이 있습니다. 입력칸과 첨부를 비운 뒤 원래 지시를 불러올 수 있습니다.');
      } else {
        composerState.setText(original.prompt);
        const operation = composerState.beginAttachment();
        for (const file of attachments) composerState.addAttachment(operation, file);
        notices.push('원래 지시를 불러왔습니다. 내용을 확인한 뒤 실행하세요.');
      }
      if (missing.length) notices.push(`${missing.join(', ')} 파일을 다시 첨부하세요.`);
      if (!original.knownFiles) notices.push('이전 기록에는 첨부 목록이 없습니다. 원래 첨부한 파일이 있다면 다시 추가하세요.');
      if (!original.model || !modelMatches) notices.push('실행 전에 대화의 모델을 확인하세요.');
      if (pendingQuestion) notices.push('이 대화에 답변을 기다리는 질문이 있습니다. 보낼 내용을 확인하세요.');
      state.agenticComposerNotice = notices.join(' ');
      state.agenticCenterView = 'conversation';
      renderAgenticView({ preserveMessages: true });
      document.getElementById('agenticTaskPrompt')?.focus();
    } finally {
      recoveringRuns.delete(runId);
    }
  }

  function buildAgenticRunInput(text, submittedAttachments) {
    const hasTextAttachments = submittedAttachments.some(attachment => attachment?.kind === 'text');
    const rawPrompt = text || (submittedAttachments.length ? (hasTextAttachments ? CHAT_TEXT_DEFAULT_PROMPT : CHAT_IMAGE_DEFAULT_PROMPT) : '');
    return {
      rawPrompt,
      prompt: buildPromptWithTextAttachments(rawPrompt, submittedAttachments).trim(),
      userContent: buildUserMessageContent(rawPrompt, submittedAttachments),
      attachments: chatAttachmentMetadataList(submittedAttachments),
      ...(submittedAttachments.length ? { submittedAttachments } : {})
    };
  }

  function handleAgenticFollowUpState(snapshot) {
    const before = currentAgenticFollowUpQueue(state);
    if (!applyAgenticFollowUpSnapshot(state, snapshot)) return;
    if (JSON.stringify(before) !== JSON.stringify(currentAgenticFollowUpQueue(state))) {
      renderAgenticView({ preserveMessages: true });
    }
  }

  async function answerAgenticUserInput(runId, draft, answers) {
    const appApi = getAppApi();
    const scope = agenticFollowUpScope();
    if (scope?.runId !== runId || runById(runId)?.userInputDraft !== draft || ['sending', 'expired'].includes(draft.status)) return;
    draft.status = 'sending';
    draft.feedback = '';
    renderAgenticView({ preserveMessages: true });
    try {
      const result = await appApi.answerAgenticUserInput({ ...scope, requestId: draft.requestId, answers });
      if (!result?.ok) throw new Error('agentic_user_input_expired');
    } catch (error) {
      const message = String(error?.message || error);
      const expired = message.includes('agentic_user_input_expired');
      draft.status = expired ? 'expired' : 'retry';
      draft.feedback = expired ? '이 질문의 답변 요청이 종료되었습니다.' : message.includes('agentic_user_input_invalid')
        ? '각 질문의 답변을 확인해 주세요.' : '답변을 전달하지 못했습니다.';
      if (state.agenticRunId === runId && runById(runId)?.userInputDraft === draft) renderAgenticView({ preserveMessages: true });
      if (expired && scope.workspaceId === state.agenticWorkspaceId) await hydrateDiscoveredRun(scope.workspaceId, scope.threadId, runId);
    }
  }

  function followUpError(action, error) {
    const message = String(error?.message || error || '');
    if (message.includes('agentic_steer_requires_new_run')) return '슬래시 명령은 대기열에 추가해 실행하세요.';
    if (action.startsWith('steer')) return '현재 턴에 지시를 전달하지 못했습니다. 실행 상태를 확인해 주세요.';
    if (message.includes('agentic_follow_up_busy')) return '대기 지시를 처리 중입니다. 잠시 기다려 주세요.';
    if (message.includes('no_active_run')) return '대기 지시를 추가할 실행을 찾지 못했습니다. 지시를 다시 보내 주세요.';
    return '대기 지시를 처리하지 못했습니다. 다시 시도해 주세요.';
  }

  async function submitAgenticFollowUp(action) {
    const scope = agenticFollowUpScope();
    if (!scope || !composerState || state.agenticFollowUpSubmission || Number(state.agenticAttachmentPendingCount || 0) > 0) return;
    view.capturePrompt?.();
    const submission = composerState.snapshot();
    const text = String(submission.text || '').trim();
    if (!text && !submission.attachments.length) return;
    const inCurrentComposer = () => submission.key === composerState.keyFor();
    composerState.setFollowUpSubmission(submission.key, { key: submission.key, action });
    state.agenticComposerNotice = '';
    state.agenticCommandMenuOpen = false;
    renderAgenticView({ preserveMessages: true });
    try {
      const starting = startingRuns.get(scope.runId);
      if (starting && (await starting)?.accepted !== true) throw new Error('no_active_run');
      const result = await getAppApi().updateAgenticFollowUps({
        ...scope, action, ...buildAgenticRunInput(text, submission.attachments),
        draftToken: submission.draftToken, savedDraftToken: submission.savedDraftToken
      });
      if (result?.ok !== true) throw new Error(result?.error);
      const cleared = composerState.clearSubmitted(submission);
      if (inCurrentComposer()) {
        if (cleared) {
          state.agenticAttachmentPanelOpen = false;
          const prompt = document.getElementById('agenticTaskPrompt');
          if (prompt) prompt.value = '';
        }
        if (result.draftClearFailed) state.agenticComposerNotice = '지시를 전송했지만 저장된 초안을 지우지 못했습니다.';
      }
      handleAgenticFollowUpState(result.followUps);
    } catch (error) {
      if (inCurrentComposer()) state.agenticComposerNotice = followUpError(action, error);
    } finally {
      composerState.setFollowUpSubmission(submission.key, null);
      renderRunUpdate(scope.workspaceId, scope.threadId);
    }
  }

  async function changeAgenticFollowUp(action, id) {
    const appApi = getAppApi();
    if (typeof appApi?.updateAgenticFollowUps !== 'function') return;
    const { agenticWorkspaceId: workspaceId, agenticThreadId: threadId } = state;
    const scope = action === 'steer-queued' ? agenticFollowUpScope() : { workspaceId, threadId };
    if (!scope) return;
    state.agenticComposerNotice = '';
    try {
      const result = await appApi.updateAgenticFollowUps({ ...scope, action, id });
      if (result?.ok !== true) throw new Error(result?.error);
      handleAgenticFollowUpState(result.followUps);
    } catch (error) {
      if (workspaceId === state.agenticWorkspaceId && threadId === state.agenticThreadId) {
        state.agenticComposerNotice = followUpError(action, error);
        renderAgenticView({ preserveMessages: true });
      }
    }
  }

  async function startAgenticRun({ continuation = false, retryInput = null } = {}) {
    const appApi = getAppApi();
    if (state.agenticRunning || state.agenticCanceling || typeof appApi?.startAgenticRun !== 'function') return;
    if (followUpSending() || currentAgenticFollowUpQueue(state)?.starting) return;
    const activeRun = activeAgenticRun();
    if (transcript.agenticInputBlocked?.(activeRun)) return;
    const userInput = transcript.agenticThreadUserInput(state.agenticThreadId);
    if (continuation && (userInput || !workspace.agenticRunMatchesCurrentThread(activeRun))) return;
    const selected = selectedAgenticRun();
    if (selected && agenticRunThreadId(selected) && agenticRunThreadId(selected) !== String(state.agenticThreadId || '')) return;
    if (Number(state.agenticAttachmentPendingCount || 0) > 0) {
      state.agenticRunEvents = [
        ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
        { type: 'attachment_pending', message: '첨부 처리가 끝난 뒤 실행해 주세요.' }
      ].slice(-120);
      renderAgenticView();
      return;
    }
    const promptEl = document.getElementById('agenticTaskPrompt');
    view.capturePrompt?.();
    const submission = continuation || retryInput ? null : composerState?.snapshot();
    const agenticAttachmentsForSend = continuation ? []
      : [...(retryInput?.attachments || submission?.attachments || (Array.isArray(state.agenticAttachments) ? state.agenticAttachments : []))];
    const rawPrompt = continuation ? '계속' : String(retryInput?.text ?? submission?.text ?? (state.agenticTaskDraft || promptEl?.value || '')).trim();
    if (userInput && !rawPrompt) return;
    const input = buildAgenticRunInput(rawPrompt, agenticAttachmentsForSend);
    const prompt = input.rawPrompt;
    const promptCommand = agenticCommandFromPrompt(prompt);
    const displayPrompt = promptCommand && (promptCommand.prompt || promptCommand.command !== 'review') ? promptCommand.prompt : prompt;
    const workspaceId = String(state.agenticWorkspaceId || '').trim();
    if (!workspaceId || (!input.prompt && !agenticAttachmentsForSend.length)) return;
    const generation = state.agenticWorkspaceGeneration;
    const sameWorkspace = () => workspaceId === state.agenticWorkspaceId && generation === state.agenticWorkspaceGeneration;
    const startedAt = new Date().toISOString();
    const pendingRunId = `agentic_run_client_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const threadId = String(state.agenticThreadId || '').trim() || createThreadId();
    const modelEl = document.getElementById('agenticModelSelect');
    const selectedModel = String(modelEl?.value || state.agenticModel || '').trim();
    const capableSelectedModel = agenticCapableModelRecords().some((row) => row.id === selectedModel)
      ? selectedModel
      : '';
    const agenticModel = agenticThreadModel(threadId) || retryInput?.model ||
      capableSelectedModel ||
      resolveAgenticModelSelection();
    if (!agenticModel) {
      state.agenticRunEvents = [
        ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
        { type: 'model_error', message: 'Agentic 모델을 선택하세요.' }
      ].slice(-120);
      renderAgenticView();
      return;
    }
    state.agenticModel = agenticModel;
    state.agenticThreadId = threadId;
    const existingRuns = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const pendingRun = {
      runId: pendingRunId,
      threadId,
      thread_id: threadId,
      workspaceId,
      workspace_id: workspaceId,
      model: agenticModel,
      status: 'running',
      prompt: displayPrompt,
      rawPrompt: prompt,
      raw_prompt: prompt,
      attachments: input.attachments,
      ...(agenticAttachmentsForSend.length ? { submittedAttachments: agenticAttachmentsForSend } : {}),
      ...(promptCommand ? { agenticCommand: promptCommand, agentic_command: promptCommand } : {}),
      finalText: '',
      liveOutput: '',
      liveThinking: '',
      agenticEvents: [{ type: 'run_start', message: 'Agentic run requested' }],
      startedAt
    };
    state.agenticRunning = true;
    state.agenticCanceling = false;
    state.agenticRunId = pendingRunId;
    state.agenticSelectedRunId = pendingRunId;
    resetAgenticOutputScrollState();
    state.agenticRuns = retainOpenConversationRuns([pendingRun, ...existingRuns]);
    state.agenticRunEvents = [{ type: 'run_start', message: 'Agentic 실행을 요청했습니다' }];
    if (continuation || retryInput) {
      state.agenticCenterView = 'conversation';
    } else {
      if (composerState) composerState.clearSubmitted(submission);
      else {
        state.agenticTaskDraft = '';
        state.agenticAttachments = [];
      }
      state.agenticAttachmentPanelOpen = false;
      if (promptEl) promptEl.value = '';
    }
    state.agenticComposerNotice = '';
    state.agenticCommandMenuOpen = false;
    renderAgenticView({ preserveMessages: true, refreshRunId: pendingRunId });
    try {
      const request = appApi.startAgenticRun({
        workspaceId,
        ...(submission?.draftToken ? { draftToken: submission.draftToken, savedDraftToken: submission.savedDraftToken } : {}),
        ...input,
        runId: pendingRunId,
        model: agenticModel,
        threadId
      });
      startingRuns.set(pendingRunId, request);
      const out = await request;
      if (out?.accepted !== true) {
        throw new Error(String(out?.error || 'agentic_run_not_accepted'));
      }
      if (state.agenticWorkspaceId === workspaceId && state.agenticEmptyThreadId === threadId) state.agenticEmptyThreadId = '';
      if (out.draftClearFailed && submission?.key === composerState?.keyFor()) {
        state.agenticComposerNotice = '실행을 시작했지만 저장된 초안을 지우지 못했습니다.';
      }
    } catch (err) {
      if (!sameWorkspace()) {
        if (submission) composerState.restoreSubmitted(submission);
        return;
      }
      const message = err?.message || String(err || 'agentic_run_failed');
      const existingRun = runById(pendingRunId);
      const existingStatus = String(existingRun?.status || '').trim().toLowerCase();
      const alreadyTerminal = ['completed', 'failed', 'cancelled', 'canceled', 'rejected', 'waiting_approval'].includes(existingStatus);
      const activeRequest = state.agenticRunId === pendingRunId;
      const runErrorEvent = {
        type: 'run_error',
        message,
        output: {
          ok: false,
          status: 'failed',
          error: message,
          ...(err?.name ? { code: String(err.name) } : {})
        }
      };
      // A terminal coordinator event can win the race with the invoke rejection.
      if (alreadyTerminal) return;
      if (activeRequest) {
        state.agenticRunning = false;
        state.agenticCanceling = false;
      }
      if (String(message).includes('agentic_thread_model_mismatch')) {
        if (activeRequest) {
          state.agenticRunId = '';
          state.agenticRunEvents = [
            ...state.agenticRunEvents,
            { type: 'model_error', message: '이 대화에 고정된 모델을 다시 불러옵니다.' }
          ].slice(-120);
        }
        if (state.agenticSelectedRunId === pendingRunId) state.agenticSelectedRunId = '';
        state.agenticRuns = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
          .filter((run) => agenticRunIdValue(run) !== pendingRunId);
        try {
          await refreshAgenticRuns({ render: false, autoSelect: false });
        } catch {
          // Keep the rejected optimistic row removed even when history refresh fails.
        }
        if (sameWorkspace() && state.agenticThreadId === threadId) state.agenticModel = agenticThreadModel(threadId) || defaultAgenticModelId();
      } else {
        if (activeRequest) state.agenticRunEvents = [...state.agenticRunEvents, runErrorEvent];
        state.agenticRuns = retainOpenConversationRuns([
          {
            ...pendingRun,
            ...(existingRun || {}),
            startRejected: !state.agenticRunLastSequenceById?.[pendingRunId],
            status: 'failed',
            finalText: '',
            error: message,
            agenticEvents: mergeAgenticFinalEventList(
              existingRun?.agenticEvents || existingRun?.events || pendingRun.agenticEvents || [],
              [runErrorEvent]
            ),
            completedAt: new Date().toISOString()
          },
          ...(Array.isArray(state.agenticRuns) ? state.agenticRuns : []).filter((run) => agenticRunIdValue(run) !== pendingRunId)
        ]);
      }
      if (submission && composerState.restoreSubmitted(submission) && submission.key === composerState.keyFor()) {
        state.agenticComposerNotice = '실행을 시작하지 못해 지시와 첨부를 복원했습니다.';
      }
    } finally {
      startingRuns.delete(pendingRunId);
      if (sameWorkspace()) {
        clearAgenticFinalReplay(pendingRunId);
        await Promise.all([refreshAgenticApprovals(threadId), refreshAgenticGit({ background: true })]);
        if (sameWorkspace()) renderRunUpdate(workspaceId, threadId);
      }
    }
  }

  async function cancelAgenticRun() {
    const appApi = getAppApi();
    const runId = String(state.agenticRunId || '').trim();
    const threadId = state.agenticThreadId;
    const workspaceId = state.agenticWorkspaceId;
    if (!runId || state.agenticCanceling || runById(runId)?.cancelPending || typeof appApi?.cancelAgenticRun !== 'function') return;
    updateAgenticRun(runId, { cancelPending: true });
    state.agenticCanceling = true;
    renderRunUpdate(workspaceId, threadId);
    try {
      const starting = startingRuns.get(runId);
      if (starting && (await starting)?.accepted !== true) return;
      const out = await appApi.cancelAgenticRun({
        runId,
        reason: 'renderer_canceled'
      });
      if (state.agenticWorkspaceId !== workspaceId) return;
      const canceledAt = out?.canceledAt || new Date().toISOString();
      const cancelEvent = { type: 'run_cancel', message: out?.ok ? '취소를 요청했습니다' : '활성 실행이 없습니다' };
      appendAgenticRunEvent(runId, cancelEvent);
      if (out?.ok && String(out.status || '').trim().toLowerCase() === 'cancelled') {
        updateAgenticRun(runId, { status: 'cancelled', completedAt: canceledAt });
        clearAgenticFinalReplay(runId);
        if (state.agenticRunId === runId) state.agenticRunning = false;
      }
    } catch (err) {
      if (state.agenticWorkspaceId === workspaceId) {
        appendAgenticRunEvent(runId, { type: 'run_cancel_error', message: err?.message || String(err || 'cancel_failed') });
      }
    } finally {
      if (state.agenticWorkspaceId === workspaceId) {
        updateAgenticRun(runId, { cancelPending: false });
        if (state.agenticRunId === runId) state.agenticCanceling = false;
        renderRunUpdate(workspaceId, threadId);
      }
    }
  }

  async function hydrateDiscoveredRun(workspaceId, threadId, runId) {
    const appApi = getAppApi();
    if (typeof appApi?.getAgenticRun !== 'function' || eventsDuringHydration.has(runId)) return;
    const generation = state.agenticWorkspaceGeneration;
    // Keep individual deltas until the snapshot arrives so its watermark can split an already coalesced local segment.
    const observed = [];
    eventsDuringHydration.set(runId, observed);
    try {
      const response = await appApi.getAgenticRun({ workspaceId, threadId, runId }).catch(() => null);
      const run = response?.run;
      const local = runById(runId);
      if (generation !== state.agenticWorkspaceGeneration || workspaceId !== state.agenticWorkspaceId || !local ||
        agenticRunIdValue(run) !== runId || agenticRunThreadId(run) !== threadId || transcript.agenticRunWorkspaceId(run) !== workspaceId) return;
      const merged = transcript.mergeAgenticRunPreservingLocal(run, local, observed);
      const localSequence = Number(state.agenticRunLastSequenceById?.[runId] || 0);
      const remoteSequence = Number(run.lastSequence || run.last_sequence || 0);
      if (localSequence > remoteSequence && local.status !== merged.status) {
        Object.assign(merged, mergeRunStatus({}, local), { completedAt: local.completedAt, error: local.error });
      }
      const pendingApprovals = pendingApprovalIds(merged);
      if (merged.status === 'running' && pendingApprovals.size) Object.assign(merged, mergeRunStatus({}, { status: 'waiting_approval' }));
      const active = ownsActiveExecution(merged);
      const mergedEvents = merged.agenticEvents || merged.events || [];
      if (!active) merged.cancelPending = false;
      if (!active || (merged.userInputDraft && mergedEvents.some(event =>
        event.type === 'codex_user_input_resolved' && event.output?.requestId === merged.userInputDraft.requestId))) merged.userInputDraft = null;
      const lastSequence = Math.max(localSequence, remoteSequence);
      updateAgenticRun(runId, { ...merged, lastSequence, receivedFromSequence: undefined });
      state.agenticRunLastSequenceById = { ...state.agenticRunLastSequenceById, [runId]: lastSequence };
      if (state.agenticThreadId === threadId && state.agenticRunId === runId) {
        state.agenticRunning = active;
        state.agenticCanceling = Boolean(merged.cancelPending);
        if (merged.model) state.agenticModel = merged.model;
        state.agenticRunEvents = mergedEvents.slice(-120);
      }
      const settledDuringRead = !active && ownsActiveExecution(local);
      if (pendingApprovals.size || settledDuringRead || local.status === 'waiting_approval') refreshApprovalsForRun(workspaceId, threadId, runId);
      if (settledDuringRead) {
        clearAgenticFinalReplay(runId);
        void refreshAgenticGit({ background: true });
      }
      renderRunUpdate(workspaceId, threadId, runId);
    } finally {
      eventsDuringHydration.delete(runId);
    }
  }

  function handleAgenticRunEvent(envelope) {
    const runId = String(envelope?.runId || '').trim();
    const workspaceId = String(envelope?.workspaceId || '').trim();
    const threadId = String(envelope?.threadId || '').trim();
    const sequence = agenticEventIpcSequence({ ipcSequence: envelope?.sequence });
    const currentWorkspaceId = String(state.agenticWorkspaceId || '').trim();
    if (!runId || !workspaceId || !threadId || sequence <= 0 || !envelope?.event || typeof envelope.event !== 'object') return;
    if (workspaceId !== currentWorkspaceId) return;
    const previousSequence = Math.max(0, Number(state.agenticRunLastSequenceById?.[runId] || 0) || 0);
    if (sequence <= previousSequence) return;
    const queuedStart = envelope.event.type === 'queued_run_started';
    const knownRun = runById(runId);
    const knownThread = agenticRunThreadId(knownRun);
    if (knownThread && knownThread !== threadId) return;
    const visible = state.agenticThreadId === threadId;
    const canAdopt = visible && !state.agenticRunning && !state.agenticCanceling && !ownsActiveExecution(runById(state.agenticRunId));
    if (!knownRun) {
      state.agenticRuns = retainOpenConversationRuns([{
        runId,
        threadId,
        thread_id: threadId,
        workspaceId,
        workspace_id: workspaceId,
        status: 'running',
        prompt: '',
        finalText: '',
        liveOutput: '',
        liveThinking: '',
        agenticEvents: [],
        ...(queuedStart ? {} : { receivedFromSequence: sequence }),
        startedAt: new Date().toISOString()
      }, ...(Array.isArray(state.agenticRuns) ? state.agenticRuns : [])]);
      if (!queuedStart && envelope.event.type !== 'run_terminal' && canAdopt) {
        state.agenticRunId = runId;
        state.agenticSelectedRunId = runId;
        state.agenticRunning = true;
        state.agenticRunEvents = [];
        if (state.agenticEmptyThreadId === threadId) state.agenticEmptyThreadId = '';
        renderRunUpdate(workspaceId, threadId, runId);
      }
      if (!queuedStart) void hydrateDiscoveredRun(workspaceId, threadId, runId);
    }
    state.agenticRunLastSequenceById = {
      ...(state.agenticRunLastSequenceById || {}),
      [runId]: sequence
    };
    const agentic = { ...envelope.event, ipcSequence: sequence };
    eventsDuringHydration.get(runId)?.push(agentic);
    if (queuedStart) {
      updateAgenticRun(runId, agentic.output);
      if (canAdopt || (visible && state.agenticRunId === runId)) {
        if (!state.agenticSelectedRunId || state.agenticSelectedRunId === state.agenticRunId) state.agenticSelectedRunId = runId;
        if (state.agenticRunId !== runId) state.agenticRunEvents = [];
        state.agenticRunId = runId;
        state.agenticRunning = true;
        state.agenticCanceling = Boolean(knownRun?.cancelPending);
        if (agentic.output?.model) state.agenticModel = agentic.output.model;
      }
      appendAgenticRunEvent(runId, agentic);
      renderRunUpdate(workspaceId, threadId, runId);
      return;
    }
    let transcriptNeedsRender = false;
    if (agentic) {
      const agenticError = agenticEventErrorMessage(agentic);
      let liveTranscriptPatched = false;
      let structuredGroupPatched = false;
      appendAgenticRunEvent(runId, agentic);
      const type = String(agentic.type || '');
      if (type === 'codex_user_input_resolved' && knownRun?.userInputDraft?.requestId === agentic.output?.requestId) {
        updateAgenticRun(runId, { userInputDraft: null });
      }
      if (type === 'model_attempt_superseded') {
        const currentRun = knownRun;
        const output = agentic.output && typeof agentic.output === 'object' ? agentic.output : {};
        const hasOutputSnapshot = Number.isFinite(Number(output.liveOutputChars));
        const hasThinkingSnapshot = Number.isFinite(Number(output.liveThinkingChars));
        updateAgenticRun(runId, {
          ...(hasOutputSnapshot ? {
            liveOutput: String(currentRun?.liveOutput || '').slice(0, Math.max(0, Number(output.liveOutputChars)))
          } : {}),
          ...(hasThinkingSnapshot ? {
            liveThinking: String(currentRun?.liveThinking || currentRun?.thinking || currentRun?.reasoning || '')
              .slice(0, Math.max(0, Number(output.liveThinkingChars)))
          } : {}),
          updatedAt: new Date().toISOString()
        });
        discardAgenticLiveAttempt(runId, agentic.attemptId || agentic.attempt_id || '');
        transcriptNeedsRender = true;
      }
      if (type === 'run_terminal') {
        const output = agentic.output && typeof agentic.output === 'object' ? agentic.output : {};
        const currentRun = knownRun;
        const status = String(output.status || (output.ok === false ? 'failed' : 'completed')).trim();
        const finalText = String(output.finalText ?? (currentRun?.finalText || currentRun?.liveOutput || ''));
        const terminalError = String(output.error || agentic.message || '').trim();
        const error = terminalError || String(currentRun?.error || '').trim();
        updateAgenticRun(runId, {
          ...mergeRunStatus({}, { ...output, status, error: terminalError }),
          cancelPending: false,
          userInputDraft: null,
          ...(['failed', 'error'].includes(status) ? {} : { submittedAttachments: undefined }),
          finalText,
          taskStatus: output.taskStatus || currentRun?.taskStatus,
          completionEvidence: output.completionEvidence || currentRun?.completionEvidence,
          liveOutput: String(currentRun?.liveOutput || finalText),
          error,
          errorDetails: output.errorDetails || currentRun?.errorDetails || currentRun?.error_details || null,
          completedAt: output.completedAt || new Date().toISOString(),
          lastSequence: sequence
        });
        clearAgenticFinalReplay(runId);
        if (String(state.agenticRunId || '') === runId) {
          state.agenticRunning = status === 'waiting_approval' && Boolean(currentRun?.approvalResumePendingId);
          state.agenticCanceling = false;
          if (output.historySaved === false) state.agenticComposerNotice = '워크스페이스에 작업 기록을 저장하지 못했습니다.';
        }
        if (visible && !flushAgenticMessagesRender() && !renderAgenticRunMessagesFromState(runId)) {
          renderAgenticMessages();
        }
        renderRunUpdate(workspaceId, threadId, runId);
        refreshApprovalsForRun(workspaceId, threadId);
        clearTimeout(liveGitRefreshTimer);
        void refreshAgenticGit({ background: true });
        return;
      }
      if (String(state.agenticRunId || '') === runId) state.agenticRunning = true;
      const requiresApproval = agenticEventRequiresApproval(agentic);
      if (type === 'workspace_memory') {
        transcriptNeedsRender = true;
      } else if (type === 'section_start') {
        const heading = String(agentic.message || agentic.output?.heading || '').trim();
        const chunk = `${String(knownRun?.liveOutput || '').trim() ? '\n\n' : ''}## ${heading || `Section ${agentic.step || ''}`}\n\n`;
        appendAgenticRunOutput(runId, chunk);
        transcriptNeedsRender = true;
      } else if (type === 'section_delta') {
        const chunk = agentic.text || agentic.delta || '';
        appendAgenticRunOutput(runId, chunk);
        if (visible && chunk) {
          liveTranscriptPatched = appendAgenticLiveOutput(runId, chunk, { event: agentic });
          if (!liveTranscriptPatched) transcriptNeedsRender = true;
        }
      } else if (type === 'context_compression') {
        // The recovery group is patched after run status is updated below.
      } else if (requiresApproval) {
        const chunk = `\n\n[승인 필요] 계속하려면 대기 중인 승인 요청을 검토하세요.\n\n`;
        appendAgenticRunOutput(runId, chunk);
        updateAgenticRun(runId, { status: 'waiting_approval' });
        transcriptNeedsRender = true;
      } else {
        const chunk = agenticError ? '' : agenticEventOutputText(agentic);
        if (chunk) {
          appendAgenticRunOutput(runId, chunk);
          if (visible && (type === 'text_delta' || type === 'step_text_delta' || type === 'section_delta')) {
            liveTranscriptPatched = appendAgenticLiveOutput(runId, chunk, {
              attemptId: agentic.attemptId || agentic.attempt_id || '',
              event: agentic
            });
            if (!liveTranscriptPatched) transcriptNeedsRender = true;
          }
        }
      }
      if (agentic.reasoning) {
        appendAgenticRunThinking(runId, agentic.reasoning);
        const thinkingPatched = visible && appendAgenticLiveThinking(runId, agentic.reasoning, {
          attemptId: agentic.attemptId || agentic.attempt_id || '',
          event: agentic
        });
        liveTranscriptPatched = thinkingPatched || liveTranscriptPatched;
        if (!thinkingPatched) transcriptNeedsRender = true;
      }
      if (!requiresApproval) {
        if (agenticError) {
          const retrying = type === 'runtime_retry' || agentic?.output?.retrying === true || String(agentic?.output?.status || '').trim() === 'retrying';
          updateAgenticRun(runId, retrying
            ? {
                status: 'running',
                error: agenticError,
                errorDetails: agentic.output && typeof agentic.output === 'object' ? agentic.output : null,
                updatedAt: new Date().toISOString()
              }
            : {
                status: 'failed',
                error: agenticError,
                errorDetails: agentic.output && typeof agentic.output === 'object' ? agentic.output : null,
                completedAt: new Date().toISOString()
              });
          if (visible) showNotice(`Agentic 오류: ${agenticError}`, 'danger');
        } else if (knownRun?.status !== 'running' && (knownRun?.status !== 'waiting_approval' ||
          type === 'run_start' || (type === 'approval_resolved' && !pendingApprovalIds(runById(runId)).size))) {
          updateAgenticRun(runId, { status: 'running' });
        }
      }
      if (requiresApproval || type === 'approval_resolved') {
        refreshApprovalsForRun(workspaceId, threadId, runId);
      }
      const changedFiles = type === 'tool_result' && (
        agentic.output?.type === 'fileChange' ||
        (agentic.output?.type === 'dynamicToolCall' && agentic.output.tool === 'ssh_write_file' && agentic.output.ok)
      );
      if (requiresApproval || type === 'git_diff' || changedFiles) {
        scheduleLiveGitRefresh(workspaceId);
      }
      if (!visible) {
        if (!knownRun || requiresApproval || agenticError || knownRun.status !== runById(runId)?.status ||
          ['tool_result', 'approval_resolved', 'codex_user_input_answered', 'codex_user_input_requested', 'codex_user_input_resolved'].includes(type)) {
          view.renderHistoryListMount?.();
        }
        return;
      }
      if (['context_compression', 'runtime_retry'].includes(type)) {
        structuredGroupPatched = patchAgenticStructuredEventGroup(runId, type, agentic.step);
      }
      if (type === 'context_window' || type === 'final_text') view.syncComposerStatus?.();
      view.syncRunActivity?.();
      // Settle the text above an image before another delta can patch that text node.
      if (type === 'artifact_created' && renderAgenticRunMessagesFromState(runId)) return;
      if (['verification_plan', 'completion_contract', 'completion_review', 'completion_review_progress', 'document_review', 'completion_evidence',
        'codex_user_input_answered', 'codex_user_input_requested', 'codex_user_input_resolved'].includes(type)) {
        renderAgenticView({ preserveMessages: true, refreshRunId: runId });
      }
      if (
        agenticEventNeedsTranscriptRender(type) &&
        !(agenticEventCanPatchLiveTranscript(type) && liveTranscriptPatched) &&
        !structuredGroupPatched
      ) {
        transcriptNeedsRender = true;
      }
    }
    if (transcriptNeedsRender) {
      scheduleAgenticMessagesRender();
    }
  }

  return {
    hasDuplicateAttachment: hasDuplicateAgenticAttachment,
    addAttachmentFiles: addAgenticAttachmentFiles,
    removeAttachment: removeAgenticAttachment,
    applyCommandDraft: applyAgenticCommandDraft,
    updateRun: updateAgenticRun,
    appendRunOutput: appendAgenticRunOutput,
    appendRunThinking: appendAgenticRunThinking,
    appendRunEvent: appendAgenticRunEvent,
    appendFinalReplayChunk: appendAgenticFinalReplayChunk,
    takeFinalReplayText: takeAgenticFinalReplayText,
    clearFinalReplay: clearAgenticFinalReplay,
    refreshApprovals: refreshAgenticApprovals,
    decideApproval: decideAgenticApproval,
    handleApprovalClick: handleAgenticApprovalClick,
    recoverRun: recoverAgenticRun,
    startRun: startAgenticRun,
    cancelRun: cancelAgenticRun,
    answerUserInput: answerAgenticUserInput,
    submitFollowUp: submitAgenticFollowUp,
    changeFollowUp: changeAgenticFollowUp,
    handleFollowUpState: handleAgenticFollowUpState,
    handleRunEvent: handleAgenticRunEvent
  };
}

module.exports = { createAgenticRunController };
