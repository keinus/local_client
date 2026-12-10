import crypto from 'node:crypto';

type Scope = { workspaceId: string; threadId: string };
type FollowUp = { id: string; runId: string; input: any; canSteer: boolean };
type Queue = Scope & { items: FollowUp[]; paused: string; busyId: string; starting: boolean };

function createDesktopFollowUps({ runs, startRun, steerRun, publish }) {
  const queues = new Map<string, Queue>();
  let revision = 0;
  let closed = false;
  const queueKey = ({ workspaceId, threadId }: Scope) => JSON.stringify([workspaceId, threadId]);
  const makeRunId = () => `agentic_run_${crypto.randomUUID()}`;

  function snapshot(workspaceId: string) {
    return {
      workspaceId,
      revision,
      threads: [...queues.values()].filter(queue => queue.workspaceId === workspaceId).map(queue => ({
        threadId: queue.threadId,
        paused: queue.paused,
        busyId: queue.busyId,
        starting: queue.starting,
        items: queue.items.map(({ id, input, canSteer }) => ({
          id,
          model: input.model,
          text: input.rawPrompt.slice(0, 320),
          attachmentCount: input.attachments.length,
          canSteer
        }))
      }))
    };
  }

  function changed(queue: Queue) {
    if (closed) return;
    if (!queue.items.length) queues.delete(queueKey(queue));
    revision++;
    publish(snapshot(queue.workspaceId));
  }

  function pauseReason(run) {
    if (run.taskStatus === 'needs_reply') return 'needs_reply';
    if (run.stopRequested) return 'cancelled';
    if (['cancelled', 'waiting_approval'].includes(run.status)) return run.status;
    if (run.taskStatus === 'blocked') return 'blocked';
    return run.ok === false || run.status !== 'completed' || run.events?.at(-1)?.output?.historySaved === false ? 'failed' : '';
  }

  async function drain(queue: Queue) {
    if (closed || queue.paused || queue.busyId || !queue.items.length || runs.findActiveRun(queue)) return;
    const item = queue.items[0];
    queue.busyId = item.id;
    queue.starting = true;
    changed(queue);
    try {
      await startRun({ ...item.input, workspaceId: queue.workspaceId, threadId: queue.threadId, runId: item.runId });
      queue.items.shift();
    } catch {
      item.runId = makeRunId();
      queue.paused = 'start_failed';
    } finally {
      queue.busyId = '';
      queue.starting = false;
      changed(queue);
    }
    // A run can finish before its start IPC has returned.
    void drain(queue);
  }

  function settled(run) {
    const queue = queues.get(queueKey(run));
    if (!queue || closed) return;
    const reason = pauseReason(run);
    if (queue.paused === 'needs_reply') {
      if (run.events.some(event => event.type === 'codex_user_input_answered')) queue.paused = reason;
    } else if (reason) queue.paused = reason;
    changed(queue);
    void drain(queue);
  }

  function enqueue(scope: Scope & { runId: string }, input, canSteer: boolean) {
    const active = runs.findActiveRun(scope);
    const target = active?.runId === scope.runId ? active : runs.getRecentResult(scope.runId);
    if (!target || target.runId !== scope.runId || target.workspaceId !== scope.workspaceId || target.threadId !== scope.threadId) {
      throw new Error('no_active_run');
    }
    const key = queueKey(scope);
    const queue = queues.get(key) || { workspaceId: scope.workspaceId, threadId: scope.threadId,
      items: [], paused: active ? '' : pauseReason(target), busyId: '', starting: false };
    const id = makeRunId();
    queue.items.push({ id, runId: id, input: { ...input, model: input.model || target.model }, canSteer });
    queues.set(key, queue);
    changed(queue);
    void drain(queue);
    return id;
  }

  async function change(scope: Scope & { runId: string }, action: string, id: string) {
    const queue = queues.get(queueKey(scope));
    if (!queue) throw new Error('agentic_follow_up_missing');
    if (action === 'resume') {
      if (queue.paused === 'needs_reply') throw new Error('agentic_follow_up_reply_required');
      if (queue.busyId || runs.findActiveRun(scope)) throw new Error('agentic_follow_up_busy');
      queue.paused = '';
      changed(queue);
      void drain(queue);
      return;
    }
    const item = queue.items.find(row => row.id === id);
    if (!item) throw new Error('agentic_follow_up_missing');
    if (queue.busyId === id) throw new Error('agentic_follow_up_busy');
    if (action === 'remove') {
      queue.items = queue.items.filter(row => row !== item);
      changed(queue);
      return;
    }
    if (queue.busyId) throw new Error('agentic_follow_up_busy');
    if (!item.canSteer) throw new Error('agentic_steer_requires_new_run');
    queue.busyId = id;
    changed(queue);
    try {
      await steerRun(scope, item.input);
      queue.items = queue.items.filter(row => row !== item);
    } finally {
      queue.busyId = '';
      changed(queue);
      void drain(queue);
    }
  }

  return {
    snapshot, enqueue, change, settled,
    isStarting: (scope: Scope) => queues.get(queueKey(scope))?.starting === true,
    close() { closed = true; queues.clear(); }
  };
}

module.exports = { createDesktopFollowUps };
