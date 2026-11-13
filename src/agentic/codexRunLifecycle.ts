// A native goal can span several turns. Keep turn completion separate from goal
// completion, including notifications arriving before the initiating RPC returns.
function codexGoalIdentity(goal) {
  return JSON.stringify([goal?.threadId, goal?.createdAt, goal?.objective]);
}

function createCodexRunLifecycle() {
  let goal = null;
  let pursuedGoalKey = '';
  let goalRevision = 0;
  let running = false;
  let completedTurn = null;
  let requestPending = false;
  let waiter = null;
  let failure = null;

  function updateGoal(value) {
    goal = value;
    if (!goal) pursuedGoalKey = '';
    else if (goal.status === 'active') pursuedGoalKey = codexGoalIdentity(goal);
  }

  function settle() {
    if (!waiter || requestPending) return;
    if (failure) waiter.reject(failure);
    else if (completedTurn && !running && (completedTurn.status === 'interrupted' || goal?.status !== 'active')) {
      waiter.resolve(completedTurn);
    }
  }

  return {
    get goal() { return goal; },
    get pursuedGoal() { return goal && pursuedGoalKey === codexGoalIdentity(goal); },
    accept(method, params: any = {}) {
      if (method === 'thread/goal/updated' || method === 'thread/goal/cleared') {
        updateGoal(method === 'thread/goal/cleared' ? null : params.goal);
        goalRevision++;
      } else if (method === 'turn/started') {
        running = true;
      } else if (method === 'turn/completed') {
        running = false;
        completedTurn = params.turn;
      }
      settle();
    },
    fail(error) { failure = error; settle(); },
    async setGoal(request) {
      const revision = goalRevision;
      const response = await request();
      if (response?.goal && goalRevision === revision) updateGoal(response.goal);
      return response;
    },
    async run(request) {
      completedTurn = null;
      requestPending = true;
      const completed = new Promise<any>((resolve, reject) => { waiter = { resolve, reject }; });
      completed.catch(() => {});
      try {
        await request();
        requestPending = false;
        settle();
        return await completed;
      } finally {
        requestPending = false;
        waiter = null;
      }
    }
  };
}

module.exports = { createCodexRunLifecycle, codexGoalIdentity };
