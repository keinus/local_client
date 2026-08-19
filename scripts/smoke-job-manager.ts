/* eslint-disable no-console */
const { createJobManager } = require('../src/jobManager');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const jobs = createJobManager();
  const jobId = jobs.startJob('unit_test', { a: 1 });
  let row = jobs.getJob(jobId);
  assert(row && row.status === 'queued', 'initial status should be queued');
  assert(row.result === null, 'initial result should be null');

  jobs.setStatus(jobId, 'running');
  jobs.updateJob(jobId, {
    phase: 'reading',
    progress: { current: 1, total: 3, unit: 'sources' },
    stats: { source_count: 3 },
    meta: { current_source_uri: 'paste://doc-1' }
  });
  jobs.setResult(jobId, { items: 3, ok: true });
  jobs.setStatus(jobId, 'completed');

  row = jobs.getJob(jobId);
  assert(row.status === 'completed', 'status should be completed');
  assert(row.phase === 'reading', 'phase should be updated');
  assert(row.progress && row.progress.total === 3, 'progress payload missing');
  assert(row.stats && row.stats.source_count === 3, 'stats payload missing');
  assert(row.meta && row.meta.current_source_uri === 'paste://doc-1', 'meta payload missing');
  assert(row.result && row.result.items === 3, 'result payload missing');
  assert(Array.isArray(row.history) && row.history.length >= 3, 'history should be recorded');
  assert(row.history.some((h) => h.result_set === true), 'result_set history missing');

  const summaries = jobs.listJobs(10, { includeHistory: false, includeResult: false });
  assert(summaries.length === 1, 'compact job list should preserve rows');
  assert(!Object.prototype.hasOwnProperty.call(summaries[0], 'history'), 'compact job list leaked history');
  assert(!Object.prototype.hasOwnProperty.call(summaries[0], 'result'), 'compact job list leaked result');
  assert(summaries[0].history_count === row.history.length, 'compact job list history count changed');
  assert(summaries[0].has_result === true, 'compact job list result marker changed');
  assert(jobs.getJob(jobId) === row, 'compact job list mutated the stored job');

  const activeJobs = createJobManager();
  const oldestActiveId = activeJobs.startJob('long_running', {});
  activeJobs.setStatus(oldestActiveId, 'running');
  for (let index = 0; index < 500; index += 1) {
    activeJobs.startJob('queued_followup', { index });
  }
  assert(activeJobs.getJob(oldestActiveId)?.status === 'running', 'active job must not be evicted at the retention cap');
  assert(activeJobs.cancelJob(oldestActiveId) === true, 'retained active job should remain cancelable');

  const terminalJobs = createJobManager();
  const terminalId = terminalJobs.startJob('old_terminal', {});
  terminalJobs.setStatus(terminalId, 'completed');
  for (let index = 0; index < 500; index += 1) {
    terminalJobs.startJob('queued_followup', { index });
  }
  assert(terminalJobs.getJob(terminalId) === null, 'old terminal job should be evicted at the retention cap');

  console.log(JSON.stringify({
    ok: true,
    job_id: jobId,
    history: row.history.length,
    active_retained: true,
    terminal_evicted: true
  }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
