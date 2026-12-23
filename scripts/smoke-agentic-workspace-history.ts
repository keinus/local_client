const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  workspaceRunDir,
  saveWorkspaceAgenticRun,
  listWorkspaceAgenticRuns,
  getWorkspaceAgenticRun
} = require('../src/agentic/workspaceHistory');
const { defaultAgenticSettings } = require('../src/agentic/agenticConfig');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-workspace-history-'));
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const indexed = path.join(tempRoot, 'indexed');
  const indexFile = path.join(workspaceRunDir(indexed), '..', 'history-index.json');
  for (let i = 0; i < 7; i++) {
    saveWorkspaceAgenticRun(indexed, { runId: 'r' + i, threadId: 't' + i, prompt: 'prompt ' + i,
      finalText: 'private full response', completedAt: new Date(1000 * i).toISOString() });
  }
  assert(fs.existsSync(indexFile), 'saves must persist the sorted project index');
  const recent = () => listWorkspaceAgenticRuns(indexed, { recentConversations: true, limit: 5 });
  assert(recent().map(row => row.runId).join() === 'r6,r5,r4,r3,r2', 'recent history should be newest first');
  saveWorkspaceAgenticRun(indexed, { runId: 'r1', completedAt: new Date(9000).toISOString() });
  const stored = fs.readFileSync(indexFile, 'utf8');
  assert(!stored.includes('private full response') && JSON.parse(stored).entries[0].summary.runId === 'r1',
    'updating a run must move its summary to the front without storing the response');
  fs.writeFileSync(indexFile, '{');
  assert(recent()[0].runId === 'r1' && JSON.parse(fs.readFileSync(indexFile, 'utf8')).entries.length === 7,
    'invalid indexes must rebuild from the source records');

  const statusWorkspaceRoot = path.join(tempRoot, 'status-repo');
  saveWorkspaceAgenticRun(statusWorkspaceRoot, { runId: 'status-transition', status: 'running', statusDetail: '도구 응답 대기' });
  const terminalUpdate = saveWorkspaceAgenticRun(statusWorkspaceRoot, { runId: 'status-transition', status: 'completed' });
  assert(terminalUpdate.statusDetail === 'completed', 'a sparse terminal update must discard the previous status detail');
  assert(terminalUpdate.status_detail === terminalUpdate.statusDetail, 'status detail aliases must agree');
  const explicitDetail = saveWorkspaceAgenticRun(statusWorkspaceRoot, { runId: 'status-detail', status: 'failed', status_detail: 'connection closed' });
  assert(explicitDetail.statusDetail === 'connection closed', 'explicit status details must survive normalization');
  const recoveredDetail = saveWorkspaceAgenticRun(statusWorkspaceRoot, {
    runId: 'older-history', status: 'completed', statusDetail: 'running',
    events: [{ type: 'run_terminal', output: { status: 'completed', ok: true } }]
  });
  assert(recoveredDetail.statusDetail === 'completed', 'stored terminal evidence must replace stale history details');
  saveWorkspaceAgenticRun(statusWorkspaceRoot, {
    runId: 'with-attachments', workspaceId: 'ws', threadId: 't', status: 'running',
    attachments: [{ kind: 'text', name: 'source.txt', textLength: 10, preview: 'preview', text: 'private complete file' },
      { kind: 'image', name: 'view.png', path: 'attachments/chat/image.png', dataUrl: 'full-image-data' }]
  });
  saveWorkspaceAgenticRun(statusWorkspaceRoot, { runId: 'with-attachments', status: 'failed', error: 'HTTP 401' });
  const references = getWorkspaceAgenticRun(statusWorkspaceRoot, 'with-attachments').attachments;
  assert(references?.length === 2 && references[0].name === 'source.txt' && references[1].path === 'attachments/chat/image.png',
    'historical recovery must retain submitted attachment references across a sparse failure update');
  assert(!references[0].text && !references[1].dataUrl, 'attachment references must exclude full file payloads');
  const knownEmpty = saveWorkspaceAgenticRun(statusWorkspaceRoot, { runId: 'without-attachments', attachments: [] });
  assert(knownEmpty.attachments?.length === 0 && recoveredDetail.attachments === undefined,
    'known empty attachment lists must remain distinguishable from older unrecorded lists');

  const first = saveWorkspaceAgenticRun(workspaceRoot, {
    runId: 'agentic:run/one',
    workspaceId: 'ws_file_history',
    threadId: 'thread-a',
    model: 'smoke-model',
    prompt: 'first workspace-local prompt',
    rawPrompt: '/plan first workspace-local prompt',
    agenticCommand: {
      command: 'plan',
      mode: 'planning',
      skillNames: ['plan', 'writing-plans'],
      source: 'slash',
      token: '/plan'
    },
    finalText: 'first workspace-local answer',
    status: 'completed',
    events: [
      { type: 'run_completed', message: 'done' },
      {
        type: 'artifact_created',
        step: 2,
        tool: 'terminal',
        callId: 'capture-one',
        output: {
          artifact: {
            id: 'artifact-history-one',
            kind: 'image',
            name: 'capture.png',
            relativePath: 'output/capture.png',
            mimeType: 'image/png',
            byteSize: 68,
            sha256: 'fixture-sha256'
          }
        }
      }
    ],
    startedAt: '2026-06-19T00:00:00.000Z',
    completedAt: '2026-06-19T00:00:01.000Z'
  });
  const legacyAlias = saveWorkspaceAgenticRun(workspaceRoot, {
    runId: 'agentic-run-two',
    workspaceId: 'ws_file_history',
    threadId: 'thread-b',
    prompt: 'second prompt',
    finalText: 'second answer',
    status: 'completed',
    agenticEvents: [{ type: 'run_completed', message: 'legacy alias input' }],
    completedAt: '2026-06-19T00:00:02.000Z'
  });
  saveWorkspaceAgenticRun(workspaceRoot, {
    runId: 'agentic-run-error',
    workspaceId: 'ws_file_history',
    threadId: 'thread-a',
    prompt: 'failing prompt',
    status: 'terminated',
    error: 'terminal_timeout',
    events: [{
      type: 'runtime_error',
      step: 2,
      message: 'terminal_timeout',
      output: {
        ok: false,
        status: 'failed',
        code: 'terminal_timeout',
        timeoutMs: 300000,
        error: 'terminal_timeout'
      }
    }],
    completedAt: '2026-06-19T00:00:01.500Z'
  });
  saveWorkspaceAgenticRun(workspaceRoot, {
    runId: 'agentic-run-error',
    workspaceId: 'ws_file_history',
    threadId: 'thread-a',
    prompt: 'failing prompt',
    status: 'failed',
    error: 'terminal_timeout',
    events: [{
      type: 'runtime_error',
      step: 2,
      message: 'terminal_timeout',
      output: {
        ok: false,
        status: 'failed',
        code: 'terminal_timeout',
        timeoutMs: 300000,
        error: 'terminal_timeout'
      }
    }],
    completedAt: '2026-06-19T00:00:01.500Z'
  });
  const longFinal = `${'long final answer body '.repeat(7000)}tail-marker`;
  saveWorkspaceAgenticRun(workspaceRoot, {
    runId: 'agentic-run-long-final',
    workspaceId: 'ws_file_history',
    threadId: 'thread-long',
    prompt: 'long final prompt',
    finalText: longFinal,
    liveOutput: longFinal,
    status: 'running',
    events: [{ type: 'text_delta', step: 1, text: 'long final answer body ' }],
    messages: [{ role: 'assistant', content: longFinal }],
    completedAt: '2026-06-18T00:00:01.000Z'
  });
  saveWorkspaceAgenticRun(workspaceRoot, {
    runId: 'agentic-run-long-final',
    workspaceId: 'ws_file_history',
    threadId: 'thread-long',
    prompt: 'long final prompt',
    finalText: 'short completion payload',
    status: 'completed',
    events: [{ type: 'run_completed', message: 'done' }],
    completedAt: '2026-06-18T00:00:02.000Z'
  });

  assert(fs.existsSync(workspaceRunDir(workspaceRoot)), 'workspace run directory should exist');
  assert(fs.existsSync(first.filePath), 'run file should be written');
  assert(first.filePath.includes(path.join('.agentic', 'history', 'runs')), 'run file should live under .agentic/history/runs');
  assert(!path.basename(first.filePath).includes(':') && !path.basename(first.filePath).includes('/'), 'run filename should be filesystem-safe');
  const canonicalStored = JSON.parse(fs.readFileSync(legacyAlias.filePath, 'utf8'));
  assert(canonicalStored.version === 2, `workspace history schema should be version 2, got ${canonicalStored.version}`);
  assert(Array.isArray(canonicalStored.events) && canonicalStored.events.length === 1, 'legacy event aliases should normalize into events');
  assert(!Object.prototype.hasOwnProperty.call(canonicalStored, 'agenticEvents'), 'workspace history should not duplicate events in agenticEvents');
  assert(!Object.prototype.hasOwnProperty.call(canonicalStored, 'agentic_events'), 'workspace history should not duplicate events in agentic_events');

  const all = listWorkspaceAgenticRuns(workspaceRoot, { limit: 10 });
  assert(all.length === 4, 'all workspace runs should be listed');
  assert(all[0].runId === 'agentic-run-two', 'runs should sort by completion time desc');

  const threadA = listWorkspaceAgenticRuns(workspaceRoot, { threadId: 'thread-a', limit: 10 });
  assert(threadA.length === 2, 'thread filter should narrow runs');
  const firstThreadRun = threadA.find((row) => row.runId === 'agentic:run/one');
  assert(firstThreadRun?.prompt === 'first workspace-local prompt', 'prompt should round-trip');
  assert(firstThreadRun?.rawPrompt === '/plan first workspace-local prompt', 'raw slash prompt should round-trip');
  assert(firstThreadRun?.agenticCommand?.command === 'plan', 'agentic command should round-trip');
  assert(Array.isArray(firstThreadRun?.skillNames) && firstThreadRun.skillNames.includes('writing-plans'), 'agentic skill names should round-trip');
  assert(firstThreadRun?.finalText === 'first workspace-local answer', 'final text should round-trip');
  assert(Array.isArray(firstThreadRun?.events) && firstThreadRun.events.length === 2, 'events should round-trip');
  const restoredArtifact = firstThreadRun.events.find((event) => event?.type === 'artifact_created')?.output?.artifact;
  assert(restoredArtifact?.relativePath === 'output/capture.png', 'image artifact metadata should survive workspace history restore');
  assert(!restoredArtifact?.dataUrl && !restoredArtifact?.absolutePath, 'workspace history must not contain image bytes or absolute paths');
  const failed = all.find((row) => row.runId === 'agentic-run-error');
  assert(failed?.status === 'failed', 'terminated status should normalize to failed');
  assert(String(failed?.statusDetail || '').includes('terminal_timeout'), 'failed status detail should include error');
  assert(Array.isArray(failed?.errorLog) && failed.errorLog.length >= 1, 'failed run should keep error log rows');
  assert(failed.errorLog.length === 1, `repeated saves should deduplicate identical error log rows, got ${failed.errorLog.length}`);
  assert(failed.errorLog.some((row) => row?.output?.code === 'terminal_timeout'), 'error log should retain structured timeout detail');
  const longRun = getWorkspaceAgenticRun(workspaceRoot, 'agentic-run-long-final');
  assert(longRun?.status === 'completed', 'long final run should keep latest completed status');
  assert(longRun?.finalText === longFinal, 'long final text should survive sparse completion overwrite');
  assert(longRun?.liveOutput === longFinal, 'long live output should survive sparse completion overwrite');
  assert(!String(longRun?.finalText || '').includes('agentic history truncated'), 'long final text should not be truncated');
  assert(Array.isArray(longRun?.events) && longRun.events.length === 2, 'same-run event history should merge instead of replacing');
  assert(Array.isArray(longRun?.messages) && longRun.messages[0]?.content === longFinal, 'same-run messages should be preserved when sparse completion has none');

  const correctedRunId = 'shorter-confirmed-markdown';
  saveWorkspaceAgenticRun(workspaceRoot, { runId: correctedRunId, status: 'running', finalText: 'longer temporary answer' });
  const confirmed = '    ok()\n';
  saveWorkspaceAgenticRun(workspaceRoot, { runId: correctedRunId, status: 'completed', finalText: confirmed,
    events: [{ type: 'run_terminal', output: { status: 'completed', finalText: confirmed } }] });
  assert(getWorkspaceAgenticRun(workspaceRoot, correctedRunId)?.finalText === confirmed,
    'a shorter authoritative terminal answer must round-trip through workspace history exactly');

  const defaults = defaultAgenticSettings();
  assert(defaults.approvals.timeoutMs === 300000, 'approval timeout default should be increased');
  assert(defaults.terminal.defaultTimeoutMs === 300000, 'terminal timeout default should be increased');
  assert(defaults.terminal.foregroundMaxTimeoutMs === 1800000, 'terminal foreground max timeout should allow long commands');

  const fetched = getWorkspaceAgenticRun(workspaceRoot, 'agentic:run/one');
  assert(fetched?.runId === 'agentic:run/one', 'get run should fetch by original run id');

  const otherWorkspace = path.join(tempRoot, 'other');
  fs.mkdirSync(otherWorkspace, { recursive: true });
  assert(listWorkspaceAgenticRuns(otherWorkspace, { limit: 10 }).length === 0, 'other workspace should not see runs');

  const longEvents = Array.from({ length: 160 }, (_, index) => {
    const step = index + 1;
    return [
      { type: 'step_start', step },
      { type: 'tool_start', step, tool: 'terminal', callId: `long-${step}`, input: { command: `echo ${step}` } },
      { type: 'tool_result', step, tool: 'terminal', callId: `long-${step}`, output: { ok: true, stdout: `result ${step}` } }
    ];
  }).flat();
  saveWorkspaceAgenticRun(workspaceRoot, { runId: 'long-steps', status: 'running', events: longEvents });
  const restoredLong = getWorkspaceAgenticRun(workspaceRoot, 'long-steps');
  assert(restoredLong.events.length === 480, '160-step saved run must retain all events');
  assert(restoredLong.events[0].step === 1, 'saved run must keep its first step');
  saveWorkspaceAgenticRun(workspaceRoot, { runId: 'long-steps', status: 'completed', events: [longEvents[479], { type: 'run_completed' }] });
  const completedLong = getWorkspaceAgenticRun(workspaceRoot, 'long-steps');
  assert(completedLong.events.length === 481, 'sparse completion must merge and retain all earlier events without duplicates');
  assert(completedLong.events[0].step === 1 && completedLong.events[479].step === 160, 'history must span the entire run after completion');

  const approvalEvents = [
    { type: 'tool_result', step: 1, tool: 'terminal', callId: 'approval-command', output: { ok: false, approval_required: true, approval_id: 'codex_history' } },
    { type: 'approval_resolved', output: { approval_id: 'codex_history', approved: false } },
    { type: 'tool_result', step: 1, tool: 'terminal', callId: 'approval-command', output: { ok: false, status: 'declined' } }
  ];
  const reviewed = saveWorkspaceAgenticRun(workspaceRoot, { runId: 'reviewed-command', status: 'completed', events: approvalEvents });
  assert(reviewed.error === '' && !reviewed.errorLog.length, 'waiting for approval and declining a command must not create saved errors');
  fs.writeFileSync(reviewed.filePath, JSON.stringify({ ...reviewed, error: 'tool_result', statusDetail: 'tool_result', errorLog: [
    { ...approvalEvents[0], message: 'tool_result', error: 'tool_result', status: 'failed' },
    { ...approvalEvents[2], message: 'tool_result', error: 'tool_result', status: 'failed' }
  ] }), 'utf8');
  const restoredReview = getWorkspaceAgenticRun(workspaceRoot, reviewed.runId);
  assert(restoredReview.error === '' && !restoredReview.errorLog.length && restoredReview.statusDetail === 'completed',
    'older saved approval rows must not show a failure when reopened');

  console.log(JSON.stringify({ ok: true, runDir: workspaceRunDir(workspaceRoot), count: all.length }));
}

main();
