function createAgenticSmokeHook(dependencies: any = {}) {
  const {
    state,
    transcript,
    transcriptView,
    view,
    controller,
    workspace,
    storage,
    events,
    renderViews,
    updateView,
    scrollMaxTop,
    scrollDistanceFromBottom
  } = dependencies;
  const {
    agenticRunIdValue,
    agenticRunEventList,
    mergeAgenticRunPreservingLocal,
    agenticEventCanPatchLiveTranscript
  } = transcript;
  const {
    flushMessagesRender: flushAgenticMessagesRender,
    renderRunMessagesFromState: renderAgenticRunMessagesFromState,
    renderMessages: renderAgenticMessages,
    appendLiveOutput: appendAgenticLiveOutput,
    appendLiveThinking: appendAgenticLiveThinking,
    patchStructuredEventGroup: patchAgenticStructuredEventGroup,
    discardLiveAttempt: discardAgenticLiveAttempt,
    resetOutputScrollState: resetAgenticOutputScrollState,
    outputScrollElement: agenticOutputScrollElement,
    snapshotRenderCounters: snapshotAgenticRenderCounters
  } = transcriptView;
  const { render: renderAgenticView } = view;
  const {
    updateRun: updateAgenticRun,
    appendRunOutput: appendAgenticRunOutput,
    appendRunThinking: appendAgenticRunThinking,
    appendRunEvent: appendAgenticRunEvent,
    appendFinalReplayChunk: appendAgenticFinalReplayChunk,
    takeFinalReplayText: takeAgenticFinalReplayText,
    handleRunEvent: handleAgenticRunEvent
  } = controller;
  const { selectedAgenticRun } = workspace;
  const { mergeAgenticFinalEventList } = events;
  const {
    AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
    LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
    readStoragePreference
  } = storage;

  function agenticSmokeRenderHookEnabled() {
    try {
      return readStoragePreference(
        AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
        LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY
      ) === '1';
    } catch {
      return false;
    }
  }

  function installAgenticSmokeRenderHook() {
    if (!agenticSmokeRenderHookEnabled()) return;
    window.__agenticSmokeRender = {
      refreshView(options = {}) {
        renderAgenticView(options);
        return this.snapshot();
      },
      receiveRunEvent(envelope) {
        handleAgenticRunEvent(envelope);
        return this.snapshot();
      },
      renderRun(run) {
        const input = run && typeof run === 'object' ? run : {};
        const runId = agenticRunIdValue(input, 'agentic_smoke_run');
        return this.renderRuns({
          threadId: input.threadId || input.thread_id || 'agentic-smoke-thread',
          selectedRunId: runId,
          activeRunId: runId,
          running: String(input.status || '').toLowerCase() === 'running',
          runs: [{ ...input, runId }]
        });
      },
      renderRuns(input) {
        input = input && typeof input === 'object' ? input : {};
        const rows = Array.isArray(input.runs) ? input.runs : [];
        const threadId = String(input.threadId || input.thread_id || 'agentic-smoke-thread').trim();
        const activeRunId = String(input.activeRunId || input.active_run_id || '').trim();
        const selectedRunId = Object.prototype.hasOwnProperty.call(input, 'selectedRunId')
          ? String(input.selectedRunId || '').trim()
          : activeRunId;
        state.view = 'agentic';
        state.agenticWorkspaceId = String(input.workspaceId || 'agentic-smoke-workspace');
        state.agenticWorkspaceDisplayName = String(input.workspaceDisplayName ?? 'Agentic Smoke Workspace');
        state.agenticWorkspaceRootLabel = String(input.workspaceRootLabel ?? 'D:\\Study\\local_client');
        state.agenticWorkspaceKind = input.workspaceKind === 'ssh' ? 'ssh' : 'local';
        state.agenticWorkspaceTargetLabel = String(input.workspaceTargetLabel || '');
        state.agenticThreadId = threadId;
        state.agenticApprovals = Array.isArray(input.approvals) ? input.approvals : [];
        state.agenticFinalizedApprovalIds = Array.isArray(input.finalizedApprovalIds) ? input.finalizedApprovalIds : [];
        state.agenticApprovalsLoaded = input.approvalsLoaded !== false;
        state.agenticApprovalsRefreshing = input.approvalsRefreshing === true;
        state.agenticCenterView = ['conversation', 'changes', 'activity'].includes(String(input.centerView || ''))
          ? String(input.centerView)
          : 'conversation';
        state.agenticGitStatus = input.gitStatus && typeof input.gitStatus === 'object' ? input.gitStatus : null;
        state.agenticGitDiff = input.gitDiff && typeof input.gitDiff === 'object' ? input.gitDiff : null;
        state.agenticTaskInboxOpen = input.taskInboxOpen === true;
        state.agenticWorkInspectorOpen = input.workInspectorOpen === true;
        state.agenticRunning = input.running === true || rows.some((row) => (
          agenticRunIdValue(row) === activeRunId && String(row?.status || '').toLowerCase() === 'running'
        ));
        state.agenticRunId = activeRunId;
        state.agenticSelectedRunId = selectedRunId;
        state.agenticRunLastSequenceById = {};
        const localRunById = new Map((Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
          .map((row) => [agenticRunIdValue(row), row])
          .filter(([id]) => id));
        state.agenticRuns = rows.map((row, index) => {
          const item = row && typeof row === 'object' ? row : {};
          const itemRunId = agenticRunIdValue(item, `agentic_smoke_run_${index}`);
          const itemThreadId = String(item.threadId || item.thread_id || threadId).trim();
          const status = item.status || 'running';
          const live = status === 'running' || (status === 'waiting_approval' && input.running === true && itemRunId === activeRunId);
          const normalized = {
            runId: itemRunId,
            threadId: itemThreadId,
            thread_id: itemThreadId,
            workspaceId: item.workspaceId || item.workspace_id || state.agenticWorkspaceId,
            model: item.model || '',
            ...(Array.isArray(item.attachments) ? { attachments: item.attachments } : {}),
            status,
            taskStatus: item.taskStatus,
            completionEvidence: item.completionEvidence,
            stats: item.stats,
            prompt: item.prompt || item.task || 'Agentic smoke render',
            rawPrompt: item.rawPrompt || item.raw_prompt || '',
            raw_prompt: item.rawPrompt || item.raw_prompt || '',
            ...(item.agenticCommand || item.agentic_command ? {
              agenticCommand: item.agenticCommand || item.agentic_command,
              agentic_command: item.agentic_command || item.agenticCommand
            } : {}),
            liveOutput: item.liveOutput || '',
            liveThinking: item.liveThinking || '',
            finalText: item.finalText || item.final_text || '',
            error: item.error || '',
            errorDetails: item.errorDetails || item.error_details || null,
            errorLog: Array.isArray(item.errorLog || item.error_log) ? [...(item.errorLog || item.error_log)] : [],
            agenticEvents: Array.isArray(item.agenticEvents || item.events) ? [...(item.agenticEvents || item.events)] : [],
            startedAt: item.startedAt || item.createdAt || new Date().toISOString(),
            completedAt: item.completedAt || item.completed_at || (live ? '' : item.updatedAt || item.startedAt || item.createdAt || new Date().toISOString())
          };
          return mergeAgenticRunPreservingLocal(normalized, localRunById.get(itemRunId));
        });
        state.agenticRunLastSequenceById = Object.fromEntries(state.agenticRuns.map((run) => [
          agenticRunIdValue(run),
          Math.max(0, Number(run?.lastSequence || run?.last_sequence || 0) || 0)
        ]));
        if (input.preserveMessages === true) {
          renderAgenticView({ preserveMessages: true, refreshRunId: selectedRunId });
        } else {
          renderViews();
          updateView();
        }
        return this.snapshot();
      },
      completeRun(run) {
        const input = run && typeof run === 'object' ? run : {};
        const runId = agenticRunIdValue(input, state.agenticRunId || state.agenticSelectedRunId);
        const existing = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
          .find((row) => agenticRunIdValue(row) === runId);
        if (!runId || !existing) return this.snapshot();
        const finalEvents = mergeAgenticFinalEventList(
          agenticRunEventList(existing),
          Array.isArray(input.agenticEvents || input.events) ? (input.agenticEvents || input.events) : []
        );
        updateAgenticRun(runId, {
          ...input,
          runId,
          status: input.status || 'completed',
          finalText: input.finalText || input.final_text || existing.finalText || '',
          liveOutput: input.liveOutput || input.live_output || input.finalText || input.final_text || existing.liveOutput || '',
          agenticEvents: finalEvents,
          error: input.error || existing.error || '',
          errorDetails: input.errorDetails || input.error_details || existing.errorDetails || existing.error_details || null,
          completedAt: input.completedAt || new Date().toISOString()
        });
        state.agenticRunning = false;
        state.agenticRunId = runId;
        state.agenticSelectedRunId = runId;
        if (!flushAgenticMessagesRender() && !renderAgenticRunMessagesFromState(runId)) {
          renderAgenticMessages();
        }
        renderAgenticView({ preserveMessages: true, refreshRunId: runId });
        return this.snapshot();
      },
      appendEvent(event) {
        const runId = String(state.agenticRunId || state.agenticSelectedRunId || '').trim();
        const type = String(event?.type || '').trim();
        let patched = false;
        appendAgenticRunEvent(runId, event);
        if (type === 'model_attempt_superseded') {
          discardAgenticLiveAttempt(runId, event.attemptId || event.attempt_id || '');
        }
        if (event?.reasoning) {
          appendAgenticRunThinking(runId, event.reasoning);
          patched = appendAgenticLiveThinking(runId, event.reasoning, {
            attemptId: event.attemptId || event.attempt_id || '',
            event
          }) || patched;
        }
        if (event?.text || event?.delta) {
          const chunk = event.text || event.delta;
          appendAgenticRunOutput(runId, chunk);
          if (type === 'text_delta' || type === 'step_text_delta' || type === 'section_delta') {
            patched = appendAgenticLiveOutput(runId, chunk, {
              attemptId: event.attemptId || event.attempt_id || '',
              event
            }) || patched;
          }
        }
        const structurallyPatchable = ['context_compression', 'runtime_retry'].includes(type);
        if (!patched && structurallyPatchable) {
          patched = patchAgenticStructuredEventGroup(runId, type, event?.step);
        }
        if (!patched || (!agenticEventCanPatchLiveTranscript(type) && !structurallyPatchable)) {
          if (!renderAgenticRunMessagesFromState(runId)) renderAgenticMessages();
        }
        return this.snapshot();
      },
      streamEvent(event) {
        const input = event && typeof event === 'object' ? event : {};
        const runId = String(state.agenticRunId || state.agenticSelectedRunId || '').trim();
        if (!runId) return this.snapshot();
        if (input.delta) {
          appendAgenticFinalReplayChunk(runId, input.delta);
          return this.snapshot();
        }
        const runEvent = input.agentic || (input.done
          ? {
              type: 'run_terminal',
              output: {
                ok: true,
                status: 'completed',
                finalText: takeAgenticFinalReplayText(runId)
              }
            }
          : input.event);
        if (!runEvent || typeof runEvent !== 'object') return this.snapshot();
        const sequence = Math.max(0, Number(state.agenticRunLastSequenceById?.[runId] || 0) || 0) + 1;
        handleAgenticRunEvent({
          runId,
          workspaceId: String(state.agenticWorkspaceId || 'agentic-smoke-workspace'),
          threadId: String(state.agenticThreadId || 'agentic-smoke-thread'),
          sequence,
          event: runEvent
        });
        flushAgenticMessagesRender();
        return this.snapshot();
      },
      resetScroll() {
        resetAgenticOutputScrollState();
        return this.scrollSnapshot();
      },
      scrollSnapshot() {
        const box = agenticOutputScrollElement(document.getElementById('agenticMessages'));
        const stage = document.querySelector('#view-agentic .agentic-message-stage');
        return {
          pinned: Boolean(state.agenticPinnedToBottom),
          scrollTop: Math.round(Number(box?.scrollTop || 0)),
          maxTop: Math.round(scrollMaxTop(box)),
          scrollHeight: Math.round(Number(box?.scrollHeight || 0)),
          clientHeight: Math.round(Number(box?.clientHeight || 0)),
          overflowY: box ? String(window.getComputedStyle(box).overflowY || '') : '',
          stageScrollTop: Math.round(Number(stage?.scrollTop || 0)),
          stageScrollHeight: Math.round(Number(stage?.scrollHeight || 0)),
          stageClientHeight: Math.round(Number(stage?.clientHeight || 0)),
          stageOverflowY: stage ? String(window.getComputedStyle(stage).overflowY || '') : '',
          distanceFromBottom: Math.round(scrollDistanceFromBottom(box)),
          jumpHidden: Boolean(document.getElementById('agenticJumpToLatestBtn')?.hidden)
        };
      },
      snapshot() {
        const box = document.getElementById('agenticMessages');
        const run = selectedAgenticRun();
        const elementVisible = (element) => {
          if (!element) return false;
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden'
            && rect.width > 0 && rect.height > 0
            && rect.right > 0 && rect.left < window.innerWidth;
        };
        return {
          runtimeModelsReady: !state.modelOptionsLoading && Boolean(state.modelOptions?.length),
          reasoningSegments: box ? box.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length : 0,
          liveThinkingHosts: box ? box.querySelectorAll('[data-agentic-live-thinking="true"]').length : 0,
          liveThinkingSegmentId: box?.querySelector('[data-agentic-live-thinking="true"]')?.dataset?.agenticSegmentId || '',
          ...snapshotAgenticRenderCounters(),
          approvalControlCount: box ? box.querySelectorAll('[data-agentic-approval]').length : 0,
          approvalIds: box ? [...box.querySelectorAll('[data-agentic-approval]')].map((button) => String(button.getAttribute('data-agentic-approval') || '')) : [],
          approvalRunIds: box ? [...box.querySelectorAll('[data-agentic-approval]')].map((button) => String(button.getAttribute('data-agentic-approval-run-id') || '')) : [],
          eventTypes: agenticRunEventList(run).map((event) => String(event?.type || event?.event || '')),
          finalText: String(run?.finalText || run?.final_text || ''),
          draft: {
            workspaceId: state.agenticWorkspaceId,
            threadId: state.agenticThreadId,
            activeRunId: state.agenticRunId,
            selectedRunId: state.agenticSelectedRunId,
            text: String(state.agenticTaskDraft || ''),
            attachments: (state.agenticAttachments || []).map((row) => ({ id: row.clientId || row.id, name: row.name }))
          },
          text: box?.innerText || '',
          workspace: {
            centerView: String(state.agenticCenterView || 'conversation'),
            runStatus: String(run?.status || ''),
            todoPresent: Boolean(document.querySelector('[data-agentic-todo-inspector]')),
            todoVisible: elementVisible(document.querySelector('[data-agentic-todo-inspector]')),
            todoCount: document.querySelectorAll('[data-agentic-todo-inspector] .agentic-todo-row').length,
            todoCollapseTogglePresent: Boolean(document.querySelector('[data-agentic-todo-inspector] [data-agentic-inspector-section]')),
            todoDetailsCount: document.querySelectorAll('[data-agentic-todo-inspector] details.agentic-todo-row').length,
            todoProgressText: String(document.querySelector('[data-agentic-todo-inspector] [data-agentic-todo-summary]')?.textContent || '').trim(),
            gitSummaryVisible: elementVisible(document.querySelector('[data-agentic-git-summary]')),
            changedFileCount: Number(state.agenticGitStatus?.counts?.dirty || 0),
            taskInboxVisible: elementVisible(document.querySelector('[data-agentic-task-inbox]')),
            workInspectorVisible: elementVisible(document.querySelector('[data-agentic-work-inspector]')),
            taskInboxOpen: Boolean(state.agenticTaskInboxOpen),
            workInspectorOpen: Boolean(state.agenticWorkInspectorOpen),
            historySearchValue: String(document.querySelector('[data-agentic-task-search]')?.value || ''),
            historyVisibleRows: document.querySelectorAll('[data-agentic-history-list] [data-agentic-run-id]').length,
            workspaceMenuOpen: String(state.agenticWorkspaceMenuOpen || ''),
            historyWidth: Math.round(document.querySelector('[data-agentic-task-inbox]')?.getBoundingClientRect().width || 0),
            workInspectorWidth: Math.round(document.querySelector('[data-agentic-work-inspector]')?.getBoundingClientRect().width || 0),
            runHeaderTitleFullyVisible: (() => {
              const title = document.querySelector('[data-agentic-run-header] h2');
              return Boolean(title && title.scrollWidth <= title.clientWidth + 1);
            })(),
            runHeaderTitle: String(document.querySelector('[data-agentic-run-header] h2')?.textContent || '').trim(),
            cancelButtonSingleLine: (() => {
              const button = document.querySelector('#startAgenticRunBtn[data-agentic-run-action="cancel"]');
              return Boolean(button && getComputedStyle(button).whiteSpace === 'nowrap');
            })(),
            runCanvasWidth: Math.round(document.querySelector('.agentic-run-canvas')?.getBoundingClientRect().width || 0),
            conversationStartOffset: (() => {
              const panel = document.getElementById('agenticConversationPanel');
              const message = document.querySelector('#agenticMessages > .message, #agenticMessages > [data-agentic-segment-kind]');
              if (!panel || !message) return -1;
              return Math.round(message.getBoundingClientRect().top - panel.getBoundingClientRect().top);
            })(),
            composerVisible: elementVisible(document.querySelector('[data-agentic-composer]')),
            conversationFindVisible: elementVisible(document.querySelector('[data-conversation-find-shell="agentic"]')),
            commandBadgeVisible: elementVisible(document.querySelector('.agentic-center-tools .agentic-command-badge')),
            commandLogVisible: elementVisible(document.querySelector('[data-agentic-command-log]')),
            conversationBodyHeight: Math.round(document.querySelector('.agentic-answer-viewer')?.getBoundingClientRect().height || 0),
            composerRect: (() => {
              const rect = document.querySelector('[data-agentic-composer]')?.getBoundingClientRect();
              return rect ? {
                top: Math.round(rect.top),
                bottom: Math.round(rect.bottom),
                height: Math.round(rect.height)
              } : null;
            })(),
            documentOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth
          }
        };
      }
    };
  }

  return {
    agenticSmokeRenderHookEnabled,
    installSmokeHook: installAgenticSmokeRenderHook
  };
}

module.exports = { createAgenticSmokeHook };
