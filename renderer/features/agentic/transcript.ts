const { parseSkillCommand, normalizeSkillCommand } = require('../../../src/agentic/skillCommand');
const { completionForRun, completionPresentation } = require('../../../src/agentic/completionStatus');
const { mergeRunStatus } = require('../../../src/agentic/runStatus');
const { agenticEventIpcSequence } = require('../../shared/agentic-events');
const { pendingAgenticUserInput } = require('./user-input');

type TranscriptEvent = {
  event: any;
  type: string;
  index: number;
  step: number;
  callId: string;
  attemptId: string;
  tool: string;
};

function createAgenticTranscript(dependencies: any = {}) {
  const {
    state,
    activeAgenticRun,
    esc,
    escAttr,
    formatBytesCompact,
    formatNumber,
    appendAgenticReasoningChunk,
    clipConversationText,
    agenticEventErrorMessage,
    agenticEventRequiresApproval,
    agenticEventNeedsTranscriptRender,
    agenticEventCanPatchLiveTranscript,
    mergeAgenticEventListsPreservingLocal
  } = dependencies;

  const AGENTIC_COMMAND_LABELS = Object.freeze({
    goal: 'Goal',
    'document-organize': '문서정리',
    plan: '플랜',
    implement: '구현',
    debug: '디버그',
    review: '리뷰',
    delegate: '분담',
    design: '디자인',
    misra: 'MISRA'
  });
  const AGENTIC_COMMAND_TOKENS = Object.freeze({
    goal: '/goal',
    'document-organize': '/문서정리',
    plan: '/plan',
    implement: '/구현',
    debug: '/debug',
    review: '/review',
    delegate: '/delegate',
    design: '/design',
    misra: '/misra'
  });
  const AGENTIC_COMMAND_ALIASES = Object.freeze({
    goal: 'goal',
    '목표': 'goal',
    '문서정리': 'document-organize',
    'document-organize': 'document-organize',
    'doc-organize': 'document-organize',
    plan: 'plan',
    planning: 'plan',
    '계획': 'plan',
    implement: 'implement',
    implementation: 'implement',
    impl: 'implement',
    '구현': 'implement',
    debug: 'debug',
    debugging: 'debug',
    '디버그': 'debug',
    review: 'review',
    '리뷰': 'review',
    delegate: 'delegate',
    delegation: 'delegate',
    '분담': 'delegate',
    design: 'design',
    ui: 'design',
    ux: 'design',
    frontend: 'design',
    'front-end': 'design',
    visual: 'design',
    '디자인': 'design',
    misra: 'misra'
  });

  function canonicalAgenticCommandName(value) {
    const key = String(value || '').trim().toLowerCase();
    return AGENTIC_COMMAND_ALIASES[key] || '';
  }

  function agenticCommandOptions() {
    const descriptions = {
      goal: '목표를 저장해 자동 실행 · /goal clear로 삭제',
      'document-organize': '원문을 보관하고 전체 내용을 여러 Wiki 문서로 작성',
      plan: 'Codex Plan 모드에서 구현 계획 작성',
      implement: '기능 구현과 테스트·검증',
      debug: '오류 재현, 원인 분석과 수정',
      review: '로컬 변경 리뷰 · --base 브랜치 · --commit SHA',
      delegate: '독립적인 작업을 나누어 위임',
      design: '프로젝트 디자인 지침으로 UI 작업',
      misra: 'Airgap Docs MCP의 MISRA 룰북 조회'
    };
    return Object.keys(AGENTIC_COMMAND_TOKENS).map((command) => ({
      id: `command:${command}`,
      kind: 'command',
      command,
      token: AGENTIC_COMMAND_TOKENS[command],
      label: AGENTIC_COMMAND_LABELS[command],
      description: descriptions[command],
      keywords: Object.keys(AGENTIC_COMMAND_ALIASES).filter((alias) => AGENTIC_COMMAND_ALIASES[alias] === command).join(' ')
    }));
  }

  function agenticCommandFromPrompt(value) {
    const skillCommand = parseSkillCommand(value);
    if (skillCommand) return skillCommand;
    const raw = String(value || '');
    const trimmed = raw.trimStart();
    if (!trimmed.startsWith('/')) return null;
    const match = trimmed.match(/^\/([A-Za-z0-9_-]+|[\u3131-\uD79D]+)(?:\s+([\s\S]*))?$/);
    if (!match) return null;
    const command = canonicalAgenticCommandName(match[1]);
    if (!command) return null;
    return {
      command,
      label: AGENTIC_COMMAND_LABELS[command] || command,
      token: `/${match[1]}`,
      prompt: String(match[2] || '').trim()
    };
  }

  function normalizeAgenticCommandForDisplay(value) {
    const skillCommand = normalizeSkillCommand(value);
    if (skillCommand) return skillCommand;
    if (!value) return null;
    if (typeof value === 'string') {
      const command = canonicalAgenticCommandName(value) || String(value || '').trim().toLowerCase();
      if (!AGENTIC_COMMAND_LABELS[command]) return null;
      return {
        command,
        label: AGENTIC_COMMAND_LABELS[command],
        token: AGENTIC_COMMAND_TOKENS[command] || ''
      };
    }
    if (typeof value !== 'object' || Array.isArray(value)) return null;
    const command = canonicalAgenticCommandName(value.command || value.name || value.mode);
    if (!command) return null;
    return {
      ...value,
      command,
      label: AGENTIC_COMMAND_LABELS[command] || command,
      token: value.token || AGENTIC_COMMAND_TOKENS[command] || ''
    };
  }

  function agenticCommandFromRun(run) {
    if (!run || typeof run !== 'object') return null;
    const explicit = normalizeAgenticCommandForDisplay(
      run.agenticCommand ||
      run.agentic_command ||
      run.slashCommand ||
      run.slash_command ||
      run.metadata?.agentic?.command ||
      run.command
    );
    if (explicit) return explicit;
    return agenticCommandFromPrompt(run.prompt || run.task || run.rawPrompt || run.raw_prompt);
  }

  function agenticRunDisplayPrompt(run) {
    if (!run || typeof run !== 'object') return '';
    const prompt = String(run.prompt || run.task || '').trim();
    const parsed = agenticCommandFromPrompt(prompt);
    return parsed ? parsed.prompt : prompt;
  }

  function renderAgenticCommandBadge(run, options: any = {}) {
    const command = normalizeAgenticCommandForDisplay(run) || agenticCommandFromRun(run);
    if (!command) return '';
    const label = command.label || command.command;
    const token = command.token || AGENTIC_COMMAND_TOKENS[command.command] || '';
    const compact = options.compact === true ? ' compact' : '';
    const title = token ? `${label} ${token}` : label;
    return `<span class="agentic-command-badge${compact}" title="${escAttr(title)}">${esc(label)}</span>`;
  }

  function agenticRunTitle(run) {
    if (!run || typeof run !== 'object') return '제목 없는 실행';
    const prompt = agenticRunDisplayPrompt(run);
    if (prompt) return clipConversationText(prompt.replace(/\s+/g, ' '), 86);
    const command = agenticCommandFromRun(run);
    if (command?.label) return `${command.label} 작업`;
    const answer = String(run.finalText || run.summary || '').trim();
    if (answer) return clipConversationText(answer.replace(/\s+/g, ' '), 86);
    return '제목 없는 실행';
  }

  function agenticRunTimeLabel(value) {
    if (!value) return '';
    const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
    if (!Number.isFinite(date.getTime())) return '';
    return date.toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function agenticRunIdValue(run, fallback = '') {
    return String(run?.runId || run?.run_id || fallback || '').trim();
  }

  function agenticRunThreadId(run) {
    return String(run?.threadId || run?.thread_id || '').trim();
  }

  function agenticRunWorkspaceId(run) {
    return String(run?.workspaceId || run?.workspace_id || '').trim();
  }

  function longerAgenticText(primary, fallback) {
    const first = typeof primary === 'string' ? primary : String(primary || '');
    const second = typeof fallback === 'string' ? fallback : String(fallback || '');
    return first.length >= second.length ? first : second;
  }

  function agenticTextLooksTruncated(text) {
    return /\[\.\.\.agentic history truncated:/i.test(String(text || ''));
  }

  function preferredAgenticFinalText(remoteValue, localValue) {
    const remoteText = typeof remoteValue === 'string' ? remoteValue : String(remoteValue || '');
    const localText = typeof localValue === 'string' ? localValue : String(localValue || '');
    if (!remoteText.trim()) return localText;
    if (agenticTextLooksTruncated(remoteText) && localText.length > remoteText.length) return localText;
    return remoteText;
  }

  function agenticRunEventList(run) {
    if (!run || typeof run !== 'object') return [];
    if (Array.isArray(run.agenticEvents)) return run.agenticEvents;
    if (Array.isArray(run.events)) return run.events;
    if (Array.isArray(run.agentic_events)) return run.agentic_events;
    if (Array.isArray(run.agentic_trace?.events)) return run.agentic_trace.events;
    return [];
  }

  function threadHistory(threadId) {
    const inThread = row => agenticRunThreadId(row) === threadId;
    const recent = (state.agenticRuns || []).filter(inThread);
    if (!state.agenticHistoryIndex?.length) return recent;
    const recentIds = new Set(recent.map(row => agenticRunIdValue(row)));
    return recent.concat(state.agenticHistoryIndex.filter(row => inThread(row) && !recentIds.has(agenticRunIdValue(row))));
  }

  function runTime(run) {
    return new Date(run.startedAt || run.started_at || run.createdAt || run.created_at || run.completedAt || run.completed_at).getTime();
  }

  function isLater(left, right) {
    return Number.isFinite(left.time) && Number.isFinite(right.time) && left.time !== right.time
      ? left.time > right.time : left.index < right.index;
  }

  // The history rail passes a snapshot to every row when filtering a project.
  // Traverse that snapshot once, including when thousands of questions match.
  const repliesBySnapshot = new WeakMap();
  function threadReplies(runs, threadId) {
    let threads = repliesBySnapshot.get(runs);
    if (!threads) {
      threads = new Map();
      for (const [index, run] of runs.entries()) {
        const thread = agenticRunThreadId(run);
        if (!thread) continue;
        if (!threads.has(thread)) threads.set(thread, { answered: new Set(), positions: new Map(), latest: null });
        const group = threads.get(thread);
        const id = agenticRunIdValue(run);
        group.positions.set(id, index);
        const evidence = completionForRun({ ...run, events: agenticRunEventList(run) });
        if (evidence?.answeredRunId) group.answered.add(evidence.answeredRunId);
        if (run.status === 'completed' && evidence?.engine === 'codex') {
          const command = agenticCommandFromRun(run);
          const clearedGoal = command?.command === 'goal' && /^(?:clear|삭제)$/i.test(String(command.prompt ?? run.prompt ?? '').trim());
          if (clearedGoal || command?.command === 'review') continue;
          const turn = { id, time: runTime(run), index };
          if (!group.latest || isLater(turn, group.latest)) group.latest = turn;
        }
      }
      repliesBySnapshot.set(runs, threads);
    }
    return threads.get(threadId);
  }

  function agenticCompletionForRun(run, relatedRuns = undefined) {
    const evidence = completionForRun({ ...run, events: agenticRunEventList(run) });
    const threadId = agenticRunThreadId(run);
    const runId = agenticRunIdValue(run);
    if (evidence?.taskStatus !== 'needs_reply' || !threadId || !runId) return evidence;
    const replies = threadReplies(relatedRuns || threadHistory(threadId), threadId);
    // Legacy histories have no explicit acknowledgement, only the next completed native turn.
    const latest = replies?.latest;
    const answered = replies?.answered.has(runId) || (latest && latest.id !== runId &&
      isLater(latest, { time: runTime(run), index: replies.positions.get(runId) ?? -1 }));
    return answered ? { ...evidence, userInput: null, userInputAnswered: true, taskStatus: 'unverified' } : evidence;
  }

  function agenticThreadUserInput(threadId) {
    if (!threadId) return null;
    const relatedRuns = threadHistory(threadId);
    for (const run of relatedRuns) {
      const evidence = agenticCompletionForRun(run, relatedRuns);
      if (evidence?.taskStatus === 'needs_reply') return evidence.userInput;
    }
    return null;
  }

  function normalizeAgenticImageArtifact(value) {
    const artifact = value && typeof value === 'object' ? value : {};
    const relativePath = String(artifact.relativePath || artifact.relative_path || artifact.path || '').trim().replaceAll('\\', '/');
    if (!relativePath || !/\.(?:png|jpe?g|webp|gif)$/i.test(relativePath)) return null;
    const mimeType = String(artifact.mimeType || artifact.mime_type || '').trim().toLowerCase();
    if (mimeType && !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mimeType)) return null;
    const previewDataUrl = String(artifact.previewDataUrl || artifact.preview_data_url || '').trim();
    const safePreviewDataUrl = previewDataUrl.length <= 3 * 1024 * 1024 && /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(previewDataUrl)
      ? previewDataUrl
      : '';
    return {
      id: String(artifact.id || `artifact-${relativePath}`).trim(),
      kind: 'image',
      name: String(artifact.name || relativePath.split('/').pop() || 'image').trim(),
      relativePath,
      mimeType,
      byteSize: Math.max(0, Number(artifact.byteSize ?? artifact.byte_size ?? artifact.size ?? 0) || 0),
      sha256: String(artifact.sha256 || '').trim(),
      updatedAt: String(artifact.updatedAt || artifact.updated_at || '').trim(),
      ...(safePreviewDataUrl ? { previewDataUrl: safePreviewDataUrl } : {})
    };
  }

  function allRequestedApprovalsResolved(events) {
    const pending = new Set();
    let resolved = false;
    for (const event of events) {
      const id = event.output?.approvalId || event.output?.approval_id;
      if (!id) continue;
      if (agenticEventRequiresApproval(event)) pending.add(id);
      else if (event.type === 'approval_resolved' && pending.delete(id)) resolved = true;
    }
    return resolved && !pending.size;
  }

  function sparseSnapshotSuffix(remote, local, remoteEvents, localEvents, observedEvents) {
    const start = Number(local.receivedFromSequence || 0);
    const through = Number(remote.lastSequence || remote.last_sequence || 0);
    if (!start || !through) return null;
    const observed = observedEvents || (start > through ? localEvents : null);
    if (!observed) return null;
    const suffix = observed.filter(event => agenticEventIpcSequence(event) > through);
    const available = new Set([...remoteEvents, ...suffix].map(agenticEventIpcSequence));
    // A partial archive may lack events already seen here. Keep the local history in that case.
    return [...localEvents, ...observed].every(event => {
      const sequence = agenticEventIpcSequence(event);
      return sequence > 0 && available.has(sequence);
    }) ? suffix : null;
  }

  function replaySnapshotText(events, output = undefined, thinking = undefined) {
    for (const event of events) {
      if (event?.type === 'model_attempt_superseded') {
        const end = event.output || {};
        if (output !== undefined && Number.isFinite(end.liveOutputChars)) output = output.slice(0, Math.max(0, end.liveOutputChars));
        if (thinking !== undefined && Number.isFinite(end.liveThinkingChars)) thinking = thinking.slice(0, Math.max(0, end.liveThinkingChars));
      } else if (['text_delta', 'step_text_delta', 'section_delta'].includes(event?.type)) {
        output = (output ?? '') + String(event.text || event.delta || '');
      } else if (event?.reasoning || event?.type === 'reasoning_delta') {
        thinking = (thinking ?? '') + String(event.reasoning || event.reasoning_delta || event.reasoning_content || event.delta || '');
      }
    }
    return { output, thinking };
  }

  function mergeAgenticRunPreservingLocal(refreshed, local, observedEvents = null) {
    if (!local || typeof local !== 'object') return refreshed;
    const remote = refreshed && typeof refreshed === 'object' ? refreshed : {};
    const localEvents = agenticRunEventList(local);
    const remoteEvents = agenticRunEventList(remote);
    const suffix = sparseSnapshotSuffix(remote, local, remoteEvents, localEvents, observedEvents);
    const mergedEvents = suffix ? mergeAgenticEventListsPreservingLocal([], [...remoteEvents, ...suffix])
      : mergeAgenticEventListsPreservingLocal(localEvents, remoteEvents);
    const liveOutput = String(local.liveOutput || local.live_output || '').trim();
    const liveThinking = String(local.liveThinking || local.live_thinking || local.thinking || local.reasoning || '').trim();
    const remoteLiveOutput = String(remote.liveOutput || remote.live_output || '').trim();
    const remoteLiveThinking = String(remote.liveThinking || remote.live_thinking || remote.thinking || remote.reasoning || '').trim();
    const remoteFinalText = String(remote.finalText || remote.final_text || remote.answer || remote.result || '').trim();
    const localFinalText = String(local.finalText || local.final_text || '').trim();
    const merged = {
      ...local,
      ...remote,
      ...mergeRunStatus(local, remote)
    };
    const localStatus = String(local.status || '').trim().toLowerCase();
    const remoteStatus = String(remote.status || '').trim().toLowerCase();
    const terminalStatuses = new Set(['completed', 'failed', 'cancelled', 'canceled', 'rejected', 'waiting_approval']);
    const resumed = localStatus === 'waiting_approval' && remoteStatus === 'running' && !(local.completedAt || local.completed_at) &&
      remoteEvents.some(event => event?.type === 'approval_resolved') && allRequestedApprovalsResolved(mergedEvents);
    if (terminalStatuses.has(localStatus) && !terminalStatuses.has(remoteStatus) && !resumed) {
      Object.assign(merged, mergeRunStatus({}, local));
      merged.completedAt = local.completedAt || local.completed_at || merged.completedAt;
    }
    if (!agenticRunThreadId(merged) && agenticRunThreadId(local)) {
      merged.threadId = agenticRunThreadId(local);
      merged.thread_id = agenticRunThreadId(local);
    }
    if (!String(merged.workspaceId || merged.workspace_id || '').trim() && String(local.workspaceId || local.workspace_id || '').trim()) {
      merged.workspaceId = local.workspaceId || local.workspace_id;
      merged.workspace_id = local.workspace_id || local.workspaceId;
    }
    if (mergedEvents.length) {
      merged.agenticEvents = mergedEvents;
      delete merged.events;
      delete merged.agentic_events;
    }
    merged.lastSequence = Math.max(
      0,
      Number(local.lastSequence || local.last_sequence || 0) || 0,
      Number(remote.lastSequence || remote.last_sequence || 0) || 0
    );
    if (liveOutput || remoteLiveOutput) {
      merged.liveOutput = longerAgenticText(remote.liveOutput || remote.live_output || '', local.liveOutput || local.live_output || '');
      merged.live_output = merged.liveOutput;
    }
    if (liveThinking || remoteLiveThinking) {
      merged.liveThinking = longerAgenticText(
        remote.liveThinking || remote.live_thinking || remote.thinking || remote.reasoning || '',
        local.liveThinking || local.live_thinking || local.thinking || local.reasoning || ''
      );
      merged.live_thinking = merged.liveThinking;
    }
    if (suffix) {
      const output = remote.liveOutput ?? remote.live_output;
      const thinking = remote.liveThinking ?? remote.live_thinking ?? remote.thinking ?? remote.reasoning;
      const archived = output == null || thinking == null ? replaySnapshotText(remoteEvents) : null;
      const replayed = replaySnapshotText(suffix, output ?? archived?.output, thinking ?? archived?.thinking);
      if (replayed.output !== undefined) merged.liveOutput = merged.live_output = replayed.output;
      if (replayed.thinking !== undefined) merged.liveThinking = merged.live_thinking = replayed.thinking;
    }
    if (remoteFinalText || localFinalText) {
      merged.finalText = preferredAgenticFinalText(remote.finalText || remote.final_text || remote.answer || remote.result || '', local.finalText || local.final_text || '');
      merged.final_text = merged.finalText;
    }
    const remoteErrorDetails = remote.errorDetails || remote.error_details || null;
    const localErrorDetails = local.errorDetails || local.error_details || null;
    if (!remoteErrorDetails && localErrorDetails) {
      merged.errorDetails = localErrorDetails;
      merged.error_details = localErrorDetails;
    }
    return merged;
  }

  function agenticTranscriptSegmentId(runId, step, kind, key) {
    const safeRunId = String(runId || 'run').trim() || 'run';
    const safeStep = Number(step || 0) || 0;
    const safeKind = String(kind || 'segment').trim() || 'segment';
    const safeKey = String(key || '').trim() || '0';
    return `${safeRunId}:${safeStep}:${safeKind}:${safeKey}`;
  }

  function agenticSegmentAppendText(segment, chunk) {
    const text = String(chunk || '');
    if (!segment || !text) return segment;
    const previous = String(segment.text || '');
    segment.text = (String(segment.kind || '') === 'reasoning'
      ? appendAgenticReasoningChunk(previous, text)
      : `${previous}${text}`);
    return segment;
  }

  const segmentIndexes = new WeakMap();
  const transcriptCache = new WeakMap();

  function indexedSegment(segments, id) {
    let index = segmentIndexes.get(segments);
    if (!index) {
      index = { length: 0, byId: new Map() };
      segmentIndexes.set(segments, index);
    }
    while (index.length < segments.length) {
      const segment = segments[index.length++];
      if (!index.byId.has(segment.id)) index.byId.set(segment.id, segment);
    }
    return index.byId.get(id);
  }

  function agenticAppendSegmentText(segments, runId, step, kind, key, chunk, extra = {}) {
    const id = agenticTranscriptSegmentId(runId, step, kind, key);
    let segment = indexedSegment(segments, id);
    if (!segment) {
      segment = {
        id,
        kind,
        step: Number(step || 0) || 0,
        text: '',
        ...extra
      };
      segments.push(segment);
    } else {
      Object.assign(segment, extra);
    }
    return agenticSegmentAppendText(segment, chunk);
  }

  function agenticMergeSegmentObject(previous, next) {
    if (previous && typeof previous === 'object' && next && typeof next === 'object' && !Array.isArray(previous) && !Array.isArray(next)) {
      return {
        ...previous,
        ...next,
        argumentsPreview: `${String(previous.argumentsPreview || '')}${String(next.argumentsDelta || next.argumentsPreview || '')}`.slice(-1200)
      };
    }
    return next == null ? previous : next;
  }

  function agenticUpsertSegment(segments, segment) {
    const id = String(segment?.id || '').trim();
    if (!id) {
      segments.push(segment);
      return segment;
    }
    const existing = indexedSegment(segments, id);
    if (!existing) {
      segments.push(segment);
      return segment;
    }
    const input = agenticMergeSegmentObject(existing.input, segment.input);
    const output = agenticMergeSegmentObject(existing.output, segment.output);
    Object.assign(existing, {
      ...segment,
      input,
      output,
      text: segment.text || existing.text
    });
    return existing;
  }

  function agenticSegmentTextFromEvent(event) {
    const text = String(event?.text || event?.delta || event?.message || '').trim();
    if (text) return text;
    const output = event?.output && typeof event.output === 'object' ? event.output : {};
    return String(output.message || output.error || output.reason || '').trim();
  }

  function settleAgenticMessage(parts, text) {
    // An image can split one message into several rows. Keep matching text on
    // each side of the image and place the correction in the first changed row.
    let first = 0;
    let last = parts.length - 1;
    let start = 0;
    let end = text.length;
    while (first < last && text.startsWith(parts[first].text, start)) {
      start += parts[first].text.length;
      first++;
    }
    while (last > first && end - parts[last].text.length >= start && text.endsWith(parts[last].text, end)) {
      end -= parts[last].text.length;
      last--;
    }
    parts[first].text = text.slice(start, end);
    for (let index = first + 1; index <= last; index++) parts[index].text = '';
    for (const part of parts) {
      part.status = 'completed';
      part.streaming = false;
    }
  }

  function reconcileLegacyAgenticFinal(segments, partsByMessage, text, step?) {
    const latest = segments.filter(row => row.kind === 'assistant_text' && (step == null || row.step === step)).at(-1);
    if (latest) {
      const parts = partsByMessage.get(latest.streamKey) || [latest];
      const previous = parts.map(part => part.text).join('');
      // Older records have no item completion ID. Only amend the latest
      // message when it is a prefix or differs solely in Markdown whitespace.
      if (previous === text || (previous.trim() && (text.startsWith(previous) ||
        previous.trim().replace(/\s+/g, ' ') === text.trim().replace(/\s+/g, ' ')))) {
        settleAgenticMessage(parts, text);
        return true;
      }
    }
    return segments.some(row => row.kind === 'assistant_text' && row.text === text);
  }

  const AGENTIC_SUPERSEDED_TEXT_RECOVERY_REASONS = new Set([
    'empty_response',
    'intermediate_ack',
    'invalid_tool',
    'invalid_json',
    'artifact_incomplete',
    'action_not_executed',
    'insufficient_work_coverage'
  ]);

  function agenticErrorDetailText(row: any = {}) {
    const rawOutput = row?.output && typeof row.output === 'object' ? row.output : {};
    const retained = row.errorDetails || row.error_details || rawOutput.errorDetails || rawOutput.error_details || (rawOutput.schemaVersion ? rawOutput : {});
    const diagnostics = retained.errorDetails || retained.error_details || retained;
    const output = {
      ...rawOutput,
      ...diagnostics
    };
    const context = diagnostics.context || {};
    const transport = diagnostics.transport || {};
    const input = context.input || (row?.input && typeof row.input === 'object' ? row.input : {});
    const tool = String(row.tool || context.tool || '').trim();
    const command = output.command || input.command || input.cmd || input.code || '';
    const location = output.cwd || output.path || input.cwd || input.workdir || input.path || input.filePath || '';
    const message = String(diagnostics.message || row.message || row.error || output.error || output.message || output.reason || '').trim();
    const evidence = [message, output.stderr, output.aggregatedOutput, output.stdout]
      .map((value) => String(value ?? '').trim()).find(Boolean);
    const status = agenticErrorStatus(row);
    const type = String(row.type || row.event || '').trim();
    const code = String(diagnostics.code || row.code || output.code || '').trim();
    const timeoutMs = Number(row.timeoutMs || output.timeoutMs || 0);
    const stack = String(diagnostics.stack || row.stack || output.stack || '').trim();
    const origin = diagnostics.location || diagnostics.rootCause?.location;
    const originText = origin ? `${origin.file}:${origin.line}:${origin.column} (${origin.functionName})` : '';
    const previous = context.previousExecution;
    const previousText = previous
      ? [previous.functionName, previous.tool, previous.callId ? `호출 ${previous.callId}` : '', previous.outcome, previous.at].filter(Boolean).join(' · ')
      : '이 실행에서 직전 완료 작업이 기록되지 않았습니다.';
    const boundaries = Array.isArray(diagnostics.boundaries) ? diagnostics.boundaries : [];
    const failure = diagnostics.toolFailure;
    const executionLabels = { not_started: '실행 전 차단', process_not_started: '프로세스 시작 실패', started: '프로세스 시작 확인', returned: '도구 반환 확인', unknown: '확인 불가' };
    const confidenceLabels = { confirmed: '확인됨', likely: '추정', unknown: '미확정' };
    const details = { ...output };
    delete details.ok;
    delete details.status;
    delete details.error;
    delete details.message;
    delete details.reason;
    delete details.code;
    delete details.timeoutMs;
    delete details.stack;
    for (const key of ['errorDetails', 'error_details', 'context', 'transport', 'location', 'rootCause', 'explanation', 'toolFailure', 'boundaries', 'schemaVersion', 'capturedAt', 'cause', 'errors', 'observationStack', 'observationLocation']) delete details[key];
    const detailText = Object.keys(details).length ? agenticSegmentDataText(details) : '';
    return [
      `시도한 작업: ${input.description || input.purpose || tool || type || '실행 처리'}`,
      failure ? `실패 분류: ${failure.label} (${confidenceLabels[failure.confidence] || '미확정'})` : '',
      failure ? `실행 여부: ${executionLabels[failure.execution] || '확인 불가'}` : '',
      failure?.attribution === 'unknown' ? '원인 주체: 미확정 — 모델·OS·도구 중 하나로 단정하지 않습니다.' : '',
      failure?.evidence?.length ? `분류 근거:\n${failure.evidence.join('\n')}` : '',
      context.validationIssues?.length ? `호출 규격 검증:\n${agenticSegmentDataText(context.validationIssues)}` : '',
      diagnostics.capturedAt ? `오류 기록 시각: ${diagnostics.capturedAt}` : '',
      tool ? `도구: ${tool}` : '',
      row.callId || context.callId ? `호출 ID: ${row.callId || context.callId}` : '',
      row.step || context.step ? `실패 단계: Step ${row.step || context.step}` : '',
      `실패 위치: ${location || context.phase || output.phase || output.stage || '기록 없음'}`,
      diagnostics.explanation?.summary ? `원인 설명: ${diagnostics.explanation.summary}` : '',
      diagnostics.rootCause?.message ? `최하위 오류: ${diagnostics.rootCause.name || 'Error'} ${diagnostics.rootCause.code || ''}: ${diagnostics.rootCause.message}` : '',
      diagnostics.schemaVersion ? `예외 발생 위치: ${originText || '예외 스택 없음 — 아래 함수에서 실패 결과를 관측했습니다.'}` : '',
      context.currentFunction ? `현재 실행 함수: ${context.currentFunction}` : '',
      context.callerFunction ? `호출한 함수: ${context.callerFunction}` : '',
      context.sourceFile ? `진단 수집 코드: ${context.sourceFile}` : '',
      context.phase ? `실패 처리 구간: ${context.phase}` : '',
      diagnostics.schemaVersion ? `이전 실행 함수/작업: ${previousText}` : '',
      context.batchMode ? `실행 방식: ${context.batchMode}` : '',
      context.parallelCalls ? `동시에 요청된 도구:\n${agenticSegmentDataText(context.parallelCalls)}` : '',
      boundaries.length ? `오류 전달 함수 (안쪽 → 바깥쪽):\n${boundaries.map((entry) => `${entry.functionName} · ${entry.file} · ${entry.phase} · ${entry.at}`).join('\n')}` : '',
      context.elapsedMs != null ? `실행 경과: ${context.elapsedMs}ms` : '',
      diagnostics.schemaVersion ? `실행 식별 정보:\n${agenticSegmentDataText(Object.fromEntries(['runId', 'requestId', 'threadId', 'sessionId', 'workspaceId', 'model', 'attemptId', 'attemptMode', 'retryAttempt', 'retryDelayMs'].filter((key) => context[key] != null && context[key] !== '').map((key) => [key, context[key]])))}` : '',
      command ? `실행 명령:\n${agenticSegmentDataText(command)}` : '',
      output.exitCode != null ? `종료 코드: ${output.exitCode}` : '',
      output.signal ? `종료 신호: ${output.signal}` : '',
      `원인 / 오류 근거: ${evidence || '구체적인 원인이 기록되지 않았습니다.'}`,
      context.input || row.input != null ? `요청 입력:\n${agenticSegmentDataText(input)}` : '',
      status ? `status: ${status}` : '',
      type ? `type: ${type}` : '',
      code ? `code: ${code}` : '',
      Number.isFinite(timeoutMs) && timeoutMs > 0 ? `timeoutMs: ${timeoutMs}` : '',
      message ? `error: ${message}` : '',
      stack ? `stack:\n${stack}` : '',
      diagnostics.observationStack ? `실패 결과를 관측한 스택 (실제 throw 위치와 구분):\n${diagnostics.observationStack}` : '',
      output.cause ? `중첩 원인 (cause, 원문 스택 포함):\n${agenticSegmentDataText(output.cause)}` : '',
      output.errors ? `복합 오류 (AggregateError):\n${agenticSegmentDataText(output.errors)}` : '',
      Object.keys(transport).length ? `모델 HTTP/스트리밍 진단:\n${agenticSegmentDataText(transport)}` : '',
      context.executionHistory?.length ? `오류 직전 실행 이력:\n${agenticSegmentDataText(context.executionHistory)}` : '',
      diagnostics.explanation?.nextCheck ? `원인 확인에 필요한 항목: ${diagnostics.explanation.nextCheck}` : '',
      detailText ? `details:\n${detailText}` : ''
    ].filter(Boolean).join('\n').trim();
  }

  function agenticErrorStatus(row: any = {}) {
    const output = row?.output && typeof row.output === 'object' ? row.output : {};
    if (row?.retrying === true || output.retrying === true) return 'retrying';
    return String(row?.status || output.status || 'failed').trim() || 'failed';
  }

  function agenticStreamErrorEvent(event: any = {}) {
    const message = String(event.error || event.message || 'stream_error').trim() || 'stream_error';
    const details = event.errorDetails && typeof event.errorDetails === 'object'
      ? event.errorDetails
      : event.error_details && typeof event.error_details === 'object'
        ? event.error_details
        : {};
    const output = {
      ok: false,
      status: 'failed',
      error: message,
      ...details
    };
    output.ok = false;
    output.status = 'failed';
    output.error = message;
    return {
      type: 'stream_error',
      message,
      output
    };
  }

  function agenticRunErrorLogRows(run) {
    const rows = Array.isArray(run?.errorLog) ? run.errorLog
      : Array.isArray(run?.error_log) ? run.error_log
        : [];
    return rows.filter((row) => row && typeof row === 'object').slice(-20);
  }

  function agenticRunTranscriptSegments(run, options: any = {}) {
    if (!run || typeof run !== 'object') return buildAgenticRunTranscriptSegments(run, options);
    const events = agenticRunEventList(run);
    const inputs = [events, events.length, events[events.length - 1], options.active === true,
      run.runId, run.run_id, run.id, run.artifacts, run.status, run.finalText, run.final_text, run.answer, run.result,
      run.liveOutput, run.error, run.errorDetails, run.error_details, run.errorLog, run.error_log, run.prompt, run.task];
    const variant = options.active === true ? 1 : 0;
    const variants = transcriptCache.get(run) || [];
    const cached = variants[variant];
    if (cached && inputs.every((value, index) => value === cached.inputs[index])) return cached.segments;
    const segments = buildAgenticRunTranscriptSegments(run, options);
    variants[variant] = { inputs, segments };
    transcriptCache.set(run, variants);
    return segments;
  }

  function agenticAssistantMessageKey(event) {
    const callId = String(event?.callId || event?.call_id || '').trim();
    const step = Number(event?.step || 0) || 0;
    return transcriptMessageKey(event, callId, step);
  }

  function transcriptMessageKey(event, callId, step) {
    if (callId) return `item-${callId}`;
    const section = String(event?.section || event?.heading || event?.message || '').trim();
    return section ? `section-${step}-${section}` : step ? `step-${step}` : '';
  }

  function collectTranscriptEvents(run) {
    const events: TranscriptEvent[] = [];
    const supersededAttemptIds = new Set<string>();
    const supersededTextSteps = new Set<number>();
    const approvalDecisions = new Map<string, 'running' | 'declined'>();
    const legacyDynamicStarts = new Map<string, TranscriptEvent>();
    for (const raw of agenticRunEventList(run)) {
      const event = raw && typeof raw === 'object' ? raw : {};
      const type = String(event.type || event.event || '').trim();
      const attemptId = String(event.attemptId || event.attempt_id || '').trim();
      const step = Number(event.step || 0) || 0;
      const callId = String(event.callId || event.call_id || '').trim();
      const tool = String(event.tool || '').trim();
      const row: TranscriptEvent = { event, index: events.length, type, attemptId, step, callId, tool };
      events.push(row);

      if (tool === 'dynamicToolCall') {
        const item = type === 'tool_start' ? event.input : event.output;
        if (item?.type === tool && typeof item.tool === 'string') row.tool = item.tool.trim() || tool;
        if (type === 'tool_start' && callId && row.tool === tool) legacyDynamicStarts.set(callId, row);
      }
      if (type === 'tool_result' && event.output?.type === 'dynamicToolCall' && row.tool && row.tool !== 'dynamicToolCall') {
        const start = legacyDynamicStarts.get(callId);
        if (start) start.tool = row.tool;
      }

      if (type === 'model_attempt_superseded' && attemptId) supersededAttemptIds.add(attemptId);
      if (step > 0 && (type === 'recovery' || type === 'recovery_limit')) {
        const reason = String(event.output?.reason || event.reason || '').trim();
        if (AGENTIC_SUPERSEDED_TEXT_RECOVERY_REASONS.has(reason)) supersededTextSteps.add(step);
      }
      // Only explicit resolution records carry a decision for a previous tool result.
      if (event.type === 'approval_resolved') {
        const id = event.output?.approvalId || event.output?.approval_id;
        if (id) approvalDecisions.set(id, event.output?.approved === true ? 'running' : 'declined');
      }
    }
    return { events, supersededAttemptIds, supersededTextSteps, approvalDecisions };
  }

  function appendTranscriptToolEvent(segments, runId, row: TranscriptEvent, approvalDecisions) {
    const { event, index, type, step, callId, tool } = row;
    if (type === 'tool_start' || type === 'tool_call_delta') {
      const key = callId || (type === 'tool_start' ? index : `prepare-${index}`);
      agenticUpsertSegment(segments, {
        id: agenticTranscriptSegmentId(runId, step, 'command', key),
        kind: 'command',
        step,
        callId,
        tool,
        input: event.input,
        status: 'running',
        text: tool || 'tool'
      });
      return;
    }
    if (type === 'tool_delta') {
      const output = event.output && typeof event.output === 'object' ? event.output : {};
      const key = `${callId || index}:${output.stream || ''}`;
      agenticAppendSegmentText(segments, runId, step, 'tool_stream', key,
        String(output.text || event.text || output.delta || event.delta || ''), { callId, tool, output, status: 'streaming' });
      return;
    }
    const output = event.output == null ? {} : event.output;
    const outputObject = output && typeof output === 'object' ? output : {};
    const approval = agenticEventRequiresApproval(event);
    const approvalId = outputObject.approvalId || outputObject.approval_id;
    const kind = approval ? 'approval' : 'tool_result';
    const status = approval ? (approvalDecisions.get(approvalId) || 'waiting_approval') : agenticToolResultStatus(event);
    const result = {
      id: agenticTranscriptSegmentId(runId, step, kind, callId || index),
      kind,
      step,
      callId,
      tool,
      output,
      status,
      text: tool || 'tool'
    };
    segments.push(result);
    if (status === 'failed') {
      const commandSegment = callId ? indexedSegment(segments, agenticTranscriptSegmentId(runId, step, 'command', callId)) : null;
      segments.push({
        id: agenticTranscriptSegmentId(runId, step, 'error', `tool-${callId || index}`),
        kind: 'error',
        step,
        callId,
        tool,
        toolFailure: true,
        toolCallKey: agenticToolCallKey(result) || result.id,
        status: 'failed',
        text: agenticErrorDetailText({ ...event, input: event.input ?? commandSegment?.input })
      });
    }
  }

  function appendTranscriptOutcome(segments, runId, run, partsByMessage, finalAnswerKeys) {
    const existingErrorText = new Set(segments
      .filter((segment) => String(segment?.kind || '') === 'error')
      .map((segment) => String(segment?.text || '').trim())
      .filter(Boolean));
    const toolFailureKeys = new Set(segments.filter((segment) => segment.toolFailure).map(agenticToolCallKey).filter(Boolean));
    for (const [index, row] of agenticRunErrorLogRows(run).entries()) {
      if (row.type === 'tool_result' && (agenticEventRequiresApproval(row) ||
        ['declined', 'interrupted'].includes(agenticToolResultStatus({ output: row.output })) ||
        toolFailureKeys.has(agenticToolCallKey(row)))) continue;
      const text = agenticErrorDetailText(row);
      if (!text || existingErrorText.has(text)) continue;
      existingErrorText.add(text);
      segments.push({
        id: agenticTranscriptSegmentId(runId, Number(row.step || 0) || 0, 'error_log', index),
        kind: 'error',
        step: Number(row.step || 0) || 0,
        status: agenticErrorStatus(row),
        text
      });
    }
    const finalText = String(run?.finalText || run?.final_text || run?.answer || run?.result || '');
    if (finalText.trim()) {
      // Codex assembles the terminal result in message order, even when the
      // completion events for overlapping messages arrive in a different order.
      const confirmed = [...partsByMessage].filter(([key]) => finalAnswerKeys.has(key))
        .map(([, parts]) => parts.map(part => part.text).join('')).join('\n\n');
      const failed = String(run?.status || '').trim().toLowerCase() === 'failed';
      const errorShown = failed && segments.some(row => row.kind === 'error' && row.text.includes(finalText.trim()));
      if (finalText !== confirmed && !errorShown && !reconcileLegacyAgenticFinal(segments, partsByMessage, finalText)) {
        const finalStep = failed
          ? 0
          : segments.reduce((max, segment) => Math.max(max, Number(segment?.step || 0) || 0), 0);
        segments.push({
          id: agenticTranscriptSegmentId(runId, finalStep, failed ? 'error' : 'assistant_text', 'final'),
          kind: failed ? 'error' : 'assistant_text',
          step: finalStep,
          status: failed ? 'failed' : 'completed',
          text: finalText
        });
      }
    }
    const runError = String(run?.error || '').trim();
    const errorAlreadyRendered = runError && segments.some((segment) => (
      String(segment?.kind || '') === 'error' && String(segment?.text || '').includes(runError)
    ));
    if (runError && !errorAlreadyRendered) {
      const errorDetails = run?.errorDetails && typeof run.errorDetails === 'object'
        ? run.errorDetails
        : run?.error_details && typeof run.error_details === 'object'
          ? run.error_details
          : {};
      segments.push({
        id: agenticTranscriptSegmentId(runId, 0, 'error', 'run-error'),
        kind: 'error',
        step: 0,
        status: 'failed',
        text: agenticErrorDetailText({
          type: 'run_error',
          message: runError,
          output: errorDetails
        }) || runError
      });
    }
    if (segments.every((segment) => segment.kind === 'image_artifact')) {
      const fallback = String(run?.liveOutput || run?.finalText || run?.answer || run?.result || run?.error || '');
      if (fallback.trim()) {
        segments.unshift({
          id: agenticTranscriptSegmentId(runId, 0, 'assistant_text', 'fallback'),
          kind: 'assistant_text',
          step: 0,
          text: fallback
        });
      }
    }
  }

  function buildAgenticRunTranscriptSegments(run, options: any = {}) {
    const runId = agenticRunIdValue(run, 'pending');
    const { events, supersededAttemptIds, supersededTextSteps, approvalDecisions } = collectTranscriptEvents(run);
    const segments = [];
    const partsByMessage = new Map();
    const finalAnswerKeys = new Set();
    const artifactRowsByPath = new Map();
    let reasoningSegment = null;
    let reasoningIsLast = false;
    let imageBoundary = '';
    let workspaceMemoryNotice = '';

    function appendArtifact(artifact, step) {
      if (!artifact) return;
      const existing = artifactRowsByPath.get(artifact.relativePath);
      if (existing) {
        existing.artifact = artifact;
        return;
      }
      const id = agenticTranscriptSegmentId(runId, step, 'image_artifact', artifact.relativePath);
      const segment = { id, kind: 'image_artifact', step, artifact };
      artifactRowsByPath.set(artifact.relativePath, segment);
      segments.push(segment);
      imageBoundary = artifact.relativePath;
    }

    function appendReasoning({ event, step, callId }: TranscriptEvent) {
      const reasoningText = String(event.reasoning || event.reasoning_content || event.text || event.delta || '');
      const reasoningKey = transcriptMessageKey(event, callId, step) || 'run';
      if (!reasoningSegment) {
        reasoningSegment = agenticAppendSegmentText(segments, runId, step, 'reasoning', reasoningKey, '');
      }
      if (reasoningText && reasoningSegment.text && reasoningSegment.streamKey !== reasoningKey) {
        reasoningSegment.text += '\n\n';
      }
      agenticSegmentAppendText(reasoningSegment, reasoningText);
      reasoningSegment.streamKey = reasoningKey;
      reasoningIsLast = true;
    }

    function appendMessageDelta({ event, type, index, step, callId }: TranscriptEvent) {
      if ((type === 'text_delta' || type === 'step_text_delta') && supersededTextSteps.has(step)) {
        return;
      }
      const messageKey = transcriptMessageKey(event, callId, step) || `event-${index}`;
      const parts = partsByMessage.get(messageKey);
      if (parts?.[0].status === 'completed') return;
      const textKey = imageBoundary ? `${messageKey}:after:${imageBoundary}` : messageKey;
      const part = agenticAppendSegmentText(segments, runId, step, 'assistant_text', textKey,
        String(event.text || event.delta || ''), {
          streaming: options.active === true,
          streamKey: messageKey
        });
      if (!parts) partsByMessage.set(messageKey, [part]);
      else if (!parts.includes(part)) parts.push(part);
    }

    function finishMessage({ event, index, step, callId }: TranscriptEvent) {
      const finalText = String(event.text ?? event.finalText ?? event.final_text ?? event.output?.text ?? event.output?.message ?? '');
      if (callId) {
        const key = transcriptMessageKey(event, callId, step);
        let parts = partsByMessage.get(key);
        if (!parts) {
          parts = [agenticAppendSegmentText(segments, runId, step, 'assistant_text', key, '', { streamKey: key })];
          partsByMessage.set(key, parts);
        }
        settleAgenticMessage(parts, finalText);
        if (event.output?.phase === 'final_answer') finalAnswerKeys.add(key);
      } else if (finalText.trim() && !reconcileLegacyAgenticFinal(segments, partsByMessage, finalText, step || undefined)) {
        segments.push({
          id: agenticTranscriptSegmentId(runId, step, 'assistant_text', `final-${index}`),
          kind: 'assistant_text',
          step,
          status: 'completed',
          text: finalText
        });
      }
    }

    function appendSectionHeading({ event, index, step, callId }: TranscriptEvent) {
      const heading = String(event.message || event.output?.heading || '').trim() || `Section ${step || ''}`;
      const sectionKey = `section-heading-${step || index}`;
      const deltaSectionKey = imageBoundary ? `${sectionKey}:after:${imageBoundary}` : sectionKey;
      agenticAppendSegmentText(segments, runId, step, 'assistant_text', deltaSectionKey, `## ${heading}\n\n`, {
        streaming: options.active === true,
        streamKey: transcriptMessageKey(event, callId, step) || sectionKey
      });
    }

    for (const row of events) {
      const { event, index, type, attemptId, step } = row;
      if (type === 'codex_user_input_resolved') {
        const { replies, expired } = event.output || {};
        const text = Array.isArray(replies) ? replies.map(reply => `${reply.label} · ${reply.answer}`).join('\n') : '';
        if (text || expired) {
          reasoningIsLast = false;
          segments.push({ id: agenticTranscriptSegmentId(runId, step, 'user_answers', event.output.requestId),
            kind: 'user_answers', step, text: text || '답변 요청이 종료되었습니다.', expired, at: event.at });
        }
        continue;
      }
      if (type === 'user_steer') {
        reasoningIsLast = false;
        segments.push({ id: agenticTranscriptSegmentId(runId, step, 'user_steer', event.ipcSequence || index),
          kind: 'user_steer', step, text: event.text, output: event.output, at: event.at });
        continue;
      }
      if (type === 'workspace_memory') {
        if (event.output?.status === 'failed') {
          const reasons = {
            timeout: '프로젝트 메모리 반영 시간이 초과됐습니다.',
            permission: '프로젝트 메모리 접근 권한이나 승인 설정을 확인해 주세요.',
            policy: '프로젝트 메모리 접근 정책을 불러오지 못했습니다.',
            acl: 'memory.md의 기존 접근 권한을 유지할 수 없어 갱신을 중단했습니다.',
            file_too_large: 'memory.md가 64 KiB를 초과했습니다.',
            invalid: '프로젝트 메모리 파일이나 요약 응답의 형식이 올바르지 않습니다.',
            conflict: '갱신 중에 memory.md가 변경됐습니다.',
            read: '프로젝트의 memory.md를 읽지 못했습니다.',
            update: '이전 대화 내용을 프로젝트 메모리에 반영하지 못했습니다.',
            first_turn: '대화의 첫 요청 상태를 읽거나 저장하지 못했습니다.',
            workspace_memory_thread_history_unavailable: '대화 기록에서 첫 요청 여부를 확인하지 못했습니다.'
          };
          const reason = event.output.reason;
          workspaceMemoryNotice = (Object.hasOwn(reasons, reason) ? reasons[reason] : '최신 프로젝트 메모리를 반영하지 못했습니다.') + ' 대화는 계속됩니다.';
        }
        continue;
      }
      if (type === 'artifact_created') {
        reasoningIsLast = false;
        const output = event.output || {};
        for (const value of [...(Array.isArray(output.artifacts) ? output.artifacts : []), output.artifact]) {
          appendArtifact(normalizeAgenticImageArtifact(value), step);
        }
        continue;
      }
      if (attemptId && supersededAttemptIds.has(attemptId) && !type.startsWith('model_attempt_')) continue;
      if (type === 'reasoning_delta' || event.reasoning) {
        appendReasoning(row);
        continue;
      }
      reasoningIsLast = false;
      if (type === 'text_delta' || type === 'step_text_delta' || type === 'section_delta') {
        appendMessageDelta(row);
        continue;
      }
      if (type === 'final_text') {
        finishMessage(row);
        continue;
      }
      if (type === 'section_start') {
        appendSectionHeading(row);
        continue;
      }
      if (['completion_review', 'completion_review_progress', 'document_review'].includes(type)) {
        const output = event.output || {};
        const phase = output.phase || (type === 'document_review' ? 'document_review' : 'completion_review');
        const label = phase === 'document_review' ? '문서 비교' : phase === 'completion_contract' ? '요청사항 정리' : '종료 검토';
        agenticUpsertSegment(segments, {
          id: agenticTranscriptSegmentId(runId, step, 'model_status', phase), kind: 'model_status', step, output,
          status: ['reviewed', 'pass'].includes(output.status) ? 'completed' : output.status === 'unavailable' ? 'failed' : 'running',
          text: event.message || `${label} ${output.status === 'unavailable' ? '미확인' : ['reviewed', 'pass'].includes(output.status) ? '완료' : '중'}`
        });
        continue;
      }
      if (type === 'model_step') {
        const output = event.output && typeof event.output === 'object' ? event.output : {};
        segments.push({
          id: agenticTranscriptSegmentId(runId, step, 'model_status', index),
          kind: 'model_status',
          step,
          output,
          status: 'completed',
          text: agenticModelStepSummary(output)
        });
        continue;
      }
      if (type === 'tool_start' || type === 'tool_call_delta' || type === 'tool_delta' || type === 'tool_result') {
        appendTranscriptToolEvent(segments, runId, row, approvalDecisions);
        continue;
      }
      if (type === 'completion_evidence') {
        segments.push({ id: agenticTranscriptSegmentId(runId, step, 'completion_evidence', index), kind: 'assistant_text', step,
          text: agenticCompletionEvidenceLabel(event.output) });
        continue;
      }
      if (type === 'recovery' || type === 'recovery_limit') {
        const retrying = event?.output?.retrying === true || String(event?.output?.status || '').trim() === 'retrying';
        segments.push({
          id: agenticTranscriptSegmentId(runId, step, 'recovery', index),
          kind: 'recovery',
          step,
          output: event.output,
          status: type === 'recovery_limit' && !retrying ? 'failed' : 'running',
          text: event.output?.errorDetails?.toolFailure ? agenticErrorDetailText(event)
            : agenticEventOutputText(event).trim() || agenticSegmentTextFromEvent(event)
        });
        continue;
      }
      const errorMessage = agenticEventErrorMessage(event);
      if (errorMessage) {
        const retrying = event?.output?.retrying === true || String(event?.output?.status || '').trim() === 'retrying';
        segments.push({
          id: agenticTranscriptSegmentId(runId, step, 'error', index),
          kind: 'error',
          step,
          status: retrying ? 'retrying' : 'failed',
          text: agenticErrorDetailText({
            ...event,
            status: retrying ? 'retrying' : 'failed',
            message: errorMessage
          }) || errorMessage
        });
        continue;
      }
      if (type === 'context_compression') {
        const phase = String(event?.output?.phase || 'completed').trim();
        segments.push({
          id: agenticTranscriptSegmentId(runId, step, 'context_compression', index),
          kind: 'context_compression',
          step,
          output: event.output,
          status: phase === 'failed' ? 'failed' : phase === 'started' ? 'running' : 'completed',
          text: agenticEventOutputText(event).trim() || agenticEventLabel(event)
        });
        continue;
      }
      if (type === 'plan_start' || type === 'plan_ready') {
        segments.push({
          id: agenticTranscriptSegmentId(runId, step, 'assistant_text', `${type}-${index}`),
          kind: 'assistant_text',
          step,
          text: agenticEventOutputText(event).trim() || agenticEventLabel(event)
        });
      }
    }
    appendTranscriptOutcome(segments, runId, run, partsByMessage, finalAnswerKeys);
    if (Array.isArray(run?.artifacts)) {
      const eventArtifactPaths = new Set(artifactRowsByPath.keys());
      for (const value of run.artifacts) {
        const artifact = normalizeAgenticImageArtifact(value);
        if (artifact && !eventArtifactPaths.has(artifact.relativePath)) appendArtifact(artifact, 0);
      }
    }
    if (reasoningSegment) reasoningSegment.streaming = options.active === true && reasoningIsLast;
    if (workspaceMemoryNotice) {
      segments.unshift({
        id: agenticTranscriptSegmentId(runId, 0, 'workspace_memory', 'notice'),
        kind: 'workspace_memory',
        step: 0,
        text: workspaceMemoryNotice
      });
    }
    return segments.filter(row => !(row.kind === 'assistant_text' && row.status === 'completed' && !row.text));
  }

  function agenticLatestReasoningSegment(run) {
    const segments = agenticRunTranscriptSegments(run, { active: true });
    return [...segments].reverse().find((segment) => String(segment.kind || '') === 'reasoning') || null;
  }

  function agenticSegmentDataText(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value || '');
    }
  }

  function agenticInlineSummary(value, maxChars = 180) {
    const limit = Math.max(20, Number(maxChars || 180));
    const raw = String(value == null ? '' : value);
    const sampled = raw.length > limit * 6
      ? `${raw.slice(0, limit * 4)} ${raw.slice(-Math.max(20, limit))}`
      : raw;
    const text = sampled.replace(/\s+/g, ' ').trim();
    if (text.length <= limit) return text;
    return `${text.slice(0, Math.max(1, limit - 3)).trimEnd()}...`;
  }

  function agenticFirstPresent(obj, keys) {
    const source = obj && typeof obj === 'object' ? obj : {};
    for (const key of keys) {
      const value = source[key];
      if (value == null) continue;
      const text = String(value).trim();
      if (text) return text;
    }
    return '';
  }

  function agenticModelStepSummary(output) {
    const data = output && typeof output === 'object' ? output : {};
    const strategy = agenticFirstPresent(data, ['tool_call_strategy', 'toolCallStrategy', 'strategy']);
    const replay = agenticFirstPresent(data, ['replay_mode', 'replayMode']);
    const finish = agenticFirstPresent(data, ['finish_reason', 'finishReason']);
    const toolCalls = Number(data.tool_calls ?? data.toolCalls ?? 0);
    const streamedText = Number(data.streamed_text_chars ?? data.streamedTextChars ?? 0);
    const streamedReasoning = Number(data.streamed_reasoning_chars ?? data.streamedReasoningChars ?? 0);
    const warnings = Array.isArray(data.warnings) ? data.warnings.length : 0;
    const parts = [
      strategy ? `strategy: ${strategy}` : '',
      replay ? `mode: ${replay}` : '',
      finish ? `finish: ${finish}` : '',
      toolCalls ? `${toolCalls} tool call${toolCalls === 1 ? '' : 's'}` : 'no tool calls',
      streamedText ? `${formatNumber(streamedText)} text chars streamed` : '',
      streamedReasoning ? `${formatNumber(streamedReasoning)} reasoning chars streamed` : '',
      warnings ? `${warnings} warning${warnings === 1 ? '' : 's'}` : ''
    ].filter(Boolean);
    return parts.length ? agenticInlineSummary(parts.join(' | '), 240) : 'LLM step completed';
  }

  function agenticTodoSummaryFromRows(rows) {
    const todos = Array.isArray(rows) ? rows : [];
    if (!todos.length) return '';
    const counts = todos.reduce((acc, todo) => {
      const status = String(todo?.status || 'pending').trim() || 'pending';
      acc[status] = Number(acc[status] || 0) + 1;
      return acc;
    }, {});
    const active = todos.find((todo) => String(todo?.status || '') === 'in_progress') || todos.find((todo) => String(todo?.status || '') === 'pending') || todos[0];
    const parts = [
      counts.in_progress ? `${counts.in_progress} in progress` : '',
      counts.pending ? `${counts.pending} pending` : '',
      counts.completed ? `${counts.completed} done` : '',
      todos.some((todo) => todo?.engine !== 'codex' && String(todo?.status || '') === 'completed' && !agenticTodoEvidenceText(todo)) ? 'evidence missing' : ''
    ].filter(Boolean);
    const activeText = agenticInlineSummary(active?.content || '', 120);
    return `${parts.join(', ') || `${todos.length} item${todos.length === 1 ? '' : 's'}`}${activeText ? ` - ${activeText}` : ''}`;
  }

  function agenticTodosFromOutput(output) {
    const data = output && typeof output === 'object' ? output : {};
    const todos = Array.isArray(data.todos)
      ? data.todos
      : Array.isArray(data.result?.todos)
        ? data.result.todos
        : data.todo
          ? [data.todo]
          : [];
    return todos.filter((todo) => todo && typeof todo === 'object');
  }

  function agenticTodoEvidenceText(todo) {
    return String(todo?.evidence || todo?.completionEvidence || todo?.completion_evidence || '').trim();
  }

  function agenticTodoStatusTone(todo) {
    const status = String(todo?.status || 'pending').trim();
    if (status === 'completed') return todo?.engine === 'codex' || agenticTodoEvidenceText(todo) ? 'good' : 'warning';
    if (status === 'in_progress') return 'warning';
    if (status === 'cancelled') return 'danger';
    return '';
  }

  function agenticTodoStatusLabel(todo) {
    const status = String(todo?.status || 'pending').trim();
    if (status === 'completed') return '완료';
    if (status === 'in_progress') return '진행 중';
    if (status === 'cancelled') return '취소';
    return '대기';
  }

  function agenticToolInputSummary(tool, input) {
    const name = String(tool || '').trim();
    const data = input && typeof input === 'object' ? input : {};
    if (name === 'todo') {
      const action = String(data.action || '').trim() || 'update';
      const rows = Array.isArray(data.items) ? data.items : [];
      const itemText = data.content || rows.map((item) => item?.content).filter(Boolean).join('; ');
      return agenticInlineSummary(`todo ${action}${itemText ? `: ${itemText}` : ''}`, 180);
    }
    if (name === 'terminal' || name === 'process' || name === 'execute_code') {
      const command = agenticFirstPresent(data, ['command', 'cmd', 'code', 'script']);
      return command ? agenticInlineSummary(command, 180) : '';
    }
    if (name.includes('search')) {
      const query = agenticFirstPresent(data, ['query', 'pattern', 'q']);
      const path = agenticFirstPresent(data, ['path', 'root', 'cwd']);
      return agenticInlineSummary([query ? `query: ${query}` : '', path ? `path: ${path}` : ''].filter(Boolean).join(' | '), 180);
    }
    const pathValue = agenticFirstPresent(data, ['path', 'file', 'targetPath', 'target_path', 'relativePath', 'relative_path']);
    if (pathValue) return agenticInlineSummary(pathValue, 180);
    const keys = Object.keys(data).filter((key) => data[key] != null).slice(0, 3);
    return keys.length ? agenticInlineSummary(keys.map((key) => `${key}: ${agenticInlineSummary(data[key], 60)}`).join(' | '), 180) : '';
  }

  function agenticToolResultSummary(tool, output) {
    const name = String(tool || '').trim();
    const data = output && typeof output === 'object' ? output : {};
    if (['declined', 'interrupted'].includes(agenticToolResultStatus({ output: data }))) {
      return agenticInlineSummary(data.message || data.error || '', 180);
    }
    if (data.ok === false) return agenticInlineSummary([data.errorDetails?.toolFailure?.label, data.error || data.message || 'failed'].filter(Boolean).join(' · '), 180);
    if (name === 'todo') {
      return agenticTodoSummaryFromRows(data.todos || (data.todo ? [data.todo] : []));
    }
    if (Array.isArray(data.results)) {
      const truncated = data.truncated ? ' truncated' : '';
      return `${formatNumber(data.results.length)} result${data.results.length === 1 ? '' : 's'}${truncated}`;
    }
    if (Array.isArray(data.files)) {
      return `${formatNumber(data.files.length)} file${data.files.length === 1 ? '' : 's'}`;
    }
    if (typeof data.content === 'string') {
      const pathValue = agenticFirstPresent(data, ['path', 'relativePath', 'relative_path']);
      return agenticInlineSummary(`${pathValue ? `${pathValue} - ` : ''}${formatBytesCompact(data.content.length)} text`, 180);
    }
    const exitCode = data.exitCode ?? data.exit_code ?? data.code;
    const command = agenticFirstPresent(data, ['command', 'cmd']);
    const stdout = agenticFirstPresent(data, ['stdout', 'output']);
    const stderr = agenticFirstPresent(data, ['stderr', 'error']);
    if (exitCode != null || stdout || stderr) {
      return agenticInlineSummary([
        command ? `cmd: ${command}` : '',
        exitCode != null ? `exit ${exitCode}` : '',
        stdout ? `stdout: ${stdout}` : '',
        stderr ? `stderr: ${stderr}` : ''
      ].filter(Boolean).join(' | '), 180);
    }
    const message = agenticFirstPresent(data, ['message', 'summary', 'status', 'path']);
    if (message) return agenticInlineSummary(message, 180);
    return data.ok === true ? 'completed' : '';
  }

  function agenticEventLabel(event) {
    const error = agenticEventErrorMessage(event);
    if (error) return `Agentic 오류: ${error}`;
    const type = String(event?.type || event?.event || 'event');
    const tool = String(event?.tool || '').trim();
    const cleanLabels = {
      tool_batch_start: '도구 batch 실행',
      tool_call_delta: '도구 호출 준비',
      tool_delta: '도구 출력 수신',
      todo_snapshot: 'TODO 갱신',
      codex_goal: 'Goal 상태',
      codex_user_input: '질문 도착',
      codex_user_input_answered: '답변 보냄',
      user_steer: '스티어링',
      queued_run_started: '대기 지시 실행',
      model_step: 'LLM 응답 수신',
      completion_review: '종료 검토',
      completion_review_progress: '검토 진행',
      document_review: '문서 비교',
      plan_start: '계획 작성 시작',
      plan_ready: '계획 준비 완료',
      approval_required: '승인 필요',
      approval_approving: '승인 처리 중',
      approval_rejecting: '거절 처리 중',
      approval_approved: '승인 완료',
      approval_rejected: '거절 완료',
      approval_error: '승인 오류',
      approval_continuation: '승인 후 재개 완료',
      approval_continuation_error: '승인 후 재개 오류',
      context_compression: 'context 압축',
      private_runtime_done: 'agent 실행 완료',
      recovery: '복구 재시도',
      recovery_limit: '복구 반복 중단',
      recovery_partial_final: '부분 결과 반환',
      run_start: '실행 시작',
      run_completed: '실행 완료',
      run_failed: '실행 실패',
      run_error: '실행 오류',
      run_cancel: '실행 취소',
      run_cancel_error: '실행 취소 오류',
      run_waiting_approval: '승인 대기',
      stream_error: 'stream 오류',
      workspace_selected: 'workspace 선택',
      workspace_opened: 'workspace 열기',
      workspace_open_error: 'workspace 열기 오류',
      workspace_error: 'workspace 오류',
      conversation_new: '새 대화'
    };
    if (type === 'tool_start') return `${tool || 'tool'} 실행`;
    if (type === 'tool_result') return `${tool || 'tool'} ${event?.output?.ok === false ? '실패' : '완료'}`;
    if (type === 'section_start') return `Section 시작: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
    if (type === 'section_finish') return `Section 완료: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
    if (type === 'step_start') return `Step ${Number(event?.step || 0)} 시작`;
    if (type === 'step_finish') return `Step ${Number(event?.step || 0)} 완료`;
    if (cleanLabels[type]) return cleanLabels[type];
    if (type === 'tool_start') return `${tool || 'tool'} 실행`;
    if (type === 'tool_result') return `${tool || 'tool'} ${event?.output?.ok === false ? '실패' : '완료'}`;
    if (type === 'tool_batch_start') return '도구 batch 실행';
    if (type === 'plan_start') return '계획 수립 시작';
    if (type === 'plan_ready') return '계획 준비 완료';
    if (type === 'section_start') return `섹션 시작: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
    if (type === 'section_finish') return `섹션 완료: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
    if (type === 'step_start') return `step ${Number(event?.step || 0)} 시작`;
    if (type === 'step_finish') return `step ${Number(event?.step || 0)} 완료`;
    const labels: Record<string, string> = {
      approval_required: '승인 필요',
      approval_approving: '승인 처리 중',
      approval_rejecting: '거절 처리 중',
      approval_approved: '승인 완료',
      approval_rejected: '거절 완료',
      approval_error: '승인 오류',
      approval_continuation: '승인 후 재개 완료',
      approval_continuation_error: '승인 후 재개 오류',
      context_compression: 'context 압축',
      private_runtime_done: 'agent 실행 완료',
      recovery: '복구 재시도',
      recovery_limit: '복구 반복 중단',
      recovery_partial_final: '부분 결과 반환',
      run_start: '실행 시작',
      run_completed: '실행 완료',
      run_failed: '실행 실패',
      run_error: '실행 오류',
      run_cancel: '실행 취소',
      run_cancel_error: '실행 취소 오류',
      run_waiting_approval: '승인 대기',
      stream_error: 'stream 오류',
      workspace_selected: 'workspace 선택',
      workspace_error: 'workspace 오류',
      conversation_new: '새 대화'
    };
    return labels[type] || type.replace(/_/g, ' ');
  }

  function agenticEventSummary(event) {
    if (!event || typeof event !== 'object') return '';
    const raw = event.message || event.tool || event.step || event.name || event.status || '';
    return clipConversationText(String(raw || '').replace(/\s+/g, ' ').trim(), 220);
  }

  function hasAgenticTodoPlan(output) {
    return Array.isArray(output.todos) || Array.isArray(output.result?.todos) || agenticTodosFromOutput(output).length > 0;
  }

  function latestAgenticTodoOutput(run) {
    const events = agenticRunEventList(run);
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index] && typeof events[index] === 'object' ? events[index] : {};
      const type = String(event.type || event.event || '').trim();
      if (type !== 'todo_snapshot') continue;
      const output = event.output && typeof event.output === 'object' ? event.output : {};
      if (hasAgenticTodoPlan(output)) return output;
    }
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index] && typeof events[index] === 'object' ? events[index] : {};
      const type = String(event.type || event.event || '').trim();
      const tool = String(event.tool || event.name || '').trim();
      if (type !== 'tool_result' || tool !== 'todo') continue;
      const output = event.output && typeof event.output === 'object' ? event.output : {};
      if (hasAgenticTodoPlan(output)) return output;
    }
    return null;
  }

  function agenticTerminalProgress(status) {
    const value = String(status || '').trim().toLowerCase();
    if (value === 'waiting_approval') {
      return { runLabel: '승인 대기', activityLabel: '승인 대기', tone: 'warning' };
    }
    if (['completed', 'succeeded', 'success'].includes(value)) {
      return { runLabel: '완료', activityLabel: '완료', tone: 'good' };
    }
    if (['failed', 'error'].includes(value)) {
      return { runLabel: '실패', activityLabel: '실패', tone: 'danger' };
    }
    if (['canceled', 'cancelled'].includes(value)) {
      return { runLabel: '취소', activityLabel: '취소', tone: 'warning' };
    }
    if (value === 'rejected') {
      return { runLabel: '거절', activityLabel: '거절', tone: 'warning' };
    }
    return null;
  }

  function agenticCompletionEvidenceLabel(evidence: any = {}) {
    return completionPresentation(evidence).label;
  }

  function agenticToolResultStatus(event) {
    const output = event?.output && typeof event.output === 'object' ? event.output : {};
    const status = String(event?.status || output.status || '').trim().toLowerCase();
    if (status === 'declined' || status === 'rejected') return 'declined';
    if (['cancelled', 'canceled', 'interrupted'].includes(status)) return 'interrupted';
    const exitCode = output.exitCode ?? output.exit_code;
    return ['failed', 'error'].includes(status) ||
      Boolean(event?.error || output.error) ||
      output.ok === false ||
      output.success === false ||
      (exitCode != null && Number(exitCode) !== 0) ? 'failed' : 'completed';
  }

  function agenticCurrentActivity(run, relatedRuns = undefined) {
    const rawStatus = String(run?.status || '').trim().toLowerCase();
    const status = rawStatus || (state.agenticRunning && run ? 'running' : '');
    const terminal = agenticTerminalProgress(status);
    if (terminal && status === 'completed') {
      const presentation = completionPresentation(agenticCompletionForRun(run, relatedRuns));
      return { ...terminal, status: presentation.taskStatus === 'needs_reply' ? 'needs_reply' : status,
        runLabel: presentation.title, activityLabel: presentation.label, tone: presentation.tone, source: 'completion_evidence' };
    }
    if (terminal) return { ...terminal, status, source: 'run_status' };

    const runLabel = ['running'].includes(status)
      ? '실행 중'
      : ['queued', 'pending'].includes(status)
        ? '대기'
        : run
          ? '상태 확인 중'
          : '없음';
    const base = {
      status: status || 'idle',
      runLabel,
      activityLabel: status === 'running' ? '실행 준비 중' : status ? '실행 대기' : '대기 중',
      tone: status === 'running' ? 'info' : 'subtle',
      source: 'run_status'
    };
    const events = agenticRunEventList(run);
    if (status === 'running' && pendingAgenticUserInput(events)) {
      return { ...base, activityLabel: '답변 대기 중', tone: 'warning', source: 'codex_user_input_requested' };
    }
    function activityFromEvent(event) {
      const type = String(event.type || event.event || '').trim();
      if (type === 'workspace_memory') {
        if (event.output?.status === 'waiting') return { ...base, activityLabel: '프로젝트 메모리 반영 중', source: type };
        if (['ready', 'failed'].includes(event.output?.status)) return base;
      }
      if (type === 'codex_goal' && event.output?.goal) {
        const presentation = completionPresentation(completionForRun({ goal: event.output.goal }));
        return { ...base, activityLabel: presentation.label, tone: presentation.tone, source: type };
      }
      const step = Number(event.step || 0) || 0;
      const tool = String(event.tool || event.name || '').trim() || '도구';
      if (type === 'completion_review_progress') {
        return { ...base, activityLabel: event.message || '종료 검토 중', source: type };
      }
      if (type === 'completion_review' || type === 'document_review') {
        const label = type === 'document_review' ? '문서 비교' : '종료 검토';
        const reviewStatus = event.output?.status;
        return { ...base, activityLabel: `${label} ${['reviewed', 'pass'].includes(reviewStatus) ? '완료' : reviewStatus === 'unavailable' ? '미확인' : '중'}`,
          tone: reviewStatus === 'unavailable' ? 'warning' : 'info', source: type };
      }
      if (type === 'context_compression') {
        const output = event?.output && typeof event.output === 'object' ? event.output : {};
        const strategy = String(output.strategy || 'deterministic').trim();
        const phase = String(output.phase || 'completed').trim();
        const strategyLabel = strategy === 'llm'
          ? 'LLM 요약'
          : strategy === 'history_reset'
            ? '최소 이력 재구성'
            : '규칙 기반 압축';
        const phaseLabel = phase === 'started' ? '진행 중' : phase === 'failed' ? '실패' : '완료';
        return {
          ...base,
          activityLabel: `컨텍스트 복구 · ${strategyLabel} ${phaseLabel}`,
          tone: phase === 'failed' ? 'danger' : phase === 'completed' ? 'good' : 'warning',
          source: type
        };
      }
      if (type === 'runtime_retry' || event?.output?.retrying === true || String(event?.output?.status || '').trim() === 'retrying') {
        return { ...base, activityLabel: '오류 발생 · 재시도 중', tone: 'danger', source: type || 'runtime_retry' };
      }
      if (agenticEventErrorMessage(event)) {
        return { ...agenticTerminalProgress('failed'), status: 'failed', source: type || 'event' };
      }
      if (['run_waiting_approval', 'approval_required'].includes(type) || agenticEventRequiresApproval(event)) {
        return { ...agenticTerminalProgress('waiting_approval'), status: 'waiting_approval', source: type || 'tool_result' };
      }
      if (type === 'approval_resolved') {
        return { ...base, activityLabel: event.output?.approved === true ? '승인 완료' : '승인 거절', source: type };
      }
      if (['run_completed', 'private_runtime_done'].includes(type)) {
        const presentation = completionPresentation(agenticCompletionForRun(run, relatedRuns));
        return { ...agenticTerminalProgress('completed'), status: 'completed', runLabel: presentation.title,
          activityLabel: presentation.label, tone: presentation.tone, source: type };
      }
      if (['run_failed', 'run_error', 'runtime_error', 'stream_error'].includes(type)) {
        return { ...agenticTerminalProgress('failed'), status: 'failed', source: type };
      }
      if (type === 'run_cancel') {
        return { ...agenticTerminalProgress('canceled'), status: 'canceled', source: type };
      }
      if (type === 'step_start') {
        return { ...base, activityLabel: step ? `Step ${step} · 판단 중` : 'Step · 판단 중', source: type };
      }
      if (type === 'reasoning_delta') {
        return { ...base, activityLabel: '추론 중', source: type };
      }
      if (['text_delta', 'step_text_delta', 'section_delta'].includes(type)) {
        return { ...base, activityLabel: '응답 작성 중', source: type };
      }
      if (type === 'tool_call_delta') {
        return { ...base, activityLabel: '도구 호출 준비 중', source: type };
      }
      if (type === 'model_step') {
        return { ...base, activityLabel: '응답 분석/도구 결정', source: type };
      }
      if (type === 'tool_batch_start') {
        const count = Number(event.output?.count || 0);
        return { ...base, activityLabel: count > 0 ? `도구 ${count}개 실행 중` : '여러 도구 실행 중', source: type };
      }
      if (type === 'tool_start' || type === 'tool_delta') {
        return { ...base, activityLabel: `${tool} 실행 중`, source: type };
      }
      if (type === 'tool_result') {
        const result = agenticToolResultStatus(event);
        const label = { failed: '실패', declined: '거절', interrupted: '중단', completed: '완료' }[result];
        return { ...base, activityLabel: `${tool} ${label}`, tone: result === 'failed' ? 'danger' : 'good', source: type };
      }
      if (type === 'step_finish') {
        return { ...base, activityLabel: step ? `Step ${step} 완료` : 'Step 완료', tone: 'good', source: type };
      }
      return null;
    }
    let latest = null;
    let latestSequence = 0;
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index] && typeof events[index] === 'object' ? events[index] : {};
      const sequence = Number(event.ipcSequence || 0);
      if (sequence > 0 && sequence <= latestSequence) continue;
      const activity = activityFromEvent(event);
      if (!activity) continue;
      // Coalesced deltas keep their original array position. Unsequenced
      // history still uses array order, without moving events across it.
      if (!(sequence > 0)) return latest || activity;
      if (sequence > latestSequence) {
        latest = activity;
        latestSequence = sequence;
      }
    }
    return latest || base;
  }

  function nonblankMarkdown(value) {
    const text = String(value ?? '');
    return text.trim() ? text : '';
  }

  function agenticRunAnswerText(run) {
    if (!run) return '';
    const status = String(run.status || 'completed');
    const answer = nonblankMarkdown(run.finalText || run.final_text || run.answer || run.result);
    const liveOutput = nonblankMarkdown(run.liveOutput || run.live_output);
    const statusDetail = String(run.statusDetail || run.status_detail || '').trim();
    const errorLog = agenticRunErrorLogRows(run).map(agenticErrorDetailText).filter(Boolean).join('\n\n');
    const error = errorLog || statusDetail || String(run.error || '').trim();
    if (status === 'waiting_approval') {
      return liveOutput || answer || '승인이 필요합니다. 이 Agentic 작업을 계속하려면 왼쪽 승인 요청을 검토하세요.';
    }
    return answer || liveOutput || error || (status === 'running' ? 'Agent가 실행 중입니다. 중간 출력이 여기에 표시됩니다.' : '이 실행에서 반환된 LLM 답변이 없습니다.');
  }

  function agenticRunThinkingText(run) {
    return nonblankMarkdown(run?.liveThinking || run?.live_thinking || run?.thinking || run?.reasoning || run?.reasoning_content);
  }

  function agenticRecoveryReasonMessage(reason, output: any = {}) {
    const value = String(reason || '').trim();
    if (output.partialFinal === true) return '복구 한도에 도달해 수집된 증거를 부분 결과로 정리합니다.';
    const labels = {
      empty_response: '모델이 최종 답변/도구 호출 없이 멈춰 복구합니다.',
      truncation: '응답 길이 초과로 끊긴 부분부터 이어갑니다.',
      intermediate_ack: '중간 확인 답변이라 실제 작업을 계속합니다.',
      invalid_tool: '지원하지 않는 도구 호출을 고쳐 다시 시도합니다.',
      invalid_json: '잘못된 tool JSON을 고쳐 다시 시도합니다.',
      insufficient_work_coverage: '근거/작업 커버리지가 부족해 계속 진행합니다.',
      artifact_incomplete: '요청 산출물 검증이 끝나지 않아 계속 진행합니다.'
    };
    return labels[value] || '복구 지시를 추가해 다시 시도합니다.';
  }

  function agenticRecoveryOutputLine(event) {
    const output = event?.output && typeof event.output === 'object' ? event.output : {};
    const reason = String(output.reason || '').trim() || 'unknown';
    const count = Number(output.count || 0);
    const max = Number(output.max || 0);
    const countLabel = count > 0 && max > 0 ? ` ${count}/${max}` : '';
    return `[복구: ${reason}${countLabel}] ${agenticRecoveryReasonMessage(reason, output)}`;
  }

  function agenticEventOutputText(event) {
    if (!event || typeof event !== 'object') return '';
    const error = agenticEventErrorMessage(event);
    if (error) return `\n\n[Agentic 오류] ${error}\n\n`;
    const type = String(event.type || '').trim();
    const tool = String(event.tool || '').trim();
    if (type === 'tool_start' || type === 'tool_batch_start' || type === 'step_start') return '';
    if (type === 'tool_call_delta') return '';
    if (type === 'tool_delta') {
      const output = event.output && typeof event.output === 'object' ? event.output : {};
      const streamName = String(output.stream || '').trim();
      const text = String(output.text || event.text || '').trim();
      return text ? `[${tool || 'tool'}${streamName ? ` ${streamName}` : ''}] ${text}` : '';
    }
    if (type === 'tool_result') {
      if (agenticEventRequiresApproval(event)) return '';
      return `[${tool || 'tool'}] ${event.output?.ok === false ? '실패' : '완료'}`;
    }
    if (type === 'recovery') {
      return agenticRecoveryOutputLine(event);
    }
    if (type === 'recovery_partial_final') {
      return '[복구] 수집된 증거를 바탕으로 부분 결과를 반환합니다.';
    }
    if (type === 'context_compression') {
      const output = event.output && typeof event.output === 'object' ? event.output : {};
      const strategy = String(output.strategy || 'deterministic').trim();
      const phase = String(output.phase || 'completed').trim();
      const strategyLabel = strategy === 'llm'
        ? 'LLM 요약'
        : strategy === 'history_reset'
          ? '최소 이력 재구성'
          : '규칙 기반 압축';
      const phaseLabel = phase === 'started' ? '시작' : phase === 'failed' ? '실패' : '완료';
      const requestAttempt = Number(output.requestAttempt || 0);
      const beforeMessages = Number(output.beforeMessageCount || output.sourceMessageCount || 0);
      const afterMessages = Number(output.afterMessageCount || output.retainedTailCount || 0);
      const beforeTokens = Number(output.beforeEstimatedTokens || 0);
      const afterTokens = Number(output.afterEstimatedTokens || 0);
      const metrics = [
        requestAttempt ? `요청 ${formatNumber(requestAttempt)}회차` : '',
        beforeMessages || afterMessages ? `메시지 ${formatNumber(beforeMessages)} → ${formatNumber(afterMessages)}` : '',
        beforeTokens || afterTokens ? `예상 토큰 ${formatNumber(beforeTokens)} → ${formatNumber(afterTokens)}` : ''
      ].filter(Boolean).join(' · ');
      return `컨텍스트 복구 · ${strategyLabel} ${phaseLabel}${metrics ? ` (${metrics})` : ''}`;
    }
    if (type === 'step_finish') return `[step ${Number(event.step || 0) || ''}] 완료`;
    if (type === 'plan_start') return '[계획] 작성 중';
    if (type === 'plan_ready') return '[계획] 준비 완료';
    if (type === 'private_runtime_done') return '[agent] 실행 완료';
    if (type === 'tool_call_delta') return '';
    if (type === 'tool_delta') {
      const output = event.output && typeof event.output === 'object' ? event.output : {};
      const streamName = String(output.stream || '').trim();
      const text = String(output.text || event.text || '');
      return text ? `\n\n[${tool || 'tool'}${streamName ? ` ${streamName}` : ''}]\n${text}\n\n` : '';
    }
    if (type === 'tool_result') {
      if (agenticEventRequiresApproval(event)) return '';
      return `\n\n[${tool || 'tool'}] ${event.output?.ok === false ? '실패' : '완료'}\n\n`;
    }
    if (type === 'text_delta' || type === 'step_text_delta') return String(event.text || '');
    if (type === 'recovery') {
      return `\n\n${agenticRecoveryOutputLine(event)}\n\n`;
    }
    if (type === 'recovery_partial_final') {
      return '\n\n[복구] 수집된 증거를 바탕으로 부분 결과를 반환합니다.\n\n';
    }
    if (type === 'step_finish') return `\n\n[step ${Number(event.step || 0) || ''}] 완료\n\n`;
    if (type === 'plan_start') return `\n\n[계획] 계획을 작성 중입니다...\n\n`;
    if (type === 'plan_ready') return `\n\n[계획] 계획이 준비되었습니다\n\n`;
    if (type === 'private_runtime_done') return `\n\n[agent] 실행이 완료되었습니다\n\n`;
    return '';
  }

  function isAgenticRunLive(run) {
    const status = String(run?.status || '').trim().toLowerCase();
    return status === 'running' || status === 'waiting_approval';
  }

  function agenticInputBlocked(run = activeAgenticRun()) {
    const status = String(run?.status || '').trim().toLowerCase();
    const waitingForApproval = status === 'waiting_approval' && (
      state.agenticApprovalsLoaded !== true || state.agenticApprovalsRefreshing === true ||
      (Array.isArray(state.agenticApprovals) ? state.agenticApprovals : []).some((approval) => {
        if (String(approval?.status || 'pending') !== 'pending') return false;
        const owner = String(approval?.runId || approval?.run_id || '');
        return owner ? owner === agenticRunIdValue(run) : agenticRunEventList(run).some((event) => (
          agenticEventRequiresApproval(event) &&
          String(event.output?.approvalId || event.output?.approval_id || '') === approval?.id
        ));
      })
    );
    return state.agenticRunning === true ||
      state.agenticCanceling === true ||
      status === 'running' ||
      status === 'queued' ||
      status === 'pending' ||
      waitingForApproval;
  }

  function shouldRenderAgenticManualMessages(run) {
    const status = String(run?.status || '').trim().toLowerCase();
    return status === 'running' || status === 'waiting_approval' || agenticRunEventList(run).length > 0;
  }

  function agenticConversationRuns() {
    const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const selectedId = String(state.agenticSelectedRunId || '').trim();
    if (selectedId) {
      const selected = runs.find((run) => agenticRunIdValue(run) === selectedId);
      const selectedThreadId = agenticRunThreadId(selected);
      return selectedThreadId
        ? runs.filter(run => agenticRunThreadId(run) === selectedThreadId).reverse()
        : selected ? [selected] : [];
    }
    const currentThreadId = String(state.agenticThreadId || '').trim();
    const currentThreadRuns = currentThreadId
      ? runs.filter((run) => agenticRunThreadId(run) === currentThreadId).reverse()
      : [];
    const activeRunId = String(state.agenticRunId || '').trim();
    if (state.agenticRunning && activeRunId) {
      const active = runs.find((run) => agenticRunIdValue(run) === activeRunId);
      if (active && currentThreadId && agenticRunThreadId(active) === currentThreadId) {
        return currentThreadRuns.length ? currentThreadRuns : [active];
      }
      if (active) return [active];
    }
    return currentThreadRuns;
  }

  function agenticRunMessages(run) {
    if (!run) return [];
    const runId = agenticRunIdValue(run, 'pending');
    const status = String(run.status || 'completed');
    const prompt = agenticRunDisplayPrompt(run);
    const content = agenticRunAnswerText(run);
    const messages = [];
    if (prompt) {
      messages.push({
        id: `${runId}-prompt`,
        role: 'user',
        content: prompt,
        created_at: run.startedAt || run.createdAt
      });
    }
    messages.push({
      id: `${runId}-answer`,
      role: 'assistant',
      content,
      created_at: run.completedAt || run.updatedAt || run.startedAt || run.createdAt,
      streaming: status === 'running'
    });
    return messages;
  }

  function agenticConversationMessages() {
    return agenticConversationRuns().flatMap(agenticRunMessages);
  }

  const AGENTIC_STEP_ACTIVITY_KINDS = ['model_status', 'command', 'tool_stream', 'tool_result'];

  function agenticSegmentKind(segment) {
    return String(segment?.kind || '').trim();
  }

  function agenticIsStepActivitySegment(segment) {
    return AGENTIC_STEP_ACTIVITY_KINDS.includes(agenticSegmentKind(segment));
  }

  function agenticToolCallKey(row) {
    const callId = String(row.callId || row.call_id || '').trim();
    const step = Number(row.step || 0) || 0;
    return callId ? `call:${callId}` : step ? `step:${step}:${row.tool || ''}` : '';
  }

  function agenticActivityGroups(segments) {
    const groupBySegment = new Map();
    const calls = new Map();
    const seenMessages = new Set();
    let group = { id: 'start', entries: [], calls: [] };
    for (const segment of segments) {
      const { kind, streamKey } = segment;
      if (kind === 'assistant_text' && streamKey && String(segment.text || '').trim() && !seenMessages.has(streamKey)) {
        seenMessages.add(streamKey);
        group = { id: streamKey, entries: [], calls: [] };
      }
      if (kind === 'model_status') {
        group.entries.push({ segments: [segment] });
        groupBySegment.set(segment, group);
      } else if (agenticIsStepActivitySegment(segment) || kind === 'approval' || segment.toolFailure) {
        // Streams, approvals and results can arrive after a later message has started.
        const identifiedKey = segment.toolCallKey || agenticToolCallKey(segment);
        const key = identifiedKey || `legacy:${segment.tool || ''}`;
        let call = calls.get(key);
        // A new unidentified command begins a new invocation. The latest unmatched one owns its output.
        if (!identifiedKey && kind === 'command' && call?.entry.segments.some((row) => row.kind === 'command')) call = null;
        if (!call) {
          const entry = { segments: [], status: 'running' };
          call = { group, entry };
          calls.set(key, call);
          group.entries.push(entry);
          group.calls.push(entry);
        }
        call.entry.segments.push(segment);
        if (kind === 'tool_result') {
          if (!identifiedKey) {
            if (segment.status === 'failed') calls.set(segment.id, call);
            calls.delete(key);
          }
          call.entry.status = segment.status;
        } else if (kind === 'approval' && call.entry.status === 'running') {
          call.entry.status = segment.status;
        }
        groupBySegment.set(segment, call.group);
      }
    }
    return groupBySegment;
  }

  function agenticErrorGroupKey(segment) {
    const step = Number(segment?.step || 0) || 0;
    return step > 0 ? `step:${step}` : 'run';
  }

  function agenticErrorGroups(segments) {
    const groups = new Map();
    for (const segment of Array.isArray(segments) ? segments : []) {
      if (agenticSegmentKind(segment) !== 'error' || segment.toolFailure) continue;
      const key = agenticErrorGroupKey(segment);
      const group = groups.get(key) || [];
      group.push(segment);
      groups.set(key, group);
    }
    return groups;
  }

  function agenticSegmentTitle(segment) {
    const kind = agenticSegmentKind(segment);
    const step = Number(segment?.step || 0) || 0;
    const output = segment?.output && typeof segment.output === 'object' ? segment.output : {};
    const streamName = String(output.stream || '').trim();
    const tool = String(segment?.tool || '').trim();
    const consoleStream = kind === 'tool_stream' && ['terminal', 'process', 'execute_code'].includes(tool);
    if (kind === 'reasoning') return 'Reasoning';
    if (kind === 'command') return `Command${tool ? ` - ${tool}` : ''}`;
    if (kind === 'tool_result') return `Result${tool ? ` - ${tool}` : ''}`;
    if (kind === 'tool_stream') return `${consoleStream ? 'Console' : 'Stream'}${streamName ? ` ${streamName}` : ''}`;
    if (kind === 'model_status') return 'LLM result';
    if (kind === 'approval') return 'Approval required';
    if (kind === 'error') return 'Error';
    if (kind === 'recovery') return 'Recovery';
    if (kind === 'context_compression') return '컨텍스트 복구';
    return `Output${step ? ` - step ${step}` : ''}`;
  }

  function agenticSegmentSummary(segment) {
    const kind = agenticSegmentKind(segment);
    if (kind === 'command') return agenticToolInputSummary(segment?.tool, segment?.input);
    if (kind === 'tool_result') return agenticToolResultSummary(segment?.tool, segment?.output);
    if (kind === 'tool_stream') {
      const output = segment?.output && typeof segment.output === 'object' ? segment.output : {};
      const text = String(segment?.text || output.text || '').trim();
      return agenticInlineSummary(text, 180);
    }
    if (kind === 'model_status') return segment?.text || agenticModelStepSummary(segment?.output);
    return agenticInlineSummary(segment?.text || '', 180);
  }

  function agenticCommandToken(value) {
    const command = canonicalAgenticCommandName(value) || String(value || '').trim().toLowerCase();
    return AGENTIC_COMMAND_TOKENS[command] || '';
  }

  return {
    canonicalAgenticCommandName,
    agenticCommandOptions,
    agenticCommandToken,
    agenticCommandFromPrompt,
    normalizeAgenticCommandForDisplay,
    agenticCommandFromRun,
    agenticRunDisplayPrompt,
    renderAgenticCommandBadge,
    agenticRunTitle,
    agenticRunTimeLabel,
    agenticRunIdValue,
    agenticRunThreadId,
    agenticRunWorkspaceId,
    agenticRunEventList,
    agenticCompletionForRun,
    agenticThreadUserInput,
    mergeAgenticRunPreservingLocal,
    agenticRunTranscriptSegments,
    agenticAssistantMessageKey,
    agenticActivityGroups,
    agenticLatestReasoningSegment,
    agenticEventLabel,
    agenticEventSummary,
    agenticEventOutputText,
    agenticEventRequiresApproval,
    agenticEventNeedsTranscriptRender,
    agenticEventCanPatchLiveTranscript,
    agenticErrorStatus,
    agenticStreamErrorEvent,
    agenticErrorGroups,
    agenticSegmentKind,
    agenticIsStepActivitySegment,
    agenticErrorGroupKey,
    agenticSegmentTitle,
    agenticSegmentSummary,
    agenticSegmentDataText,
    agenticInlineSummary,
    agenticModelStepSummary,
    agenticTodosFromOutput,
    agenticTodoEvidenceText,
    agenticTodoStatusTone,
    agenticTodoStatusLabel,
    agenticToolInputSummary,
    agenticToolResultSummary,
    latestAgenticTodoOutput,
    agenticCurrentActivity,
    agenticRunAnswerText,
    agenticRunThinkingText,
    isAgenticRunLive,
    agenticInputBlocked,
    shouldRenderAgenticManualMessages,
    agenticConversationRuns,
    agenticRunMessages,
    agenticConversationMessages
  };
}

module.exports = { createAgenticTranscript };
