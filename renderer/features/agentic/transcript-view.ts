function createAgenticTranscriptView(dependencies: any = {}) {
  const {
    state,
    transcript,
    activeAgenticRun,
    esc,
    escAttr,
    formatTime,
    afterConversationRender,
    elementHasVerticalScroll,
    restoreScrollablePosition,
    scrollMaxTop,
    scrollScrollableToBottom,
    shouldKeepScrollAtBottom,
    appendAgenticReasoningChunk,
    normalizeAgenticAssistantDisplayText,
    conversationFindState,
    syncConversationFindHighlights,
    getMarkdownViewer,
    renderOutputApprovalPanel,
    renderOutcome,
    renderTodoPanelMount,
    renderTodoRows
  } = dependencies;
  const {
    agenticConversationRuns,
    agenticErrorGroupKey,
    agenticErrorGroups,
    agenticErrorStatus,
    agenticInlineSummary,
    agenticIsStepActivitySegment,
    agenticLatestReasoningSegment,
    agenticModelStepSummary,
    agenticRunIdValue,
    agenticRunImageArtifacts,
    agenticRunMessages,
    agenticRunThinkingText,
    agenticRunTranscriptSegments,
    agenticRunWorkspaceId,
    agenticSegmentDataText,
    agenticSegmentKind,
    agenticSegmentSummary,
    agenticSegmentTitle,
    agenticStepActivitySummary,
    agenticStepActivityTone,
    agenticToolInputSummary,
    agenticToolResultSummary,
    isAgenticRunLive,
    shouldRenderAgenticManualMessages
  } = transcript;

  function markdownViewer() {
    return typeof getMarkdownViewer === 'function' ? getMarkdownViewer() : null;
  }

  let agenticMessagesRenderFrame = 0;

  let agenticMessagesFullRenderCount = 0;

  let agenticRunPartialRenderCount = 0;

  let agenticStructuredGroupPatchCount = 0;

  let agenticLiveOutputAppendCount = 0;

  let agenticLiveThinkingPatchCount = 0;

  let agenticLivePostMutationFrame = 0;

  let agenticLiveDeltaPatchFrame = 0;
  let agenticLiveDeltaPatches = new Map();

  let agenticOutputMutationObserver: MutationObserver | null = null;
  let agenticScrollMutationGuardToken = 0;
  let agenticScrollMutationGuardActive = false;

  let agenticLazyCodeByKey = new Map();
  const renderedMarkdownContent = new WeakMap();
  const renderedStepMarkup = new WeakMap();
  const stepRenderCache = new Map();
  let reusableSteps = null;

  function includingRoot(root, selector) {
    return root.matches?.(selector) ? [root, ...root.querySelectorAll(selector)] : [...root.querySelectorAll(selector)];
  }

  function detailsKey(details) {
    const segment = details.closest('.agentic-transcript-segment');
    return [segment?.dataset.agenticSegmentId, segment?.dataset.agenticStepActivity,
      segment?.dataset.agenticErrorGroup, segment?.dataset.agenticContextRecoveryGroup, details.className].join('|');
  }

  const AGENTIC_GROUP_DETAIL_LIMIT = 24;

  function recentAgenticGroupRows(rows, limit = AGENTIC_GROUP_DETAIL_LIMIT) {
    const source = Array.isArray(rows) ? rows : [];
    return source.slice(-Math.max(1, Number(limit || AGENTIC_GROUP_DETAIL_LIMIT)));
  }

  function renderAgenticGroupOmission(total, visible, label = 'event') {
    const omitted = Math.max(0, Number(total || 0) - Number(visible || 0));
    if (!omitted) return '';
    return `<p class="empty-note agentic-group-omitted">이전 ${esc(omitted.toLocaleString())}개 ${esc(label)}은 요약했습니다.</p>`;
  }

  function scheduleAgenticMessagesRender() {
    if (agenticMessagesRenderFrame) return;
    agenticMessagesRenderFrame = window.requestAnimationFrame(() => {
      agenticMessagesRenderFrame = 0;
      if (!renderAgenticRunMessagesFromState()) renderAgenticMessages();
    });
  }

  function flushAgenticMessagesRender() {
    if (!agenticMessagesRenderFrame) return false;
    window.cancelAnimationFrame(agenticMessagesRenderFrame);
    agenticMessagesRenderFrame = 0;
    if (!renderAgenticRunMessagesFromState()) renderAgenticMessages();
    return true;
  }

  function agenticLazyCodeValueHasContent(value) {
    if (value == null) return false;
    if (typeof value === 'string') return Boolean(value.trim());
    if (typeof value === 'number' || typeof value === 'boolean') return true;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value).length > 0;
    return Boolean(String(value || '').trim());
  }

  function agenticLazyCodeKey(runId, segmentId, part) {
    return [runId || 'run', segmentId || 'segment', part || 'body'].join('::');
  }

  function resetAgenticLazyCodeRegistry() {
    agenticLazyCodeByKey = new Map();
    stepRenderCache.clear();
  }

  function registerAgenticLazyCode(key, value) {
    if (!key || !agenticLazyCodeValueHasContent(value)) return false;
    agenticLazyCodeByKey.set(String(key), { value, text: '' });
    return true;
  }

  function agenticLazyCodeText(key) {
    const row = agenticLazyCodeByKey.get(String(key || ''));
    if (!row) return '';
    if (!row.text) {
      row.text = agenticSegmentDataText(row.value);
    }
    return row.text;
  }

  function renderAgenticLazyCodeBlock(value, key, options: any = {}) {
    if (!registerAgenticLazyCode(key, value)) return '';
    if (options.renderNow === true) {
      return `<pre class="agentic-segment-code">${esc(agenticLazyCodeText(key))}</pre>`;
    }
    return `<div class="agentic-segment-code-slot" data-agentic-lazy-code-host="${escAttr(key)}"></div>`;
  }

  function hydrateAgenticLazyCodeHosts(root) {
    if (!root) return;
    root.querySelectorAll?.('[data-agentic-lazy-code-host]')?.forEach((host) => {
      const key = String(host.getAttribute('data-agentic-lazy-code-host') || '').trim();
      if (!key || host.querySelector?.('.agentic-segment-code')) return;
      const text = agenticLazyCodeText(key);
      host.innerHTML = text ? `<pre class="agentic-segment-code">${esc(text)}</pre>` : '';
    });
  }

  function clearAgenticLazyCodeHosts(root) {
    if (!root) return;
    root.querySelectorAll?.('[data-agentic-lazy-code-host]')?.forEach((host) => {
      host.innerHTML = '';
    });
  }

  function revealAgenticLazyFindMatches(root, query) {
    const needle = String(query || '').trim().toLocaleLowerCase();
    if (!root || !needle) return;
    root.querySelectorAll?.('[data-agentic-lazy-code-host]')?.forEach((host) => {
      const key = String(host.getAttribute('data-agentic-lazy-code-host') || '').trim();
      if (!key || !agenticLazyCodeText(key).toLocaleLowerCase().includes(needle)) return;
      const details = host.closest?.('.agentic-segment-details, .agentic-step-activity-details');
      if (details instanceof HTMLDetailsElement) details.open = true;
      hydrateAgenticLazyCodeHosts(details || host.parentElement || host);
    });
  }

  function handleAgenticLazyDetailsToggle(event) {
    const details = event?.target;
    if (details?.matches?.('.message-think-details') && details.open) {
      renderAgenticLiveThinkingMarkdownHosts(details);
      const find = conversationFindState('agentic');
      if (find.open && String(find.query || '').trim()) {
        afterConversationRender(() => syncConversationFindHighlights('agentic', { scroll: false }), 2);
      }
      return;
    }
    if (!details?.matches?.('.agentic-segment-details, .agentic-step-activity-details')) return;
    if (!details.querySelector?.('[data-agentic-lazy-code-host]')) return;
    if (details.open) hydrateAgenticLazyCodeHosts(details);
    else clearAgenticLazyCodeHosts(details);
  }

  function renderAgenticLiveThinkingHtml(run, isActive) {
    const thinking = agenticRunThinkingText(run);
    if (!thinking && !isActive) return '';
    const runId = agenticRunIdValue(run);
    return `
      <details class="message-think-details">
        <summary class="message-think-summary">
          <span class="message-think-title">Thinking</span>
          <span class="message-think-summary-spacer"></span>
          ${isActive ? '<span class="message-think-state">streaming</span>' : ''}
        </summary>
        <div class="message-think-body">
          <div class="message-think-toolbar">
            <span class="message-think-note">${isActive ? '스트리밍 중인 thinking 내용' : '모델이 생성한 thinking 내용'}</span>
          </div>
          <div class="message-think-markdown markdown-viewer" data-agentic-live-thinking="${isActive ? 'true' : 'false'}" data-agentic-live-thinking-run-id="${escAttr(runId)}">${esc(thinking)}</div>
        </div>
      </details>
    `;
  }

  function renderAgenticStepActivityItem(segment, run, isActive, options: any = {}) {
    const kind = agenticSegmentKind(segment);
    const runId = agenticRunIdValue(run);
    const tool = String(segment?.tool || '').trim();
    const output = segment?.output && typeof segment.output === 'object' ? segment.output : {};
    const streamName = String(output.stream || '').trim();
    const consoleStream = kind === 'tool_stream' && ['stdout', 'stderr', 'stdin'].includes(streamName) && ['terminal', 'process', 'execute_code'].includes(tool);
    const liveSegment = isActive && options.liveActivityId === segment?.id;
    const title = agenticSegmentTitle(segment);
    const summary = agenticSegmentSummary(segment);
    const inputValue = kind === 'command' ? segment?.input : null;
    const outputValue = kind === 'model_status' || kind === 'tool_result'
      ? segment?.output
      : kind === 'tool_stream'
        ? String(output.text || segment?.text || '')
        : null;
    const todoRows = kind === 'tool_result' ? renderTodoRows(segment?.output) : '';
    const streamTone = streamName === 'stderr' ? 'warning' : '';
    const statusTone = kind === 'tool_result'
      ? (segment?.status === 'failed' ? 'danger' : 'good')
      : kind === 'tool_stream'
        ? streamTone
        : kind === 'command' && liveSegment
          ? 'warning'
          : '';
    const pillText = kind === 'model_status'
      ? 'llm'
      : kind === 'command'
        ? (liveSegment ? 'running' : (tool || 'tool'))
        : kind === 'tool_stream'
          ? (liveSegment ? 'streaming' : (streamName || 'stream'))
          : String(segment?.status || 'completed');
    const attrs = `data-agentic-segment-id="${escAttr(segment?.id)}" data-agentic-segment-kind="${escAttr(kind)}"${liveSegment ? ' data-agentic-segment-live="true"' : ''} data-agentic-segment-run-id="${escAttr(runId)}"`;
    const classes = [
      'agentic-step-activity-item',
      `agentic-step-activity-${kind.replace(/_/g, '-')}`,
      consoleStream ? 'agentic-segment-console' : ''
    ].filter(Boolean).join(' ');
    const renderDetailsNow = options.groupOpen === true;
    const inputHtml = renderAgenticLazyCodeBlock(inputValue, agenticLazyCodeKey(runId, segment?.id, 'input'), { renderNow: renderDetailsNow });
    const outputHtml = renderAgenticLazyCodeBlock(outputValue, agenticLazyCodeKey(runId, segment?.id, 'output'), { renderNow: renderDetailsNow });
    return `
      <article class="${escAttr(classes)}" ${attrs}>
        <div class="agentic-step-activity-item-head">
          <span class="agentic-segment-summary-copy">
            <span class="agentic-segment-title">${esc(title)}</span>
            ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
          </span>
          <span class="pill ${escAttr(statusTone)}">${esc(pillText)}</span>
        </div>
        ${todoRows}
        ${inputHtml}
        ${outputHtml}
      </article>
    `;
  }

  function renderAgenticStepActivityGroup(segments, run, isActive, options: any = {}) {
    const rows = Array.isArray(segments) ? segments : [];
    if (!rows.length) return '';
    const visibleRows = recentAgenticGroupRows(rows);
    const step = Number(rows[0]?.step || 0) || 0;
    const title = `Step ${step || ''} activity`;
    const summary = agenticStepActivitySummary(rows);
    const liveActivity = rows.some((segment) => String(segment?.id || '') === String(options.liveActivityId || ''));
    const tone = agenticStepActivityTone(rows, liveActivity);
    const attrs = `data-agentic-step-activity="${escAttr(step || '0')}"${liveActivity ? ' data-agentic-segment-live="true"' : ''}`;
    return `
      <section class="agentic-transcript-segment agentic-step-activity-group" ${attrs}>
        <details class="agentic-segment-details agentic-step-activity-details">
          <summary class="agentic-segment-summary">
            <span class="agentic-segment-summary-row">
              <span class="agentic-segment-summary-copy">
                <span class="agentic-segment-title">${esc(title)}</span>
                ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
              </span>
              <span class="pill ${escAttr(tone)}">${esc(`${rows.length} event${rows.length === 1 ? '' : 's'}`)}</span>
            </span>
          </summary>
          <div class="agentic-step-activity-list">
            ${renderAgenticGroupOmission(rows.length, visibleRows.length, 'activity')}
            ${visibleRows.map((segment) => renderAgenticStepActivityItem(segment, run, isActive, {
              ...options,
              groupOpen: false
            })).join('')}
          </div>
        </details>
      </section>
    `;
  }

  function renderAgenticErrorGroup(segments, run) {
    const rows = (Array.isArray(segments) ? segments : [])
      .filter((segment) => agenticSegmentKind(segment) === 'error');
    if (!rows.length) return '';
    const visibleRows = recentAgenticGroupRows(rows);
    const visibleStartIndex = Math.max(0, rows.length - visibleRows.length);
    const runId = agenticRunIdValue(run);
    const key = agenticErrorGroupKey(rows[0]);
    const step = Number(rows[0]?.step || 0) || 0;
    const title = step > 0 ? `Step ${step} 오류` : '실행 오류';
    const summary = agenticInlineSummary(rows[0]?.text || '', 180);
    return `
      <article
        class="agentic-transcript-segment agentic-segment-error agentic-error-group"
        data-agentic-segment-id="${escAttr(rows[0]?.id || `${runId}-${key}`)}"
        data-agentic-segment-kind="error"
        data-agentic-error-group="${escAttr(key)}"
        data-agentic-error-count="${escAttr(rows.length)}"
      >
        <details class="agentic-segment-details agentic-error-group-details">
          <summary class="agentic-segment-summary">
            <span class="agentic-segment-summary-row">
              <span class="agentic-segment-summary-copy">
                <span class="agentic-segment-title">${esc(title)}</span>
                ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
              </span>
              <span class="pill danger">${esc(`${rows.length}건`)}</span>
            </span>
          </summary>
          <div class="agentic-error-group-list">
            ${renderAgenticGroupOmission(rows.length, visibleRows.length, '오류')}
            ${visibleRows.map((segment, index) => {
              const status = agenticErrorStatus(segment);
              const statusTone = status === 'retrying' ? 'warning' : 'danger';
              const displayIndex = visibleStartIndex + index + 1;
              const detailHtml = renderAgenticLazyCodeBlock(
                segment?.text || '',
                agenticLazyCodeKey(runId, segment?.id, 'error')
              );
              return `
                <section class="agentic-error-group-item" data-agentic-error-item="${escAttr(displayIndex)}">
                  <div class="agentic-error-group-item-head">
                    <span>오류 ${esc(displayIndex)}</span>
                    <span class="pill ${escAttr(statusTone)}">${esc(status)}</span>
                  </div>
                  ${detailHtml}
                </section>
              `;
            }).join('')}
          </div>
        </details>
      </article>
    `;
  }

  function contextRecoveryGroupKey(step) {
    const value = Number(step || 0) || 0;
    return value > 0 ? `step:${value}` : 'run';
  }

  function renderAgenticContextRecoveryGroup(segments, run) {
    const rows = (Array.isArray(segments) ? segments : [])
      .filter((segment) => agenticSegmentKind(segment) === 'context_compression');
    if (!rows.length) return '';
    const visibleRows = recentAgenticGroupRows(rows);
    const visibleStartIndex = Math.max(0, rows.length - visibleRows.length);
    const step = Number(rows[0]?.step || 0) || 0;
    const key = contextRecoveryGroupKey(step);
    const latest = rows[rows.length - 1] || {};
    const latestPhase = String(latest?.output?.phase || latest?.status || 'completed').trim();
    const tone = latestPhase === 'failed' ? 'danger' : latestPhase === 'started' ? 'warning' : 'good';
    const phaseLabel = latestPhase === 'failed' ? '실패' : latestPhase === 'started' ? '진행 중' : '완료';
    const title = step > 0 ? `Step ${step} 컨텍스트 복구` : '컨텍스트 복구';
    const summary = agenticInlineSummary(latest?.text || '', 180);
    return `
      <article
        class="agentic-transcript-segment agentic-segment-recovery agentic-step-activity-group agentic-context-recovery-group"
        data-agentic-segment-id="${escAttr(rows[0]?.id || `${agenticRunIdValue(run)}-${key}-context-recovery`)}"
        data-agentic-segment-kind="context_compression"
        data-agentic-context-recovery-group="${escAttr(key)}"
        data-agentic-context-recovery-count="${escAttr(rows.length)}"
      >
        <details class="agentic-segment-details agentic-step-activity-details">
          <summary class="agentic-segment-summary">
            <span class="agentic-segment-summary-row">
              <span class="agentic-segment-summary-copy">
                <span class="agentic-segment-title">${esc(title)}</span>
                ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
              </span>
              <span class="pill ${escAttr(tone)}">${esc(`${rows.length}회 · ${phaseLabel}`)}</span>
            </span>
          </summary>
          <div class="agentic-step-activity-list agentic-context-recovery-list">
            ${renderAgenticGroupOmission(rows.length, visibleRows.length, '복구 기록')}
            ${visibleRows.map((segment, index) => {
              const output = segment?.output && typeof segment.output === 'object' ? segment.output : {};
              const phase = String(output.phase || segment?.status || 'completed').trim();
              const itemTone = phase === 'failed' ? 'danger' : phase === 'started' ? 'warning' : 'good';
              const strategy = String(output.strategy || 'deterministic').trim();
              const strategyLabel = strategy === 'llm'
                ? 'LLM 요약'
                : strategy === 'history_reset' ? '최소 이력 재구성' : '규칙 기반 압축';
              const itemPhase = phase === 'failed' ? '실패' : phase === 'started' ? '시작' : '완료';
              const displayIndex = visibleStartIndex + index + 1;
              return `
                <section class="agentic-step-activity-item agentic-context-recovery-item" data-agentic-context-recovery-item="${escAttr(displayIndex)}">
                  <div class="agentic-step-activity-item-head">
                    <span class="agentic-segment-summary-copy">
                      <span class="agentic-segment-title">복구 ${esc(displayIndex)} · ${esc(strategyLabel)}</span>
                      ${segment?.text ? `<span class="agentic-segment-subtitle">${esc(segment.text)}</span>` : ''}
                    </span>
                    <span class="pill ${escAttr(itemTone)}">${esc(itemPhase)}</span>
                  </div>
                </section>
              `;
            }).join('')}
          </div>
        </details>
      </article>
    `;
  }

  function renderAgenticTranscriptSegment(segment, run, isActive, options: any = {}) {
    const kind = agenticSegmentKind(segment) || 'assistant_text';
    const runId = agenticRunIdValue(run);
    const step = Number(segment?.step || 0) || 0;
    const tool = String(segment?.tool || '').trim();
    const output = segment.output && typeof segment.output === 'object' ? segment.output : {};
    const streamName = String(output.stream || '').trim();
    const consoleStream = kind === 'tool_stream' && ['stdout', 'stderr', 'stdin'].includes(streamName) && ['terminal', 'process', 'execute_code'].includes(tool);
    const liveSegment = options.liveOutput === true ||
      options.liveThinking === true ||
      (isActive && ['running', 'streaming'].includes(String(segment?.status || '').trim()));
    const title = agenticSegmentTitle(segment);
    const attrs = `data-agentic-segment-id="${escAttr(segment.id)}" data-agentic-segment-kind="${escAttr(segment.kind)}"${liveSegment ? ' data-agentic-segment-live="true"' : ''}`;
    if (kind === 'step_header') {
      return `
        <div class="agentic-transcript-segment agentic-segment-step-header" ${attrs}>
          <span title="${escAttr(segment.text || title)}">${esc(segment.text || title)}</span>
        </div>
      `;
    }
    if (kind === 'reasoning') {
      const streaming = options.liveThinking === true;
      return `
        <article class="agentic-transcript-segment agentic-segment-reasoning" ${attrs}>
          <details class="message-think-details">
            <summary class="message-think-summary">
              <span class="message-think-title">${esc(title)}</span>
              <span class="message-think-summary-spacer"></span>
              ${streaming ? '<span class="message-think-state">streaming</span>' : ''}
            </summary>
            <div class="message-think-body">
              <div class="message-think-toolbar">
                <span class="message-think-note">step-scoped reasoning</span>
              </div>
              <div class="message-think-markdown markdown-viewer" data-agentic-live-thinking="${streaming ? 'true' : 'false'}" data-agentic-segment-markdown="reasoning" data-agentic-live-thinking-run-id="${escAttr(runId)}" data-agentic-segment-run-id="${escAttr(runId)}" data-agentic-segment-id="${escAttr(segment.id)}">${esc(segment.text || '')}</div>
            </div>
          </details>
        </article>
      `;
    }
    if (kind === 'command') {
      const summary = agenticToolInputSummary(segment.tool, segment.input);
      const inputHtml = renderAgenticLazyCodeBlock(segment.input, agenticLazyCodeKey(runId, segment.id, 'input'));
      return `
        <article class="agentic-transcript-segment agentic-segment-command" ${attrs}>
          <details class="agentic-segment-details">
            <summary class="agentic-segment-summary">
              <span class="agentic-segment-summary-row">
                <span class="agentic-segment-summary-copy">
                  <span class="agentic-segment-title">${esc(title)}</span>
                  ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
                </span>
                <span class="pill ${isActive ? 'warning' : ''}">${esc(isActive && segment.status === 'running' ? 'running' : (segment.tool || 'tool'))}</span>
              </span>
            </summary>
            ${inputHtml}
          </details>
        </article>
      `;
    }
    if (kind === 'model_status') {
      const summary = segment.text || agenticModelStepSummary(segment.output);
      const outputHtml = renderAgenticLazyCodeBlock(segment.output, agenticLazyCodeKey(runId, segment.id, 'output'));
      return `
        <article class="agentic-transcript-segment agentic-segment-model" ${attrs}>
          <details class="agentic-segment-details">
            <summary class="agentic-segment-summary">
              <span class="agentic-segment-summary-row">
                <span class="agentic-segment-summary-copy">
                  <span class="agentic-segment-title">${esc(title)}</span>
                  ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
                </span>
                <span class="pill">llm</span>
              </span>
            </summary>
            ${outputHtml}
          </details>
        </article>
      `;
    }
    if (kind === 'tool_result') {
      const summary = agenticToolResultSummary(segment.tool, segment.output);
      const todoRows = renderTodoRows(segment.output);
      const outputHtml = renderAgenticLazyCodeBlock(segment.output, agenticLazyCodeKey(runId, segment.id, 'output'));
      return `
        <article class="agentic-transcript-segment agentic-segment-result" ${attrs}>
          <details class="agentic-segment-details">
            <summary class="agentic-segment-summary">
              <span class="agentic-segment-summary-row">
                <span class="agentic-segment-summary-copy">
                  <span class="agentic-segment-title">${esc(title)}</span>
                  ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
                </span>
                <span class="pill ${segment.status === 'failed' ? 'danger' : 'good'}">${esc(segment.status || 'completed')}</span>
              </span>
            </summary>
            ${todoRows}
            ${outputHtml}
          </details>
        </article>
      `;
    }
    if (kind === 'tool_stream') {
      const streamTone = streamName === 'stderr' ? 'warning' : '';
      const outputValue = String(output.text || segment.text || '');
      const outputHtml = renderAgenticLazyCodeBlock(outputValue, agenticLazyCodeKey(runId, segment.id, 'output'));
      return `
        <article class="agentic-transcript-segment agentic-segment-result ${consoleStream ? 'agentic-segment-console' : ''}" ${attrs}>
          <details class="agentic-segment-details">
            <summary class="agentic-segment-summary">
              <span class="agentic-segment-summary-row">
                <span class="agentic-segment-summary-copy">
                  <span class="agentic-segment-title">${esc(title)}</span>
                  ${streamName ? `<span class="agentic-segment-subtitle">${esc(streamName)}</span>` : ''}
                </span>
                <span class="pill ${streamTone}">${esc(isActive ? 'streaming' : (streamName || 'stream'))}</span>
              </span>
            </summary>
            ${outputHtml}
          </details>
        </article>
      `;
    }
    if (kind === 'approval') {
      return `
        <article class="agentic-transcript-segment agentic-segment-approval" ${attrs}>
          <div class="agentic-segment-head">
            <span class="agentic-segment-title">${esc(title)}</span>
            <span class="pill warning">waiting</span>
          </div>
          <p>Approval is required before this command can continue.</p>
        </article>
      `;
    }
    if (kind === 'recovery' || kind === 'context_compression') {
      const compression = kind === 'context_compression';
      const compressionPhase = String(segment?.output?.phase || '').trim();
      const pillTone = compression && compressionPhase === 'failed'
        ? 'danger'
        : compression && compressionPhase === 'completed'
          ? 'good'
          : 'warning';
      return `
        <article class="agentic-transcript-segment agentic-segment-${escAttr(compression ? 'recovery' : kind)}" ${attrs}>
          <div class="agentic-segment-head">
            <span class="agentic-segment-title">${esc(title)}</span>
            <span class="pill ${pillTone}">${esc(compressionPhase || segment.status || kind)}</span>
          </div>
          <div class="agentic-segment-text">${esc(segment.text || '')}</div>
        </article>
      `;
    }
    return `<article class="agentic-transcript-segment agentic-segment-text" ${attrs}><span class="agentic-narrative-label">Agent</span><div class="agentic-live-output markdown-viewer" data-agentic-segment-markdown="assistant" data-agentic-segment-run-id="${escAttr(runId)}" data-agentic-segment-id="${escAttr(segment.id)}" ${options.liveOutput ? 'data-agentic-live-output="true"' : ''}>${esc(normalizeAgenticAssistantDisplayText(segment.text || '', { preserveTrailingInlineSpace: options.liveOutput === true }))}</div></article>`;
  }

  function renderAgenticTranscriptSegmentsFromRows(segments, run, isActive) {
    const lastSegment = [...segments].reverse().find((segment) => String(segment.kind || '').trim()) || null;
    const liveReasoning = String(lastSegment?.kind || '') === 'reasoning' ? lastSegment : null;
    const liveOutput = String(lastSegment?.kind || '') === 'assistant_text' ? lastSegment : null;
    const liveActivity = agenticIsStepActivitySegment(lastSegment) ? lastSegment : null;
    const rows = Array.isArray(segments) ? segments : [];
    const errorGroups = agenticErrorGroups(rows);
    const renderedErrorGroups = new Set();
    const contextRecoveryRowsByStep = new Map();
    const activityRowsByStep = new Map();
    rows.forEach((segment) => {
      if (agenticSegmentKind(segment) === 'context_compression') {
        const step = Number(segment?.step || 0) || 0;
        const recoveryRows = contextRecoveryRowsByStep.get(step) || [];
        recoveryRows.push(segment);
        contextRecoveryRowsByStep.set(step, recoveryRows);
      }
      if (!agenticIsStepActivitySegment(segment)) return;
      const step = Number(segment?.step || 0) || 0;
      const activityRows = activityRowsByStep.get(step) || [];
      activityRows.push(segment);
      activityRowsByStep.set(step, activityRows);
    });
    const renderedContextRecoverySteps = new Set();
    const renderedActivitySteps = new Set();
    const renderedRows = [];
    for (let index = 0; index < rows.length; index += 1) {
      const segment = rows[index];
      const step = Number(segment?.step || 0) || 0;
      if (agenticSegmentKind(segment) === 'error') {
        const key = agenticErrorGroupKey(segment);
        if (!renderedErrorGroups.has(key)) {
          renderedErrorGroups.add(key);
          renderedRows.push({
            step,
            segments: errorGroups.get(key) || [segment],
            render: () => renderAgenticErrorGroup(errorGroups.get(key) || [segment], run)
          });
        }
        continue;
      }
      if (agenticSegmentKind(segment) === 'context_compression') {
        if (!renderedContextRecoverySteps.has(step)) {
          renderedContextRecoverySteps.add(step);
          renderedRows.push({
            step,
            segments: contextRecoveryRowsByStep.get(step) || [segment],
            render: () => renderAgenticContextRecoveryGroup(contextRecoveryRowsByStep.get(step) || [segment], run)
          });
        }
        continue;
      }
      if (agenticIsStepActivitySegment(segment)) {
        if (!renderedActivitySteps.has(step)) {
          renderedActivitySteps.add(step);
          renderedRows.push({
            step,
            segments: activityRowsByStep.get(step) || [segment],
            render: () => renderAgenticStepActivityGroup(activityRowsByStep.get(step) || [segment], run, isActive, {
              liveActivityId: isActive ? liveActivity?.id : ''
            })
          });
        }
        continue;
      }
      renderedRows.push({
        step,
        segments: [segment],
        render: () => renderAgenticTranscriptSegment(segment, run, isActive, {
          liveOutput: isActive && liveOutput?.id === segment.id,
          liveThinking: isActive && liveReasoning?.id === segment.id
        })
      });
    }
    const stepGroups = [];
    renderedRows.forEach((row) => {
      const previousGroup = stepGroups[stepGroups.length - 1];
      if (previousGroup && previousGroup.step === row.step) {
        previousGroup.rows.push(row);
        return;
      }
      stepGroups.push({ step: row.step, rows: [row] });
    });
    const runId = agenticRunIdValue(run);
    const previousGroups = stepRenderCache.get(runId) || [];
    const nextGroups = [];
    const html = stepGroups.map((group, index) => {
      const segments = group.rows.flatMap((row) => row.segments);
      const liveId = isActive ? [liveOutput?.id, liveReasoning?.id, liveActivity?.id]
        .find((id) => id && segments.some((segment) => segment.id === id)) || '' : '';
      const previous = previousGroups[index];
      const unchanged = previous && previous.active === isActive && previous.liveId === liveId &&
        previous.segments.length === segments.length && segments.every((segment, i) => {
          const old = previous.segments[i];
          const keys = Object.keys(segment);
          return keys.length === Object.keys(old).length && keys.every((key) => segment[key] === old[key]);
        });
      const markup = unchanged ? previous.markup : `
      <div class="agentic-transcript-step" data-agentic-transcript-step="${escAttr(group.step || '0')}">
        ${group.rows.map((row) => row.render()).join('')}
      </div>
    `;
      nextGroups.push({ segments, active: isActive, liveId, markup });
      const existing = reusableSteps?.get(String(group.step || '0'))?.shift();
      // Avoid parsing the HTML of settled history merely to discover it is unchanged.
      if (existing && unchanged && renderedStepMarkup.has(existing)) {
        return `<div data-agentic-transcript-step="${escAttr(group.step || '0')}" data-agentic-reuse-step></div>`;
      }
      return markup;
    }).join('');
    stepRenderCache.set(runId, nextGroups);
    return html;
  }

  function renderAgenticTranscriptSegments(run, isActive) {
    return renderAgenticTranscriptSegmentsFromRows(agenticRunTranscriptSegments(run, { active: isActive }), run, isActive);
  }

  function unmountAgenticLiveThinkingMarkdownHosts(root) {
    if (!root) return;
    if (typeof markdownViewer()?.unmountMarkdown === 'function') {
      includingRoot(root, '[data-agentic-live-thinking], [data-agentic-segment-markdown]').forEach((host) => {
        markdownViewer().unmountMarkdown(host);
      });
    }
    if (typeof markdownViewer()?.unmountArtifacts === 'function') {
      includingRoot(root, '[data-agentic-artifacts-run-id]').forEach((host) => {
        markdownViewer().unmountArtifacts(host);
      });
    }
  }

  function renderAgenticThinkingMarkdownHost(host, thinking) {
    if (!host) return false;
    const rawContent = String(thinking || '');
    const segmentKind = String(host.dataset.agenticSegmentMarkdown || (host.dataset.agenticLiveThinking ? 'thinking' : 'segment')).trim() || 'segment';
    const content = segmentKind === 'assistant'
      ? normalizeAgenticAssistantDisplayText(rawContent)
      : rawContent;
    renderedMarkdownContent.set(host, content);
    const details = host.closest('.message-think-details');
    if (details && !details.open) {
      // Keep searchable text, but parse hidden reasoning only when it is opened.
      host.textContent = content;
      return false;
    }
    if (markdownViewer()?.renderMarkdown) {
      const runId = String(host.dataset.agenticSegmentRunId || host.dataset.agenticLiveThinkingRunId || 'live').trim() || 'live';
      const segmentId = String(host.dataset.agenticSegmentId || '').trim();
      markdownViewer().renderMarkdown(host, {
        content,
        showCopyButton: segmentKind === 'assistant',
        preserveScroll: false,
        emptyText: '',
        messageKey: `agentic-${segmentKind}-${runId}${segmentId ? `-${segmentId}` : ''}`
      });
      return true;
    }
    host.textContent = content;
    return false;
  }

  function renderAgenticLiveThinkingMarkdownHosts(root) {
    if (!root) return;
    // Record source markup before React replaces markdown text with rendered DOM.
    const steps = root.matches?.('[data-agentic-transcript-step]') ? [root]
      : root.querySelectorAll('[data-agentic-transcript-step]');
    steps.forEach((step) => {
      if (!renderedStepMarkup.has(step)) renderedStepMarkup.set(step, step.outerHTML);
    });
    const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const segmentCacheByRunId = new Map();
    includingRoot(root, '[data-agentic-live-thinking], [data-agentic-segment-markdown]').forEach((host) => {
      if (host.closest('[data-agentic-preserved-render="true"]')) return;
      const runId = String(host.dataset.agenticSegmentRunId || host.dataset.agenticLiveThinkingRunId || '').trim();
      const run = runs.find((row) => agenticRunIdValue(row) === runId) || activeAgenticRun();
      const resolvedRunId = agenticRunIdValue(run, runId || 'active');
      if (!segmentCacheByRunId.has(resolvedRunId)) {
        segmentCacheByRunId.set(resolvedRunId, new Map(agenticRunTranscriptSegments(run, { active: isAgenticRunLive(run) })
          .map((segment) => [String(segment.id || ''), segment])));
      }
      const segments = segmentCacheByRunId.get(resolvedRunId);
      const segmentId = String(host.dataset.agenticSegmentId || '').trim();
      const segment = segmentId ? segments.get(segmentId) : null;
      const fallback = host.dataset.agenticLiveThinking != null ? agenticRunThinkingText(run) : String(host.textContent || '');
      const content = segment ? String(segment.text || '') : fallback;
      const displayContent = String(host.dataset.agenticSegmentMarkdown || '') === 'assistant'
        ? normalizeAgenticAssistantDisplayText(content, { preserveTrailingInlineSpace: host.dataset.agenticLiveOutput === 'true' })
        : content;
      const livePlain = isAgenticRunLive(run) && (
        host.dataset.agenticLiveOutput === 'true' ||
        host.dataset.agenticLiveThinking === 'true'
      );
      if (livePlain) {
        if (markdownViewer()?.unmountMarkdown) {
          markdownViewer().unmountMarkdown(host);
        }
        host.dataset.agenticLivePlain = 'true';
        if (String(host.textContent || '') !== displayContent) host.textContent = displayContent;
        return;
      }
      renderAgenticThinkingMarkdownHost(host, displayContent);
    });
    if (typeof markdownViewer()?.renderArtifacts === 'function') {
      includingRoot(root, '[data-agentic-artifacts-run-id]').forEach((host) => {
        const runId = String(host.dataset.agenticArtifactsRunId || '').trim();
        const run = runs.find((row) => agenticRunIdValue(row) === runId) || activeAgenticRun();
        const workspaceId = agenticRunWorkspaceId(run) || String(state.agenticWorkspaceId || '').trim();
        markdownViewer().renderArtifacts(host, {
          artifacts: agenticRunImageArtifacts(run),
          resourceContext: {
            type: 'agentic-workspace',
            workspaceId,
            runId: agenticRunIdValue(run, runId)
          }
        });
      });
    }
  }

  function findAgenticLiveThinkingHost(box, run) {
    if (!box) return null;
    const events = transcript.agenticRunEventList(run);
    const lastEvent = events[events.length - 1];
    if (lastEvent?.type === 'reasoning_delta' || lastEvent?.reasoning) {
      const step = Number(lastEvent.step || 0) || 0;
      const id = `${agenticRunIdValue(run)}:${step}:reasoning:${step || events.length - 1}`;
      const host = [...box.querySelectorAll('[data-agentic-live-thinking="true"]')]
        .find((node) => node.dataset.agenticSegmentId === id);
      if (host) return host;
    }
    const latest = agenticLatestReasoningSegment(run);
    if (!latest) return box.querySelector('[data-agentic-live-thinking="true"]');
    return [...box.querySelectorAll('[data-agentic-segment-markdown="reasoning"]')]
      .find((host) => String(host.dataset.agenticSegmentId || '') === String(latest.id || '') && String(host.dataset.agenticLiveThinking || '') === 'true') || null;
  }

  function renderAgenticConversationRun(run, activeRunId) {
    const runId = agenticRunIdValue(run, 'pending');
    const prompt = String(run?.prompt || run?.task || '').trim();
    const status = String(run?.status || '').trim().toLowerCase();
    const time = run?.startedAt || run?.createdAt;
    const isActive = runId === activeRunId && (isAgenticRunLive(run) || status === 'waiting_approval');
    const segments = agenticRunTranscriptSegments(run, { active: isActive });
    const artifacts = agenticRunImageArtifacts(run);
    const approvalHtml = runId === activeRunId ? renderOutputApprovalPanel(run, state.agenticApprovals) : '';
    const outcomeHtml = runId === activeRunId && typeof renderOutcome === 'function'
      ? renderOutcome(run)
      : '';
    const renderAssistant = isActive || segments.length > 0 || artifacts.length > 0 || Boolean(approvalHtml) || Boolean(outcomeHtml);
    return `
      ${prompt ? `
        <article class="message user" data-agentic-run-message-id="${escAttr(runId)}" data-agentic-run-message-role="user">
          <span class="message-meta"><span class="message-role">사용자</span><span>${esc(formatTime(time))}</span></span>
          <div class="message-body">${esc(prompt)}</div>
        </article>
      ` : ''}
      ${renderAssistant ? `<article class="message assistant" data-agentic-run-message-id="${escAttr(runId)}" data-agentic-run-message-role="assistant" ${isActive ? `data-agentic-live-run-id="${escAttr(runId)}"` : ''}>
        <span class="message-meta">
          <span class="message-role">Agent</span>
          <span>${esc(formatTime(run?.updatedAt || run?.completedAt || time))}</span>
          ${isActive ? '<span class="message-streaming">스트리밍</span>' : ''}
        </span>
        <div class="message-body">
          ${isActive && !segments.length ? '<p class="empty-note agentic-live-placeholder" data-agentic-live-placeholder>출력을 기다리는 중입니다...</p>' : ''}
          <div class="agentic-transcript" data-agentic-transcript-run-id="${escAttr(runId)}">
            ${renderAgenticTranscriptSegmentsFromRows(segments, run, isActive)}
          </div>
          ${artifacts.length ? `<div class="agentic-artifact-host markdown-viewer" data-agentic-artifacts-run-id="${escAttr(runId)}"></div>` : ''}
          ${approvalHtml}
        </div>
      </article>` : ''}
      ${outcomeHtml ? `<div class="agentic-outcome-message" data-agentic-run-message-id="${escAttr(runId)}" data-agentic-run-message-role="outcome">${outcomeHtml}</div>` : ''}
    `;
  }

  function agenticRunMessageNodes(box, runId) {
    const id = String(runId || '').trim();
    if (!box || !id) return [];
    return [...box.querySelectorAll('[data-agentic-run-message-id]')]
      .filter((node) => String(node.dataset.agenticRunMessageId || '') === id);
  }

  function agenticTranscriptStepHost(transcriptHost, step) {
    const key = String(Number(step || 0) || 0);
    return [...(transcriptHost?.querySelectorAll?.('[data-agentic-transcript-step]') || [])]
      .find((node) => String(node.dataset.agenticTranscriptStep || '0') === key) || null;
  }

  function guardAgenticReplacementHeight(currentNode, nextNode, frameCount = 3, options: any = {}) {
    if (!currentNode || !nextNode) return;
    const currentHeight = Math.ceil(Number(currentNode.getBoundingClientRect?.().height || 0));
    if (currentHeight <= 0) return;
    nextNode.style.minHeight = `${currentHeight}px`;
    nextNode.dataset.agenticHeightGuard = 'true';
    if (options.persistent === true) return;
    let remaining = Math.max(1, Math.min(8, Number(frameCount || 3)));
    const release = () => {
      if (!nextNode.isConnected) return;
      remaining -= 1;
      if (remaining > 0) {
        window.requestAnimationFrame(release);
        return;
      }
      nextNode.style.removeProperty('min-height');
      delete nextNode.dataset.agenticHeightGuard;
      scheduleAgenticLivePostMutation();
    };
    window.requestAnimationFrame(release);
  }

  function preserveAgenticLiveTranscriptSegments(currentAssistant, nextAssistant, preservePlain = true) {
    if (!currentAssistant || !nextAssistant) return [];
    const currentSegments = [...currentAssistant.querySelectorAll('.agentic-transcript-step > .agentic-transcript-segment[data-agentic-segment-id]')];
    const nextSegments = [...nextAssistant.querySelectorAll('.agentic-transcript-step > .agentic-transcript-segment[data-agentic-segment-id]')];
    const preservedSegments = [];
    const currentById = new Map(currentSegments.map((node) => [String(node.dataset.agenticSegmentId || '').trim(), node]));
    nextSegments.forEach((nextSegment) => {
      const segmentId = String(nextSegment.dataset.agenticSegmentId || '').trim();
      const segmentKind = String(nextSegment.dataset.agenticSegmentKind || '').trim();
      if (!segmentId || !['assistant_text', 'reasoning'].includes(segmentKind)) return;
      const currentSegment = currentById.get(segmentId);
      if (!currentSegment || currentSegment.dataset.agenticSegmentKind !== segmentKind) return;
      const hostSelector = segmentKind === 'reasoning'
        ? '[data-agentic-segment-markdown="reasoning"]'
        : '[data-agentic-segment-markdown="assistant"]';
      const currentHost = currentSegment.querySelector(hostSelector);
      const nextHost = nextSegment.querySelector(hostSelector);
      if (!currentHost || !nextHost) return;
      if (currentHost.dataset.agenticLivePlain !== 'true') {
        const nextContent = segmentKind === 'assistant_text'
          ? normalizeAgenticAssistantDisplayText(String(nextHost.textContent || ''))
          : String(nextHost.textContent || '');
        if (nextHost.dataset.agenticLiveThinking === 'true' || nextHost.dataset.agenticLiveOutput === 'true' ||
          renderedMarkdownContent.get(currentHost) !== nextContent) return;
        currentSegment.dataset.agenticPreservedRender = 'true';
        nextSegment.replaceWith(currentSegment);
        preservedSegments.push(currentSegment);
        return;
      }
      if (!preservePlain) return;
      if (String(currentHost.textContent || '') !== String(nextHost.textContent || '')) return;
      if (segmentKind === 'reasoning' && nextHost.dataset.agenticLiveThinking !== 'true') return;

      if (segmentKind === 'reasoning') {
        const liveThinking = nextHost.dataset.agenticLiveThinking === 'true';
        currentHost.dataset.agenticLiveThinking = liveThinking ? 'true' : 'false';
        const currentState = currentSegment.querySelector('.message-think-state');
        const nextState = nextSegment.querySelector('.message-think-state');
        if (liveThinking && !currentState && nextState) {
          currentSegment.querySelector('.message-think-summary')?.appendChild(nextState);
        } else if (!liveThinking) {
          currentState?.remove();
        }
      } else if (nextHost.dataset.agenticLiveOutput === 'true') {
        currentHost.dataset.agenticLiveOutput = 'true';
      } else {
        currentHost.dataset.agenticLiveOutput = 'settled';
      }

      if (nextSegment.dataset.agenticSegmentLive === 'true') {
        currentSegment.dataset.agenticSegmentLive = 'true';
      } else {
        delete currentSegment.dataset.agenticSegmentLive;
      }
      currentSegment.dataset.agenticPreservedRender = 'true';
      nextSegment.replaceWith(currentSegment);
      preservedSegments.push(currentSegment);
    });
    return preservedSegments;
  }

  function mountAgenticLatestLiveSegment(box, run, kind) {
    if (!box || !run) return null;
    const runId = agenticRunIdValue(run);
    const isActive = isAgenticRunLive(run);
    if (!runId || !isActive) return null;
    const segments = agenticRunTranscriptSegments(run, { active: true });
    const segment = [...segments].reverse().find((row) => agenticSegmentKind(row) === kind);
    if (!segment) return null;
    const transcriptHost = [...box.querySelectorAll('[data-agentic-transcript-run-id]')]
      .find((node) => String(node.getAttribute('data-agentic-transcript-run-id') || '') === runId) || null;
    if (!transcriptHost) return null;
    const step = Number(segment?.step || 0) || 0;
    let stepHost = agenticTranscriptStepHost(transcriptHost, step);
    if (!stepHost) {
      stepHost = document.createElement('div');
      stepHost.className = 'agentic-transcript-step';
      stepHost.setAttribute('data-agentic-transcript-step', String(step));
      transcriptHost.appendChild(stepHost);
    }
    const template = document.createElement('template');
    template.innerHTML = renderAgenticTranscriptSegment(segment, run, true, {
      liveOutput: kind === 'assistant_text',
      liveThinking: kind === 'reasoning'
    }).trim();
    const nextNode = template.content.firstElementChild;
    if (!nextNode) return null;
    const currentNode = [...stepHost.querySelectorAll(':scope > [data-agentic-segment-id]')]
      .find((node) => String(node.getAttribute('data-agentic-segment-id') || '') === String(segment.id || '')) || null;
    if (currentNode) {
      guardAgenticReplacementHeight(currentNode, nextNode, 3, { persistent: true });
      unmountAgenticLiveThinkingMarkdownHosts(currentNode);
      currentNode.replaceWith(nextNode);
    } else {
      stepHost.appendChild(nextNode);
    }
    renderedStepMarkup.delete(stepHost);
    renderAgenticLiveThinkingMarkdownHosts(nextNode);
    const liveHost = kind === 'reasoning'
      ? nextNode.querySelector('[data-agentic-live-thinking="true"]')
      : nextNode.querySelector('[data-agentic-live-output="true"]');
    syncAgenticLiveStepHeader(liveHost);
    return liveHost;
  }

  function agenticStructuredGroupNode(transcriptHost, type, step) {
    if (!transcriptHost) return null;
    const key = type === 'context_compression'
      ? contextRecoveryGroupKey(step)
      : agenticErrorGroupKey({ step: Number(step || 0) || 0 });
    const attribute = type === 'context_compression'
      ? 'data-agentic-context-recovery-group'
      : 'data-agentic-error-group';
    return [...transcriptHost.querySelectorAll(`[${attribute}]`)]
      .find((node) => String(node.getAttribute(attribute) || '') === key) || null;
  }

  function patchAgenticStructuredEventGroup(runId, type, step = 0) {
    const id = String(runId || '').trim();
    const eventType = String(type || '').trim();
    if (!id || !['context_compression', 'runtime_retry'].includes(eventType)) return false;
    const run = agenticConversationRuns()
      .find((row) => agenticRunIdValue(row) === id);
    if (!run) return false;
    const box = document.getElementById('agenticMessages');
    const transcriptHost = [...(box?.querySelectorAll?.('[data-agentic-transcript-run-id]') || [])]
      .find((node) => String(node.getAttribute('data-agentic-transcript-run-id') || '') === id) || null;
    if (!box || !transcriptHost) return false;
    const numericStep = Number(step || 0) || 0;
    const segments = agenticRunTranscriptSegments(run, { active: isAgenticRunLive(run) });
    const groupRows = eventType === 'context_compression'
      ? segments.filter((segment) => agenticSegmentKind(segment) === 'context_compression' && (Number(segment?.step || 0) || 0) === numericStep)
      : (agenticErrorGroups(segments).get(agenticErrorGroupKey({ step: numericStep })) || []);
    const html = eventType === 'context_compression'
      ? renderAgenticContextRecoveryGroup(groupRows, run)
      : renderAgenticErrorGroup(groupRows, run);
    if (!html.trim()) return false;
    const template = document.createElement('template');
    template.innerHTML = html.trim();
    const nextNode = template.content.firstElementChild;
    if (!nextNode) return false;
    const currentNode = agenticStructuredGroupNode(transcriptHost, eventType, numericStep);
    const wasOpen = Boolean(currentNode?.querySelector('details')?.open);
    const scrollEl = agenticOutputScrollElement(box);
    const shouldStickToBottom = Boolean(state.agenticPinnedToBottom);
    const previousScrollTop = Number(scrollEl?.scrollTop || state.agenticScrollTop || 0);
    const scrollMutationGuardToken = beginAgenticScrollMutationGuard();
    if (currentNode) {
      currentNode.replaceWith(nextNode);
    } else {
      let stepHost = agenticTranscriptStepHost(transcriptHost, numericStep);
      if (!stepHost) {
        stepHost = document.createElement('div');
        stepHost.className = 'agentic-transcript-step';
        stepHost.setAttribute('data-agentic-transcript-step', String(numericStep));
        transcriptHost.appendChild(stepHost);
      }
      stepHost.appendChild(nextNode);
    }
    const details = nextNode.querySelector('details');
    renderedStepMarkup.delete(nextNode.closest('[data-agentic-transcript-step]'));
    if (details && wasOpen) {
      details.open = true;
      hydrateAgenticLazyCodeHosts(details);
    }
    restoreAgenticOutputAfterMutation(scrollEl, {
      shouldStickToBottom,
      previousScrollTop,
      frameCount: 2,
      scrollMutationGuardToken
    });
    agenticStructuredGroupPatchCount += 1;
    return true;
  }

  function renderAgenticRunMessagesInPlace(box, run, activeRun = activeAgenticRun()) {
    if (!box || !run) return false;
    const runId = agenticRunIdValue(run);
    if (!runId) return false;
    // A shell/approval refresh can arrive between a delta and its animation frame.
    // Flush that delta before comparing segments so the live text node is reused.
    if (agenticLiveDeltaPatchFrame) {
      window.cancelAnimationFrame(agenticLiveDeltaPatchFrame);
      flushAgenticLiveDeltaPatches();
    }
    const scrollEl = agenticOutputScrollElement(box);
    const shouldStickToBottom = Boolean(state.agenticPinnedToBottom);
    const previousScrollTop = Number.isFinite(Number(scrollEl?.scrollTop))
      ? Number(scrollEl.scrollTop)
      : Number(state.agenticScrollTop || 0);
    // The empty transcript uses a React root; release it before inserting manual run nodes.
    if (!box.querySelector('[data-agentic-run-message-id]')) markdownViewer()?.unmountConversation?.(box);
    const scrollMutationGuardToken = beginAgenticScrollMutationGuard();
    const currentNodes = agenticRunMessageNodes(box, runId);
    const template = document.createElement('template');
    reusableSteps = new Map();
    currentNodes.forEach((node) => node.querySelectorAll('[data-agentic-transcript-step]').forEach((step) => {
      const key = step.dataset.agenticTranscriptStep;
      const rows = reusableSteps.get(key) || [];
      rows.push(step);
      reusableSteps.set(key, rows);
    }));
    try {
      template.innerHTML = renderAgenticConversationRun(run, agenticRunIdValue(activeRun, 'pending')).trim();
    } finally {
      reusableSteps = null;
    }
    const nextNodes = [...template.content.children];
    if (!nextNodes.length) return false;
    const currentAssistant = currentNodes.find((node) => String(node.dataset.agenticRunMessageRole || '') === 'assistant');
    const nextAssistant = nextNodes.find((node) => String(node.dataset.agenticRunMessageRole || '') === 'assistant');
    const runIsLive = isAgenticRunLive(run);
    const currentTranscript = currentAssistant?.querySelector('[data-agentic-transcript-run-id]');
    const nextTranscript = nextAssistant?.querySelector('[data-agentic-transcript-run-id]');
    if (currentTranscript && nextTranscript) {
      // Keep settled steps connected. Moving every historical React root through
      // a detached template triggers layout/ResizeObserver work even if reused.
      const existingSteps = new Map();
      Array.from(currentTranscript.children).forEach((step: any) => {
        const key = step.dataset.agenticTranscriptStep;
        const rows = existingSteps.get(key) || [];
        rows.push(step);
        existingSteps.set(key, rows);
      });
      let cursor = currentTranscript.firstElementChild;
      Array.from(nextTranscript.children).forEach((nextStep: any) => {
        const currentStep = existingSteps.get(nextStep.dataset.agenticTranscriptStep)?.shift();
        if (currentStep && (nextStep.hasAttribute('data-agentic-reuse-step') || renderedStepMarkup.get(currentStep) === nextStep.outerHTML)) {
          if (currentStep !== cursor) currentTranscript.insertBefore(currentStep, cursor);
          cursor = currentStep.nextElementSibling;
          return;
        }
        renderedStepMarkup.set(nextStep, nextStep.outerHTML);
        const openDetails = new Set(Array.from(currentStep?.querySelectorAll('details[open]') || [], detailsKey));
        nextStep.querySelectorAll('details').forEach((details) => {
          if (openDetails.has(detailsKey(details))) details.open = true;
        });
        const preserved = preserveAgenticLiveTranscriptSegments(currentStep, nextStep, runIsLive);
        if (currentStep === cursor) cursor = currentStep.nextElementSibling;
        currentTranscript.insertBefore(nextStep, cursor);
        if (currentStep) {
          unmountAgenticLiveThinkingMarkdownHosts(currentStep);
          currentStep.remove();
        }
        renderAgenticLiveThinkingMarkdownHosts(nextStep);
        nextStep.querySelectorAll('details[open]').forEach(hydrateAgenticLazyCodeHosts);
        preserved.forEach((node) => delete node.dataset.agenticPreservedRender);
      });
      existingSteps.forEach((steps) => steps.forEach((step) => {
        unmountAgenticLiveThinkingMarkdownHosts(step);
        step.remove();
      }));
      const currentBody = currentAssistant.querySelector('.message-body');
      const nextBody = nextAssistant.querySelector('.message-body');
      Array.from(currentBody.children).forEach((node) => {
        if (node === currentTranscript) return;
        unmountAgenticLiveThinkingMarkdownHosts(node);
        node.remove();
      });
      let beforeTranscript = true;
      Array.from(nextBody.children).forEach((node) => {
        if (node === nextTranscript) { beforeTranscript = false; return; }
        currentBody.insertBefore(node, beforeTranscript ? currentTranscript : null);
        renderAgenticLiveThinkingMarkdownHosts(node);
      });
      currentAssistant.querySelector('.message-meta')?.replaceWith(nextAssistant.querySelector('.message-meta'));
      if (nextAssistant.hasAttribute('data-agentic-live-run-id')) currentAssistant.dataset.agenticLiveRunId = runId;
      else delete currentAssistant.dataset.agenticLiveRunId;
      // Outcomes and the prompt are small; only the transcript owns React roots.
      currentNodes.filter((node) => node !== currentAssistant).forEach((node) => node.remove());
      nextNodes.filter((node) => node !== nextAssistant).forEach((node) => {
        if (node.dataset.agenticRunMessageRole === 'user') currentAssistant.before(node);
        else currentAssistant.after(node);
      });
      renderTodoPanelMount();
      restoreAgenticOutputAfterMutation(scrollEl, { shouldStickToBottom, previousScrollTop, frameCount: 2, scrollMutationGuardToken });
      agenticRunPartialRenderCount += 1;
      return true;
    }
    guardAgenticReplacementHeight(currentAssistant, nextAssistant, 3, { persistent: runIsLive });
    const preservedSegments = preserveAgenticLiveTranscriptSegments(currentAssistant, nextAssistant, runIsLive);
    currentNodes.forEach((node) => unmountAgenticLiveThinkingMarkdownHosts(node));
    const fragment = template.content;
    if (currentNodes.length) {
      currentNodes[0].before(fragment);
      currentNodes.forEach((node) => node.remove());
    } else {
      box.querySelectorAll(':scope > .empty-note').forEach((node) => node.remove());
      box.appendChild(fragment);
    }
    nextNodes.forEach((node) => renderAgenticLiveThinkingMarkdownHosts(node));
    preservedSegments.forEach((node) => delete node.dataset.agenticPreservedRender);
    renderTodoPanelMount();
    restoreAgenticOutputAfterMutation(scrollEl, {
      shouldStickToBottom,
      previousScrollTop,
      frameCount: 8,
      scrollMutationGuardToken
    });
    agenticRunPartialRenderCount += 1;
    return true;
  }

  function renderAgenticRunMessagesFromState(runId = '') {
    const id = String(runId || state.agenticRunId || state.agenticSelectedRunId || '').trim();
    if (!id) return false;
    // Late run callbacks may target history outside the currently displayed conversation.
    const run = agenticConversationRuns()
      .find((row) => agenticRunIdValue(row) === id);
    const box = document.getElementById('agenticMessages');
    return renderAgenticRunMessagesInPlace(box, run, activeAgenticRun());
  }

  function renderAgenticLiveMessages(box, activeRun) {
    const activeRunId = agenticRunIdValue(activeRun, 'pending');
    const rows = agenticConversationRuns();
    resetAgenticLazyCodeRegistry();
    unmountAgenticLiveThinkingMarkdownHosts(box);
    box.innerHTML = rows.length
      ? rows.map((run) => renderAgenticConversationRun(run, activeRunId)).join('')
      : '<p class="empty-note">workspace를 선택하고 작업을 입력한 뒤 agent를 실행하세요.</p>';
    renderAgenticLiveThinkingMarkdownHosts(box);
  }

  function unmountAgenticMessages() {
    resetAgenticLazyCodeRegistry();
    agenticOutputMutationObserver?.disconnect();
    agenticOutputMutationObserver = null;
    if (agenticLiveDeltaPatchFrame) {
      window.cancelAnimationFrame(agenticLiveDeltaPatchFrame);
      agenticLiveDeltaPatchFrame = 0;
    }
    agenticLiveDeltaPatches = new Map();
    const box = document.getElementById('agenticMessages');
    if (!box) return;
    unmountAgenticLiveThinkingMarkdownHosts(box);
    if (typeof markdownViewer()?.unmountConversation === 'function') {
      markdownViewer().unmountConversation(box);
    }
  }

  function renderAgenticMessages() {
    const box = document.getElementById('agenticMessages');
    if (!box) return;
    if (agenticLivePostMutationFrame) {
      window.cancelAnimationFrame(agenticLivePostMutationFrame);
      agenticLivePostMutationFrame = 0;
    }
    const scrollEl = agenticOutputScrollElement(box);
    const shouldStickToBottom = Boolean(state.agenticPinnedToBottom);
    const previousScrollTop = Number.isFinite(Number(state.agenticScrollTop))
      ? Number(state.agenticScrollTop)
      : Number(scrollEl?.scrollTop || 0);
    agenticMessagesFullRenderCount += 1;
    const run = activeAgenticRun();
    const rows = agenticConversationRuns();
    const messages = rows.flatMap(agenticRunMessages);
    if (rows.length || shouldRenderAgenticManualMessages(run)) {
      if (typeof markdownViewer()?.unmountConversation === 'function') {
        markdownViewer().unmountConversation(box);
      }
      renderAgenticLiveMessages(box, run);
    } else if (markdownViewer()?.renderConversation) {
      markdownViewer().renderConversation(box, {
        messages,
        emptyText: 'workspace를 선택하고 작업을 입력한 뒤 agent를 실행하세요.'
      });
    } else {
      box.innerHTML = messages.length
        ? messages.map((message) => {
            const role = message.role === 'user' ? 'user' : 'assistant';
            const roleName = role === 'user' ? '사용자' : 'Agent';
            const streaming = message.streaming ? '<span class="message-streaming">스트리밍</span>' : '';
            return `
              <article class="message ${role}">
                <span class="message-meta"><span class="message-role">${roleName}</span><span>${esc(formatTime(message.created_at))}</span>${streaming}</span>
                <div class="message-body">${esc(message.content || '')}</div>
              </article>
            `;
          }).join('')
        : '<p class="empty-note">workspace를 선택하고 작업을 입력한 뒤 agent를 실행하세요.</p>';
    }
    const hasStreamingMessage = messages.some((message) => message.streaming);
    restoreAgenticOutputAfterMutation(scrollEl, {
      shouldStickToBottom,
      previousScrollTop,
      frameCount: hasStreamingMessage ? 8 : 2
    });
    const find = conversationFindState('agentic');
    if (find.open && String(find.query || '').trim()) {
      afterConversationRender(() => syncConversationFindHighlights('agentic', { scroll: false }), hasStreamingMessage ? 8 : 2);
    }
    renderTodoPanelMount();
  }

  function agenticOutputScrollElement(box = null) {
    return box || document.getElementById('agenticMessages') || document.querySelector('#view-agentic .agentic-message-stage');
  }

  function markAgenticProgrammaticScroll(el, targetTop) {
    const token = state.agenticProgrammaticScrollToken + 1;
    state.agenticProgrammaticScrollToken = token;
    state.agenticProgrammaticScroll = true;
    state.agenticProgrammaticScrollUntil = Number(performance?.now?.() || Date.now()) + 600;
    state.agenticProgrammaticScrollTargetTop = Math.max(0, Number(targetTop || 0));
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (state.agenticProgrammaticScrollToken !== token) return;
        state.agenticProgrammaticScroll = false;
        state.agenticProgrammaticScrollUntil = 0;
        state.agenticProgrammaticScrollTargetTop = 0;
      });
    });
  }

  function isAgenticProgrammaticScroll(el) {
    if (!state.agenticProgrammaticScroll || !el) return false;
    const now = Number(performance?.now?.() || Date.now());
    if (now > Number(state.agenticProgrammaticScrollUntil || 0)) return false;
    return Math.abs(Number(el.scrollTop || 0) - Number(state.agenticProgrammaticScrollTargetTop || 0)) <= 6;
  }

  function markAgenticUserScrollIntent(durationMs = 1200) {
    agenticScrollMutationGuardToken += 1;
    agenticScrollMutationGuardActive = false;
    // Input arrives before the scroll event. Release pending output restores
    // here so a streamed update cannot erase the user's movement in between.
    state.agenticScrollRestoreToken += 1;
    state.agenticUserScrollToken += 1;
    state.agenticProgrammaticScrollToken += 1;
    state.agenticProgrammaticScroll = false;
    state.agenticProgrammaticScrollUntil = 0;
    state.agenticPinnedToBottom = false;
    state.agenticUserScrollIntentUntil = Number(performance?.now?.() || Date.now()) + Math.max(100, Number(durationMs || 1200));
    syncAgenticJumpToLatestButton();
  }

  function beginAgenticScrollMutationGuard() {
    agenticScrollMutationGuardToken += 1;
    agenticScrollMutationGuardActive = true;
    return agenticScrollMutationGuardToken;
  }

  function endAgenticScrollMutationGuard(token) {
    if (agenticScrollMutationGuardToken !== token) return;
    agenticScrollMutationGuardActive = false;
  }

  function hasAgenticUserScrollIntent() {
    const now = Number(performance?.now?.() || Date.now());
    return now <= Number(state.agenticUserScrollIntentUntil || 0);
  }

  function syncAgenticOutputScrollAfterRender(el, pinned) {
    if (!el) return;
    state.agenticPinnedToBottom = Boolean(pinned) || shouldKeepScrollAtBottom(el, 24);
    state.agenticScrollTop = Number(el.scrollTop || 0);
    syncAgenticJumpToLatestButton();
  }

  function pinAgenticOutputToBottom(el) {
    if (!el) return;
    const maxTop = scrollMaxTop(el);
    markAgenticProgrammaticScroll(el, maxTop);
    scrollScrollableToBottom(el);
    syncAgenticOutputScrollAfterRender(el, true);
  }

  function scrollAgenticOutputToBottom(box = null) {
    const scrollEl = agenticOutputScrollElement(box);
    if (!scrollEl) return;
    state.agenticScrollRestoreToken += 1;
    state.agenticUserScrollIntentUntil = 0;
    pinAgenticOutputToBottom(scrollEl);
  }

  function jumpToResult() {
    const box = agenticOutputScrollElement();
    const segments = box?.querySelectorAll('[data-agentic-segment-kind="assistant_text"]');
    const result = segments?.[segments.length - 1];
    if (!result) return false;
    state.agenticScrollRestoreToken += 1;
    state.agenticUserScrollToken += 1;
    markAgenticUserScrollIntent();
    state.agenticPinnedToBottom = false;
    const top = Math.max(0, Math.min(scrollMaxTop(box), box.scrollTop + result.getBoundingClientRect().top - box.getBoundingClientRect().top));
    markAgenticProgrammaticScroll(box, top);
    box.scrollTop = top;
    state.agenticScrollTop = top;
    result.setAttribute('tabindex', '-1');
    result.focus({ preventScroll: true });
    syncAgenticJumpToLatestButton();
    return true;
  }

  function syncAgenticJumpToLatestButton() {
    const button = document.getElementById('agenticJumpToLatestBtn');
    if (!button) return;
    const pinned = Boolean(state.agenticPinnedToBottom);
    button.hidden = pinned;
    button.classList.toggle('hidden', pinned);
  }

  function resetAgenticOutputScrollState() {
    state.agenticPinnedToBottom = true;
    state.agenticScrollTop = 0;
    state.agenticScrollRestoreToken += 1;
    state.agenticUserScrollToken += 1;
    state.agenticUserScrollIntentUntil = 0;
    state.agenticProgrammaticScrollToken += 1;
    state.agenticProgrammaticScroll = false;
    state.agenticProgrammaticScrollUntil = 0;
    state.agenticProgrammaticScrollTargetTop = 0;
    syncAgenticJumpToLatestButton();
  }

  function rememberAgenticOutputScroll(scrollEl) {
    if (!scrollEl) return;
    const programmatic = isAgenticProgrammaticScroll(scrollEl);
    const explicitUserScroll = !programmatic && hasAgenticUserScrollIntent();
    if (agenticScrollMutationGuardActive && !explicitUserScroll) return;
    if (explicitUserScroll) {
      state.agenticScrollRestoreToken += 1;
      state.agenticUserScrollToken += 1;
    }
    state.agenticScrollTop = Number(scrollEl.scrollTop || 0);
    if (explicitUserScroll) {
      state.agenticPinnedToBottom = shouldKeepScrollAtBottom(scrollEl, 24);
    } else if (state.agenticPinnedToBottom) {
      scheduleAgenticLivePostMutation();
    }
    syncAgenticJumpToLatestButton();
  }

  function restoreAgenticOutputAfterMutation(scrollEl, options = {}) {
    if (!scrollEl) return;
    const shouldStickToBottom = Boolean(options.shouldStickToBottom);
    const previousScrollTop = Number(options.previousScrollTop || 0);
    const scheduledUserScrollToken = state.agenticUserScrollToken;
    const frameCount = Math.max(1, Math.min(12, Number(options.frameCount || 2)));
    const scrollMutationGuardToken = Number(options.scrollMutationGuardToken || beginAgenticScrollMutationGuard());
    let restorePass = 0;
    const restoreToken = state.agenticScrollRestoreToken + 1;
    state.agenticScrollRestoreToken = restoreToken;
    if (shouldStickToBottom && state.agenticUserScrollToken === scheduledUserScrollToken) {
      pinAgenticOutputToBottom(scrollEl);
    }
    afterConversationRender(() => {
      restorePass += 1;
      if (state.agenticScrollRestoreToken !== restoreToken) {
        endAgenticScrollMutationGuard(scrollMutationGuardToken);
        return;
      }
      const target = agenticOutputScrollElement(document.getElementById('agenticMessages')) || scrollEl;
      // A queued restore must never fight a wheel/keyboard/scrollbar gesture,
      // including when the user was already reading older output.
      if (state.agenticUserScrollToken !== scheduledUserScrollToken) {
        state.agenticScrollRestoreToken += 1;
        syncAgenticOutputScrollAfterRender(target, false);
        endAgenticScrollMutationGuard(scrollMutationGuardToken);
        return;
      }
      if (shouldStickToBottom) {
        pinAgenticOutputToBottom(target);
      } else {
        markAgenticProgrammaticScroll(target, Math.max(0, Math.min(previousScrollTop, scrollMaxTop(target))));
        restoreScrollablePosition(target, previousScrollTop);
        syncAgenticOutputScrollAfterRender(target, false);
      }
      if (restorePass >= frameCount) endAgenticScrollMutationGuard(scrollMutationGuardToken);
    }, frameCount);
  }

  function bindAgenticOutputScroll() {
    agenticOutputMutationObserver?.disconnect();
    agenticOutputMutationObserver = null;
    const scrollEl = agenticOutputScrollElement(document.getElementById('agenticMessages'));
    if (!scrollEl) return;
    if (scrollEl.dataset.agenticScrollBound !== 'true') {
      scrollEl.dataset.agenticScrollBound = 'true';
      let gestureStart = null;
      const gestureEndEvents = ['pointerup', 'pointercancel', 'touchend', 'touchcancel'];
      const finishGesture = (event) => {
        // Native touch panning cancels the pointer stream before touchend.
        if (gestureStart?.touch && String(event.type || '').startsWith('pointer')) return;
        const start = gestureStart;
        gestureStart = null;
        gestureEndEvents.forEach((type) => window.removeEventListener(type, finishGesture));
        const stayedPut = start?.touch ? !start.moved : start && Math.abs(scrollEl.scrollTop - start.top) <= 1;
        if (start?.pinned && scrollEl.isConnected && stayedPut) {
          scrollAgenticOutputToBottom(scrollEl);
        }
      };
      const beginGesture = (durationMs = 1200, touch = false) => {
        if (!gestureStart) {
          gestureStart = { pinned: Boolean(state.agenticPinnedToBottom), top: Number(scrollEl.scrollTop || 0), touch, moved: false };
          gestureEndEvents.forEach((type) => window.addEventListener(type, finishGesture, { passive: true }));
        }
        markAgenticUserScrollIntent(durationMs);
      };
      scrollEl.addEventListener('wheel', (event) => {
        if (event.deltaY < 0 || !shouldKeepScrollAtBottom(scrollEl, 24)) markAgenticUserScrollIntent();
        else if (event.deltaY > 0) syncAgenticOutputScrollAfterRender(scrollEl, true);
      }, { passive: true });
      scrollEl.addEventListener('touchstart', () => beginGesture(1200, true), { passive: true });
      scrollEl.addEventListener('touchmove', () => {
        beginGesture(1200, true);
        gestureStart.moved = true;
      }, { passive: true });
      scrollEl.addEventListener('pointerdown', (event) => {
        const rect = scrollEl.getBoundingClientRect();
        const scrollbarWidth = Math.max(0, Number(scrollEl.offsetWidth || 0) - Number(scrollEl.clientWidth || 0));
        const scrollbarHitWidth = Math.max(14, scrollbarWidth + 2);
        const onScrollbar = elementHasVerticalScroll(scrollEl) && Number(event.clientX || 0) >= rect.right - scrollbarHitWidth;
        if (onScrollbar || event.pointerType === 'touch' || Number(event.button) === 1) {
          beginGesture(1800, event.pointerType === 'touch');
        }
      }, { passive: true });
      scrollEl.addEventListener('keydown', (event) => {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(String(event.key || ''))) {
          const movingUp = ['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey);
          if (movingUp || !shouldKeepScrollAtBottom(scrollEl, 24)) markAgenticUserScrollIntent();
          else syncAgenticOutputScrollAfterRender(scrollEl, true);
        }
      });
      scrollEl.addEventListener('scroll', () => rememberAgenticOutputScroll(scrollEl), { passive: true });
    }
    const jumpButton = document.getElementById('agenticJumpToLatestBtn');
    jumpButton?.addEventListener('click', () => scrollAgenticOutputToBottom(scrollEl));
    if (typeof MutationObserver !== 'undefined') {
      agenticOutputMutationObserver = new MutationObserver(() => {
        if (!state.agenticPinnedToBottom) return;
        scheduleAgenticLivePostMutation();
      });
      agenticOutputMutationObserver.observe(scrollEl, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }
    if (state.agenticPinnedToBottom) scheduleAgenticLivePostMutation();
    syncAgenticJumpToLatestButton();
  }

  function prepareAgenticLivePlainHost(host) {
    if (!host || host.dataset.agenticLivePlain === 'true') return;
    const currentText = String(host.textContent || '');
    if (markdownViewer()?.unmountMarkdown) {
      markdownViewer().unmountMarkdown(host);
    }
    host.textContent = currentText;
    host.dataset.agenticLivePlain = 'true';
  }

  function agenticLiveTextNode(host) {
    if (!host) return null;
    const onlyChild = host.childNodes?.length === 1 ? host.firstChild : null;
    if (onlyChild && onlyChild.nodeType === 3 && typeof onlyChild.appendData === 'function') return onlyChild;
    const currentText = String(host.textContent || '');
    host.textContent = '';
    const textNode = document.createTextNode(currentText);
    host.appendChild(textNode);
    return textNode;
  }

  function agenticTrailingNewlineCount(value) {
    const match = String(value || '').match(/[ \t]*(?:\n[ \t]*)+$/);
    return match ? (match[0].match(/\n/g) || []).length : 0;
  }

  function appendAgenticLiveAssistantText(host, value) {
    const textNode = agenticLiveTextNode(host);
    if (!textNode) return false;
    let chunk = String(value || '').replace(/\r\n?/g, '\n');
    if (!textNode.data) {
      if (!chunk.trim()) return true;
      chunk = chunk.replace(/^(?:[ \t]*\n)+/, '');
    }
    const trailingMatch = chunk.match(/[ \t]*(?:\n[ \t]*)+$/);
    if (trailingMatch) {
      const trailing = trailingMatch[0];
      const prefix = chunk.slice(0, chunk.length - trailing.length).replace(/[ \t]+$/, '');
      const previousTrailing = prefix
        ? 0
        : Number(host.dataset.agenticLiveTrailingNewlines || agenticTrailingNewlineCount(textNode.data.slice(-128)) || 0);
      const incomingTrailing = (trailing.match(/\n/g) || []).length;
      const keptTrailing = Math.min(incomingTrailing, Math.max(0, 2 - previousTrailing));
      chunk = `${prefix}${'\n'.repeat(keptTrailing)}`;
      host.dataset.agenticLiveTrailingNewlines = String(Math.min(2, previousTrailing + keptTrailing));
    } else {
      host.dataset.agenticLiveTrailingNewlines = '0';
    }
    if (chunk) textNode.appendData(chunk);
    return true;
  }

  function appendAgenticLiveReasoningText(host, value) {
    const textNode = agenticLiveTextNode(host);
    if (!textNode) return false;
    const chunk = String(value || '');
    if (!chunk) return true;
    const tail = textNode.data.slice(-1);
    const combined = appendAgenticReasoningChunk(tail, chunk);
    textNode.appendData(combined.slice(tail.length));
    return true;
  }

  function syncAgenticLiveStepHeader(host) {
    const stepHost = host?.closest?.('[data-agentic-transcript-step]');
    const header = stepHost?.querySelector('[data-agentic-segment-kind="step_header"] span');
    if (!header || stepHost.querySelector('[data-agentic-segment-kind="command"]')) return;
    const source = stepHost.querySelector('[data-agentic-segment-kind="assistant_text"] [data-agentic-live-output]') || host;
    const textNode = source.firstChild;
    const sample = (textNode?.nodeType === 3 ? textNode.data : String(source.textContent || '')).slice(0, 576);
    const firstLine = sample.trim().split(/\r?\n/).find((line) => line.trim()) || '';
    const summary = agenticInlineSummary(firstLine.replace(/^\s*(?:#{1,6}\s+|[-*]\s+)/, ''), 96);
    if (!summary) return;
    const text = `Step ${Number(stepHost.getAttribute('data-agentic-transcript-step') || 0) || ''} · ${summary}`;
    if (header.textContent !== text) header.textContent = text;
    header.title = text;
  }

  function flushAgenticLiveDeltaPatches() {
    agenticLiveDeltaPatchFrame = 0;
    const patches = [...agenticLiveDeltaPatches.values()];
    agenticLiveDeltaPatches = new Map();
    let patched = false;
    for (const patch of patches) {
      const host = patch.host;
      if (!host?.isConnected || !patch.text) continue;
      renderedStepMarkup.delete(host.closest('[data-agentic-transcript-step]'));
      prepareAgenticLivePlainHost(host);
      if (patch.kind === 'reasoning') {
        appendAgenticLiveReasoningText(host, patch.text);
        agenticLiveThinkingPatchCount += 1;
      } else {
        appendAgenticLiveAssistantText(host, patch.text);
        agenticLiveOutputAppendCount += 1;
      }
      syncAgenticLiveStepHeader(host);
      patched = true;
    }
    if (patched) {
      const target = agenticOutputScrollElement(document.getElementById('agenticMessages'));
      if (target && state.agenticPinnedToBottom) pinAgenticOutputToBottom(target);
      scheduleAgenticLivePostMutation();
    }
  }

  function queueAgenticLiveDeltaPatch(kind, runId, attemptId, host, text) {
    const chunk = String(text || '');
    if (!host || !chunk) return;
    const key = `${String(kind || 'output')}:${String(runId || '')}:${String(attemptId || '')}`;
    const previous = agenticLiveDeltaPatches.get(key);
    agenticLiveDeltaPatches.set(key, {
      kind,
      runId,
      attemptId,
      host,
      text: previous?.host === host ? `${String(previous.text || '')}${chunk}` : chunk
    });
    if (!agenticLiveDeltaPatchFrame) {
      agenticLiveDeltaPatchFrame = window.requestAnimationFrame(flushAgenticLiveDeltaPatches);
    }
  }

  function discardAgenticLiveAttempt(runId, attemptId) {
    const id = String(runId || '').trim();
    const attempt = String(attemptId || '').trim();
    if (!id || !attempt) return;
    for (const [key, patch] of agenticLiveDeltaPatches.entries()) {
      if (String(patch.runId || '') === id && String(patch.attemptId || '') === attempt) {
        agenticLiveDeltaPatches.delete(key);
      }
    }
    if (!agenticLiveDeltaPatches.size && agenticLiveDeltaPatchFrame) {
      window.cancelAnimationFrame(agenticLiveDeltaPatchFrame);
      agenticLiveDeltaPatchFrame = 0;
    }
  }

  function scheduleAgenticLivePostMutation() {
    if (agenticLivePostMutationFrame) return;
    agenticLivePostMutationFrame = window.requestAnimationFrame(() => {
      agenticLivePostMutationFrame = 0;
      const target = agenticOutputScrollElement(document.getElementById('agenticMessages'));
      if (!target) return;
      if (state.agenticPinnedToBottom) {
        pinAgenticOutputToBottom(target);
      }
      syncAgenticJumpToLatestButton();
      const find = conversationFindState('agentic');
      if (find.open && String(find.query || '').trim()) {
        syncConversationFindHighlights('agentic', { scroll: false });
      }
    });
  }

  function appendAgenticLiveOutput(runId, text, options: any = {}) {
    const id = String(runId || '').trim();
    const chunk = String(text || '');
    if (!id || !chunk) return false;
    const run = agenticConversationRuns().find((row) => agenticRunIdValue(row) === id);
    if (!run) return false;
    const box = document.getElementById('agenticMessages');
    if (!box) return false;
    const scrollEl = agenticOutputScrollElement(box);
    const shouldStickToBottom = Boolean(state.agenticPinnedToBottom);
    const previousScrollTop = Number(scrollEl?.scrollTop || state.agenticScrollTop || 0);
    let output = box.querySelector('[data-agentic-live-output="true"]');
    let renderedFromState = false;
    let mountedLiveSegment = false;
    if (!output) {
      output = mountAgenticLatestLiveSegment(box, run, 'assistant_text');
      renderedFromState = Boolean(output);
      mountedLiveSegment = renderedFromState;
    }
    if (!output) {
      if (!renderAgenticRunMessagesFromState(id)) renderAgenticMessages();
      output = box.querySelector('[data-agentic-live-output="true"]');
      renderedFromState = true;
    }
    if (!output) {
      restoreAgenticOutputAfterMutation(scrollEl, { shouldStickToBottom, previousScrollTop, frameCount: 8 });
      return true;
    }
    const placeholder = box.querySelector('[data-agentic-live-placeholder]');
    if (placeholder) placeholder.remove();
    if (!renderedFromState) {
      queueAgenticLiveDeltaPatch('output', id, options.attemptId, output, chunk);
    }
    if (mountedLiveSegment && shouldStickToBottom) pinAgenticOutputToBottom(scrollEl);
    scheduleAgenticLivePostMutation();
    return true;
  }

  function appendAgenticLiveThinking(runId, text, options: any = {}) {
    const id = String(runId || '').trim();
    const chunk = String(text || '');
    if (!id || !chunk) return false;
    const run = agenticConversationRuns().find((row) => agenticRunIdValue(row) === id);
    if (!run) return false;
    const box = document.getElementById('agenticMessages');
    if (!box) return false;
    const scrollEl = agenticOutputScrollElement(box);
    const shouldStickToBottom = Boolean(state.agenticPinnedToBottom);
    const previousScrollTop = Number(scrollEl?.scrollTop || state.agenticScrollTop || 0);
    let output = findAgenticLiveThinkingHost(box, run);
    let renderedFromState = false;
    let mountedLiveSegment = false;
    if (!output) {
      output = mountAgenticLatestLiveSegment(box, run, 'reasoning');
      renderedFromState = Boolean(output);
      mountedLiveSegment = renderedFromState;
    }
    if (!output) {
      if (!renderAgenticRunMessagesFromState(id)) renderAgenticMessages();
      output = findAgenticLiveThinkingHost(box, run);
      renderedFromState = true;
    }
    if (!output) {
      restoreAgenticOutputAfterMutation(scrollEl, { shouldStickToBottom, previousScrollTop, frameCount: 8 });
      return true;
    }
    const placeholder = box.querySelector('[data-agentic-live-placeholder]');
    if (placeholder) placeholder.remove();
    if (!renderedFromState) {
      queueAgenticLiveDeltaPatch('reasoning', id, options.attemptId, output, chunk);
    }
    if (mountedLiveSegment && shouldStickToBottom) pinAgenticOutputToBottom(scrollEl);
    scheduleAgenticLivePostMutation();
    return true;
  }

  function detachAgenticMessagesForViewRender(options: any = {}) {
    agenticOutputMutationObserver?.disconnect();
    agenticOutputMutationObserver = null;
    const box = document.getElementById('agenticMessages');
    if (box) {
      box.dataset.agenticDetachedScrollTop = String(Number(box.scrollTop || 0));
      box.dataset.agenticDetachedPinned = state.agenticPinnedToBottom ? 'true' : 'false';
      if (!options.keepConnected) box.remove();
    }
    return box;
  }

  function restoreAgenticMessagesAfterViewRender(box) {
    if (!box) return;
    const previousScrollTop = Math.max(0, Number(box.dataset.agenticDetachedScrollTop || state.agenticScrollTop || 0));
    const shouldStickToBottom = box.dataset.agenticDetachedPinned === 'true';
    delete box.dataset.agenticDetachedScrollTop;
    delete box.dataset.agenticDetachedPinned;
    if (shouldStickToBottom) {
      pinAgenticOutputToBottom(box);
      return;
    }
    const targetTop = Math.max(0, Math.min(previousScrollTop, scrollMaxTop(box)));
    markAgenticProgrammaticScroll(box, targetTop);
    restoreScrollablePosition(box, targetTop);
    syncAgenticOutputScrollAfterRender(box, false);
  }

  function snapshotRenderCounters() {
    return {
      fullRenderCount: agenticMessagesFullRenderCount,
      partialRenderCount: agenticRunPartialRenderCount,
      liveOutputAppendCount: agenticLiveOutputAppendCount,
      liveThinkingPatchCount: agenticLiveThinkingPatchCount,
      structuredGroupPatchCount: agenticStructuredGroupPatchCount
    };
  }

  return {
    scheduleMessagesRender: scheduleAgenticMessagesRender,
    flushMessagesRender: flushAgenticMessagesRender,
    renderRunMessagesFromState: renderAgenticRunMessagesFromState,
    renderMessages: renderAgenticMessages,
    unmountMessages: unmountAgenticMessages,
    detachMessagesForViewRender: detachAgenticMessagesForViewRender,
    restoreMessagesAfterViewRender: restoreAgenticMessagesAfterViewRender,
    appendLiveOutput: appendAgenticLiveOutput,
    appendLiveThinking: appendAgenticLiveThinking,
    patchStructuredEventGroup: patchAgenticStructuredEventGroup,
    discardLiveAttempt: discardAgenticLiveAttempt,
    resetOutputScrollState: resetAgenticOutputScrollState,
    jumpToResult,
    outputScrollElement: agenticOutputScrollElement,
    revealFindMatches: revealAgenticLazyFindMatches,
    handleLazyDetailsToggle: handleAgenticLazyDetailsToggle,
    bindOutputScroll: bindAgenticOutputScroll,
    snapshotRenderCounters
  };
}

module.exports = { createAgenticTranscriptView };
