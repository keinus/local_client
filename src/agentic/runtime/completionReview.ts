const { requestToolChat, parseJsonSafe } = require('../openAiToolClient');
const { loadPrompt } = require('../../promptResources');
const { resolveOpenAiModelProfile } = require('../../openAiModelProfile');
const { hasIndependentExitStatus, nativeVerificationKind, isRecordedVerificationCheck } = require('./verificationPolicy');
const { pathKey } = require('../toolResultClassification');
const { fits: fitsReviewBudget, reviewOutputTokens } = require('./documentReview');
const { mergeRanges, digest } = require('../sourceEvidence');
const evidenceKinds = ['answer', 'source', 'execution', 'change', 'artifact', 'check', 'constraint'];

function parseCompletionContract(content, request) {
  const value = parseJsonSafe(content, null);
  if (!Array.isArray(value?.requirements) || !value.requirements.length || value.requirements.length > 12) return null;
  const ids = new Set();
  const requirements = [];
  for (const row of value.requirements) {
    if (typeof row?.id !== 'string' || !row.id || row.id.length > 80 || ids.has(row.id)
      || !evidenceKinds.includes(row.kind) || typeof row.description !== 'string' || !row.description.trim()
      || !['actualUserRequest', 'ongoingUserTask', 'taskInstructions'].includes(row.sourceField)
      || typeof request[row.sourceField] !== 'string' || !request[row.sourceField].trim()
      || (row.path != null && (typeof row.path !== 'string' || !row.path.trim()))) return null;
    ids.add(row.id);
    requirements.push({ id: row.id, kind: row.kind, description: row.description.slice(0, 1000),
      // Bind the requirement to the original instruction without asking the
      // model to reproduce its spelling, punctuation or Unicode verbatim.
      sourceField: row.sourceField, sourceQuote: request[row.sourceField], ...(row.path ? { path: row.path } : {}),
      ...(row.kind === 'artifact' ? { artifactMode: row.artifactMode === 'existing' ? 'existing' : 'create_or_update' } : {}),
      ...(row.kind === 'execution' ? { executionMode: row.executionMode === 'started' ? 'started' : 'completed' } : {}),
      ...(row.kind === 'constraint' && ['no_changes', 'preserve_file'].includes(row.constraintMode) ? { constraintMode: row.constraintMode } : {}),
      ...(row.kind === 'check' && ['test', 'build', 'link'].includes(row.checkKind) ? { checkKind: row.checkKind } : {}) });
  }
  const documentReview = value.documentReview && typeof value.documentReview === 'object'
    && Array.isArray(value.documentReview.sourcePaths) && Array.isArray(value.documentReview.resultPaths)
    && [...value.documentReview.sourcePaths, ...value.documentReview.resultPaths].every(item => typeof item === 'string' && item.trim())
    ? { sourcePaths: [...new Set(value.documentReview.sourcePaths)], resultPaths: [...new Set(value.documentReview.resultPaths)] } : null;
  return { requirements, ...(documentReview ? { documentReview } : {}) };
}

function parseCompletionReview(content, contract) {
  const value = parseJsonSafe(content, null);
  if (!Array.isArray(value?.requirements) || value.requirements.length !== contract.requirements.length
    || !Array.isArray(value.claims) || value.claims.length > 24) return null;
  const ids = new Set(contract.requirements.map((row) => row.id));
  for (const row of value.requirements) {
    if (!ids.delete(row?.id) || !['satisfied', 'already_satisfied', 'missing', 'blocked'].includes(row.status)
      || typeof row.reason !== 'string' || !Array.isArray(row.evidenceIds)
      || row.evidenceIds.some((id) => typeof id !== 'string')) return null;
  }
  if (ids.size || value.claims.some((row) => !evidenceKinds.includes(row?.kind)
    || typeof row.description !== 'string' || !Array.isArray(row.evidenceIds)
    || row.evidenceIds.some((id) => typeof id !== 'string'))) return null;
  if (value.unmetUserRequests != null && (!Array.isArray(value.unmetUserRequests)
    || value.unmetUserRequests.some(row => typeof row !== 'string' || !row.trim()))) return null;
  return { requirements: value.requirements.map(({ id, status, evidenceIds, reason }) => ({ id, status, evidenceIds, reason })),
    unmetUserRequests: value.unmetUserRequests || [],
    claims: value.claims.map(({ kind, description, evidenceIds, artifactMode, executionMode, checkKind, constraintMode, path }) => ({ kind, description, evidenceIds,
      ...(artifactMode === 'existing' ? { artifactMode } : {}), ...(executionMode === 'started' ? { executionMode } : {}),
      ...(['no_changes', 'preserve_file'].includes(constraintMode) ? { constraintMode, ...(typeof path === 'string' ? { path } : {}) } : {}),
      ...(['test', 'build', 'link'].includes(checkKind) ? { checkKind } : {}) })) };
}

