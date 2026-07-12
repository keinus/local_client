const { buildContextPackage, injectAfterFirstSystem } = require('./contextAssembler');
const {
  defaultRagSettings,
  normalizeRagSettings,
  MIN_UPSTREAM_MAX_BYTES,
  MAX_UPSTREAM_MAX_BYTES
} = require('./ragOptions');

const UPSTREAM_PROMPT_BUDGET_HEADROOM_RATIO = 0.85;
const MIN_CONTEXT_TOTAL_CHARS = 1000;
const MIN_CONTEXT_DOC_CHARS = 800;
const HISTORY_SUMMARY_ROLE = 'system';
const HISTORY_SUMMARY_HEADER = 'Previous conversation was compressed to keep the upstream request body within the configured byte budget. Preserve the user intent, constraints, decisions, file paths, commands, and unresolved questions below.';

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function estimateJsonBytes(value) {
  return Buffer.byteLength(JSON.stringify(value == null ? null : value), 'utf8');
}

function upstreamInputTooLargeError(bytes, maxBytes) {
  const err: any = new Error(`upstream_input_too_large: request body ${bytes} bytes exceeds upstream input hard cap ${maxBytes} bytes`);
  err.code = 'upstream_input_too_large';
  err.status = 413;
  err.bytes = bytes;
  err.maxBytes = maxBytes;
  return err;
}

function prepareUpstreamJsonBody(value, options: any = {}) {
  const defaults = defaultRagSettings();
  const rawMaxBytes = options.maxBytes ?? options.upstreamMaxBytes;
  const maxBytes = clampInt(
    rawMaxBytes,
    defaults.upstreamMaxBytes,
    MIN_UPSTREAM_MAX_BYTES,
    MAX_UPSTREAM_MAX_BYTES
  );
  const json = JSON.stringify(value == null ? null : value);
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > maxBytes) throw upstreamInputTooLargeError(bytes, maxBytes);
  return { json, bytes, maxBytes };
}

function messageText(message: any = {}) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (!part || typeof part !== 'object') return '';
        if (typeof part.text === 'string') return part.text;
        if (typeof part.content === 'string') return part.content;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return String(content || '');
}

