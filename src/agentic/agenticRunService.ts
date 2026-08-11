const { runAgenticLoop, summarizeAgenticEvents } = require('./agenticLoop');

function projectAgenticRunResult(result: any = {}) {
  const events = Array.isArray(result.events) ? result.events : [];
  const stats = summarizeAgenticEvents(events);
  return {
    ...result,
    ok: true,
    status: String(stats.status || 'completed'),
    finalText: String(result.finalText || '').trim(),
    events,
    stats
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
