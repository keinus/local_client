const { runAgenticLoop, summarizeAgenticEvents } = require('./agenticLoop');
const { completionForRun, taskStatusForCompletion } = require('./completionStatus');

function projectAgenticRunResult(result: any = {}) {
  const events = Array.isArray(result.events) ? result.events : [];
  const stats = summarizeAgenticEvents(events);
  const completionEvidence = completionForRun(result);
  const taskStatus = taskStatusForCompletion(completionEvidence);
  return {
    ...result,
    ok: true,
    status: String(stats.status || 'completed'),
    taskStatus,
    completionEvidence,
    finalText: String(result.finalText || '').trim(),
    events,
    stats: { ...stats, taskStatus, completionEvidence }
  };
}

function createAgenticRunService(dependencies: any = {}) {
  const runAgenticLoopFn = dependencies.runAgenticLoopFn || runAgenticLoop;
  return {
    async execute(options: any = {}) {
      const result = await runAgenticLoopFn(options);
      return projectAgenticRunResult(result);
    }
  };
}

const defaultService = createAgenticRunService();

async function executeAgenticRun(options: any = {}) {
  return await defaultService.execute(options);
}

module.exports = {
  createAgenticRunService,
  executeAgenticRun,
  projectAgenticRunResult
};
