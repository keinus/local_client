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
    handleStream: handleAgenticStream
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
        state.agenticWorkspaceId = 'agentic-smoke-workspace';
        state.agenticWorkspaceDisplayName = 'Agentic Smoke Workspace';
        state.agenticWorkspaceRootLabel = 'D:\\Study\\local_client';
        state.agenticThreadId = threadId;
        state.agenticApprovals = Array.isArray(input.approvals) ? input.approvals : [];
        state.agenticFinalizedApprovalIds = Array.isArray(input.finalizedApprovalIds) ? input.finalizedApprovalIds : [];
        state.agenticApprovalsLoaded = input.approvalsLoaded !== false;
        state.agenticApprovalsRefreshing = input.approvalsRefreshing === true;
        state.agenticRunning = input.running === true || rows.some((row) => (
          agenticRunIdValue(row) === activeRunId && String(row?.status || '').toLowerCase() === 'running'
        ));
        state.agenticRunId = activeRunId;
        state.agenticSelectedRunId = selectedRunId;
        const localRunById = new Map((Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
          .map((row) => [agenticRunIdValue(row), row])
          .filter(([id]) => id));
        state.agenticRuns = rows.map((row, index) => {
          const item = row && typeof row === 'object' ? row : {};
          const itemRunId = agenticRunIdValue(item, `agentic_smoke_run_${index}`);
          const itemThreadId = String(item.threadId || item.thread_id || threadId).trim();
          const normalized = {
            runId: itemRunId,
            threadId: itemThreadId,
            thread_id: itemThreadId,
            status: item.status || 'running',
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
            completedAt: item.completedAt || item.updatedAt || item.startedAt || item.createdAt || new Date().toISOString()
          };
          return mergeAgenticRunPreservingLocal(normalized, localRunById.get(itemRunId));
        });
        renderViews();
        updateView();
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
        state.agenticStreamRequestId = '';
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
        if (event?.reasoning) {
          appendAgenticRunThinking(runId, event.reasoning);
          patched = appendAgenticLiveThinking(runId, event.reasoning) || patched;
        }
        if (event?.text || event?.delta) {
          const chunk = event.text || event.delta;
          appendAgenticRunOutput(runId, chunk);
          if (type === 'text_delta' || type === 'step_text_delta' || type === 'section_delta') {
            patched = appendAgenticLiveOutput(runId, chunk) || patched;
          }
        }
        if (!patched || !agenticEventCanPatchLiveTranscript(type)) {
          if (!renderAgenticRunMessagesFromState(runId)) renderAgenticMessages();
        }
        return this.snapshot();
      },
      streamEvent(event) {
        const input = event && typeof event === 'object' ? event : {};
        const streamRequestId = String(input.streamRequestId || state.agenticStreamRequestId || 'agentic-smoke-stream').trim();
        state.agenticStreamRequestId = streamRequestId;
        handleAgenticStream({ ...input, streamRequestId });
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
        return {
          reasoningSegments: box ? box.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length : 0,
          liveThinkingHosts: box ? box.querySelectorAll('[data-agentic-live-thinking="true"]').length : 0,
          liveThinkingSegmentId: box?.querySelector('[data-agentic-live-thinking="true"]')?.dataset?.agenticSegmentId || '',
          ...snapshotAgenticRenderCounters(),
          approvalControlCount: box ? box.querySelectorAll('[data-agentic-approval]').length : 0,
          approvalIds: box ? [...box.querySelectorAll('[data-agentic-approval]')].map((button) => String(button.getAttribute('data-agentic-approval') || '')) : [],
          approvalRunIds: box ? [...box.querySelectorAll('[data-agentic-approval]')].map((button) => String(button.getAttribute('data-agentic-approval-run-id') || '')) : [],
          eventTypes: agenticRunEventList(run).map((event) => String(event?.type || event?.event || '')),
          finalText: String(run?.finalText || run?.final_text || ''),
          text: box?.innerText || ''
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
