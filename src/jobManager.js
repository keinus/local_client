const crypto = require('node:crypto');

function createJobManager() {
  const jobs = new Map();
  const MAX_JOBS = 500;

  function startJob(kind, payload) {
    trimOldJobs();
    const jobId = crypto.randomUUID();
    const row = {
      job_id: jobId,
      kind,
      payload: payload || {},
      status: 'queued',
      error: '',
      result: null,
      cancel_requested: false,
      created_at: Date.now(),
      updated_at: Date.now(),
      history: [{ at: Date.now(), status: 'queued' }]
    };
    jobs.set(jobId, row);
    return jobId;
  }

  function setStatus(jobId, status, error = '') {
    const row = jobs.get(jobId);
    if (!row) return;
    row.status = status;
    row.error = error || '';
    row.updated_at = Date.now();
    row.history.push({ at: row.updated_at, status, error: row.error || undefined });
  }

  function setResult(jobId, result) {
    const row = jobs.get(jobId);
    if (!row) return;
    row.result = result == null ? null : result;
    row.updated_at = Date.now();
    row.history.push({ at: row.updated_at, status: row.status, result_set: true });
  }

  function cancelJob(jobId) {
    const row = jobs.get(jobId);
    if (!row) return false;
    if (row.status === 'completed' || row.status === 'failed' || row.status === 'canceled') return false;
    row.cancel_requested = true;
    row.updated_at = Date.now();
    row.history.push({ at: row.updated_at, status: 'cancel_requested' });
    return true;
  }

  function isCancelRequested(jobId) {
    const row = jobs.get(jobId);
    return Boolean(row && row.cancel_requested);
  }

  function getJob(jobId) {
    return jobs.get(jobId) || null;
  }

  function listJobs(limit = 100) {
    return [...jobs.values()].sort((a, b) => b.created_at - a.created_at).slice(0, limit);
  }

  function trimOldJobs() {
    if (jobs.size < MAX_JOBS) return;
    const ordered = [...jobs.values()].sort((a, b) => a.created_at - b.created_at);
    const over = jobs.size - MAX_JOBS + 1;
    for (let i = 0; i < over; i += 1) {
      jobs.delete(ordered[i].job_id);
    }
  }

  return {
    startJob,
    setStatus,
    setResult,
    cancelJob,
    isCancelRequested,
    getJob,
    listJobs
  };
}

module.exports = { createJobManager };