function evidenceSupports(kind, evidenceIds, observations, requirement: any = {}) {
  const referenced = evidenceIds.map((id) => observations.find((row) => row.id === id));
  if (!referenced.length || referenced.some((row) => !row)) return false;
  return referenced.some((row) => {
    if (requirement.path && ['source', 'change', 'artifact'].includes(kind) && row.kind !== 'execution'
      && pathKey(row.path) !== pathKey(requirement.path)) return false;
    if (kind === 'source') return row.kind === 'source' || (row.kind === 'execution' && Boolean(row.sourceText));
    if (kind === 'execution') return row.kind === 'execution'
      && (requirement.executionMode === 'started' ? row.started === true || row.completed === true : row.completed === true
        && !(row.reason === 'shell_exit_status_ambiguous' && row.suggestedCommands?.length));
    // The model decides whether a command verifies this requirement. A list of
    // familiar test/build executables must not reject a project's own checker.
    if (kind === 'check') return row.kind === 'execution' && row.completed === true
      && (row.accepted === true || hasIndependentExitStatus(row.command)) && row.current === true && row.exitCode === 0
      && (!['build', 'link'].includes(requirement.checkKind) || nativeVerificationKind(row.command) !== 'compile');
    if (kind === 'artifact') return row.kind === 'artifact' && row.exists === true && row.readable === true
      && (requirement.artifactMode === 'existing' || row.taskVersion === true);
    if (kind === 'change') return row.kind === 'change' && row.current === true;
    if (kind === 'constraint') {
      if (row.current !== true) return false;
      if (requirement.constraintMode === 'no_changes') return row.kind === 'constraint' && row.observedMutationPaths.length === 0;
      if (requirement.constraintMode === 'preserve_file') return row.kind === 'constraint' && requirement.path
        && row.unchangedPaths.some(file => pathKey(file) === pathKey(requirement.path));
      // Partial-file restrictions are semantic comparisons. A current source or
      // change can prove them without citing the workspace-wide constraint row.
      return row.kind === 'constraint' || (['source', 'change'].includes(row.kind)
        && (!requirement.path || pathKey(row.path) === pathKey(requirement.path)))
        || (row.kind === 'execution' && Boolean(row.sourceText));
    }
    return row.kind === kind;
  });
}

