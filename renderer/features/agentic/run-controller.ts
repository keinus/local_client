const { mergeRunStatus } = require('../../../src/agentic/runStatus');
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
  let startingRun: { id: string; request: Promise<any> };

  function retainOpenConversationRuns(runs) {
    if (runs.length <= 100) return runs;
    const selectedId = state.agenticSelectedRunId;
    const selectedRun = runs.find(run => agenticRunIdValue(run) === selectedId);
    const threads = new Set([state.agenticThreadId, agenticRunThreadId(selectedRun)].filter(Boolean));
    return runs.filter((run, index) => index < 100 || agenticRunIdValue(run) === selectedId || threads.has(agenticRunThreadId(run)));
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
      if (state.agenticWorkspaceId === workspaceId) void refreshAgenticGit({ render: true, background: true });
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
    state.agenticAttachmentPendingCount = Math.max(0, Number(state.agenticAttachmentPendingCount || 0)) + 1;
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
          renderAgenticAttachmentPreview();
          await nextPaintFrame();
        } catch (err) {
          errors.push(err.message || '첨부에 실패했습니다.');
        }
      }
    } finally {
      state.agenticAttachmentPendingCount = Math.max(0, Number(state.agenticAttachmentPendingCount || 0) - 1);
      renderAgenticAttachmentPreview();
    }
    if (files.length > room) {
      errors.push(`최대 ${CHAT_ATTACHMENT_MAX_COUNT}개까지만 첨부했습니다.`);
    }
    if (added || errors.length) {
      if (operation && operation.key !== composerState.keyFor()) return;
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
    state.agenticTaskDraft = next;
    state.agenticCommandMenuOpen = false;
    renderAgenticView();
    setTimeout(() => {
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
    const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((row) => agenticRunIdValue(row) === id);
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
    const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((row) => agenticRunIdValue(row) === id);
    const previous = String(run?.liveThinking || run?.thinking || run?.reasoning || '');
    updateAgenticRun(id, {
      liveThinking: appendAgenticReasoningChunk(previous, chunk),
      updatedAt: new Date().toISOString()
    });
  }

  function appendAgenticRunEvent(runId, event) {
    const id = String(runId || '').trim();
    if (!id || !event || typeof event !== 'object') return;
    const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((row) => agenticRunIdValue(row) === id);
    const events = mergeAgenticRunEventList(
      Array.isArray(run?.agenticEvents) ? run.agenticEvents : Array.isArray(run?.events) ? run.events : [],
      event
    );
    updateAgenticRun(id, {
      agenticEvents: events,
      updatedAt: new Date().toISOString()
    });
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

  function currentAgenticRunIdForApproval() {
    const active = activeAgenticRun();
    return String(agenticRunIdValue(active) || state.agenticRunId || state.agenticSelectedRunId || '').trim();
  }

  async function refreshAgenticApprovals() {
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
      }
    }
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
    const targetRunId = String(approvalRunId || listedApproval?.runId || listedApproval?.run_id || currentAgenticRunIdForApproval()).trim();
    const targetRun = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
      .find((run) => agenticRunIdValue(run) === targetRunId);
    const targetThreadId = agenticRunThreadId(targetRun) || (targetRunId === currentAgenticRunIdForApproval()
      ? String(state.agenticThreadId || '').trim()
      : '');
    const targetModel = String(
      targetRun?.model ||
      agenticThreadModel(targetThreadId) ||
      (targetThreadId ? state.agenticModel : '') ||
      ''
    ).trim();
    if (targetThreadId) {
      state.agenticThreadId = targetThreadId;
    }
    if (targetModel) state.agenticModel = targetModel;
    if (approved === true && targetRunId) {
      state.agenticRunning = true;
      state.agenticRunId = targetRunId;
      state.agenticSelectedRunId = targetRunId;
      updateAgenticRun(targetRunId, { approvalResumePendingId: id });
      const marker = '\n\n[승인됨] Agentic 작업을 이어서 진행합니다...\n\n';
      appendAgenticRunOutput(targetRunId, marker);
    }
    state.agenticApprovalBusyIds = [...new Set([...(Array.isArray(state.agenticApprovalBusyIds) ? state.agenticApprovalBusyIds : []), id])];
    state.agenticRunEvents = [
      ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
      { type: approved ? 'approval_approving' : 'approval_rejecting', message: id }
    ].slice(-120);
    renderAgenticView();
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
      state.agenticFinalizedApprovalIds = [...new Set([
        ...(Array.isArray(state.agenticFinalizedApprovalIds) ? state.agenticFinalizedApprovalIds : []),
        id
      ])].slice(-500);
      await refreshAgenticApprovals();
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
      if (approved === true && targetRunId) {
        const responseSequence = Number(continuation?.lastSequence || 0);
        const currentSequence = Number(state.agenticRunLastSequenceById?.[targetRunId] || 0);
        if (responseSequence >= currentSequence) {
          const status = String(continuation?.status || 'running');
          updateAgenticRun(targetRunId, { status, error: '', completedAt: continuation?.completedAt || '' });
          if (String(state.agenticRunId || '') === targetRunId) state.agenticRunning = status === 'running';
        }
      }
      if (targetRunId) {
        if (approved !== true && !id.startsWith('codex_')) {
          updateAgenticRun(targetRunId, {
            status: 'rejected',
            completedAt: new Date().toISOString()
          });
        }
      }
      state.agenticRunEvents = [
        ...state.agenticRunEvents,
        { type: approved ? 'approval_approved' : 'approval_rejected', message: id },
        ...(continuation
          ? [{
              type: continuation.accepted ? 'approval_continuation' : 'approval_continuation_error',
              message: continuation.runId || continuation.error || ''
            }]
          : [])
      ];
    } catch (err) {
      const errorMessage = err?.message || String(err || 'approval_failed');
      if (errorMessage.includes('approval_already_decided') || errorMessage.includes('approval_not_found')) {
        state.agenticFinalizedApprovalIds = [...new Set([
          ...(Array.isArray(state.agenticFinalizedApprovalIds) ? state.agenticFinalizedApprovalIds : []),
          id
        ])].slice(-500);
        await refreshAgenticApprovals();
        state.agenticRunEvents = [
          ...state.agenticRunEvents,
          { type: 'approval_stale', message: id }
        ];
      } else {
        state.agenticRunEvents = [
          ...state.agenticRunEvents,
          { type: 'approval_error', message: errorMessage }
        ];
      }
      if (approved === true && targetRunId) {
        const currentRun = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
          .find((run) => agenticRunIdValue(run) === targetRunId);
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
        appendAgenticRunEvent(targetRunId, {
          type: 'approval_error', message: errorMessage,
          output: { ok: false, error: errorMessage, approvalId: id }
        });
      }
    } finally {
      if (targetRunId) updateAgenticRun(targetRunId, { approvalResumePendingId: '' });
      state.agenticApprovalBusyIds = (Array.isArray(state.agenticApprovalBusyIds) ? state.agenticApprovalBusyIds : []).filter((row) => row !== id);
      renderAgenticView();
      await refreshAgenticGit({ render: false });
    }
    renderAgenticView();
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
    if (applyAgenticFollowUpSnapshot(state, snapshot)) renderAgenticView({ preserveMessages: true });
  }

  async function answerAgenticUserInput(form) {
    const appApi = getAppApi();
    const scope = agenticFollowUpScope();
    const button = form.querySelector('button[type="submit"]');
    const feedback = form.querySelector('[data-agentic-user-input-feedback]');
    if (!button || button.disabled || !feedback || scope?.runId !== form.dataset.runId) return;
    const answers = Object.fromEntries(Array.from(form.querySelectorAll('[data-question-id]'),
      (field: HTMLInputElement | HTMLSelectElement) => [field.dataset.questionId, field.value]));
    button.disabled = true;
    feedback.textContent = '';
    try {
      const result = await appApi.answerAgenticUserInput({ ...scope, requestId: form.dataset.requestId, answers });
      if (!result?.ok) throw new Error('agentic_user_input_expired');
    } catch (error) {
      feedback.textContent = String(error?.message || error).includes('agentic_user_input_invalid')
        ? '각 질문에 답변을 입력해 주세요.' : '답변을 전달하지 못했습니다. 현재 실행 상태를 확인해 주세요.';
      button.disabled = false;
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
    state.agenticFollowUpSubmission = { key: submission.key, action };
    state.agenticComposerNotice = '';
    state.agenticCommandMenuOpen = false;
    renderAgenticView({ preserveMessages: true });
    try {
      if (startingRun?.id === scope.runId && (await startingRun.request)?.accepted !== true) throw new Error('no_active_run');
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
      state.agenticFollowUpSubmission = null;
      renderAgenticView({ preserveMessages: true });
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
      startingRun = { id: pendingRunId, request };
      const out = await request;
      if (out?.accepted !== true) {
        throw new Error(String(out?.error || 'agentic_run_not_accepted'));
      }
      if (out.draftClearFailed && submission?.key === composerState?.keyFor()) {
        state.agenticComposerNotice = '실행을 시작했지만 저장된 초안을 지우지 못했습니다.';
      }
    } catch (err) {
      if (!sameWorkspace()) {
        if (submission) composerState.restoreSubmitted(submission);
        return;
      }
      const message = err?.message || String(err || 'agentic_run_failed');
      const existingRun = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
        .find((run) => agenticRunIdValue(run) === pendingRunId);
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
      if (startingRun?.id === pendingRunId) startingRun = undefined;
      if (sameWorkspace()) {
        clearAgenticFinalReplay(pendingRunId);
        await Promise.all([refreshAgenticApprovals(), refreshAgenticGit({ render: false })]);
        if (sameWorkspace()) renderAgenticView({ preserveMessages: true });
      }
    }
  }

  async function cancelAgenticRun() {
    const appApi = getAppApi();
    if (state.agenticCanceling || typeof appApi?.cancelAgenticRun !== 'function') return;
    const runId = String(state.agenticRunId || state.agenticSelectedRunId || '').trim();
    state.agenticCanceling = true;
    renderAgenticView();
    try {
      const out = await appApi.cancelAgenticRun({
        runId,
        reason: 'renderer_canceled'
      });
      const canceledAt = out?.canceledAt || new Date().toISOString();
      const cancelEvent = { type: 'run_cancel', message: out?.ok ? '취소를 요청했습니다' : '활성 실행이 없습니다' };
      if (runId && out?.ok) {
        appendAgenticRunEvent(runId, cancelEvent);
        if (String(out?.status || '').trim().toLowerCase() === 'cancelled') {
          updateAgenticRun(runId, {
            status: 'cancelled',
            completedAt: canceledAt
          });
          clearAgenticFinalReplay(runId);
          if (String(state.agenticRunId || '') === runId) state.agenticRunning = false;
        }
      }
      state.agenticRunEvents = [
        ...state.agenticRunEvents,
        cancelEvent
      ];
    } catch (err) {
      if (runId) {
        appendAgenticRunEvent(runId, { type: 'run_cancel_error', message: err?.message || String(err || 'cancel_failed') });
      }
      state.agenticRunEvents = [
        ...state.agenticRunEvents,
        { type: 'run_cancel_error', message: err?.message || String(err || 'cancel_failed') }
      ];
    } finally {
      state.agenticCanceling = false;
      renderAgenticView();
    }
  }

  function handleAgenticRunEvent(envelope) {
    const runId = String(envelope?.runId || '').trim();
    const workspaceId = String(envelope?.workspaceId || '').trim();
    const threadId = String(envelope?.threadId || '').trim();
    const sequence = agenticEventIpcSequence({ ipcSequence: envelope?.sequence });
    const currentWorkspaceId = String(state.agenticWorkspaceId || '').trim();
    if (!runId || !workspaceId || !threadId || sequence <= 0 || !envelope?.event || typeof envelope.event !== 'object') return;
    if (currentWorkspaceId && workspaceId !== currentWorkspaceId) return;
    const previousSequence = Math.max(0, Number(state.agenticRunLastSequenceById?.[runId] || 0) || 0);
    if (sequence <= previousSequence) return;
    const queuedStart = envelope.event.type === 'queued_run_started';
    const knownRun = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
      .some((run) => agenticRunIdValue(run) === runId);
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
        startedAt: new Date().toISOString()
      }, ...(Array.isArray(state.agenticRuns) ? state.agenticRuns : [])]);
      if (!queuedStart && !state.agenticRunId && (!state.agenticThreadId || String(state.agenticThreadId) === threadId)) {
        state.agenticRunId = runId;
        state.agenticSelectedRunId = runId;
        state.agenticRunning = true;
      }
    }
    state.agenticRunLastSequenceById = {
      ...(state.agenticRunLastSequenceById || {}),
      [runId]: sequence
    };
    const agentic = { ...envelope.event, ipcSequence: sequence };
    if (queuedStart) {
      updateAgenticRun(runId, agentic.output);
      appendAgenticRunEvent(runId, agentic);
      if (state.agenticThreadId === threadId && (!state.agenticRunning || state.agenticRunId === runId)) {
        if (!state.agenticSelectedRunId || state.agenticSelectedRunId === state.agenticRunId) state.agenticSelectedRunId = runId;
        state.agenticRunId = runId;
        state.agenticRunning = true;
      }
      renderAgenticView({ preserveMessages: true, refreshRunId: runId });
      return;
    }
    let transcriptNeedsRender = false;
    if (agentic) {
      const agenticError = agenticEventErrorMessage(agentic);
      let liveTranscriptPatched = false;
      let structuredGroupPatched = false;
      appendAgenticRunEvent(runId, agentic);
      state.agenticRunEvents = [
        ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
        agentic
      ].slice(-120);
      const type = String(agentic.type || '');
      if (type === 'model_attempt_superseded') {
        const currentRun = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
          .find((run) => agenticRunIdValue(run) === runId);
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
        const currentRun = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
          .find((run) => agenticRunIdValue(run) === runId);
        const status = String(output.status || (output.ok === false ? 'failed' : 'completed')).trim();
        const finalText = String(output.finalText ?? (currentRun?.finalText || currentRun?.liveOutput || ''));
        const terminalError = String(output.error || agentic.message || '').trim();
        const error = terminalError || String(currentRun?.error || '').trim();
        updateAgenticRun(runId, {
          ...mergeRunStatus({}, { ...output, status, error: terminalError }),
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
        if (!flushAgenticMessagesRender() && !renderAgenticRunMessagesFromState(runId)) {
          renderAgenticMessages();
        }
        renderAgenticView({ preserveMessages: true, refreshRunId: runId });
        void refreshAgenticApprovals().then(() => renderAgenticView({ preserveMessages: true }));
        clearTimeout(liveGitRefreshTimer);
        void refreshAgenticGit({ render: true, background: true });
        return;
      }
      if (String(state.agenticRunId || '') === runId) state.agenticRunning = true;
      const requiresApproval = agenticEventRequiresApproval(agentic);
      if (type === 'workspace_memory') {
        transcriptNeedsRender = true;
      } else if (type === 'section_start') {
        const heading = String(agentic.message || agentic.output?.heading || '').trim();
        const chunk = `${String(selectedAgenticRun()?.liveOutput || '').trim() ? '\n\n' : ''}## ${heading || `Section ${agentic.step || ''}`}\n\n`;
        appendAgenticRunOutput(runId, chunk);
        transcriptNeedsRender = true;
      } else if (type === 'section_delta') {
        const chunk = agentic.text || agentic.delta || '';
        appendAgenticRunOutput(runId, chunk);
        if (chunk) {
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
          if (type === 'text_delta' || type === 'step_text_delta' || type === 'section_delta') {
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
        const thinkingPatched = appendAgenticLiveThinking(runId, agentic.reasoning, {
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
          showNotice(`Agentic 오류: ${agenticError}`, 'danger');
        } else {
          updateAgenticRun(runId, { status: 'running' });
        }
      }
      if (['context_compression', 'runtime_retry'].includes(type)) {
        structuredGroupPatched = patchAgenticStructuredEventGroup(runId, type, agentic.step);
      }
      if (requiresApproval || type === 'approval_resolved') {
        void refreshAgenticApprovals().then(() => {
          if (state.agenticWorkspaceId === workspaceId) renderAgenticView({ preserveMessages: true, refreshRunId: runId });
        });
      }
      const changedFiles = type === 'tool_result' && (
        agentic.output?.type === 'fileChange' ||
        (agentic.output?.type === 'dynamicToolCall' && agentic.output.tool === 'ssh_write_file' && agentic.output.ok)
      );
      if (requiresApproval || type === 'git_diff' || changedFiles) {
        scheduleLiveGitRefresh(workspaceId);
      }
      view.syncComposerStatus?.();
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
