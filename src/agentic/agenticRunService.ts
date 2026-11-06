const { createCodexRunService } = require('./codexRunService');
const { summarizeAgenticEvents } = require('./runEvents');
const { completionForRun, taskStatusForCompletion } = require('./completionStatus');

function projectAgenticRunResult(result: any = {}) {
  const events = Array.isArray(result.events) ? result.events : [];
  const stats = summarizeAgenticEvents(events);
  const completionEvidence = completionForRun(result);
  const taskStatus = taskStatusForCompletion(completionEvidence);
  return {
    ...result,
    ok: result.ok !== false,
    status: String(result.status || stats.status || 'completed'),
    taskStatus,
    completionEvidence,
    finalText: String(result.finalText || '').trim(),
    events,
    stats: { ...stats, taskStatus, completionEvidence }
  };
}

function createAgenticRunService(dependencies: any = {}) {
  const codexService = dependencies.codexService || createCodexRunService(dependencies);
  return {
    async execute(options: any = {}) {
      const result = await codexService.execute(options);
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