function evaluateCompletion(contract, review, observations) {
  const requirements = contract.requirements.map((requirement) => {
    const row = review.requirements.find((item) => item.id === requirement.id);
    const supported = row.status === 'already_satisfied'
      ? requirement.kind === 'change' && evidenceSupports('source', row.evidenceIds, observations.filter((item) => item.kind !== 'source' || item.current === true), requirement)
        && evidenceSupports('check', row.evidenceIds, observations)
      : row.status !== 'satisfied' || evidenceSupports(requirement.kind, row.evidenceIds, observations, requirement);
    return { ...requirement, ...row, status: supported ? row.status : 'missing',
      reason: supported ? row.reason : 'The cited runtime evidence does not establish this requirement. '
        + row.evidenceIds.map(id => observations.find(item => item.id === id)?.guidance).filter(Boolean).join(' ') };
  });
  const unsupportedClaims = review.claims.filter((claim) => !evidenceSupports(claim.kind, claim.evidenceIds, observations, claim));
  // A successful unrelated command cannot erase an observed failed verification.
  // Execution/report-only tasks are allowed to finish by reporting that failure.
  const requiresPassingWork = contract.requirements.some(row => ['change', 'check'].includes(row.kind));
  const citedCheckIds = new Set([...review.requirements.filter(row => contract.requirements.some(requirement => requirement.id === row.id && requirement.kind === 'check')),
    ...review.claims.filter(row => row.kind === 'check')].flatMap(row => row.evidenceIds));
  const failedChecks = requiresPassingWork ? observations.filter(row => row.kind === 'execution'
    && row.completed && Number.isInteger(row.exitCode) && row.exitCode !== 0
    && (citedCheckIds.has(row.id) || isRecordedVerificationCheck({ ...row, kind: row.verificationKind }))) : [];
  if (failedChecks.length) {
    for (const row of requirements.filter(row => ['change', 'check'].includes(row.kind) && ['satisfied', 'already_satisfied'].includes(row.status))) {
      row.status = 'missing';
      row.reason = 'An observed verification failure still requires a successful rerun or an honestly reported blocker: '
        + failedChecks.map(check => `${check.command} (exit ${check.exitCode})`).join(', ');
    }
  }
  const missing = requirements.filter((row) => row.status === 'missing');
  const blocked = requirements.some((row) => row.status === 'blocked');
  const unmetUserRequests = review.unmetUserRequests || [];
  return { status: missing.length || unsupportedClaims.length || unmetUserRequests.length ? 'incomplete' : blocked ? 'blocked' : 'complete',
    requirements, unsupportedClaims, unmetUserRequests, failedChecks: failedChecks.map(row => row.id) };
}

