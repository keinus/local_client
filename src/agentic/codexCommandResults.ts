function sshCommandResult(output) {
  const content = Array.isArray(output.contentItems) && output.contentItems.find(item => item?.type === 'inputText');
  if (typeof content?.text !== 'string') return {};
  try {
    return JSON.parse(content.text) || {};
  } catch {
    return {};
  }
}

function codexCommandResults(events = [], runStatus = '') {
  const rows = new Map();
  const codexRun = events.some(event => event?.type === 'codex_thread' || event?.output?.engine === 'codex' || event?.output?.approval?.engine === 'codex');
  const live = ['running', 'waiting_approval'].includes(runStatus);
  for (const event of events) {
    const starting = event?.type === 'tool_start';
    if (!starting && event?.type !== 'tool_result') continue;
    const output = event.output || {};
    const remote = event.tool === 'ssh_run_command' || (output.type === 'dynamicToolCall' && output.tool === 'ssh_run_command');
    if (!remote && output.type !== 'commandExecution' && !(codexRun && event.tool === 'terminal')) continue;
    const key = event.callId || event.call_id || output.id || (event.step ? 'step-' + event.step : event);
    const previous = rows.get(key);
    // Approval requests use a tool_result envelope with ok: false before the command can run.
    const awaitingResult = starting || output.approval_required === true || output.status === 'inProgress';
    if (awaitingResult && previous) continue;
    const input = output.approval?.arguments || (remote ? output.arguments : null) || event.input;
    const result = remote ? sshCommandResult(output) : output;
    const exitCode = Number.isInteger(result.exitCode) ? result.exitCode : null;
    let status = 'unknown';
    if (awaitingResult) {
      status = live ? 'pending' : 'unknown';
    } else if (output.status === 'declined' || result.error === 'approval_declined') {
      status = 'not_run';
    } else if ((exitCode !== null && exitCode !== 0) || output.status === 'failed' || output.ok === false
      || output.success === false || result.ok === false || result.timedOut || result.error) {
      status = 'failed';
    } else if (exitCode === 0) {
      status = 'passed';
    }
    rows.set(key, {
      command: output.command || input?.command || previous?.command || '',
      cwd: output.cwd || input?.cwd || previous?.cwd || '',
      output: result.aggregatedOutput || [result.stdout, result.stderr, typeof result.error === 'string' ? result.error : ''].filter(Boolean).join('\n'),
      exitCode, status
    });
  }
  return [...rows.values()];
}

module.exports = { codexCommandResults };
