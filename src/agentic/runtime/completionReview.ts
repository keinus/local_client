const { requestToolChat, parseJsonSafe } = require('../openAiToolClient');
const { loadPrompt } = require('../../promptResources');
const { resolveOpenAiModelProfile } = require('../../openAiModelProfile');
const { hasIndependentExitStatus } = require('./verificationPolicy');
const { pathKey } = require('../toolResultClassification');
const { fits, reviewOutputTokens } = require('./documentReview');
const { mergeRanges } = require('../sourceEvidence');
const evidenceKinds = ['answer', 'source', 'execution', 'change', 'artifact', 'check'];

function parseCompletionContract(content, request) {
  const value = parseJsonSafe(content, null);
  if (!Array.isArray(value?.requirements) || !value.requirements.length || value.requirements.length > 12) return null;
  const ids = new Set();
  const requirements = [];
  for (const row of value.requirements) {
    if (typeof row?.id !== 'string' || !row.id || row.id.length > 80 || ids.has(row.id)
      || !evidenceKinds.includes(row.kind) || typeof row.description !== 'string' || !row.description.trim()
      || !['actualUserRequest', 'ongoingUserTask'].includes(row.sourceField)
      || typeof request[row.sourceField] !== 'string' || !request[row.sourceField].trim()
      || (row.path != null && (typeof row.path !== 'string' || !row.path.trim()))) return null;
    ids.add(row.id);
    requirements.push({ id: row.id, kind: row.kind, description: row.description.slice(0, 1000),
      // Bind the requirement to the original instruction without asking the
      // model to reproduce its spelling, punctuation or Unicode verbatim.
      sourceField: row.sourceField, sourceQuote: request[row.sourceField], ...(row.path ? { path: row.path } : {}) });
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
  return { requirements: value.requirements.map(({ id, status, evidenceIds, reason }) => ({ id, status, evidenceIds, reason })),
    claims: value.claims.map(({ kind, description, evidenceIds }) => ({ kind, description, evidenceIds })) };
}

function evidenceSupports(kind, evidenceIds, observations, requirement: any = {}) {
  const referenced = evidenceIds.map((id) => observations.find((row) => row.id === id));
  if (!referenced.length || referenced.some((row) => !row)) return false;
  return referenced.some((row) => {
    if (requirement.path && ['source', 'change', 'artifact'].includes(kind) && pathKey(row.path) !== pathKey(requirement.path)) return false;
    if (kind === 'execution') return row.kind === 'execution' && row.completed === true;
    // The model decides whether a command verifies this requirement. A list of
    // familiar test/build executables must not reject a project's own checker.
    if (kind === 'check') return row.kind === 'execution' && row.completed === true
      && (row.accepted === true || hasIndependentExitStatus(row.command)) && row.current === true && row.exitCode === 0;
    if (kind === 'artifact') return row.kind === 'artifact' && row.exists === true && row.readable === true;
    if (kind === 'change') return row.kind === 'change' && row.current === true;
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
      reason: supported ? row.reason : 'The cited runtime evidence does not establish this requirement.' };
  });
  const unsupportedClaims = review.claims.filter((claim) => !evidenceSupports(claim.kind, claim.evidenceIds, observations));
  const missing = requirements.filter((row) => row.status === 'missing');
  const blocked = requirements.some((row) => row.status === 'blocked');
  return { status: missing.length || unsupportedClaims.length ? 'incomplete' : blocked ? 'blocked' : 'complete',
    requirements, unsupportedClaims };
}

async function structuredCompletionRequest(phase, input, options: any = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener('abort', abort, { once: true });
  const timeoutMs = Math.max(45000, Math.min(180000, Number(options.runtime?.timeoutMs) || 90000));
  const timeout = setTimeout(() => controller.abort(new Error('completion_review_timeout')), timeoutMs);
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
    const references = new Map<string, string>();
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
      if (typeof value.reviewEvidenceRef === 'string') visibleRefs.add(value.reviewEvidenceRef);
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
      temperature: 0, maxTokens: reviewOutputTokens(options.runtime)
    };
    const readCounts = new Map();
    for (let attempt = 0; attempt < 128; attempt += 1) {
      if (!fits({ messages, tools: references.size ? tools : [] }, options.runtime)) return { status: 'unavailable', reason: 'review_context_exhausted' };
      const response = await requestToolChat({ ...requestOptions, messages, tools: references.size ? tools : [], toolChoice: references.size ? 'auto' : 'none' });
      options.onUsage?.(response);
      if (response.finishReason === 'length') return { status: 'unavailable', reason: 'invalid_review_response' };
      if (!response.toolCalls?.length) {
        const missing = [...references.entries()].filter(([id, text]) => text.length && !(delivered.get(id) || []).some(range => range.start === 0 && range.end >= text.length));
        if (missing.length) {
          if (attempt >= 2) return { status: 'unavailable', reason: 'review_evidence_not_read' };
          messages.push({ role: 'user', content: 'The preview is incomplete. Read all omitted input before judging: ' + JSON.stringify(missing.map(([id, text]) => ({ id, chars: text.length, readRanges: delivered.get(id) || [] }))) });
          continue;
        }
        const result = phase === 'contract' ? parseCompletionContract(response.content, input) : parseCompletionReview(response.content, input.contract);
        return result ? { status: 'reviewed', ...result } : { status: 'unavailable', reason: 'invalid_review_response' };
      }
      if (!references.size) return { status: 'unavailable', reason: 'invalid_review_response' };
      messages.push({ role: 'assistant', content: response.content || '', tool_calls: response.toolCalls.map(call => call.raw) });
      for (const call of response.toolCalls) {
        const args = call.arguments || {};
        const source = references.get(args.id);
        const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
        const end = Math.min(source?.length || 0, offset + Math.max(1, Math.min(8000, Number(args.limit) || 4000)));
        const key = JSON.stringify(args);
        readCounts.set(key, (readCounts.get(key) || 0) + 1);
        if (readCounts.get(key) > 2) return { status: 'unavailable', reason: 'review_read_no_progress' };
        const output = call.name === 'read_review_evidence' && source !== undefined
          ? { id: args.id, offset, end, text: source.slice(offset, end), nextOffset: end < source.length ? end : null }
          : { error: 'review_evidence_not_allowed' };
        if (!output.error && end > offset) delivered.set(args.id, mergeRanges([...(delivered.get(args.id) || []), { start: offset, end }]));
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(output) });
      }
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
