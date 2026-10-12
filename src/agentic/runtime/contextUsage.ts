const { estimateChatBodyTokens, estimateMessageTokens, estimateTextTokens } = require('../../contextWindow/tokenEstimation');
const { persistTextResult } = require('../toolOutput');
const { inputTokenScale, estimateBudgetInputTokens } = require('./contextBudget');

function requestContextUsage(body: any = {}, contextWindowTokens = 0, runtime: any = null) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const byRole = { system: 0, user: 0, assistant: 0, tool: 0 };
  for (const message of messages) if (Object.hasOwn(byRole, message.role)) byRole[message.role] += estimateMessageTokens(message);
  const system = messages.filter((message) => message.role === 'system').map((message) => String(message.content || '')).join('\n');
  const skillStart = system.indexOf('## Available Skills\n');
  const skillEnd = system.indexOf('## Project Context\n', Math.max(0, skillStart));
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const scale = runtime ? inputTokenScale(runtime) : 1;
  for (const role of Object.keys(byRole)) byRole[role] = Math.ceil(byRole[role] * scale);
  const unadjustedInputTokens = estimateChatBodyTokens(body);
  const estimatedInputTokens = runtime ? estimateBudgetInputTokens(body, runtime) : unadjustedInputTokens;
  return {
    requestBytes: Buffer.byteLength(JSON.stringify(body), 'utf8'),
    estimatedInputTokens,
    estimatedMessageTokensByRole: byRole,
    estimatedSkillGuidanceTokens: skillStart < 0 ? 0 : Math.ceil(estimateTextTokens(system.slice(skillStart, skillEnd < 0 ? undefined : skillEnd)) * scale),
    estimatedToolSchemaTokens: tools.length ? Math.ceil((Math.ceil(JSON.stringify(tools).length / 4) + 8) * scale) : 0,
    visibleToolCount: tools.length,
    visibleMcpToolCount: tools.filter((tool) => String(tool.function?.name || '').startsWith('mcp__')).length,
    contextWindowTokens: contextWindowTokens || null,
    contextWindowKnown: contextWindowTokens > 0,
    estimatedInputRatio: contextWindowTokens > 0 ? estimatedInputTokens / contextWindowTokens : null,
    estimateMethod: runtime ? runtime.agenticUsageCalibrated ? 'provider_calibrated_heuristic' : 'conservative_heuristic' : 'local_heuristic',
    unadjustedInputTokens,
    inputTokenScale: runtime ? inputTokenScale(runtime) : 1,
    contextWindowSource: runtime?.contextWindowProvider || (contextWindowTokens ? 'provider_or_configured' : 'unknown')
  };
}

// Bound history across model steps, not only the most recent tool batch. Keep
// call/result pairs and recent results; older full text remains readable on disk.
function boundHistoricalToolResults(messages, dataRoot, budgetTokens = 16000) {
  const rows = Array.isArray(messages) ? messages.slice() : [];
  if (!dataRoot) return { messages: rows, compacted: 0 };
  const toolIndexes = rows.map((message, index) => message?.role === 'tool' ? index : -1).filter((index) => index >= 0);
  let total = toolIndexes.reduce((sum, index) => sum + estimateMessageTokens(rows[index]), 0);
  const beforeTokens = total;
  let compacted = 0;
  const protectedIndexes = new Set(toolIndexes.slice(-4));
  // Preserve the complete latest batch even when it contains more than four results.
  let lastCallIndex = -1;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index].role === 'assistant' && rows[index].tool_calls?.length) { lastCallIndex = index; break; }
  }
  for (const index of toolIndexes) if (index > lastCallIndex) protectedIndexes.add(index);
  for (const index of toolIndexes) {
    if (total <= budgetTokens) break;
    if (protectedIndexes.has(index)) continue;
    const message = rows[index];
    if (typeof message.content !== 'string' || /"(?:storedToolResult|image_url|inlineData)"\s*:/.test(message.content)) continue;
    const before = estimateMessageTokens(message);
    if (before < 512) continue;
    const stored = persistTextResult(dataRoot, message.content, { tool: message.name || 'historical_tool' });
    const content = JSON.stringify({
      storedToolResult: true,
      resultId: stored.id,
      tool: message.name || '',
      bytes: stored.bytes,
      preview: message.content.slice(0, 1200),
      hint: 'Older result moved out of the active context. Use read_tool_result with resultId, offset and limit to read exact evidence.'
    });
    rows[index] = { ...message, content };
    total -= before - estimateMessageTokens(rows[index]);
    compacted += 1;
  }
  return { messages: rows, compacted, beforeTokens, afterTokens: total, budgetTokens, budgetExceeded: total > budgetTokens };
}

module.exports = { requestContextUsage, boundHistoricalToolResults };
