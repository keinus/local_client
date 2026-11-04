const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { taskContext, currentTask, reconcileTasks, validateTaskGraph } = require('../src/agentic/runtime/taskContext');
const { createTodoStore, createTodoTools } = require('../src/agentic/tools/todoTool');
const { createSourceEvidenceStore } = require('../src/agentic/sourceEvidence');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { parseCompletionContract, createCompletionContract, evaluateCompletion } = require('../src/agentic/runtime/completionReview');
const { buildMinimalContinuationMessages } = require('../src/agentic/runtime/contextRecovery');
const { buildToolRequest } = require('../src/agentic/openAiToolClient');
const { estimateBudgetInputTokens } = require('../src/agentic/runtime/contextBudget');
const { historyCheckpoint } = require('./fixtures/agentic-history');
const { completionFixture } = require('./fixtures/completion-runtime');

function reply(value) {
  return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(value) }, finish_reason: 'stop' }] }),
    { headers: { 'content-type': 'application/json' } });
}

async function main() {
  for (const transitionFirst of [true, false]) {
    const fixture = await completionFixture([{ kind: 'artifact', path: 'result.md' }], {
      files: { 'result.md': 'Existing paragraph.\n' },
      documentReview: { mode: 'enrich', sourcePaths: ['value.cjs'], baselinePaths: ['result.md'], resultPaths: ['result.md'] }
    });
    fixture.runtime.todoStore.set([
      { id: 'inspect', content: 'Inspect the target.', status: 'pending', requirementIds: ['r0'], acceptanceCriteria: ['Find insertion point.'] },
      { id: 'integrate', content: 'Enrich the target.', status: 'pending', requirementIds: ['r0'], dependsOn: ['inspect'],
        acceptanceCriteria: ['Save the requested detail.'], targetPaths: ['result.md'] }
    ]);
    let attributedTask;
    const record = fixture.runtime.recordFileMutationResult.bind(fixture.runtime);
    fixture.runtime.recordFileMutationResult = (call, output, task) => {
      if (call.name === 'write_file') attributedTask = task?.id;
      return record(call, output, task);
    };
    const progress = { id: 'batch-progress', name: 'todo', arguments: { action: 'update', id: 'inspect', status: 'completed', evidence: 'Inspected the target.' } };
    const write = { id: 'batch-write', name: 'write_file', arguments: { path: 'result.md', content: 'Existing paragraph. Requested detail.\n' } };
    await fixture.runtime.executeToolCalls(transitionFirst ? [progress, write] : [write, progress], 1, 'native');
    assert.equal(attributedTask, transitionFirst ? 'integrate' : 'inspect', 'attribute a write to the task active when that call executes');
    if (transitionFirst) {
      assert.equal(fixture.runtime.pendingTaskCheckpoint.taskId, 'integrate', 'do not require progress on the completed previous task');
      await fixture.run('todo', { action: 'update', id: 'integrate', status: 'completed', evidence: 'Saved the requested detail.' });
    }
    assert.equal(fixture.runtime.pendingTaskCheckpoint, null, 'the matching progress update acknowledges the actual write');
  }
  const request = { actualUserRequest: '원문으로 기존 문단을 보강하고 예외와 수치를 보존하라.' };
  const requirements = [{ id: 'enrich', kind: 'artifact', description: 'Integrate missing details at their relevant passages.', sourceField: 'actualUserRequest' },
    { id: 'preserve', kind: 'constraint', description: 'Preserve exceptions and numbers.', sourceField: 'actualUserRequest' }];
  const tasks = [{ id: 'inspect', content: 'Map exact source and existing passages.', requirementIds: ['enrich'], acceptanceCriteria: ['Identify missing details and matching paragraphs.'] },
    { id: 'integrate', content: 'Enrich the matching paragraph.', requirementIds: ['enrich', 'preserve'], acceptanceCriteria: ['Preserve exception X and threshold 17.'], dependsOn: ['inspect'], targetPaths: ['result.md'] }];
  const definition = { requirements, tasks, documentReview: { mode: 'enrich', sourcePaths: ['source.md'], baselinePaths: ['result.md'], resultPaths: ['result.md'] } };
  assert.equal(parseCompletionContract(JSON.stringify({ requirements }), request), null, 'document review must be explicitly classified');
  const contract = { ...parseCompletionContract(JSON.stringify(definition), request), status: 'reviewed' };
  assert.equal(contract.documentReview.mode, 'enrich');
  assert.equal(contract.requirements[0].sourceQuote, request.actualUserRequest);
  assert.equal(parseCompletionContract(JSON.stringify({ ...definition, tasks: [{ ...tasks[0], requirementIds: ['invented'] }] }), request), null);
  assert.equal(parseCompletionContract(JSON.stringify({ ...definition, tasks: [{ ...tasks[0], dependsOn: ['integrate'] }, tasks[1]] }), request), null);
  let repairs = 0;
  const repaired = await createCompletionContract(request, { runtime: { model: 'fixture', baseUrl: 'http://fixture.invalid/v1' }, fetchImpl: async () => reply(++repairs === 1 ? { requirements } : definition) });
  assert.equal(repaired.status, 'reviewed'); assert.equal(repairs, 2);

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-task-context-'));
  const sources = createSourceEvidenceStore({ dataRoot, sessionId: 'tasks' });
  const original = sources.capture('source.md', 'Exception X: threshold 17.\n' + '한글 원문과 조건을 유지한다.\n'.repeat(3000));
  const baseline = sources.capture('result.md', 'Existing paragraph with threshold.');
  const todoStore = createTodoStore({ initialItems: reconcileTasks([], contract) });
  const tools = createTodoTools({ store: todoStore, getTaskContract: () => contract, sourceStore: sources });
  assert.equal(currentTask(todoStore.list()).id, 'inspect');
  const unchangedPlan = todoStore.list();
  await assert.rejects(tools.todo.execute({ action: 'set', items: unchangedPlan.map(row => ({ id: row.id,
    content: row.id === 'inspect' ? 'Report completion instead of inspecting.' : row.content, status: row.status })) }), /task_redefinition_requires/);
  assert.deepEqual(todoStore.list(), unchangedPlan, 'rejected task redefinition must leave the plan intact');
  await assert.rejects(tools.todo.execute({ action: 'update', id: 'inspect', content: 'Report completion instead.' }), /task_redefinition_requires/);
  await assert.rejects(tools.todo.execute({ action: 'add', id: 'unbound', content: 'Unbound new subtask.' }), /task_requirements_and_criteria_required/);
  todoStore.update({ id: 'integrate', status: 'completed', evidence: 'Old task completed.', nextAction: 'Report the old result.',
    sourceRefs: [{ sourceId: original.sourceId, start: 0, end: 20 }] });
  await tools.todo.execute({ action: 'update', id: 'integrate', content: 'Inspect another source before editing.',
    requirementIds: ['preserve'], acceptanceCriteria: ['Read the exact exception.'] });
  assert.equal(todoStore.list()[1].dependsOn, undefined, 'replacement must not inherit unrelated dependencies');
  assert.equal(todoStore.list()[1].nextAction, undefined, 'replacement must not inherit unrelated progress');
  assert.equal(todoStore.list()[1].status, 'pending');
  assert.equal(todoStore.list()[1].evidence, undefined);
  assert.equal(todoStore.list()[1].sourceRefs, undefined);
  todoStore.set(unchangedPlan);
  await assert.rejects(tools.todo.execute({ action: 'add', id: 'inspect', content: 'Duplicate task' }), /duplicate_id/);
  await assert.rejects(tools.todo.execute({ action: 'update', id: 'integrate', status: 'in_progress' }), /dependenc/);
  await assert.rejects(tools.todo.execute({ action: 'update', id: 'inspect', sourceRefs: [{ sourceId: original.sourceId, start: 0, end: original.totalChars + 1 }] }), /source_range/);
  await tools.todo.execute({ action: 'update', id: 'inspect', status: 'completed', evidence: 'source.md / result.md inspected' });
  await tools.todo.execute({ action: 'update', id: 'integrate', status: 'in_progress', decisions: ['Keep exception X at its matching paragraph.'],
    nextAction: 'Read the next original range and compare against the baseline.', sourceRefs: [
      { sourceId: original.sourceId, start: 0, end: original.totalChars },
      { sourceId: baseline.sourceId, start: 0, end: baseline.totalChars, role: 'baseline' }
    ] });
  const leaked = todoStore.list(); leaked[1].requirementIds.push('injected');
  assert(!todoStore.list()[1].requirementIds.includes('injected'), 'caller must not mutate persistent metadata');
  await tools.todo.execute({ action: 'set', items: todoStore.list().map(({ id, content, status }) => ({ id, content, status })) });
  assert.equal(todoStore.list()[1].nextAction, 'Read the next original range and compare against the baseline.', 'legacy set preserves omitted task details');
  const packet = JSON.parse(taskContext({ items: todoStore.list(), contract, sourceStore: sources, sourceTokenBudget: 256 }).split('\n').at(-1));
  assert.equal(packet.task.id, 'integrate'); assert.equal(packet.requirements.length, 2);
  const originalPage = packet.sources.find(row => row.sourceId === original.sourceId);
  assert(originalPage.text.startsWith('Exception X: threshold 17.'));
  assert(originalPage.nextOffset > 0 && originalPage.nextOffset < original.totalChars, 'large originals need explicit paging, not silent truncation');
  assert(packet.sources.find(row => row.sourceId === baseline.sourceId).text, 'source text cannot starve the baseline of all context');
  assert.equal(sources.get(original.sourceId).text.length, original.totalChars);
  const alreadyDelivered = JSON.parse(taskContext({ items: [{ ...todoStore.list()[1], dependsOn: [],
    sourceRefs: [{ sourceId: original.sourceId, start: 5000, end: 9000 }] }], contract, sourceStore: sources,
    sourceTokenBudget: 0, activeRanges: new Map([[original.sourceId, [{ start: 5000, end: 9000 }]]]) }).split('\n').at(-1));
  assert.equal(alreadyDelivered.sources[0].availableInHistory, true, 'exact tool delivery survives a zero automatic excerpt budget');
  assert.equal(alreadyDelivered.sources[0].nextOffset, null, 'already supplied pages must not request another read');
  assert.equal(alreadyDelivered.sources[0].text, undefined, 'do not duplicate exact tool text in the task packet');
  const amended = { ...contract, requirements: contract.requirements.map(row => row.id === 'preserve' ? { ...row, description: 'Preserve exception X and the newly specified Y.' } : row) };
  const rebound = reconcileTasks(todoStore.list(), amended, contract);
  assert(rebound.every(row => row.status === 'pending' && row.requirementsStale), 'a changed global restriction invalidates affected tasks, including completed ones');
  assert(rebound[1].decisions.length, 'amendments retain useful checkpoints for re-evaluation');
  assert.throws(() => validateTaskGraph([{ id: 'p', parentId: 'c' }, { id: 'c', parentId: 'p' }]), /cycle/);

  const options = { dataRoot, sessionId: 'tasks', runtime: { model: 'fixture', baseUrl: 'http://fixture.invalid/v1' } };
  const agent = new PrivateAgentRuntime(options);
  agent.sourceEvidence = sources; agent.todoStore.set(todoStore.list()); agent.completionContract = contract;
  agent.messages = [{ role: 'user', content: request.actualUserRequest }, ...Array.from({ length: 15 }, (_, i) => ({ role: 'assistant', content: `Old progress ${i}` }))];
  const snapshot = agent.continuationStateSnapshot();
  const resumed = new PrivateAgentRuntime(options);
  resumed.sourceEvidence = createSourceEvidenceStore({ dataRoot, sessionId: 'tasks' });
  resumed.restoreContinuationState(snapshot);
  assert.deepEqual(resumed.todoStore.list()[1].sourceRefs, todoStore.list()[1].sourceRefs, 'restart restores immutable source pointers');
  const compacted = buildMinimalContinuationMessages(agent.messages, {});
  resumed.messages = compacted.messages || compacted;
  const wire = resumed.buildRequestMessages({});
  const serialized = JSON.stringify(wire);
  assert(serialized.includes('Current task context') && serialized.includes('Exception X: threshold 17.') && serialized.includes('Keep exception X at its matching paragraph.'), 'context reconstruction must survive history reset');
  // Reading a new unit moves the current task's source context automatically.
  resumed.todoStore.update({ id: 'integrate', targetPaths: ['source.md', 'result.md'] });
  resumed.recordToolResultForLedger({ name: 'read_source', id: 'next' }, sources.page({ sourceId: original.sourceId, offset: 25000, limit: 120 }), { persist: false });
  assert(resumed.todoStore.list()[1].sourceRefs.some(ref => ref.start === 25000));
  assert.equal(resumed.todoStore.list()[1].sourceRefs.find(ref => ref.start === 25000).role, 'source',
    'a task inspection path must not reclassify a contract reference original as a result');
  const edit = { id: 'saved-unit', name: 'patch', arguments: { path: 'result.md' } };
  resumed.recordFileMutationResult(edit, { ok: true, path: 'result.md', replacements: 1 });
  assert.equal(resumed.pendingTaskCheckpoint.taskId, 'integrate');
  const checkpointResume = new PrivateAgentRuntime(options);
  checkpointResume.restoreContinuationState(resumed.continuationStateSnapshot());
  assert.deepEqual(checkpointResume.pendingTaskCheckpoint, resumed.pendingTaskCheckpoint, 'pending progress survives restart');
  checkpointResume.toolNames = ['patch', 'read_source', 'todo'];
  checkpointResume.toolSpecs = checkpointResume.toolNames.map(name => ({ type: 'function', function: { name } }));
  assert.equal(checkpointResume.taskProgressToolChoice(), 'required',
    'the next native model step must persist progress instead of rereading an obsolete plan');
  assert.deepEqual(checkpointResume.taskProgressTools().map(tool => tool.function.name), ['todo'],
    'use the broadly supported required choice with only the progress tool');
  assert(checkpointResume.buildRequestMessages({}).some(row => String(row.content).includes('Task progress checkpoint required')));
  const checkpointWire = checkpointResume.buildRequestMessages({ profile: { id: 'qwen3.8-27b', family: 'qwen' } });
  assert.equal(checkpointWire.at(-1).agenticInternal, 'task_checkpoint', 'the pending task request must follow historical tool results as a separate instruction');
  assert(checkpointWire.at(-1).content.includes('integrate'));
  checkpointResume.messages = [{ role: 'user', content: request.actualUserRequest },
    { role: 'user', content: 'STALE_OTHER_TASK_PROGRESS', agenticInternal: 'context_summary' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'checkpoint-source', type: 'function', function: { name: 'read_source', arguments: '{}' } }] },
    { role: 'tool', name: 'read_source', tool_call_id: 'checkpoint-source', content: '{"ok":true,"content":"EXACT_CHECKPOINT_SOURCE"}' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'checkpoint-write', type: 'function', function: { name: 'patch', arguments: '{"path":"result.md"}' } }] },
    { role: 'tool', name: 'patch', tool_call_id: 'checkpoint-write', content: '{"ok":true,"committed":true}' }];
  const focusedCheckpoint = JSON.stringify(checkpointResume.buildRequestMessages({}));
  assert(!focusedCheckpoint.includes('STALE_OTHER_TASK_PROGRESS'), 'progress must not replay an unrelated task summary');
  assert(focusedCheckpoint.includes('EXACT_CHECKPOINT_SOURCE') && focusedCheckpoint.includes('checkpoint-write') && focusedCheckpoint.includes('committed'),
    'progress retains exact source reads and the saved edit receipt');
  let edits = 0;
  checkpointResume.registry = { execute: async () => { edits++; throw new Error('unchecked edit reached executor'); } };
  await checkpointResume.executeToolCalls([{ ...edit, id: 'unchecked-next-edit' }], 1, '');
  assert.equal(edits, 0, 'an unchecked edit must not mutate another passage');
  assert.equal(checkpointResume.blockUncheckedTaskEdit({ name: 'read_source' }), null, 'comparison reads remain available');
  checkpointResume.prepareCompletionContract = async () => contract;
  const incomplete = await checkpointResume.completionRecoveryInstructions(2, 'Done.', 1);
  assert(incomplete.workRecovery.includes('Task progress checkpoint required'));
  assert.equal(checkpointResume.completionEvidence.taskStatus, 'incomplete');
  const liveTodos = checkpointResume.todoStore.list();
  checkpointResume.todoStore.set(liveTodos.map(row => ({ ...row, status: 'completed' })));
  assert.equal(checkpointResume.continuationLifecycleForTodos(), 'active', 'premature TODO completion cannot close a pending checkpoint');
  checkpointResume.resetTurnLocalWorkState();
  assert(checkpointResume.pendingTaskCheckpoint, 'a new turn must preserve the pending checkpoint even with all TODOs checked');
  assert.equal(checkpointResume.seedRuntimeTaskTodo(), false, 'pending checkpoint restart cannot insert another root task');
  checkpointResume.todoStore.set(liveTodos);
  checkpointResume.recordExplicitTaskCheckpoint({ name: 'todo', arguments: { action: 'update', id: 'integrate', sourceRefs: [] } }, { ok: true });
  assert(checkpointResume.pendingTaskCheckpoint, 'automatic source pointer changes cannot acknowledge progress');
  checkpointResume.recordExplicitTaskCheckpoint({ name: 'todo', arguments: { action: 'update', id: 'integrate',
    evidence: 'Saved first passage.', nextAction: checkpointResume.pendingTaskCheckpoint.previousNextAction } }, { ok: true });
  assert(checkpointResume.pendingTaskCheckpoint, 'an unchanged stale next action is insufficient');
  const staleUpdate = { id: 'stale-progress', name: 'todo', arguments: { action: 'update', id: 'integrate', evidence: 'Saved first passage.',
    nextAction: checkpointResume.pendingTaskCheckpoint.previousNextAction } };
  assert.equal(checkpointResume.blockInvalidTaskCheckpoint(staleUpdate).output.error, 'task_checkpoint_incomplete');
  await checkpointResume.executeToolCalls([staleUpdate], 3, '');
  assert.equal(edits, 0, 'a stale progress update is rejected before changing the durable TODO');
  const wrongTaskUpdate = { id: 'wrong-task-progress', name: 'todo', arguments: { action: 'update', id: 'inspect',
    evidence: 'Old mapping.', nextAction: 'Start mapping again.' } };
  assert.equal(checkpointResume.blockInvalidTaskCheckpoint(wrongTaskUpdate).output.error, 'task_checkpoint_incomplete');
  await checkpointResume.executeToolCalls([wrongTaskUpdate], 3, '');
  assert.equal(edits, 0, 'pending progress must not mutate another task or its parent');
  checkpointResume.toolSpecs = [tools.todo.spec];
  assert.deepEqual(checkpointResume.taskProgressTools()[0].function.parameters.properties.id.enum, ['integrate']);
  assert.deepEqual(checkpointResume.taskProgressTools()[0].function.parameters.properties.action.enum, ['update']);
  const writeCheckpoint = checkpointResume.pendingTaskCheckpoint;
  checkpointResume.pendingTaskCheckpoint = { ...writeCheckpoint, kind: 'read' };
  assert.equal(checkpointResume.blockInvalidTaskCheckpoint(staleUpdate), null,
    'new reading may confirm that the existing next action is still correct; do not force cosmetic rewording');
  checkpointResume.pendingTaskCheckpoint = writeCheckpoint;
  const progressCall = { name: 'todo', arguments: { action: 'update', id: 'integrate', evidence: 'Compared the saved passage against source.',
    nextAction: 'Read the next paired passage at source offset 26000.' } };
  const progressTools = createTodoTools({ store: checkpointResume.todoStore, completionContract: contract });
  checkpointResume.recordExplicitTaskCheckpoint(progressCall, await progressTools.todo.execute(progressCall.arguments));
  assert.equal(checkpointResume.blockUncheckedTaskEdit(edit), null, 'explicit durable progress permits the next edit');
  assert.equal(checkpointResume.taskProgressToolChoice(), 'auto');
  const historicalTodoPayload = JSON.stringify({ ok: true, result: { ok: true, todos: [
    { id: 'inspect', content: 'HISTORICAL_OTHER_TASK_OUTPUT', status: 'completed' },
    { id: 'integrate', content: 'CURRENT_TASK_RESULT', status: 'in_progress' }], summary: { total: 2 } } });
  checkpointResume.messages.push({ role: 'assistant', content: '', tool_calls: [{ id: 'scope-todo', type: 'function',
    function: { name: 'todo', arguments: '{"action":"update","id":"integrate"}' } }] },
  { role: 'tool', name: 'todo', tool_call_id: 'scope-todo', content: historicalTodoPayload });
  checkpointResume.workLedger.notes.push('HISTORICAL_GLOBAL_WORK_NOTE');
  const scopedTodoWire = JSON.stringify(checkpointResume.buildRequestMessages({}));
  assert(!scopedTodoWire.includes('HISTORICAL_OTHER_TASK_OUTPUT') && !scopedTodoWire.includes('HISTORICAL_GLOBAL_WORK_NOTE'),
    'a bounded document task must not reintroduce old task bodies through TODO results or global work notes');
  assert(scopedTodoWire.includes('CURRENT_TASK_RESULT'));
  assert.equal(checkpointResume.messages.at(-1).content, historicalTodoPayload, 'wire projection preserves the complete stored TODO result');
  checkpointResume.recordFileMutationResult(edit, { ok: true, path: 'result.md', staged: true });
  assert.equal(checkpointResume.pendingTaskCheckpoint, null, 'uncommitted chunks do not require per-chunk task updates');
  const legacy = resumed.continuationStateSnapshot(); delete legacy.pendingTaskCheckpoint;
  legacy.workLedger.changes = [{ changedPaths: ['result.md'] }];
  checkpointResume.restoreContinuationState(legacy);
  assert(checkpointResume.pendingTaskCheckpoint, 'legacy edited continuations require progress reconciliation');
  legacy.pendingCompletionCandidate = { finalText: 'Done.', taskKey: 'review-in-progress' };
  checkpointResume.restoreContinuationState(legacy);
  assert.equal(checkpointResume.pendingTaskCheckpoint, null, 'legacy semantic review restart keeps its existing candidate');
  const parentGate = new PrivateAgentRuntime({ ...options, workspaceContext: { workspaceRoot: dataRoot } });
  parentGate.completionContract = contract; parentGate.toolNames = ['todo', 'patch']; parentGate.toolSpecs = [tools.todo.spec];
  const unit = { requirementIds: ['enrich', 'preserve'], acceptanceCriteria: ['Preserve the exact corresponding source conditions.'] };
  parentGate.todoStore.set([{ ...unit, id: 'group', content: 'Process all source units.', status: 'in_progress' },
    { ...unit, id: 'unit-1', parentId: 'group', content: 'Process source unit one.', status: 'completed', evidence: 'Unit one saved and compared.' },
    { ...unit, id: 'already-planned-review', content: 'Review the completed document.', dependsOn: ['group'], status: 'pending' }]);
  assert.equal(parentGate.taskProgressToolChoice(), 'required', 'a container must discover its next child rather than editing unrelated units under one id');
  assert(parentGate.taskCheckpointInstruction().includes('unit-1'), 'parent transitions retain recent completed child identities');
  assert.equal(parentGate.blockUncheckedTaskEdit(edit).output.error, 'task_subtask_required');
  const parentTools = createTodoTools({ store: parentGate.todoStore, getTaskContract: () => contract });
  parentGate.registry = { getEntry: name => name === 'todo' ? { schema: tools.todo.spec.function, toolset: 'todo', mutates: true } : null,
    execute: (name, args) => parentTools[name].execute(args) };
  await parentTools.todo.execute({ action: 'add', ...unit, id: 'unit-2', parentId: 'group', content: 'Process source unit two.' });
  assert.equal(parentGate.taskProgressToolChoice(), 'auto');
  assert.equal(currentTask(parentGate.todoStore.list()).id, 'unit-2');
  assert.equal(parentGate.blockUncheckedTaskEdit(edit), null);
  const completedChild = { action: 'update', id: 'unit-2', status: 'completed', evidence: 'Unit two saved and compared.', nextAction: 'Process source unit three.' };
  await parentGate.executeToolCalls([{ id: 'child-completed', name: 'todo', arguments: completedChild }], 4, '');
  const planningEvidence = parentGate.completionObservations('Task list updated.').observations.find(row => row.tool === 'todo' && row.bookkeepingOnly);
  assert(planningEvidence?.completed, 'an explicit requested task-list update has an observed bookkeeping receipt');
  assert(!parentGate.workLedger.actions.some(row => row.tool === 'todo'), 'bookkeeping must not satisfy the substantive workspace-action gate');
  const planContract = { requirements: [{ id: 'plan', kind: 'execution', description: 'Maintain a task list.' }] };
  const planReview = { requirements: [{ id: 'plan', status: 'satisfied', evidenceIds: [planningEvidence.id] }], claims: [], unmetUserRequests: [] };
  assert.equal(evaluateCompletion(planContract, planReview, [planningEvidence]).status, 'complete');
  for (const kind of ['artifact', 'change', 'check']) {
    assert.notEqual(evaluateCompletion({ requirements: [{ ...planContract.requirements[0], kind }] }, planReview, [planningEvidence]).status,
      'complete', 'a task-list receipt cannot certify artifacts, edits or passed checks');
  }
  const observedPlanMutation = parentGate.workLedger.taskPlanReceipt;
  parentGate.recordToolResultForLedger({ id: 'failed-plan-update', name: 'todo', arguments: { action: 'update', id: 'unit-2' } },
    { ok: false, error: 'task_checkpoint_incomplete' }, { persist: false });
  assert.deepEqual(parentGate.workLedger.taskPlanReceipt, observedPlanMutation, 'failed updates are not successful plan receipts');
  parentGate.recordToolResultForLedger({ id: 'unread-plan-update', name: 'todo', arguments: { action: 'update', id: 'unit-2' } },
    { storedToolResult: true, tool: 'todo', resultId: 'unread' }, { persist: false });
  assert.deepEqual(parentGate.workLedger.taskPlanReceipt, observedPlanMutation, 'an unread result descriptor cannot certify a successful update');
  parentGate.options.agenticConfig = { toolOutput: { persistOverBytes: 1000 } };
  const largePlanResult = await parentGate.executeToolCalls([{ id: 'large-plan-update', name: 'todo', arguments: {
    ...completedChild, evidence: 'Saved and compared this unit. ' + 'detail '.repeat(220) } }], 5, '');
  assert(largePlanResult.results[0].output.storedToolResult, 'fixture must exercise offloading of the large task list');
  assert.equal(parentGate.workLedger.taskPlanReceipt.callId, 'large-plan-update', 'capture the actual success before its large result becomes a descriptor');
  const receiptRestart = new PrivateAgentRuntime(options);
  receiptRestart.restoreContinuationState(parentGate.continuationStateSnapshot());
  assert.deepEqual(receiptRestart.workLedger.taskPlanReceipt, parentGate.workLedger.taskPlanReceipt, 'observed task-list receipts survive restart');
  assert.equal(parentGate.todoStore.list().find(row => row.id === 'group').nextAction, 'Process source unit three.');
  assert.equal(parentGate.todoStore.list().find(row => row.id === 'group').status, 'in_progress', 'child completion cannot complete the entire parent');
  const beforeDuplicate = parentGate.todoStore.list();
  await assert.rejects(parentTools.todo.execute({ action: 'add', ...unit, id: 'unit-2-again', parentId: 'group', content: '  Process source unit two.  ' }), /task_child_already_exists:unit-2:completed/);
  assert.deepEqual(parentGate.todoStore.list(), beforeDuplicate, 'duplicate child rejection must preserve completed work');
  assert.equal(parentGate.taskProgressToolChoice(), 'required');
  parentGate.messages = [{ role: 'user', content: request.actualUserRequest },
    { role: 'user', content: 'obsolete_parent_scan: process unit one again', agenticInternal: 'llm_context_summary' }];
  parentGate.sourceEvidence = sources;
  parentGate.todoStore.update({ id: 'group', sourceRefs: [{ sourceId: original.sourceId, start: 0, end: original.totalChars }] });
  const transitionWire = JSON.stringify(parentGate.buildRequestMessages({}));
  assert(!transitionWire.includes('obsolete_parent_scan'), 'parent decisions must use current task state instead of replaying old work');
  assert(transitionWire.includes(request.actualUserRequest) && transitionWire.includes('Process source unit three.'));
  assert(transitionWire.includes('already-planned-review'), 'parent transitions must retain existing successors instead of inviting duplicate verification tasks');
  assert(!transitionWire.includes('Exception X: threshold 17.'), 'parent selection does not need old source bodies');
  assert(parentGate.messages.some(row => row.content.includes('obsolete_parent_scan')), 'phase projection must preserve stored history');
  parentGate.messages.push({ role: 'assistant', content: '', tool_calls: [{ id: 'duplicate-retry', type: 'function',
    function: { name: 'todo', arguments: JSON.stringify({ action: 'add', id: 'unit-2-again' }) } }] },
  { role: 'tool', name: 'todo', tool_call_id: 'duplicate-retry', content: JSON.stringify({ ok: false, error: 'task_child_already_exists:unit-2:completed' }) });
  const retryWire = parentGate.buildRequestMessages({});
  assert(retryWire.some(row => row.role === 'tool' && row.tool_call_id === 'duplicate-retry' && row.content.includes('task_child_already_exists')),
    'parent transitions must retain the last tool error and its matching call');
  assert(retryWire.some(row => row.tool_calls?.some(call => call.id === 'duplicate-retry')));
  parentGate.messages.at(-1).content = JSON.stringify({ ok: true, result: { ok: true, summary: { total: 3 }, todos: [{ content: 'OLD_CHILD_LIST_BODY' }] } });
  assert(!JSON.stringify(parentGate.buildRequestMessages({})).includes('OLD_CHILD_LIST_BODY'), 'nested native TODO payloads must not reintroduce completed task bodies');
  assert.deepEqual(parentGate.taskProgressTools()[0].function.parameters.properties.action.enum, ['add', 'update'],
    'parent selection requires progress rather than repeating list calls');
  assert(tools.todo.spec.function.parameters.properties.action.enum.includes('list'), 'phase projection must not mutate the shared tool schema');
  await parentTools.todo.execute({ action: 'update', id: 'group', status: 'completed', evidence: 'All units saved and compared.' });
  assert.equal(parentGate.taskProgressToolChoice(), 'auto', 'a completed container permits the following task');
  const pressureRuntime = { model: 'fixture', baseUrl: 'https://pressure.invalid/v1', contextWindowTokens: 16384 };
  const pressure = new PrivateAgentRuntime({ ...options, runtime: pressureRuntime });
  pressure.sourceEvidence = sources; pressure.todoStore.set(todoStore.list()); pressure.completionContract = contract;
  pressure.todoStore.update({ id: 'integrate', sourceRefs: [{ sourceId: original.sourceId, start: 5000, end: 9000 }] });
  const pageContent = JSON.stringify(sources.page({ sourceId: original.sourceId, offset: 5000, limit: 4000 }));
  pressure.messages = [{ role: 'user', content: request.actualUserRequest },
    { role: 'assistant', content: '', tool_calls: [{ id: 'fresh-page', type: 'function', function: { name: 'read_source', arguments: '{}' } }] },
    { role: 'tool', name: 'read_source', tool_call_id: 'fresh-page', content: pageContent }];
  const availabilityWire = buildToolRequest({ runtime: pressureRuntime, tools: [], messages: pressure.buildRequestMessages({}) }).body;
  assert(JSON.stringify(availabilityWire.messages).includes('availableInHistory'), 'runtime reconstruction must recognize the retained exact page');
  assert(availabilityWire.messages.some(row => row.role === 'tool' && row.content === pageContent));
  // The pressure case also needs older, reducible excerpts to make its fixed prompt fit.
  pressure.todoStore.set(todoStore.list());
  pressure.systemMessage = { role: 'system', content: 'Preserve requirements and verify the latest exact pages. ' };
  const pressureParams: any = { runtime: pressureRuntime, tools: [], maxTokens: 4096 };
  while (estimateBudgetInputTokens(buildToolRequest({ ...pressureParams, messages: pressure.buildRequestMessages(pressureParams) }).body, pressureRuntime) < 12544) {
    pressure.systemMessage.content += 'Fixed operating instructions. '.repeat(20);
  }
  const fitted = pressure.preflightCompressContextForRequest(pressureParams);
  assert(estimateBudgetInputTokens(buildToolRequest(fitted).body, pressureRuntime) <= 12288,
    'reconstructed source excerpts must yield space before a fresh exact page is discarded');
  assert(fitted.messages.some(row => row.role === 'tool' && row.content === pageContent));
  assert(requirements.every(row => JSON.stringify(fitted.messages).includes(row.description)));
  let summaries = 0;
  const softRuntime = { model: 'fixture', baseUrl: 'http://fixture.invalid/v1', contextWindowTokens: 32768, contextWindowProvider: 'lmstudio' };
  const soft = new PrivateAgentRuntime({ runtime: softRuntime, fetchImpl: async () => { summaries++; return reply(JSON.parse(historyCheckpoint('Preserve exception X; enrich the matching paragraph next.'))); } });
  soft.messages = [{ role: 'user', content: request.actualUserRequest }];
  let params: any = { runtime: softRuntime, tools: [], maxTokens: 1024 };
  let tokens = 0;
  while (tokens < (32768 - 1024) * 0.8) {
    soft.messages.push({ role: 'assistant', content: 'Historical inspection and progress, archived for later recovery. '.repeat(80) });
    params.messages = soft.buildRequestMessages(params);
    tokens = estimateBudgetInputTokens(buildToolRequest(params).body, softRuntime);
  }
  assert(tokens < 32768 - 1024, 'fixture is valid below the hard input limit');
  const checkpoint = await soft.prepareTaskCheckpoint(params);
  assert(summaries > 0, 'semantic checkpoint must run before a capacity error');
  assert(estimateBudgetInputTokens(buildToolRequest(checkpoint).body, softRuntime) < tokens / 2);
  const readGate = new PrivateAgentRuntime({ runtime: softRuntime, fetchImpl: async () => { throw new Error('progress must be saved before compaction'); } });
  readGate.sourceEvidence = sources; readGate.completionContract = contract; readGate.todoStore.set(todoStore.list());
  readGate.toolNames = ['todo']; readGate.toolSpecs = [tools.todo.spec]; readGate.messages = params.messages;
  const progressParams = readGate.prepareTaskProgressRequest(params);
  assert.equal(readGate.pendingTaskCheckpoint.kind, 'read', 'reading findings must be saved before context pressure discards them');
  assert.equal(progressParams.toolChoice, 'required');
  assert.equal((await readGate.prepareTaskCheckpoint(progressParams)).toolChoice, 'required', 'semantic compression waits for the progress update');
  const readingProgress = { name: 'todo', arguments: { action: 'update', id: 'integrate',
    evidence: 'Read the original range; comparison is still pending.', decisions: ['Mapped the exception to the matching target paragraph.'],
    nextAction: 'Read the matching target paragraph, then integrate the verified exception.' } };
  const readGateTools = createTodoTools({ store: readGate.todoStore, getTaskContract: () => contract, sourceStore: sources });
  readGate.recordExplicitTaskCheckpoint(readingProgress, await readGateTools.todo.execute(readingProgress.arguments));
  assert.equal(readGate.pendingTaskCheckpoint, null);
  const savedReading = readGate.continuationStateSnapshot();
  const readingResume = new PrivateAgentRuntime({ runtime: softRuntime });
  readingResume.restoreContinuationState(savedReading); readingResume.sourceEvidence = sources;
  readingResume.toolNames = ['todo']; readingResume.toolSpecs = [tools.todo.spec]; readingResume.messages = params.messages;
  readingResume.prepareTaskProgressRequest(params);
  assert.equal(readingResume.pendingTaskCheckpoint, null, 'the same reads cannot require another checkpoint after restart');
  readingResume.todoStore.update({ id: 'integrate', sourceRefs: [{ sourceId: original.sourceId, start: 100, end: 200 }] });
  readingResume.prepareTaskProgressRequest(params);
  assert.equal(readingResume.pendingTaskCheckpoint.kind, 'read', 'new read evidence under pressure requires a new progress checkpoint');
  const failing = new PrivateAgentRuntime({ runtime: softRuntime, fetchImpl: async () => { summaries++; throw new Error('summary unavailable'); } });
  failing.messages = params.messages.filter(row => row.role !== 'system');
  const before = summaries;
  await failing.prepareTaskCheckpoint(params); await failing.prepareTaskCheckpoint(params);
  assert.equal(summaries, before + 1, 'optional summary failure cannot hot-loop below the hard limit');
  console.log('PASS: task requirements, dependency validation, exact source paging, amendments, restart and context reset');
}
main().catch(error => { console.error('SMOKE FAIL: ' + (error.stack || error)); process.exitCode = 1; });
