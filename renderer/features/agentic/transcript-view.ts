const { runStartedAt, runAnswerTiming, runClockLabel } = require('./run-timing');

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
    agenticActivityGroups,
    agenticAssistantMessageKey,
    agenticErrorGroupKey,
    agenticErrorGroups,
    agenticErrorStatus,
    agenticInlineSummary,
    agenticLatestReasoningSegment,
    agenticRunIdValue,
    agenticRunEventList,
    agenticRunMessages,
    agenticRunThinkingText,
    agenticRunTranscriptSegments,
    agenticRunWorkspaceId,
    agenticSegmentDataText,
    agenticSegmentKind,
    agenticSegmentSummary,
    agenticSegmentTitle,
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
  const threadScrollTops = new Map<string, number>();
  let renderedThreadScrollKey = '';
  let pendingThreadScrollTop: number | undefined;

  let agenticLazyCodeByKey = new Map();
  const renderedMarkdownContent = new WeakMap();
  const liveAssistantTextStates = new WeakMap();
  const renderedArtifacts = new WeakMap();
  const renderedSteps = new WeakMap();
  const stepRenderCache = new Map();

  function includingRoot(root, selector) {
    return root.matches?.(selector) ? [root, ...root.querySelectorAll(selector)] : [...root.querySelectorAll(selector)];
  }

  function detailsKey(details) {
    const segment = details.closest('.agentic-transcript-segment');
    return [segment?.dataset.agenticSegmentId, segment?.dataset.agenticActivityGroup,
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

  function cancelPendingMessagesRender() {
    if (!agenticMessagesRenderFrame) return false;
    window.cancelAnimationFrame(agenticMessagesRenderFrame);
    agenticMessagesRenderFrame = 0;
    return true;
  }

  function flushAgenticMessagesRender() {
    if (!cancelPendingMessagesRender()) return false;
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
    if (agenticLazyCodeByKey.get(key)?.value !== value) agenticLazyCodeByKey.set(key, { value, text: '' });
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

  function renderAgenticLazyCodeBlock(value, key) {
    if (!registerAgenticLazyCode(key, value)) return '';
    return `<div class="agentic-segment-code-slot" data-agentic-lazy-code-host="${escAttr(key)}"></div>`;
  }

  function hydrateAgenticLazyCodeHosts(root) {
    if (!root) return;
    root.querySelectorAll?.('[data-agentic-lazy-code-host]')?.forEach((host) => {
      const key = String(host.getAttribute('data-agentic-lazy-code-host') || '').trim();
      if (!key) return;
      const text = agenticLazyCodeText(key);
      const code = host.querySelector?.('.agentic-segment-code');
      if (code) {
        if (code.textContent !== text) code.textContent = text;
      } else if (text) {
        host.innerHTML = `<pre class="agentic-segment-code">${esc(text)}</pre>`;
      }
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

  function renderAgenticStepActivityItem(segment, run, status, occurrence) {
    const kind = agenticSegmentKind(segment);
    const runId = agenticRunIdValue(run);
    const tool = String(segment?.tool || '').trim();
    const output = segment?.output && typeof segment.output === 'object' ? segment.output : {};
    const streamName = String(output.stream || '').trim();
    const consoleStream = kind === 'tool_stream' && ['terminal', 'process', 'execute_code'].includes(tool);
    const liveSegment = status === 'running' && ['command', 'tool_stream'].includes(kind);
    const title = kind === 'error' ? '오류 상세' : agenticSegmentTitle(segment);
    const summary = agenticSegmentSummary(segment);
    const inputValue = kind === 'command' ? segment?.input : null;
    const outputValue = kind === 'model_status' || kind === 'tool_result'
      ? segment?.output
      : kind === 'tool_stream'
        ? String(segment?.text || '')
        : kind === 'error' ? segment.text : null;
    const todoRows = kind === 'tool_result' ? renderTodoRows(segment?.output) : '';
    const streamTone = streamName === 'stderr' ? 'warning' : '';
    const statusTone = kind === 'tool_result' || kind === 'error' || kind === 'command'
      ? (status === 'failed' ? 'danger' : status === 'completed' ? 'good' : 'warning')
      : kind === 'tool_stream'
        ? streamTone
        : '';
    const pillText = kind === 'model_status'
      ? 'llm'
      : kind === 'command'
        ? (agenticActivityStatusLabels[status] || tool || 'tool')
        : kind === 'tool_stream'
          ? (liveSegment ? 'streaming' : (streamName || 'stream'))
          : (agenticActivityStatusLabels[segment.status] || '완료');
    const attrs = `data-agentic-segment-id="${escAttr(segment?.id)}" data-agentic-segment-kind="${escAttr(kind)}"${liveSegment ? ' data-agentic-segment-live="true"' : ''} data-agentic-segment-run-id="${escAttr(runId)}"`;
    const classes = [
      'agentic-step-activity-item',
      `agentic-step-activity-${kind.replace(/_/g, '-')}`,
      consoleStream ? 'agentic-segment-console' : ''
    ].filter(Boolean).join(' ');
    // A retried call can have multiple results with the same segment ID.
    const suffix = occurrence ? `-${occurrence}` : '';
    const inputHtml = renderAgenticLazyCodeBlock(inputValue, agenticLazyCodeKey(runId, segment?.id, 'input' + suffix));
    const outputHtml = renderAgenticLazyCodeBlock(outputValue, agenticLazyCodeKey(runId, segment?.id, 'output' + suffix));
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

  const agenticActivityStatusLabels = {
    running: '실행 중', waiting_approval: '승인 대기', completed: '완료', failed: '실패', interrupted: '중단', declined: '거절'
  };

  function sameSegment(left, right) {
    if (left === right) return true;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
  }

  function rowsByKey(rows, keyFor) {
    const groups = new Map();
    for (const row of rows) {
      const key = keyFor(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    return groups;
  }

  function agenticActivityCard(group, run, status, previous) {
    const runLive = isAgenticRunLive(run);
    const previousById = rowsByKey(previous?.items || [], (item) => item.segment.id);
    const occurrences = new Map();
    const items = group.entries.flatMap((entry) => {
      const callStatus = !runLive && ['running', 'waiting_approval'].includes(entry.status) ? 'interrupted' : entry.status;
      return entry.segments.filter((segment) => segment.kind !== 'approval').map((segment) => {
        const occurrence = occurrences.get(segment.id) || 0;
        occurrences.set(segment.id, occurrence + 1);
        const old = previousById.get(segment.id)?.shift();
        if (old && old.status === callStatus && sameSegment(old.segment, segment)) return old;
        return { segment, status: callStatus, markup: renderAgenticStepActivityItem(segment, run, callStatus, occurrence) };
      });
    });
    const calls = group.calls;
    const hasFailure = calls.some(entry => entry.status === 'failed');
    const tools = new Set(items.map(item => item.segment.tool).filter(Boolean));
    const tool = tools.size === 1 ? tools.values().next().value : '';
    const label = tool === 'terminal' ? '터미널' : tool || '도구 실행';
    const tone = status === 'completed' ? 'good' : 'warning';
    const summary = `<span class="agentic-segment-summary-row">
      <span class="agentic-segment-title">${calls.length ? `${esc(label)} ${esc(calls.length)}건` : '응답 분석'}</span>
      <span class="pill ${escAttr(tone)}">${esc(agenticActivityStatusLabels[status])}</span>
      ${hasFailure && status !== 'failed' ? '<span class="pill danger">실패 있음</span>' : ''}
    </span>`;
    return { id: group.id, status, summary, items };
  }

  function renderAgenticActivityGroup(card) {
    return `
      <section class="agentic-transcript-segment agentic-step-activity-group" data-agentic-activity-group="${escAttr(card.id)}"${card.status === 'running' ? ' data-agentic-segment-live="true"' : ''}>
        <details class="agentic-segment-details agentic-step-activity-details">
          <summary class="agentic-segment-summary">${card.summary}</summary>
          <div class="agentic-step-activity-list">
            ${card.items.map((item) => item.markup).join('')}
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
              <span class="agentic-segment-title">${esc(title)}</span>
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
    const liveSegment = options.liveOutput === true || options.liveThinking === true ||
      (isActive && ['running', 'streaming'].includes(String(segment?.status || '').trim()));
    const title = agenticSegmentTitle(segment);
    const markdownReady = kind === 'assistant_text' && (!isActive || segment.status === 'completed');
    const attrs = `data-agentic-segment-id="${escAttr(segment.id)}" data-agentic-segment-kind="${escAttr(segment.kind)}"${liveSegment ? ' data-agentic-segment-live="true"' : ''}${markdownReady ? ' data-agentic-markdown-ready="true"' : ''}`;
    if (kind === 'image_artifact') {
      return `<div class="agentic-transcript-segment agentic-artifact-host markdown-viewer" ${attrs} data-agentic-artifacts-run-id="${escAttr(runId)}" data-agentic-artifact-workspace-id="${escAttr(agenticRunWorkspaceId(run) || state.agenticWorkspaceId || '')}"></div>`;
    }
    // HTML parsing normalizes literal CRLF. Keep the original text for Markdown, copy and reuse comparisons.
    const textHtml = esc(segment.text || '').replace(/\r/g, '&#13;');
    if (kind === 'user_answers') {
      if (segment.expired) return `<p class="agentic-transcript-segment empty-note" ${attrs}>${textHtml}</p>`;
      return `<article class="agentic-transcript-segment agentic-steered-message" ${attrs}>
        <div class="message-meta"><span class="message-role">사용자 · 질문 답변</span>${renderAgenticInputTime(segment.at)}</div><div class="message-body">${textHtml}</div>
      </article>`;
    }
    if (kind === 'user_steer') {
      const attachments = Number(segment.output?.attachmentCount) || 0;
      return `<article class="agentic-transcript-segment agentic-steered-message" ${attrs}>
        <div class="message-meta"><span class="message-role">사용자 · 스티어링</span>${renderAgenticInputTime(segment.at)}${attachments ? `<span>첨부 ${attachments}개</span>` : ''}</div>
        <div class="message-body">${textHtml}</div>
      </article>`;
    }
    if (kind === 'workspace_memory') {
      return `<p class="agentic-transcript-segment empty-note" ${attrs} role="note">${textHtml}</p>`;
    }
    if (kind === 'reasoning') {
      const streaming = options.liveThinking === true;
      return `
        <article class="agentic-transcript-segment agentic-segment-reasoning" ${attrs}>
          <details class="message-think-details">
            <summary class="message-think-summary">
              <span class="message-think-title" title="${escAttr(title)}">추론 과정</span>
              <span class="message-think-summary-spacer"></span>
              ${streaming ? '<span class="message-think-state">streaming</span>' : ''}
            </summary>
            <div class="message-think-body">
              <div class="message-think-toolbar">
                <span class="message-think-note">이 응답의 추론 내용</span>
              </div>
              <div class="message-think-markdown markdown-viewer" data-agentic-live-thinking="${streaming ? 'true' : 'false'}" data-agentic-segment-markdown="reasoning" data-agentic-live-thinking-run-id="${escAttr(runId)}" data-agentic-segment-run-id="${escAttr(runId)}" data-agentic-segment-id="${escAttr(segment.id)}" data-agentic-reasoning-key="${escAttr(segment.streamKey || '')}">${textHtml}</div>
            </div>
          </details>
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
          <div class="agentic-segment-text">${textHtml}</div>
        </article>
      `;
    }
    const responseTiming = options.responseTiming;
    const timingAttrs = responseTiming
      ? ` data-agentic-answer-at="${escAttr(responseTiming.at)}" data-agentic-answer-elapsed="${escAttr(responseTiming.elapsed)}"` : '';
    return `<article class="agentic-transcript-segment agentic-segment-text" ${attrs}><div class="agentic-live-output markdown-viewer" data-agentic-segment-markdown="assistant" data-agentic-segment-run-id="${escAttr(runId)}" data-agentic-segment-id="${escAttr(segment.id)}" data-agentic-message-key="${escAttr(segment.streamKey || '')}"${timingAttrs} ${options.liveOutput ? 'data-agentic-live-output="true"' : ''}>${textHtml}</div></article>`;
  }

  function renderAgenticTranscriptSegmentsFromRows(segments, run, isActive) {
    const lastSegment = segments.at(-1);
    const liveReasoning = segments.find((segment) => segment.kind === 'reasoning' && segment.streaming);
    const liveOutput = !liveReasoning && lastSegment?.kind === 'assistant_text' && lastSegment.status !== 'completed' ? lastSegment : null;
    const errorGroups = agenticErrorGroups(segments);
    const renderedErrorGroups = new Set();
    const contextRecoveryRowsByStep = new Map();
    const activityGroups = agenticActivityGroups(segments);
    const runLive = isAgenticRunLive(run);
    const responseTiming = runLive ? null : runAnswerTiming(run, agenticRunEventList(run));
    const answerKey = responseTiming?.event ? agenticAssistantMessageKey(responseTiming.event) : '';
    const answerRows = responseTiming ? segments.filter(segment => segment.kind === 'assistant_text' && segment.text?.trim()) : [];
    const answerSegment = (answerKey && answerRows.findLast(segment => segment.streamKey === answerKey)) || answerRows.at(-1);
    segments.forEach((segment) => {
      if (agenticSegmentKind(segment) === 'context_compression') {
        const step = Number(segment?.step || 0) || 0;
        const recoveryRows = contextRecoveryRowsByStep.get(step) || [];
        recoveryRows.push(segment);
        contextRecoveryRowsByStep.set(step, recoveryRows);
      }
    });
    const renderedContextRecoverySteps = new Set();
    const renderedActivityGroups = new Set();
    const renderedRows = [];
    for (const segment of segments) {
      const step = Number(segment?.step || 0) || 0;
      const group = activityGroups.get(segment);
      if (group) {
        if (renderedActivityGroups.has(group)) continue;
        renderedActivityGroups.add(group);
        const statuses = group.calls.map((entry) => entry.status);
        const status = runLive && statuses.includes('waiting_approval') ? 'waiting_approval'
          : statuses.includes('running') || statuses.includes('waiting_approval') ? (runLive ? 'running' : 'interrupted')
          : statuses.includes('interrupted') ? 'interrupted'
          : statuses.includes('declined') ? 'declined' : 'completed';
        renderedRows.push({
          step,
          activityId: group.id,
          status,
          segments: group.entries.flatMap((entry) => entry.segments),
          activityGroup: group
        });
        continue;
      }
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
      renderedRows.push({
        step,
        segments: [segment],
        render: () => renderAgenticTranscriptSegment(segment, run, isActive, {
          liveOutput: isActive && liveOutput?.id === segment.id,
          liveThinking: isActive && liveReasoning?.id === segment.id,
          responseTiming: segment === answerSegment ? responseTiming : null
        })
      });
    }
    const stepGroups = [];
    renderedRows.forEach((row) => {
      const previousGroup = stepGroups[stepGroups.length - 1];
      if (!row.activityId && previousGroup && !previousGroup.activityId && previousGroup.step === row.step) {
        previousGroup.rows.push(row);
        return;
      }
      stepGroups.push({ step: row.step, activityId: row.activityId, rows: [row] });
    });
    const runId = agenticRunIdValue(run);
    const previousGroups = stepRenderCache.get(runId) || [];
    const nextGroups = stepGroups.map((group, index) => {
      const key = group.activityId ? `activity:${group.activityId}` : String(group.step || 0);
      const segments = group.rows.flatMap((row) => row.segments);
      const status = group.activityId ? group.rows[0].status : '';
      const liveId = isActive ? [liveOutput?.id, liveReasoning?.id]
        .find((id) => id && segments.some((segment) => segment.id === id)) || '' : '';
      const previous = previousGroups[index];
      const timingKey = answerSegment && segments.includes(answerSegment)
        ? `${answerSegment.id}:${responseTiming.at}:${responseTiming.elapsed}` : '';
      const unchanged = previous && previous.step === group.step && previous.active === isActive && previous.liveId === liveId && previous.timingKey === timingKey &&
        previous.key === key && previous.status === status &&
        previous.segments.length === segments.length && segments.every((segment, i) => sameSegment(segment, previous.segments[i]));
      if (unchanged) return previous;
      const card = group.activityId ? agenticActivityCard(group.rows[0].activityGroup, run, status,
        previous?.key === key ? previous.card : null) : null;
      const content = card ? '' : group.rows.map((row) => row.render()).join('');
      return { step: group.step, segments, active: isActive, liveId, key, status, timingKey, card, content };
    });
    stepRenderCache.set(runId, nextGroups);
    return nextGroups;
  }

  function transcriptStepMarkup(step) {
    return `<div class="agentic-transcript-step" data-agentic-transcript-step="${escAttr(step.step || '0')}"${step.card ? ` data-agentic-transcript-key="${escAttr(step.key)}"` : ''}>
      ${step.card ? renderAgenticActivityGroup(step.card) : step.content}
    </div>`;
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
    const content = String(thinking || '');
    const segmentKind = String(host.dataset.agenticSegmentMarkdown || (host.dataset.agenticLiveThinking ? 'thinking' : 'segment')).trim() || 'segment';
    renderedMarkdownContent.set(host, content);
    const details = host.closest('.message-think-details');
    if (details && !details.open) {
      // Keep searchable text, but parse hidden reasoning only when it is opened.
      host.textContent = content;
      return false;
    }
    // Keep the plain preview compact until React commits the formatted answer.
    // The viewer receives the original source, including indentation and line endings.
    if (segmentKind === 'assistant' && !host.firstElementChild) {
      const preview = normalizeAgenticAssistantDisplayText(content);
      if (host.textContent !== preview) host.textContent = preview;
    }
    if (markdownViewer()?.renderMarkdown) {
      const runId = String(host.dataset.agenticSegmentRunId || host.dataset.agenticLiveThinkingRunId || 'live').trim() || 'live';
      const segmentId = String(host.dataset.agenticSegmentId || '').trim();
      const answerAt = host.dataset.agenticAnswerAt;
      markdownViewer().renderMarkdown(host, {
        content,
        displayContext: segmentKind === 'assistant' ? 'agentic' : undefined,
        showCopyButton: segmentKind === 'assistant',
        responseTiming: answerAt ? { at: answerAt, label: runClockLabel(answerAt),
          title: formatTime(answerAt), elapsed: host.dataset.agenticAnswerElapsed } : undefined,
        preserveScroll: false,
        emptyText: '',
        messageKey: `agentic-${segmentKind}-${runId}${segmentId ? `-${segmentId}` : ''}`
      });
      return true;
    }
    if (segmentKind !== 'assistant') host.textContent = content;
    return false;
  }

  function renderAgenticLiveThinkingMarkdownHosts(root) {
    if (!root) return;
    includingRoot(root, '[data-agentic-transcript-run-id]').forEach((host) => {
      const steps = stepRenderCache.get(host.dataset.agenticTranscriptRunId);
      if (steps) Array.from<HTMLElement>(host.children).forEach((node, index) => renderedSteps.set(node, steps[index]));
    });
    const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const segmentCacheByRunId = new Map();
    const resolveSegment = (runId, segmentId) => {
      const run = runs.find((row) => agenticRunIdValue(row) === runId) || activeAgenticRun();
      const resolvedRunId = agenticRunIdValue(run, runId || 'active');
      if (!segmentCacheByRunId.has(resolvedRunId)) {
        segmentCacheByRunId.set(resolvedRunId, new Map(agenticRunTranscriptSegments(run, { active: isAgenticRunLive(run) })
          .map((segment) => [String(segment.id || ''), segment])));
      }
      return { run, segment: segmentCacheByRunId.get(resolvedRunId).get(segmentId) };
    };
    includingRoot(root, '[data-agentic-live-thinking], [data-agentic-segment-markdown]').forEach((host) => {
      if (host.closest('[data-agentic-preserved-render="true"]')) return;
      const runId = String(host.dataset.agenticSegmentRunId || host.dataset.agenticLiveThinkingRunId || '').trim();
      const segmentId = String(host.dataset.agenticSegmentId || '').trim();
      const { run, segment } = resolveSegment(runId, segmentId);
      const fallback = host.dataset.agenticLiveThinking != null ? agenticRunThinkingText(run) : String(host.textContent || '');
      const content = segment ? String(segment.text || '') : fallback;
      const livePlain = isAgenticRunLive(run) && (
        host.dataset.agenticLiveOutput === 'true' ||
        host.dataset.agenticLiveThinking === 'true'
      );
      if (livePlain) {
        if (markdownViewer()?.unmountMarkdown) {
          markdownViewer().unmountMarkdown(host);
        }
        host.dataset.agenticLivePlain = 'true';
        const displayContent = host.dataset.agenticLiveOutput === 'true' ? resetAgenticLiveAssistantText(host, content) : content;
        if (String(host.textContent || '') !== displayContent) host.textContent = displayContent;
        return;
      }
      renderAgenticThinkingMarkdownHost(host, content);
    });
    if (typeof markdownViewer()?.renderArtifacts === 'function') {
      includingRoot(root, '[data-agentic-artifacts-run-id]').forEach((host) => {
        const runId = host.dataset.agenticArtifactsRunId;
        const workspaceId = host.dataset.agenticArtifactWorkspaceId;
        const { segment } = resolveSegment(runId, host.dataset.agenticSegmentId);
        if (!segment?.artifact) return;
        const artifact = segment.artifact;
        const previous = renderedArtifacts.get(host);
        const keys = Object.keys(artifact);
        if (previous && keys.length === Object.keys(previous).length && keys.every((key) => artifact[key] === previous[key])) return;
        renderedArtifacts.set(host, artifact);
        markdownViewer().renderArtifacts(host, {
          artifacts: [artifact],
          resourceContext: { type: 'agentic-workspace', workspaceId, runId }
        });
      });
    }
  }

  function findAgenticLiveThinkingHost(box, run, event) {
    if (!box) return null;
    const hosts = [...box.querySelectorAll('[data-agentic-segment-markdown="reasoning"]')];
    if (event) {
      const key = agenticAssistantMessageKey(event) || 'run';
      return hosts.find((host) => host.dataset.agenticSegmentRunId === agenticRunIdValue(run) &&
        host.dataset.agenticReasoningKey === key && host.dataset.agenticLiveThinking === 'true') || null;
    }
    const latest = agenticLatestReasoningSegment(run);
    if (!latest) return null;
    return hosts
      .find((host) => host.dataset.agenticSegmentId === latest.id &&
        host.dataset.agenticReasoningKey === latest.streamKey && host.dataset.agenticLiveThinking === 'true') || null;
  }

  function renderAgenticInputTime(timestamp) {
    if (timestamp == null) return '';
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return '';
    return `<time data-agentic-input-time datetime="${date.toISOString()}" title="${escAttr(formatTime(timestamp))}">${esc(runClockLabel(timestamp))}</time>`;
  }

  function renderAgenticConversationRun(run, activeRunId, includeSteps = true) {
    const runId = agenticRunIdValue(run, 'pending');
    const prompt = String(run?.prompt || run?.task || '').trim();
    const status = String(run?.status || '').trim().toLowerCase();
    const time = runStartedAt(run);
    const isActive = runId === activeRunId && (isAgenticRunLive(run) || status === 'waiting_approval');
    const segments = agenticRunTranscriptSegments(run, { active: isActive });
    const steps = renderAgenticTranscriptSegmentsFromRows(segments, run, isActive);
    const approvalHtml = runId === activeRunId ? renderOutputApprovalPanel(run, state.agenticApprovals) : '';
    const outcomeHtml = runId === activeRunId && typeof renderOutcome === 'function'
      ? renderOutcome(run)
      : '';
    const renderAssistant = isActive || segments.length > 0 || Boolean(approvalHtml) || Boolean(outcomeHtml);
    return `
      ${prompt ? `
        <article class="message user" data-agentic-run-message-id="${escAttr(runId)}" data-agentic-run-message-role="user">
          <span class="message-meta"><span class="message-role">사용자</span>${renderAgenticInputTime(time)}</span>
          <div class="message-body">${esc(prompt)}</div>
        </article>
      ` : ''}
      ${renderAssistant ? `<article class="message assistant" data-agentic-run-message-id="${escAttr(runId)}" data-agentic-run-message-role="assistant" ${isActive ? `data-agentic-live-run-id="${escAttr(runId)}"` : ''}>
        <span class="message-meta">
          <span class="message-role" title="${escAttr(formatTime(run?.updatedAt || run?.completedAt || time))}">Agentic</span>
          ${run.model ? `<span data-agentic-response-model title="${escAttr(run.model)}">${esc(run.model)}</span>` : ''}
          ${isActive ? '<span class="message-streaming">스트리밍</span>' : ''}
        </span>
        <div class="message-body">
          ${isActive && !segments.length ? '<p class="empty-note agentic-live-placeholder" data-agentic-live-placeholder>출력을 기다리는 중입니다...</p>' : ''}
          <div class="agentic-transcript" data-agentic-transcript-run-id="${escAttr(runId)}">
            ${includeSteps ? steps.map(transcriptStepMarkup).join('') : ''}
          </div>
          ${approvalHtml}
        </div>
      </article>` : ''}
      ${outcomeHtml ? `<div class="agentic-outcome-message" data-agentic-run-message-id="${escAttr(runId)}" data-agentic-run-message-role="outcome">${outcomeHtml}</div>` : ''}
    `;
  }

  function agenticRunMessageNodes(box, runId) {
    const id = String(runId || '').trim();
    if (!box || !id) return [];
    return [...box.children]
      .filter((node) => String(node.dataset.agenticRunMessageId || '') === id);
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
      const currentSegment = currentById.get(segmentId);
      if (!currentSegment || currentSegment.dataset.agenticSegmentKind !== segmentKind) return;
      if (segmentKind === 'image_artifact') {
        if (currentSegment.dataset.agenticArtifactWorkspaceId !== nextSegment.dataset.agenticArtifactWorkspaceId) return;
        nextSegment.replaceWith(currentSegment);
        return;
      }
      if (!['assistant_text', 'reasoning'].includes(segmentKind)) return;
      const hostSelector = segmentKind === 'reasoning'
        ? '[data-agentic-segment-markdown="reasoning"]'
        : '[data-agentic-segment-markdown="assistant"]';
      const currentHost = currentSegment.querySelector(hostSelector);
      const nextHost = nextSegment.querySelector(hostSelector);
      if (!currentHost || !nextHost) return;
      const nextContent = String(nextHost.textContent || '');
      if (currentHost.dataset.agenticLivePlain !== 'true') {
        if (nextHost.dataset.agenticLiveThinking === 'true' || nextHost.dataset.agenticLiveOutput === 'true' ||
          currentHost.dataset.agenticAnswerAt !== nextHost.dataset.agenticAnswerAt ||
          currentHost.dataset.agenticAnswerElapsed !== nextHost.dataset.agenticAnswerElapsed ||
          renderedMarkdownContent.get(currentHost) !== nextContent) return;
        currentSegment.dataset.agenticPreservedRender = 'true';
        nextSegment.replaceWith(currentSegment);
        preservedSegments.push(currentSegment);
        return;
      }
      if (!preservePlain || nextSegment.dataset.agenticMarkdownReady === 'true') return;
      const displayContent = segmentKind === 'assistant_text' ? resetAgenticLiveAssistantText(currentHost, nextContent) : nextContent;
      if (String(currentHost.textContent || '') !== displayContent) return;
      if (segmentKind === 'reasoning' && nextHost.dataset.agenticLiveThinking !== 'true') return;

      if (segmentKind === 'reasoning') {
        const liveThinking = nextHost.dataset.agenticLiveThinking === 'true';
        currentHost.dataset.agenticReasoningKey = nextHost.dataset.agenticReasoningKey || '';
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
    const segment = kind === 'reasoning' ? segments.find((row) => row.kind === 'reasoning') : segments.at(-1);
    if (agenticSegmentKind(segment) !== kind || (kind === 'assistant_text' && segment.status === 'completed')) return null;
    const transcriptHost = [...box.querySelectorAll('[data-agentic-transcript-run-id]')]
      .find((node) => String(node.getAttribute('data-agentic-transcript-run-id') || '') === runId) || null;
    if (!transcriptHost) return null;
    const step = Number(segment?.step || 0) || 0;
    const template = document.createElement('template');
    template.innerHTML = renderAgenticTranscriptSegment(segment, run, true, {
      liveOutput: kind === 'assistant_text',
      liveThinking: kind === 'reasoning'
    }).trim();
    const nextNode = template.content.firstElementChild;
    if (!nextNode) return null;
    const currentNode = [...transcriptHost.querySelectorAll('.agentic-transcript-step > [data-agentic-segment-id]')]
      .find((node) => node.dataset.agenticSegmentId === segment.id) || null;
    if (currentNode) {
      const currentDetails = currentNode.querySelector('.message-think-details');
      const nextDetails = nextNode.querySelector('.message-think-details');
      if (currentDetails && nextDetails) nextDetails.open = currentDetails.open;
      guardAgenticReplacementHeight(currentNode, nextNode, 3, { persistent: true });
      unmountAgenticLiveThinkingMarkdownHosts(currentNode);
      currentNode.replaceWith(nextNode);
    } else {
      let stepHost = transcriptHost.lastElementChild;
      if (stepHost?.getAttribute('data-agentic-transcript-step') !== String(step) || stepHost.hasAttribute('data-agentic-transcript-key')) {
        stepHost = document.createElement('div');
        stepHost.className = 'agentic-transcript-step';
        stepHost.setAttribute('data-agentic-transcript-step', String(step));
        transcriptHost.appendChild(stepHost);
      }
      stepHost.appendChild(nextNode);
    }
    renderedSteps.delete(nextNode.closest('[data-agentic-transcript-step]'));
    renderAgenticLiveThinkingMarkdownHosts(nextNode);
    const liveHost = kind === 'reasoning'
      ? nextNode.querySelector('[data-agentic-live-thinking="true"]')
      : nextNode.querySelector('[data-agentic-live-output="true"]');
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
      let stepHost = transcriptHost.lastElementChild;
      if (stepHost?.dataset.agenticTranscriptKey || stepHost?.dataset.agenticTranscriptStep !== String(numericStep)) stepHost = null;
      if (!stepHost) {
        stepHost = document.createElement('div');
        stepHost.className = 'agentic-transcript-step';
        stepHost.setAttribute('data-agentic-transcript-step', String(numericStep));
        transcriptHost.appendChild(stepHost);
      }
      stepHost.appendChild(nextNode);
    }
    const details = nextNode.querySelector('details');
    renderedSteps.delete(nextNode.closest('[data-agentic-transcript-step]'));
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

  function syncRunSibling(anchor, current, next, before = false) {
    if (current?.isEqualNode(next)) return;
    if (!next) current?.remove();
    else if (current) current.replaceWith(next);
    else if (before) anchor.before(next);
    else anchor.after(next);
  }

  function patchActivityCard(stepNode, previous, card, template) {
    const group = stepNode?.firstElementChild;
    const details = group?.firstElementChild;
    const list = details?.querySelector('.agentic-step-activity-list');
    if (!previous || !card || group?.dataset.agenticActivityGroup !== card.id || list?.children.length !== previous.items.length) return false;
    if (previous.summary !== card.summary) details.querySelector('summary').innerHTML = card.summary;
    if (previous.status !== card.status) {
      if (card.status === 'running') group.dataset.agenticSegmentLive = 'true';
      else delete group.dataset.agenticSegmentLive;
    }
    const nodes = new Map<object, HTMLElement>(previous.items.map((item, index) => [item, list.children[index]]));
    const retained = new Set(card.items);
    for (const [item, node] of nodes) {
      if (!retained.has(item)) node.remove();
    }
    let cursor = list.firstElementChild;
    for (const item of card.items) {
      let node = nodes.get(item);
      if (!node) {
        template.innerHTML = item.markup;
        node = template.content.firstElementChild;
        if (details.open) hydrateAgenticLazyCodeHosts(node);
      }
      if (node !== cursor) list.insertBefore(node, cursor);
      cursor = node.nextElementSibling;
    }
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
    const previousScrollTop = shouldStickToBottom ? 0 : Number(scrollEl?.scrollTop ?? state.agenticScrollTop ?? 0);
    // The empty transcript uses a React root; release it before inserting manual run nodes.
    if (!box.querySelector('[data-agentic-run-message-id]')) markdownViewer()?.unmountConversation?.(box);
    const scrollMutationGuardToken = beginAgenticScrollMutationGuard();
    const currentNodes = agenticRunMessageNodes(box, runId);
    const currentAssistant = currentNodes.find((node) => node.dataset.agenticRunMessageRole === 'assistant');
    const currentTranscript = currentAssistant?.querySelector('[data-agentic-transcript-run-id]');
    const template = document.createElement('template');
    template.innerHTML = renderAgenticConversationRun(run, agenticRunIdValue(activeRun, 'pending'), !currentTranscript).trim();
    const nextNodes = [...template.content.children];
    if (!nextNodes.length) return false;
    const nextAssistant = nextNodes.find((node) => String(node.dataset.agenticRunMessageRole || '') === 'assistant');
    const runIsLive = isAgenticRunLive(run);
    const nextTranscript = nextAssistant?.querySelector('[data-agentic-transcript-run-id]');
    if (currentTranscript && nextTranscript) {
      // Keep settled steps connected. Moving every historical React root through
      // a detached template triggers layout/ResizeObserver work even if reused.
      const existingSteps = rowsByKey(currentTranscript.children,
        (node) => node.dataset.agenticTranscriptKey || node.dataset.agenticTranscriptStep);
      let cursor = currentTranscript.firstElementChild;
      const stepTemplate = document.createElement('template');
      for (const step of stepRenderCache.get(runId)) {
        const currentStep = existingSteps.get(step.key)?.shift();
        const previous = currentStep && renderedSteps.get(currentStep);
        if (previous && (previous === step || (step.card
          ? patchActivityCard(currentStep, previous.card, step.card, stepTemplate)
          : previous.content === step.content))) {
          if (currentStep !== cursor) currentTranscript.insertBefore(currentStep, cursor);
          if (previous !== step) {
            if (previous.step !== step.step) currentStep.dataset.agenticTranscriptStep = String(step.step || 0);
            renderedSteps.set(currentStep, step);
            if (!step.card) currentStep.querySelectorAll('details[open]').forEach(hydrateAgenticLazyCodeHosts);
          }
          cursor = currentStep.nextElementSibling;
          continue;
        }
        stepTemplate.innerHTML = transcriptStepMarkup(step);
        const nextStep = stepTemplate.content.firstElementChild;
        renderedSteps.set(nextStep, step);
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
      }
      existingSteps.forEach((steps) => steps.forEach((step) => {
        unmountAgenticLiveThinkingMarkdownHosts(step);
        step.remove();
      }));
      syncRunSibling(currentTranscript, currentTranscript.previousElementSibling, nextTranscript.previousElementSibling, true);
      syncRunSibling(currentTranscript, currentTranscript.nextElementSibling, nextTranscript.nextElementSibling);
      const meta = currentAssistant.querySelector('.message-meta');
      const nextMeta = nextAssistant.querySelector('.message-meta');
      if (!meta.isEqualNode(nextMeta)) meta.replaceWith(nextMeta);
      if (currentAssistant.dataset.agenticLiveRunId !== nextAssistant.dataset.agenticLiveRunId) {
        if (nextAssistant.hasAttribute('data-agentic-live-run-id')) currentAssistant.dataset.agenticLiveRunId = runId;
        else delete currentAssistant.dataset.agenticLiveRunId;
      }
      for (const role of ['user', 'outcome']) {
        const current = currentNodes.find((node) => node.dataset.agenticRunMessageRole === role);
        const next = nextNodes.find((node) => node.dataset.agenticRunMessageRole === role);
        syncRunSibling(currentAssistant, current, next, role === 'user');
      }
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
    if (id === (state.agenticRunId || state.agenticSelectedRunId)) cancelPendingMessagesRender();
    // Late run callbacks may target history outside the currently displayed conversation.
    const run = agenticConversationRuns()
      .find((row) => agenticRunIdValue(row) === id);
    const box = document.getElementById('agenticMessages');
    return renderAgenticRunMessagesInPlace(box, run, activeAgenticRun());
  }

  function renderAgenticLiveMessages(box, activeRun) {
    const activeRunId = agenticRunIdValue(activeRun, 'pending');
    const rows = agenticConversationRuns();
    const openIds = new Map();
    box.querySelectorAll('[data-agentic-transcript-run-id]').forEach((node) => {
      const opened = node.querySelectorAll('[data-agentic-activity-group] > details[open], .agentic-segment-reasoning > details[open]');
      if (opened.length) openIds.set(node.dataset.agenticTranscriptRunId, new Set(Array.from(opened, detailsKey)));
    });
    resetAgenticLazyCodeRegistry();
    unmountAgenticLiveThinkingMarkdownHosts(box);
    box.innerHTML = rows.length
      ? rows.map((run) => renderAgenticConversationRun(run, activeRunId)).join('')
      : '<p class="empty-note">workspace를 선택하고 작업을 입력한 뒤 agent를 실행하세요.</p>';
    renderAgenticLiveThinkingMarkdownHosts(box);
    if (openIds.size) {
      box.querySelectorAll('[data-agentic-transcript-run-id]').forEach((node) => {
        const keys = openIds.get(node.dataset.agenticTranscriptRunId);
        if (!keys) return;
        node.querySelectorAll('[data-agentic-activity-group] > details, .agentic-segment-reasoning > details').forEach((details) => {
          if (!keys.has(detailsKey(details))) return;
          details.open = true;
          if (details.matches('.message-think-details')) renderAgenticLiveThinkingMarkdownHosts(details);
          hydrateAgenticLazyCodeHosts(details);
        });
      });
    }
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
    cancelPendingMessagesRender();
    const box = document.getElementById('agenticMessages');
    if (!box) return;
    renderedThreadScrollKey = threadScrollKey();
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
            const roleName = role === 'user' ? '사용자' : 'Agentic';
            const streaming = message.streaming ? '<span class="message-streaming">스트리밍</span>' : '';
            return `
              <article class="message ${role}">
                <span class="message-meta"><span class="message-role" title="${escAttr(formatTime(message.created_at))}">${roleName}</span>${streaming}</span>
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
    pendingThreadScrollTop = undefined;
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
    if (!el || el.clientHeight === 0) return;
    if (pinned) pendingThreadScrollTop = undefined;
    if (pendingThreadScrollTop !== undefined) return;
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

  function threadScrollKey() {
    return state.agenticWorkspaceId && state.agenticThreadId
      ? JSON.stringify([state.agenticWorkspaceId, state.agenticThreadId]) : '';
  }

  function captureThreadScroll() {
    const key = threadScrollKey();
    if (!key) return;
    if (state.agenticPinnedToBottom) {
      threadScrollTops.delete(key);
      return;
    }
    const box = document.getElementById('agenticMessages');
    // The outgoing box can still be empty between a thread switch and its restore frame.
    const useBox = box?.clientHeight > 0 && !agenticScrollMutationGuardActive && (!renderedThreadScrollKey || renderedThreadScrollKey === key);
    threadScrollTops.set(key, pendingThreadScrollTop ?? Number((useBox ? box.scrollTop : state.agenticScrollTop) || 0));
  }

  function restoreThreadScroll() {
    resetAgenticOutputScrollState(threadScrollTops.get(threadScrollKey()));
  }

  function resetAgenticOutputScrollState(scrollTop?: number) {
    pendingThreadScrollTop = scrollTop;
    agenticScrollMutationGuardToken += 1;
    agenticScrollMutationGuardActive = false;
    state.agenticPinnedToBottom = scrollTop === undefined;
    state.agenticScrollTop = scrollTop ?? 0;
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
    if (!scrollEl || scrollEl.isConnected === false || scrollEl.clientHeight === 0) return;
    const programmatic = isAgenticProgrammaticScroll(scrollEl);
    const explicitUserScroll = !programmatic && hasAgenticUserScrollIntent();
    if ((agenticScrollMutationGuardActive || pendingThreadScrollTop !== undefined) && !explicitUserScroll) return;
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

  function restoreReaderScroll(el, top) {
    if (el.clientHeight === 0) return;
    const targetTop = Math.max(0, Math.min(top, scrollMaxTop(el)));
    markAgenticProgrammaticScroll(el, targetTop);
    restoreScrollablePosition(el, targetTop);
    // Markdown can grow after the shell has mounted. Keep the saved position until it fits.
    if (targetTop === pendingThreadScrollTop) pendingThreadScrollTop = undefined;
    syncAgenticOutputScrollAfterRender(el, false);
  }

  function restoreAgenticOutputAfterMutation(scrollEl, options = {}) {
    if (!scrollEl) return;
    const shouldStickToBottom = Boolean(options.shouldStickToBottom);
    const previousScrollTop = pendingThreadScrollTop ?? Number(options.previousScrollTop || 0);
    const scheduledUserScrollToken = state.agenticUserScrollToken;
    const frameCount = Math.max(1, Math.min(12, Number(options.frameCount || 2)));
    const scrollMutationGuardToken = Number(options.scrollMutationGuardToken || beginAgenticScrollMutationGuard());
    let restorePass = 0;
    const restoreToken = state.agenticScrollRestoreToken + 1;
    state.agenticScrollRestoreToken = restoreToken;
    if (shouldStickToBottom && state.agenticUserScrollToken === scheduledUserScrollToken) {
      pinAgenticOutputToBottom(scrollEl);
    } else if (pendingThreadScrollTop !== undefined) {
      restoreReaderScroll(scrollEl, pendingThreadScrollTop);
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
        restoreReaderScroll(target, previousScrollTop);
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
      scrollEl.addEventListener('markdown:fragment-navigate', () => {
        markAgenticUserScrollIntent();
        syncAgenticOutputScrollAfterRender(scrollEl, false);
      });
      scrollEl.addEventListener('scroll', () => rememberAgenticOutputScroll(scrollEl), { passive: true });
    }
    const jumpButton = document.getElementById('agenticJumpToLatestBtn');
    jumpButton?.addEventListener('click', () => scrollAgenticOutputToBottom(scrollEl));
    if (typeof MutationObserver !== 'undefined') {
      agenticOutputMutationObserver = new MutationObserver(() => {
        if (!state.agenticPinnedToBottom && pendingThreadScrollTop === undefined) return;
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

  function resetAgenticLiveAssistantText(host, source) {
    const streamState = {};
    liveAssistantTextStates.set(host, streamState);
    return normalizeAgenticAssistantDisplayText(source, { streamState });
  }

  function appendAgenticLiveAssistantText(host, value) {
    const textNode = agenticLiveTextNode(host);
    if (!textNode) return false;
    if (!liveAssistantTextStates.has(host)) resetAgenticLiveAssistantText(host, textNode.data);
    const streamState = liveAssistantTextStates.get(host);
    const chunk = normalizeAgenticAssistantDisplayText(value, { streamState });
    if (chunk) textNode.appendData(chunk);
    return true;
  }

  function appendAgenticLiveReasoningText(host, value) {
    const textNode = agenticLiveTextNode(host);
    if (!textNode) return false;
    const chunk = String(value || '');
    if (!chunk) return true;
    textNode.appendData(chunk);
    return true;
  }

  function flushAgenticLiveDeltaPatches() {
    agenticLiveDeltaPatchFrame = 0;
    const patches = [...agenticLiveDeltaPatches.values()];
    agenticLiveDeltaPatches = new Map();
    let patched = false;
    for (const patch of patches) {
      const host = patch.host;
      if (!host?.isConnected || !patch.text) continue;
      renderedSteps.delete(host.closest('[data-agentic-transcript-step]'));
      prepareAgenticLivePlainHost(host);
      if (patch.kind === 'reasoning') {
        appendAgenticLiveReasoningText(host, patch.text);
        agenticLiveThinkingPatchCount += 1;
      } else {
        appendAgenticLiveAssistantText(host, patch.text);
        agenticLiveOutputAppendCount += 1;
      }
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
      } else if (pendingThreadScrollTop !== undefined) {
        restoreReaderScroll(target, pendingThreadScrollTop);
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
    const selector = '[data-agentic-live-output="true"]';
    const messageKey = agenticAssistantMessageKey(options.event);
    let output = box.querySelector(selector);
    let renderedFromState = false;
    let mountedLiveSegment = false;
    if (output && (output.dataset.agenticSegmentRunId !== id || (messageKey && output.dataset.agenticMessageKey !== messageKey))) {
      if (!renderAgenticRunMessagesFromState(id)) return false;
      output = box.querySelector(selector);
      renderedFromState = true;
    }
    if (!output && !renderedFromState && !agenticMessagesRenderFrame) {
      output = mountAgenticLatestLiveSegment(box, run, 'assistant_text');
      renderedFromState = Boolean(output);
      mountedLiveSegment = renderedFromState;
    }
    if (!output && !renderedFromState) {
      if (!renderAgenticRunMessagesFromState(id)) renderAgenticMessages();
      output = box.querySelector(selector);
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
    let output = findAgenticLiveThinkingHost(box, run, options.event);
    let renderedFromState = false;
    let mountedLiveSegment = false;
    if (!output) {
      output = mountAgenticLatestLiveSegment(box, run, 'reasoning');
      renderedFromState = Boolean(output);
      mountedLiveSegment = renderedFromState;
    }
    if (!output) {
      if (!renderAgenticRunMessagesFromState(id)) renderAgenticMessages();
      output = findAgenticLiveThinkingHost(box, run, options.event);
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
    restoreReaderScroll(box, pendingThreadScrollTop ?? previousScrollTop);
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
    captureThreadScroll,
    restoreThreadScroll,
    jumpToResult,
    outputScrollElement: agenticOutputScrollElement,
    revealFindMatches: revealAgenticLazyFindMatches,
    handleLazyDetailsToggle: handleAgenticLazyDetailsToggle,
    bindOutputScroll: bindAgenticOutputScroll,
    snapshotRenderCounters
  };
}

module.exports = { createAgenticTranscriptView };
