function createJobService({
  state,
  getAppApi,
  terminalStatuses,
  onJobsChanged,
  onCancelError
}) {
  function isTerminalJobStatus(status) {
    return terminalStatuses.has(String(status || ''));
  }

  function activeJobCount() {
    return state.jobs.filter((job) => !isTerminalJobStatus(job.status)).length;
  }

  function vectorRebuildJobs() {
    return (Array.isArray(state.jobs) ? state.jobs : [])
      .filter((job) => String(job.kind || '') === 'wiki_vector_rebuild');
  }

  function vectorDrainJobs() {
    return (Array.isArray(state.jobs) ? state.jobs : [])
      .filter((job) => String(job.kind || '') === 'wiki_vector_drain');
  }

  function vectorJobs() {
    return (Array.isArray(state.jobs) ? state.jobs : [])
      .filter((job) => new Set(['wiki_vector_drain', 'wiki_vector_rebuild']).has(String(job.kind || '')));
  }

  function latestVectorRebuildJob() {
    return vectorRebuildJobs()[0] || null;
  }

  function latestVectorDrainJob() {
    return vectorDrainJobs()[0] || null;
  }

  function activeVectorRebuildJob() {
    const rows = vectorRebuildJobs();
    const preferredId = String(state.wikiVectorRebuildJobId || '').trim();
    if (preferredId) {
      const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
      if (preferred && !isTerminalJobStatus(preferred.status)) {
        return preferred;
      }
    }
    return rows.find((job) => !isTerminalJobStatus(job.status)) || null;
  }

  function activeVectorDrainJob() {
    const rows = vectorDrainJobs();
    const preferredId = String(state.wikiVectorDrainJobId || '').trim();
    if (preferredId) {
      const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
      if (preferred && !isTerminalJobStatus(preferred.status)) {
        return preferred;
      }
    }
    return rows.find((job) => !isTerminalJobStatus(job.status)) || null;
  }

  function currentVectorJob() {
    const active = activeVectorDrainJob() || activeVectorRebuildJob();
    if (active) return active;
    return vectorJobs()[0] || latestVectorDrainJob() || latestVectorRebuildJob();
  }

  async function refreshJobs() {
    state.jobs = (await getAppApi().listJobs({ limit: 50 })) || [];
    const activeJob = state.jobs.find((job) => !isTerminalJobStatus(job.status));
    await onJobsChanged({ jobs: state.jobs, activeJob });
  }

  async function cancelSelectedJob(jobId) {
    if (!jobId) return;
    try {
      await getAppApi().cancelJob({ jobId });
      await refreshJobs();
    } catch (err) {
      onCancelError(err);
    }
  }

  return {
    refreshJobs,
    cancelSelectedJob,
    isTerminalJobStatus,
    activeJobCount,
    vectorRebuildJobs,
    vectorDrainJobs,
    vectorJobs,
    latestVectorRebuildJob,
    latestVectorDrainJob,
    activeVectorRebuildJob,
    activeVectorDrainJob,
    currentVectorJob
  };
}

function jobTone(status) {
  const value = String(status || 'queued');
  if (value === 'failed') return 'danger';
  if (value === 'completed') return 'good';
  if (value === 'canceled') return 'muted';
  return 'warning';
}

module.exports = { createJobService, jobTone };
