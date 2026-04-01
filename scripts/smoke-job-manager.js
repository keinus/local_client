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
  jobs.setResult(jobId, { items: 3, ok: true });
  jobs.setStatus(jobId, 'completed');

  row = jobs.getJob(jobId);
  assert(row.status === 'completed', 'status should be completed');
  assert(row.result && row.result.items === 3, 'result payload missing');
  assert(Array.isArray(row.history) && row.history.length >= 3, 'history should be recorded');
  assert(row.history.some((h) => h.result_set === true), 'result_set history missing');

  console.log(JSON.stringify({ ok: true, job_id: jobId, history: row.history.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
