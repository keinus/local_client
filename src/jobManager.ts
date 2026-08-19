const crypto = require('node:crypto');

function createJobManager() {
  const jobs = new Map();
  const MAX_JOBS = 500;
  const MAX_JOB_HISTORY = 200;

  function trimJobHistory(row) {
    if (!row || !Array.isArray(row.history) || row.history.length <= MAX_JOB_HISTORY) return;
    row.history = row.history.slice(row.history.length - MAX_JOB_HISTORY);
  }

  function startJob(kind, payload) {
    trimOldJobs();
    const jobId = crypto.randomUUID();
    const row = {
      job_id: jobId,
      kind,
      payload: payload || {},
      status: 'queued',
      phase: '',
      progress: null,
      stats: null,
      meta: null,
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

  function setStatus(jobId, status, error = '', extras = null) {
    const row = jobs.get(jobId);
    if (!row) return;
    row.status = status;
    row.error = error || '';
    if (extras && typeof extras === 'object') {
      if (Object.prototype.hasOwnProperty.call(extras, 'phase')) row.phase = extras.phase == null ? '' : String(extras.phase);
      if (Object.prototype.hasOwnProperty.call(extras, 'progress')) row.progress = extras.progress == null ? null : extras.progress;
      if (Object.prototype.hasOwnProperty.call(extras, 'stats')) row.stats = extras.stats == null ? null : extras.stats;
      if (Object.prototype.hasOwnProperty.call(extras, 'meta')) row.meta = extras.meta == null ? null : extras.meta;
    }
    row.updated_at = Date.now();
    row.history.push({
      at: row.updated_at,
      status,
      error: row.error || undefined,
      phase: row.phase || undefined,
      progress: row.progress || undefined,
      stats: row.stats || undefined
    });
    trimJobHistory(row);
  }

  function setResult(jobId, result) {
    const row = jobs.get(jobId);
    if (!row) return;
    row.result = result == null ? null : result;
    row.updated_at = Date.now();
    row.history.push({ at: row.updated_at, status: row.status, result_set: true });
    trimJobHistory(row);
  }

  function updateJob(jobId, patch: any = {}) {
    const row = jobs.get(jobId);
    if (!row || !patch || typeof patch !== 'object') return;
    if (Object.prototype.hasOwnProperty.call(patch, 'status')) row.status = String(patch.status || row.status || '');
    if (Object.prototype.hasOwnProperty.call(patch, 'phase')) row.phase = patch.phase == null ? row.phase : String(patch.phase || '');
    if (Object.prototype.hasOwnProperty.call(patch, 'progress')) row.progress = patch.progress == null ? row.progress : patch.progress;
    if (Object.prototype.hasOwnProperty.call(patch, 'stats')) row.stats = patch.stats == null ? row.stats : patch.stats;
    if (Object.prototype.hasOwnProperty.call(patch, 'meta')) row.meta = patch.meta == null ? row.meta : patch.meta;
    if (Object.prototype.hasOwnProperty.call(patch, 'error')) row.error = String(patch.error || '');
    row.updated_at = Date.now();
    row.history.push({
      at: row.updated_at,
      status: row.status,
      phase: row.phase || undefined,
      progress: row.progress || undefined,
      stats: row.stats || undefined,
      meta: row.meta || undefined,
      error: row.error || undefined
    });
    trimJobHistory(row);
  }

  function cancelJob(jobId) {
    const row = jobs.get(jobId);
    if (!row) return false;
    if (row.status === 'completed' || row.status === 'failed' || row.status === 'canceled') return false;
    row.cancel_requested = true;
    row.updated_at = Date.now();
    row.history.push({ at: row.updated_at, status: 'cancel_requested' });
    trimJobHistory(row);
    return true;
  }

  function isCancelRequested(jobId) {
    const row = jobs.get(jobId);
    return Boolean(row && row.cancel_requested);
  }

  function getJob(jobId) {
    return jobs.get(jobId) || null;
  }

  function listJobs(limit = 100, options: any = {}) {
    const rows = [...jobs.values()].sort((a, b) => b.created_at - a.created_at).slice(0, limit);
    const includeHistory = options?.includeHistory !== false;
    const includeResult = options?.includeResult !== false;
    if (includeHistory && includeResult) return rows;
    return rows.map((row) => {
      const summary = { ...row };
      if (!includeHistory) {
        summary.history_count = Array.isArray(row.history) ? row.history.length : 0;
        delete summary.history;
      }
      if (!includeResult) {
        summary.has_result = row.result != null;
        delete summary.result;
      }
      return summary;
    });
  }

  function trimOldJobs() {
    if (jobs.size < MAX_JOBS) return;
    const terminal = new Set(['completed', 'failed', 'canceled']);
    const ordered = [...jobs.values()]
      .filter((row) => terminal.has(String(row.status || '')))
      .sort((a, b) => a.created_at - b.created_at);
    const over = jobs.size - MAX_JOBS + 1;
    for (let i = 0; i < Math.min(over, ordered.length); i += 1) {
      jobs.delete(ordered[i].job_id);
    }
  }

  return {
    startJob,
    setStatus,
    setResult,
    updateJob,
    cancelJob,
    isCancelRequested,
    getJob,
    listJobs
  };
}

module.exports = { createJobManager };