function clippedOneLine(value, maxChars) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  const limit = Math.max(1, Number(maxChars || 0));
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(1, limit - 3)).trimEnd()}...`;
}

function lastUserMessageIndex(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'user') return index;
  }
  return messages.length ? messages.length - 1 : -1;
}

function recentAtomicHistorySuffix(messages, preserveCount) {
  if (!Array.isArray(messages) || preserveCount <= 0) return [];
  let start = Math.max(0, messages.length - preserveCount);
  while (start > 0 && messages[start]?.role !== 'user') start -= 1;
  return messages.slice(start);
}

function compactHistorySummary(messages, maxChars) {
  const limit = Math.max(0, Number(maxChars || 0));
  if (!messages.length || limit <= HISTORY_SUMMARY_HEADER.length + 32) return '';
  const lines = [HISTORY_SUMMARY_HEADER, ''];
  let remaining = limit - HISTORY_SUMMARY_HEADER.length - 2;
  for (let index = 0; index < messages.length; index += 1) {
    if (remaining < 48) break;
    const message = messages[index] || {};
    const role = String(message.role || 'message');
    const prefix = `${index + 1}. ${role}: `;
    const text = clippedOneLine(messageText(message), Math.min(360, Math.max(48, remaining - prefix.length)));
    if (!text) continue;
    const line = `${prefix}${text}`;
    if (line.length > remaining) break;
    lines.push(line);
    remaining -= line.length + 1;
  }
  return lines.join('\n').slice(0, limit).trim();
}

function historyTraceForBody({
  baseTrace,
  originalBody,
  body,
  applied,
  originalMessageCount,
  preservedMessageCount,
  summaryChars,
  finalBytes,
  budget,
  ratiosTried,
  streamReplay
}) {
  return mergeTrace(baseTrace, {}, {
    upstream_prompt_budget_bytes: budget.maxBytes,
    upstream_prompt_budget_target_bytes: budget.targetBytes,
    upstream_prompt_original_estimated_bytes: Number(baseTrace?.upstream_prompt_original_estimated_bytes || estimateJsonBytes(originalBody)),
    upstream_prompt_estimated_bytes: finalBytes,
    upstream_prompt_budget_applied: applied || baseTrace?.upstream_prompt_budget_applied === true,
    upstream_prompt_budget_ratios_tried: ratiosTried,
    history_compaction_applied: Boolean(applied),
    history_compaction_original_message_count: Number(originalMessageCount || 0),
    history_compaction_preserved_message_count: Number(preservedMessageCount || 0),
    history_compaction_summary_chars: Number(summaryChars || 0),
    ...(streamReplay ? { large_rag_stream_mode: streamReplay } : {})
  });
}

function oversizedCurrentInputResult({ body, trace, budget, originalBytes, ratiosTried, streamReplay }) {
  const finalBytes = estimateJsonBytes(body);
  return {
    body,
    trace: mergeTrace(trace, {}, {
      upstream_prompt_budget_bytes: budget.maxBytes,
      upstream_prompt_budget_target_bytes: budget.targetBytes,
      upstream_prompt_original_estimated_bytes: originalBytes,
      upstream_prompt_estimated_bytes: finalBytes,
      upstream_prompt_budget_applied: true,
      upstream_prompt_budget_ratios_tried: ratiosTried,
      history_compaction_applied: false,
      history_compaction_original_message_count: Array.isArray(body?.messages) ? body.messages.length : 0,
      history_compaction_preserved_message_count: Array.isArray(body?.messages) ? body.messages.length : 0,
      history_compaction_summary_chars: 0,
      ...(streamReplay ? { large_rag_stream_mode: streamReplay } : {})
    }),
    contextMessage: null,
    packedHits: [],
    omittedHits: [],
    estimatedBytes: finalBytes,
    budgetApplied: true,
    error: {
      status: 413,
      code: 'upstream_body_too_large',
      message: `Current user message exceeds upstream body budget (${finalBytes} > ${budget.maxBytes} bytes)`
    }
  };
}

function fitHistoryToByteBudget({
  body,
  trace,
  budget,
  originalBytes,
  ratiosTried,
  streamReplay
}: any) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const currentIndex = lastUserMessageIndex(messages);
  if (currentIndex < 0) {
    const bytes = estimateJsonBytes(body);
    return bytes <= budget.maxBytes
      ? { body, trace, estimatedBytes: bytes, budgetApplied: bytes > budget.targetBytes }
      : oversizedCurrentInputResult({ body, trace, budget, originalBytes, ratiosTried, streamReplay });
  }

  const prefixMessages = messages.slice(0, currentIndex);
  const currentSuffix = messages.slice(currentIndex);
  const systemMessages = prefixMessages.filter((message) => message?.role === 'system');
  const historyMessages = prefixMessages.filter((message) => message?.role !== 'system');
  const preserveVariants = [4, 2, 0];
  const summaryVariants = [4000, 2400, 1200, 600, 0];
  let best: any = null;

  for (const preserveCount of preserveVariants) {
    const recent = recentAtomicHistorySuffix(historyMessages, preserveCount);
    const older = recent.length > 0 ? historyMessages.slice(0, historyMessages.length - recent.length) : historyMessages;
    for (const summaryMaxChars of summaryVariants) {
      const summary = compactHistorySummary(older, summaryMaxChars);
      const compactedMessages = [
        ...systemMessages,
        ...(summary ? [{ role: HISTORY_SUMMARY_ROLE, content: summary }] : []),
        ...recent,
        ...currentSuffix
      ];
      const candidateBody = {
        ...(body || {}),
        messages: compactedMessages
      };
      const candidateBytes = estimateJsonBytes(candidateBody);
      const candidate = {
        body: candidateBody,
        trace: historyTraceForBody({
          baseTrace: trace,
          originalBody: body,
          body: candidateBody,
          applied: true,
          originalMessageCount: messages.length,
          preservedMessageCount: compactedMessages.length,
          summaryChars: summary.length,
          finalBytes: candidateBytes,
          budget,
          ratiosTried,
          streamReplay
        }),
        estimatedBytes: candidateBytes,
        budgetApplied: true
      };
      if (!best || candidateBytes < best.estimatedBytes) best = candidate;
      if (candidateBytes <= budget.targetBytes) return candidate;
    }
  }

  if (best && best.estimatedBytes <= budget.maxBytes) return best;

  const currentOnlyBody = {
    ...(body || {}),
    messages: [...systemMessages, ...currentSuffix]
  };
  const currentOnlyBytes = estimateJsonBytes(currentOnlyBody);
  if (currentOnlyBytes <= budget.maxBytes) {
    return {
      body: currentOnlyBody,
      trace: historyTraceForBody({
        baseTrace: trace,
        originalBody: body,
        body: currentOnlyBody,
        applied: true,
        originalMessageCount: messages.length,
        preservedMessageCount: currentOnlyBody.messages.length,
        summaryChars: 0,
        finalBytes: currentOnlyBytes,
        budget,
        ratiosTried,
        streamReplay
      }),
      estimatedBytes: currentOnlyBytes,
      budgetApplied: true
    };
  }

  return oversizedCurrentInputResult({
    body: currentOnlyBody,
    trace,
    budget,
    originalBytes,
    ratiosTried,
    streamReplay
  });
}

function normalizeUpstreamMaxBudget(ragConfig: any = {}) {
  const defaults = defaultRagSettings();
  const rawMaxBytes = ragConfig?.upstreamMaxBytes;
  const maxBytes = clampInt(
    rawMaxBytes,
    defaults.upstreamMaxBytes,
    MIN_UPSTREAM_MAX_BYTES,
    MAX_UPSTREAM_MAX_BYTES
  );
  return {
    maxBytes,
    targetBytes: Math.max(
      MIN_UPSTREAM_MAX_BYTES,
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
    history_compaction_applied: Boolean(packageTrace?.history_compaction_applied),
    history_compaction_original_message_count: Number(packageTrace?.history_compaction_original_message_count || 0),
    history_compaction_preserved_message_count: Number(packageTrace?.history_compaction_preserved_message_count || 0),
    history_compaction_summary_chars: Number(packageTrace?.history_compaction_summary_chars || 0),
    ...(streamReplay ? { large_rag_stream_mode: streamReplay } : {})
  };
}

function fitChatBodyToByteBudget({
  body,
  ragConfig,
  trace = {},
  streamReplay = ''
}: any) {
  const cfg = normalizeRagSettings(ragConfig || {});
  const budget = normalizeUpstreamMaxBudget(cfg);
  const originalBytes = estimateJsonBytes(body);
  if (originalBytes <= budget.targetBytes) {
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    return {
      body,
      trace: historyTraceForBody({
        baseTrace: trace,
        originalBody: body,
        body,
        applied: false,
        originalMessageCount: messages.length,
        preservedMessageCount: messages.length,
        summaryChars: 0,
        finalBytes: originalBytes,
        budget,
        ratiosTried: [1],
        streamReplay
      }),
      estimatedBytes: originalBytes,
      budgetApplied: false
    };
  }
  return fitHistoryToByteBudget({
    body,
    trace,
    budget,
    originalBytes,
    ratiosTried: [1],
    streamReplay
  });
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
  const budget = normalizeUpstreamMaxBudget(cfg);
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

  if (best) {
    const compactedHistory = fitHistoryToByteBudget({
      body: best.body,
      trace: mergeTrace(trace, best.trace, budgetTraceForCandidate({
        budget,
        originalBytes,
        finalBytes: best.estimatedBytes,
        packageTrace: best.trace,
        budgetApplied: true,
        ratiosTried,
        streamReplay
      })),
      budget,
      originalBytes,
      ratiosTried,
      streamReplay
    });
    if (!compactedHistory.error && compactedHistory.estimatedBytes <= budget.maxBytes) {
      return {
        ...best,
        ...compactedHistory,
        contextMessage: compactedHistory.body.messages.find((message) => String(message?.content || '').includes('[REFERENCE NOTES]')) || best.contextMessage,
        budgetApplied: true
      };
    }
  }

  const noContext = finalWithoutContext({
    baseBody,
    budget,
    originalBytes,
    trace,
    ratiosTried,
    streamReplay
  });
  const compactedNoContext = fitHistoryToByteBudget({
    body: noContext.body,
    trace: noContext.trace,
    budget,
    originalBytes,
    ratiosTried,
    streamReplay
  });
  return {
    ...noContext,
    ...compactedNoContext,
    budgetApplied: true
  };
}

module.exports = {
  estimateJsonBytes,
  fitChatBodyToByteBudget,
  normalizeUpstreamMaxBudget,
  prepareUpstreamJsonBody,
  fitRagBodyToByteBudget
};
