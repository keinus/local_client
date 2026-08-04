function createJobService({
  state,
  getAppApi,
  terminalStatuses,
  onJobsChanged,
  onCancelError
}) {
  async function refreshJobs() {
    state.jobs = (await getAppApi().listJobs({ limit: 50 })) || [];
    const activeJob = state.jobs.find((job) => !terminalStatuses.has(String(job.status || '')));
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

  return { refreshJobs, cancelSelectedJob };
}

module.exports = { createJobService };
