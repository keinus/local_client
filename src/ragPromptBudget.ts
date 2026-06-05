const { buildContextPackage, injectAfterFirstSystem } = require('./contextAssembler');
const {
  defaultRagSettings,
  normalizeRagSettings,
  MIN_UPSTREAM_PROMPT_MAX_BYTES,
  MAX_UPSTREAM_PROMPT_MAX_BYTES
} = require('./ragOptions');

const UPSTREAM_PROMPT_BUDGET_HEADROOM_RATIO = 0.85;
const MIN_CONTEXT_TOTAL_CHARS = 1000;
const MIN_CONTEXT_DOC_CHARS = 800;

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function estimateJsonBytes(value) {
  return Buffer.byteLength(JSON.stringify(value == null ? null : value), 'utf8');
}

function normalizeUpstreamPromptBudget(ragConfig: any = {}) {
  const defaults = defaultRagSettings();
  const maxBytes = clampInt(
    ragConfig?.upstreamPromptMaxBytes,
    defaults.upstreamPromptMaxBytes,
    MIN_UPSTREAM_PROMPT_MAX_BYTES,
    MAX_UPSTREAM_PROMPT_MAX_BYTES
  );
  return {
    maxBytes,
    targetBytes: Math.max(
      MIN_UPSTREAM_PROMPT_MAX_BYTES,
      Math.floor(maxBytes * UPSTREAM_PROMPT_BUDGET_HEADROOM_RATIO)
    ),
    headroomRatio: UPSTREAM_PROMPT_BUDGET_HEADROOM_RATIO
  };
}

function normalizeBudgetChars(budgets: any = {}) {
  const contextMaxCharsTotal = clampInt(budgets.contextMaxCharsTotal, 64000, MIN_CONTEXT_TOTAL_CHARS, 1000000);
  const contextDocsMaxChars = Math.min(
    clampInt(budgets.contextDocsMaxChars, 52000, MIN_CONTEXT_DOC_CHARS, 1000000),
    contextMaxCharsTotal
  );
  return { contextMaxCharsTotal, contextDocsMaxChars };
}

function scaledBudgets(baseBudgets, ratio) {
  const scaledTotal = Math.max(MIN_CONTEXT_TOTAL_CHARS, Math.floor(baseBudgets.contextMaxCharsTotal * ratio));
  const scaledDocs = Math.max(MIN_CONTEXT_DOC_CHARS, Math.floor(baseBudgets.contextDocsMaxChars * ratio));
  return {
    contextMaxCharsTotal: scaledTotal,
    contextDocsMaxChars: Math.min(scaledDocs, scaledTotal)
  };
}

function mergeTrace(baseTrace: any = {}, packageTrace: any = {}, budgetTrace: any = {}) {
  const timings = baseTrace?.timings && typeof baseTrace.timings === 'object'
    ? baseTrace.timings
    : packageTrace?.timings && typeof packageTrace.timings === 'object'
      ? packageTrace.timings
      : undefined;
  return {
    ...baseTrace,
    ...packageTrace,
    ...(timings ? { timings } : {}),
    ...budgetTrace
  };
}

function contextPackageForBudget({ docHits, budgets, ragConfig, trace }) {
  return buildContextPackage({
    docHits,
    budgets,
    ragConfig,
    trace
  });
}

function bodyWithContext(baseBody, contextMessage) {
  return {
    ...(baseBody || {}),
    messages: injectAfterFirstSystem(baseBody?.messages, contextMessage)
  };
}

function budgetTraceForCandidate({
  budget,
  originalBytes,
  finalBytes,
  packageTrace,
  budgetApplied,
  ratiosTried,
  streamReplay
}) {
  const compacted = Number(packageTrace?.compacted_count || 0);
  const clipped = Number(packageTrace?.clipped_count || 0);
  const omitted = Number(packageTrace?.omitted_count || 0);
  return {
    upstream_prompt_budget_bytes: budget.maxBytes,
    upstream_prompt_budget_target_bytes: budget.targetBytes,
    upstream_prompt_original_estimated_bytes: originalBytes,
    upstream_prompt_estimated_bytes: finalBytes,
    upstream_prompt_budget_applied: Boolean(budgetApplied),
    upstream_prompt_compacted_count: compacted + clipped,
    upstream_prompt_omitted_count: omitted,
    upstream_prompt_budget_ratios_tried: ratiosTried,
    ...(streamReplay ? { large_rag_stream_mode: streamReplay } : {})
  };
}

