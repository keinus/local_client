function createJobService({
  state,
  getAppApi,
  terminalStatuses,
  onJobsChanged,
  onCancelError
}) {
  const detailedJobs = new Map();
  let lastJobListSignature = '';
  let refreshPromise = null;

  function isTerminalJobStatus(status) {
    return terminalStatuses.has(String(status || ''));
  }

  function activeJobCount() {
    return state.jobs.filter((job) => !isTerminalJobStatus(job.status)).length;
  }

  function vectorRebuildJobs() {
    return (Array.isArray(state.jobs) ? state.jobs : [])
      .filter((job) => String(job.kind || '') === 'wiki_search_rebuild');
  }

  function vectorDrainJobs() {
    return (Array.isArray(state.jobs) ? state.jobs : [])
      .filter((job) => String(job.kind || '') === 'wiki_search_drain');
  }

  function vectorJobs() {
    return (Array.isArray(state.jobs) ? state.jobs : [])
      .filter((job) => new Set(['wiki_search_drain', 'wiki_search_rebuild']).has(String(job.kind || '')));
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

  function jobListSignature(jobs) {
    return (Array.isArray(jobs) ? jobs : []).map((job) => JSON.stringify([
      job?.job_id || '',
      job?.status || '',
      job?.phase || '',
      job?.updated_at || 0,
      Boolean(job?.cancel_requested),
      job?.progress || null,
      job?.stats || null,
      job?.meta || null,
      job?.history_count || 0,
      Boolean(job?.has_result)
    ])).join('|');
  }

  function detailsNeededForKnowledge(jobs) {
    const rows = Array.isArray(jobs) ? jobs : [];
    const ids = new Set([
      state.wikiImportJobId,
      state.wikiKbImportJobId,
      rows.find((job) => String(job?.kind || '') === 'wiki_import')?.job_id,
      rows.find((job) => String(job?.kind || '') === 'wiki_kb_import')?.job_id
    ].map((value) => String(value || '').trim()).filter(Boolean));
    return rows.filter((job) => ids.has(String(job?.job_id || '')) && isTerminalJobStatus(job?.status));
  }

  async function readJobDetails(summary) {
    const jobId = String(summary?.job_id || '').trim();
    if (!jobId) return summary;
    const cached = detailedJobs.get(jobId);
    if (cached && Number(cached.updated_at || 0) === Number(summary?.updated_at || 0)) {
      return { ...summary, ...cached, details_loaded: true };
    }
    const detailed = await getAppApi().getJob({ jobId });
    if (!detailed) return summary;
    detailedJobs.set(jobId, detailed);
    return { ...summary, ...detailed, details_loaded: true };
  }

  async function hydrateJobSummaries(summaries) {
    const currentIds = new Set(summaries.map((job) => String(job?.job_id || '')));
    for (const jobId of detailedJobs.keys()) {
      if (!currentIds.has(jobId)) detailedJobs.delete(jobId);
    }
    const detailsById = new Map();
    await Promise.all(detailsNeededForKnowledge(summaries).map(async (job) => {
      const detailed = await readJobDetails(job);
      detailsById.set(String(job?.job_id || ''), detailed);
    }));
    return summaries.map((job) => {
      const jobId = String(job?.job_id || '');
      if (detailsById.has(jobId)) return detailsById.get(jobId);
      const cached = detailedJobs.get(jobId);
      if (cached && Number(cached.updated_at || 0) === Number(job?.updated_at || 0)) {
        return { ...job, ...cached, details_loaded: true };
      }
      return job;
    });
  }

  async function performRefreshJobs(options = {}) {
    const summaries = (await getAppApi().listJobs({
      limit: 50,
      includeHistory: false,
      includeResult: false
    })) || [];
    const nextSignature = jobListSignature(summaries);
    if (options?.force !== true && nextSignature === lastJobListSignature) {
      return { changed: false, jobs: state.jobs };
    }
    state.jobs = await hydrateJobSummaries(summaries);
    lastJobListSignature = nextSignature;
    const activeJob = state.jobs.find((job) => !isTerminalJobStatus(job.status));
    await onJobsChanged({ jobs: state.jobs, activeJob });
    return { changed: true, jobs: state.jobs, activeJob };
  }

  function refreshJobs(options = {}) {
    if (refreshPromise) return refreshPromise;
    refreshPromise = performRefreshJobs(options).finally(() => {
      refreshPromise = null;
    });
    return refreshPromise;
  }

  async function loadJobDetails(jobId) {
    const id = String(jobId || '').trim();
    if (!id) return null;
    const summary = state.jobs.find((job) => String(job?.job_id || '') === id);
    if (!summary) return null;
    const detailed = await readJobDetails(summary);
    state.jobs = state.jobs.map((job) => String(job?.job_id || '') === id ? detailed : job);
    const activeJob = state.jobs.find((job) => !isTerminalJobStatus(job.status));
    await onJobsChanged({ jobs: state.jobs, activeJob });
    return detailed;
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
    loadJobDetails,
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
