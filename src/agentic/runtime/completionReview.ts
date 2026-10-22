const { requestToolChat, parseJsonSafe } = require('../openAiToolClient');
const { loadPrompt } = require('../../promptResources');
const { resolveOpenAiModelProfile } = require('../../openAiModelProfile');
const { hasIndependentExitStatus } = require('./verificationPolicy');
const { pathKey } = require('../toolResultClassification');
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
  return { requirements };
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
    const data = JSON.stringify(input);
    if (data.length > 48000) return { status: 'unavailable', reason: 'review_input_too_large' };
    const profile = options.profile || resolveOpenAiModelProfile(options.runtime?.model || '',
      { ...options.runtime?.modelMeta, baseUrl: options.runtime?.baseUrl }, options.runtime?.modelOverrides);
    const lowEffort = profile.generationCapabilities?.efforts?.includes('low') === true;
    const response = await requestToolChat({
      runtime: options.runtime, profile, sessionId: options.sessionId,
      fetchImpl: options.fetchImpl, executionLog: options.executionLog,
      signal: controller.signal, tools: [], toolChoice: 'none', strategy: 'native',
      onActivity: options.onActivity,
      // Some local servers cannot disable thinking. Use an advertised lower
      // effort instead of silently dropping the effort and timing out mid-JSON.
      forceDisableThinking: !lowEffort,
      ...(lowEffort ? { extraBody: { reasoning_effort: 'low' } } : {}),
      temperature: 0, maxTokens: 4096,
      messages: [
        { role: 'system', content: loadPrompt(`agentic/completion-${phase}.system.md`) },
        { role: 'user', content: data }
      ]
    });
    options.onUsage?.(response);
    if (response.finishReason === 'length' || response.toolCalls?.length) return { status: 'unavailable', reason: 'invalid_review_response' };
    const result = phase === 'contract' ? parseCompletionContract(response.content, input) : parseCompletionReview(response.content, input.contract);
    return result ? { status: 'reviewed', ...result } : { status: 'unavailable', reason: 'invalid_review_response' };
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