function finalWithoutContext({ baseBody, budget, originalBytes, trace, ratiosTried, streamReplay }) {
  const body = {
    ...(baseBody || {}),
    messages: Array.isArray(baseBody?.messages) ? [...baseBody.messages] : []
  };
  const bytes = estimateJsonBytes(body);
  const traceOut = mergeTrace(trace, {
    included_count: 0,
    compacted_count: 0,
    clipped_count: 0,
    omitted_count: Number(trace?.retrieved_count || 0),
    context_chars: 0,
    included_hits: []
  }, budgetTraceForCandidate({
    budget,
    originalBytes,
    finalBytes: bytes,
    packageTrace: { omitted_count: Number(trace?.retrieved_count || 0) },
    budgetApplied: true,
    ratiosTried,
    streamReplay
  }));
  return {
    body,
    trace: traceOut,
    contextMessage: null,
    packedHits: [],
    omittedHits: [],
    estimatedBytes: bytes,
    budgetApplied: true
  };
}

function fitRagBodyToByteBudget({
  baseBody,
  docHits,
  budgets,
  ragConfig,
  trace = {},
  streamReplay = ''
}: any) {
  const cfg = normalizeRagSettings(ragConfig || {});
  const budget = normalizeUpstreamPromptBudget(cfg);
  const baseBudgets = normalizeBudgetChars(budgets || cfg);
  const basePackage = contextPackageForBudget({
    docHits,
    budgets: baseBudgets,
    ragConfig: cfg,
    trace
  });
  const originalBody = bodyWithContext(baseBody, basePackage.message);
  const originalBytes = estimateJsonBytes(originalBody);
  if (originalBytes <= budget.targetBytes) {
    const traceOut = mergeTrace(trace, basePackage.trace, budgetTraceForCandidate({
      budget,
      originalBytes,
      finalBytes: originalBytes,
      packageTrace: basePackage.trace,
      budgetApplied: false,
      ratiosTried: [1],
      streamReplay
    }));
    return {
      body: originalBody,
      trace: traceOut,
      contextMessage: basePackage.message,
      packedHits: basePackage.packedHits,
      omittedHits: basePackage.omittedHits,
      estimatedBytes: originalBytes,
      budgetApplied: false
    };
  }

  const ratios = [
    0.85,
    0.7,
    0.55,
    0.42,
    0.32,
    0.24,
    0.18,
    0.13,
    0.1,
    0.075,
    0.05,
    0.035,
    0.025
  ];
  let best: any = null;
  const ratiosTried = [1];

  for (const ratio of ratios) {
    ratiosTried.push(ratio);
    const candidateBudgets = scaledBudgets(baseBudgets, ratio);
    const candidatePackage = contextPackageForBudget({
      docHits,
      budgets: candidateBudgets,
      ragConfig: cfg,
      trace
    });
    const candidateBody = bodyWithContext(baseBody, candidatePackage.message);
    const candidateBytes = estimateJsonBytes(candidateBody);
    const candidate = {
      body: candidateBody,
      trace: candidatePackage.trace,
      contextMessage: candidatePackage.message,
      packedHits: candidatePackage.packedHits,
      omittedHits: candidatePackage.omittedHits,
      estimatedBytes: candidateBytes
    };
    if (!best || candidateBytes < best.estimatedBytes) best = candidate;
    if (candidateBytes <= budget.targetBytes) {
      const traceOut = mergeTrace(trace, candidatePackage.trace, budgetTraceForCandidate({
        budget,
        originalBytes,
        finalBytes: candidateBytes,
        packageTrace: candidatePackage.trace,
        budgetApplied: true,
        ratiosTried,
        streamReplay
      }));
      return {
        ...candidate,
        trace: traceOut,
        budgetApplied: true
      };
    }
  }

  if (best && best.estimatedBytes <= budget.maxBytes) {
    return {
      ...best,
      trace: mergeTrace(trace, best.trace, budgetTraceForCandidate({
        budget,
        originalBytes,
        finalBytes: best.estimatedBytes,
        packageTrace: best.trace,
        budgetApplied: true,
        ratiosTried,
        streamReplay
      })),
      budgetApplied: true
    };
  }

  return finalWithoutContext({
    baseBody,
    budget,
    originalBytes,
    trace,
    ratiosTried,
    streamReplay
  });
}

module.exports = {
  estimateJsonBytes,
  normalizeUpstreamPromptBudget,
  fitRagBodyToByteBudget
};
