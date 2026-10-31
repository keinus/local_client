function historyCheckpoint(goal) {
  return JSON.stringify({ goal, constraints: [], decisions: [], completedWork: [], pendingWork: [], evidence: [] });
}

module.exports = { historyCheckpoint };
