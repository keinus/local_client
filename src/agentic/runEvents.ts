const crypto = require('node:crypto');

function createAgenticRunId() {
  return `agentic_run_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
}

function summarizeAgenticEvents(events) {
  const rows = Array.isArray(events) ? events : [];
  const usageEvents = rows.filter((event) => event.type === 'model_usage');
  const reported = usageEvents.filter((event) => event.output?.available === true);
  const resolved = new Set(rows.filter((event) => event.type === 'approval_resolved').map((event) => event.output?.approval_id));
  const approvals = rows.filter((event) => event.type === 'tool_result' && event.output?.approval_required === true
    && !resolved.has(event.output.approval_id));
  return {
    usage: {
      status: !reported.length ? 'unavailable' : reported.length === usageEvents.length ? 'reported' : 'partial',
      reported_requests: reported.length,
      input_tokens: reported.length ? reported.reduce((sum, row) => sum + Number(row.output.inputTokens || 0), 0) : null,
      output_tokens: reported.length ? reported.reduce((sum, row) => sum + Number(row.output.outputTokens || 0), 0) : null,
      cached_input_tokens: reported.length ? reported.reduce((sum, row) => sum + Number(row.output.cachedInputTokens || 0), 0) : null
    },
    step_count: rows.filter((event) => event.type === 'step_start').length,
    tool_call_count: rows.filter((event) => event.type === 'tool_start').length,
    approval_required_count: approvals.length,
    status: rows.some((row) => row.type === 'done') ? 'completed' : approvals.length ? 'waiting_approval' : 'completed',
    plan_section_count: 0,
    tools: [...new Set(rows.filter((event) => event.type === 'tool_start').map((event) => String(event.tool || '')).filter(Boolean))]
  };
}

module.exports = { createAgenticRunId, summarizeAgenticEvents };
