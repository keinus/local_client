// These are delivery observations, never a claim that the model followed a procedure.
function recordSkillObservation(ledger, call, output) {
  if (!output || output.ok === false || output.storedToolResult || output.repeatedToolCallSkipped) return null;
  if (call.name === 'skills_list' && Array.isArray(output.skills)) {
    const observation = {
      status: 'candidates_delivered', callId: call.id || '', query: String(call.arguments?.query || '').slice(0, 400),
      candidates: output.skills.slice(0, 100).map((skill) => ({ id: skill.id, name: skill.name }))
    };
    ledger.skillSearches = [...(ledger.skillSearches || []), observation].slice(-8);
    return observation;
  }
  if (call.name !== 'skill_view' || typeof output.content !== 'string' || !output.name
    || !/^[a-f0-9]{64}$/.test(output.contentHash || '') || !Number.isInteger(output.totalChars)
    || !Number.isInteger(output.offset) || output.offset < 0 || output.totalChars < output.offset) return null;
  const id = String(output.id || output.name);
  const relativePath = String(output.relativePath || 'SKILL.md');
  const rows = Array.isArray(ledger.skillReads) ? ledger.skillReads : [];
  const previous = rows.find((row) => row.id === id && row.relativePath === relativePath);
  const ranges = previous?.contentHash === output.contentHash && previous?.totalChars === output.totalChars
    ? [...previous.ranges] : [];
  ranges.push([output.offset, Math.min(output.totalChars, output.offset + output.content.length)]);
  const merged = [];
  for (const range of ranges.sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  // A bounded prefix remains conservative when many disjoint pages were requested.
  const coverage = merged.slice(0, 32);
  const complete = coverage.length === 1 && coverage[0][0] === 0 && coverage[0][1] === output.totalChars;
  const observation = {
    id, name: output.name, relativePath, contentHash: output.contentHash, totalChars: output.totalChars,
    ranges: coverage, deliveredChars: coverage.reduce((sum, range) => sum + range[1] - range[0], 0),
    nextOffset: complete ? null : coverage[0]?.[0] === 0 ? coverage[0][1] : 0,
    status: complete ? relativePath === 'SKILL.md' ? 'body_delivered' : 'reference_delivered' : 'page_delivered',
    callId: call.id || ''
  };
  ledger.skillReads = [...rows.filter((row) => row.id !== id || row.relativePath !== relativePath), observation].slice(-32);
  return observation;
}

function formatSkillObservations(ledger) {
  const reads = Array.isArray(ledger?.skillReads) ? ledger.skillReads : [];
  if (!reads.length) return '';
  return [
    'observed_skill_reads (delivery only; procedure completion unknown; re-read exact instructions when needed):',
    ...reads.slice(-6).map((row) => `- ${row.name}/${row.relativePath} ${row.status} ${row.deliveredChars}/${row.totalChars} chars hash=${String(row.contentHash).slice(0, 12)}${row.nextOffset == null ? '' : ` nextOffset=${row.nextOffset}`}`)
  ].join('\n');
}

function skillRefreshContext(ledger, call, output, task) {
  if (!output || output.approval_required || output.approvalRequired || output.clarification_required
    || output.repeatedToolCallSkipped || output.storedToolResult) return null;
  let reason = '';
  let context = '';
  const check = output.executionEvidence?.verification;
  const failedCheck = check?.completed && typeof check.exitCode === 'number' && check.exitCode !== 0;
  const failedCommand = ['terminal', 'process'].includes(call.name)
    && typeof output.exitCode === 'number' && output.exitCode !== 0;
  if (failedCheck || failedCommand) {
    reason = 'execution_failure';
    context = `오류 원인 조사 debugging ${String(check?.command || call.arguments?.command || '').slice(0, 200)} ${String(output.stderr || output.error || '').slice(0, 200)}`;
  } else if (call.name === 'todo' && output.ok !== false) {
    const todos = Array.isArray(output.todos) ? output.todos : [];
    const active = todos.find((todo) => todo.status === 'in_progress');
    if (active) {
      reason = 'active_task_changed';
      context = String(active.content || '').slice(0, 400);
    }
  }
  if (!reason || !context) return null;
  const key = `${reason}:${context}`;
  if ((ledger.skillRefreshKeys || []).includes(key)) return null;
  ledger.skillRefreshKeys = [...(ledger.skillRefreshKeys || []), key].slice(-8);
  return { reason, query: `${context}\n${String(task || '').slice(0, 600)}` };
}

module.exports = { recordSkillObservation, formatSkillObservations, skillRefreshContext };