async function structuredCompletionRequest(phase, input, options: any = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener('abort', abort, { once: true });
  const timeoutMs = Math.max(45000, Math.min(180000, Number(options.runtime?.timeoutMs) || 90000));
  let timeout;
  const resetTimeout = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => controller.abort(new Error('completion_review_timeout')), timeoutMs);
  };
  resetTimeout();
  try {
    // Identical source quotes are references, not additional evidence. Keep the
    // exact instruction once instead of multiplying it for every requirement.
    const instructionTexts = [...new Set<string>((input.contract?.requirements || []).map(row => row.sourceQuote).filter(Boolean))];
    const wireInput = phase === 'review' ? { ...input, instructionTexts,
      contract: { ...input.contract, requirements: input.contract.requirements.map(({ sourceQuote, ...row }) => ({ ...row,
        ...(sourceQuote ? { instructionIndex: instructionTexts.indexOf(sourceQuote) } : {}) })) } } : input;
    const profile = options.profile || resolveOpenAiModelProfile(options.runtime?.model || '',
      { ...options.runtime?.modelMeta, baseUrl: options.runtime?.baseUrl }, options.runtime?.modelOverrides);
    const lowEffort = profile.generationCapabilities?.efforts?.includes('low') === true;
    // Thinking and the final JSON share an output budget on reasoning models.
    // Reserve that same budget in every context-fit decision below.
    const outputLimit = Math.min(16384, Number(profile.generationCapabilities?.maxOutputTokens) || 16384);
    let outputTokens = Math.min(outputLimit, reviewOutputTokens(options.runtime, lowEffort ? 8192 : 4096));
    const fits = (body, runtime) => fitsReviewBudget(body, runtime, outputTokens);
    const references = new Map<string, string>();
    const bindSnapshotRefs = value => {
      if (!value || typeof value !== 'object') return;
      if (typeof value.reviewEvidenceRef === 'string') {
        const text = options.readEvidence?.(value.reviewEvidenceRef);
        if (typeof text !== 'string' || text.length !== value.chars) throw new Error('completion_evidence_snapshot_unavailable');
        references.set(value.reviewEvidenceRef, text);
      }
      Object.values(value).forEach(bindSnapshotRefs);
    };
    bindSnapshotRefs(wireInput);
    const externalize = (value) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      const id = `evidence-${references.size + 1}`;
      references.set(id, text);
      return { reviewEvidenceRef: id, chars: text.length, preview: text.slice(0, 300),
        hint: 'This is incomplete. Read exact evidence with read_review_evidence; do not infer the omitted content.' };
    };
    const tools = [{ type: 'function', function: { name: 'read_review_evidence', description: 'Read exact input omitted from this completion review. Offsets are UTF-16 characters.', parameters: {
      type: 'object', properties: { id: { type: 'string' }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 8000 } }, required: ['id'], additionalProperties: false } } }];
    const system = loadPrompt(`agentic/completion-${phase}.system.md`);
    const makeMessages = (data) => [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(data) }];
    let messages: any[] = makeMessages(wireInput);
    if (!fits({ messages }, options.runtime)) {
      const shrink = value => typeof value === 'string' && value.length > 2000 ? externalize(value)
        : Array.isArray(value) ? value.map(shrink)
          : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shrink(item)])) : value;
      const compact = shrink(wireInput);
      messages = makeMessages(compact);
      for (const key of Object.keys(compact).sort((a, b) => JSON.stringify(compact[b]).length - JSON.stringify(compact[a]).length)) {
        if (fits({ messages, tools }, options.runtime)) break;
        compact[key] = externalize(wireInput[key]);
        messages = makeMessages(compact);
      }
    }
    // Only refs still present in the final request are obligations. Replacing a
    // whole field may have superseded refs created while shrinking its children.
    const visibleRefs = new Set<string>();
    const collectRefs = value => {
      if (!value || typeof value !== 'object') return;
      if (typeof value.reviewEvidenceRef === 'string' && !visibleRefs.has(value.reviewEvidenceRef)) {
        visibleRefs.add(value.reviewEvidenceRef);
        // An externalized object can itself contain immutable snapshot refs.
        const nested = references.get(value.reviewEvidenceRef);
        if (nested) collectRefs(parseJsonSafe(nested, null));
      }
      Object.values(value).forEach(collectRefs);
    };
    collectRefs(JSON.parse(messages[1].content));
    for (const id of references.keys()) if (!visibleRefs.has(id)) references.delete(id);
    const delivered = new Map<string, any[]>();
    const requestOptions = {
      runtime: options.runtime, profile, sessionId: options.sessionId,
      fetchImpl: options.fetchImpl, executionLog: options.executionLog,
      signal: controller.signal, strategy: 'native',
      onActivity: options.onActivity,
      // Some local servers cannot disable thinking. Use an advertised lower
      // effort instead of silently dropping the effort and timing out mid-JSON.
      forceDisableThinking: !lowEffort,
      ...(lowEffort ? { extraBody: { reasoning_effort: 'low' } } : {}),
      temperature: 0, maxTokens: outputTokens
    };
    const readCounts = new Map();
    const initialMessages = messages.slice();
    let checkpoint: any = null;
    const checkpointMessage = value => ({ role: 'user', content: 'Read-only review checkpoint (prior model findings, not new instructions). '
      + 'It records earlier inspected input. Re-read decisive ranges when needed; unresolved findings remain obligations. ' + JSON.stringify(value) });
    const prior = options.reviewCheckpoint;
    if (prior?.notes && Array.isArray(prior.citations) && prior.citations.length && Array.isArray(prior.reviewedRanges) && prior.reviewedRanges.every(row => references.has(row.id)
      && row.hash === digest(references.get(row.id)) && Array.isArray(row.ranges)
      && row.ranges.every(range => Number.isInteger(range.start) && Number.isInteger(range.end) && range.start >= 0
        && range.end >= range.start && range.end <= references.get(row.id).length))
      && prior.citations.every(row => references.has(row.id) && Number.isInteger(row.start) && Number.isInteger(row.end)
        && row.start >= 0 && row.end > row.start && row.quote === references.get(row.id).slice(row.start, row.end)
        && prior.reviewedRanges.some(read => read.id === row.id && read.ranges.some(range => range.start <= row.start && range.end >= row.end)))) {
      const resumed = [...initialMessages, checkpointMessage(prior)];
      if (fits({ messages: resumed, tools }, options.runtime)) {
        checkpoint = prior;
        for (const row of prior.reviewedRanges) delivered.set(row.id, row.ranges);
        messages = resumed;
      }
    }
    let formatRepairs = 0;
    let transportRepairs = 0;
    let unreadVerdicts = 0;
    const checkedRequest = async (params) => {
      resetTimeout();
      try { return await requestToolChat(params); }
      catch (error) {
        if (options.signal?.aborted || controller.signal.aborted) throw error;
        const status = Number(error.status);
        if (transportRepairs++ === 0 && (!status || status === 408 || status === 429 || status >= 500)) {
          resetTimeout();
          return await requestToolChat(params);
        }
        throw error;
      }
    };
    const checkpointHistory = async () => {
      const instruction = { role: 'user', content: 'REVIEW CHECKPOINT. Preserve the findings from all input read so far, including earlier checkpoint notes. '
        + (phase === 'contract' ? 'Keep every requested outcome, amendment and restriction; newer user instructions govern their scope. ' : 'Keep supported outcomes, missing outcomes, unresolved contradictions, execution failures and unsupported claims separately. ')
        + 'Return only JSON {"notes":"concise but complete review findings, not a final verdict","citations":[{"id":"evidence ref","start":0,"end":20,"quote":"exact text at that range"}]}. '
        + 'Cite the exact decisive text. Do not invent evidence or discard an unresolved problem. These notes will replace old read pages; the original input can be reread.' };
      if (!fits({ messages: [...messages, instruction] }, options.runtime)) return false;
      const out = await checkedRequest({ ...requestOptions, messages: [...messages, instruction], tools: [], toolChoice: 'none' });
      options.onUsage?.(out);
      const value = parseJsonSafe(out.content, null);
      if (out.finishReason === 'length' || typeof value?.notes !== 'string' || !value.notes.trim()
        || !Array.isArray(value.citations) || !value.citations.length) return false;
      for (const row of value.citations) {
        const source = references.get(row?.id);
        if (typeof source !== 'string' || !Number.isInteger(row.start) || !Number.isInteger(row.end)
          || row.start < 0 || row.end <= row.start || row.end > source.length || typeof row.quote !== 'string'
          || row.quote !== source.slice(row.start, row.end)
          || !(delivered.get(row.id) || []).some(range => range.start <= row.start && range.end >= row.end)) return false;
      }
      checkpoint = { notes: value.notes, citations: value.citations,
        reviewedRanges: [...delivered].map(([id, ranges]) => ({ id, ranges, hash: digest(references.get(id)) })) };
      const next = [...initialMessages, checkpointMessage(checkpoint)];
      if (!fits({ messages: next, tools }, options.runtime)) return false;
      messages = next;
      options.onCheckpoint?.(checkpoint);
      return true;
    };
    for (let attempt = 0; attempt < 128; attempt += 1) {
      if (!fits({ messages, tools: references.size ? tools : [] }, options.runtime)) return { status: 'unavailable', reason: 'review_context_exhausted' };
      const response = await checkedRequest({ ...requestOptions, messages, tools: references.size ? tools : [], toolChoice: references.size ? 'auto' : 'none' });
      options.onUsage?.(response);
      if (response.finishReason === 'length') {
        if (formatRepairs++ === 0) {
          messages.push({ role: 'user', content: 'FORMAT CORRECTION: the response was truncated. Return only the concise complete JSON object with every required id.' });
          const nextBudget = Math.min(outputLimit, reviewOutputTokens(options.runtime, outputTokens * 2));
          if (nextBudget > outputTokens && fitsReviewBudget({ messages, tools: references.size ? tools : [] }, options.runtime, nextBudget)) {
            outputTokens = nextBudget;
            requestOptions.maxTokens = nextBudget;
          }
          continue;
        }
        return { status: 'unavailable', reason: 'invalid_review_response' };
      }
      if (!response.toolCalls?.length) {
        const missing = [...references.entries()].filter(([id, text]) => text.length && !(delivered.get(id) || []).some(range => range.start === 0 && range.end >= text.length));
        if (missing.length) {
          if (unreadVerdicts++ >= 2) return { status: 'unavailable', reason: 'review_evidence_not_read' };
          messages.push({ role: 'user', content: 'The preview is incomplete. Read all omitted input before judging: ' + JSON.stringify(missing.map(([id, text]) => ({ id, chars: text.length, readRanges: delivered.get(id) || [] }))) });
          continue;
        }
        const result = phase === 'contract' ? parseCompletionContract(response.content, input) : parseCompletionReview(response.content, input.contract);
        if (result) return { status: 'reviewed', ...result, ...(checkpoint ? { evidenceCheckpoint: checkpoint } : {}) };
        if (formatRepairs++ === 0) {
          messages.push({ role: 'user', content: 'FORMAT CORRECTION: return one JSON object matching the requested schema. Include every required id exactly once, valid statuses, and evidenceIds arrays. Do not change the task or verdict to repair formatting.' });
          continue;
        }
        return { status: 'unavailable', reason: 'invalid_review_response' };
      }
      if (!references.size) return { status: 'unavailable', reason: 'invalid_review_response' };
      const assistant = { role: 'assistant', content: response.content || '', tool_calls: response.toolCalls.map(call => call.raw) };
      const outputs = [];
      for (const call of response.toolCalls) {
        const args = call.arguments || {};
        const source = references.get(args.id);
        const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
        let end = Math.min(source?.length || 0, offset + Math.max(1, Math.min(Math.floor(8000 / response.toolCalls.length), Number(args.limit) || 4000)));
        const key = JSON.stringify(args);
        readCounts.set(key, (readCounts.get(key) || 0) + 1);
        if (readCounts.get(key) > 2) return { status: 'unavailable', reason: 'review_read_no_progress' };
        const output: any = call.name === 'read_review_evidence' && source !== undefined
          ? { id: args.id, offset, end, text: source.slice(offset, end), nextOffset: end < source.length ? end : null }
          : { error: 'review_evidence_not_allowed' };
        const reserve = { role: 'user', content: 'Checkpoint space reservation. '.repeat(40) };
        const toolMessage = () => ({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(output) });
        if (!fits({ messages: [...messages, assistant, ...outputs, toolMessage(), reserve], tools }, options.runtime)) {
          if (!(await checkpointHistory())) {
            // A first oversized page can be reduced without losing any content.
            if ([...delivered.values()].some(ranges => ranges.length)) return { status: 'unavailable', reason: 'review_checkpoint_unavailable' };
          }
          while (!output.error && end - offset > 128 && !fits({ messages: [...messages, assistant, ...outputs, toolMessage(), reserve], tools }, options.runtime)) {
            end = offset + Math.floor((end - offset) / 2);
            Object.assign(output, { end, text: source.slice(offset, end), nextOffset: end < source.length ? end : null });
          }
        }
        if (!output.error && end > offset) delivered.set(args.id, mergeRanges([...(delivered.get(args.id) || []), { start: offset, end }]));
        outputs.push(toolMessage());
      }
      messages.push(assistant, ...outputs);
    }
    return { status: 'unavailable', reason: 'review_read_limit' };
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return { status: 'unavailable', reason: controller.signal.aborted ? 'review_timeout' : 'review_request_failed' };
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
  }
}

const createCompletionContract = (input, options) => structuredCompletionRequest('contract', input, options);
const reviewCompletion = (input, options) => structuredCompletionRequest('review', input, options);
module.exports = { parseCompletionContract, parseCompletionReview, evaluateCompletion, createCompletionContract, reviewCompletion };
