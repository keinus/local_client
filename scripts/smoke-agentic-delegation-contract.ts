const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { createSharedToolBudget, createIterationBudget } = require('../src/agentic/runtime/iterationBudget');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { buildToolRequest } = require('../src/agentic/openAiToolClient');
const { normalizeAgenticSettings } = require('../src/agentic/agenticConfig');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'delegate-contract-'));
  const profile = resolveOpenAiModelProfile('qwen3.8-27B', { provider: 'vllm' });
  const shared = createSharedToolBudget(3);
  const settings = normalizeAgenticSettings({ runtime: { maxToolCalls: 3, maxDelegationDepth: 2, maxConcurrentChildren: 1 }, approvals: { mode: 'off' } });
  assert.equal(normalizeAgenticSettings(JSON.parse(JSON.stringify(settings))).runtime.maxDelegationDepth, 2);
  const options = { dataRoot: root, workspaceContext: { workspaceRoot: root, policy: { writeMode: 'allow' } },
    runtime: { baseUrl: 'http://delegate.invalid/v1/chat/completions', model: profile.id, timeoutMs: 3210 }, modelProfile: profile,
    temperature: 0.73, maxTokens: 5432, extraBody: { top_p: 0.88, reasoning_effort: 'medium', chat_template_kwargs: { preserve_thinking: true } },
    agenticConfig: settings, sharedToolBudget: shared, toolsets: ['private_agent'], mcpManager: { identity: 'parent-service' }, mcpServerScope: { restricted: true, serverIds: ['docs'] } };
  const registry = createAgenticToolRegistry(options);
  const original = PrivateAgentRuntime.prototype.runConversation;
  const children = [];
  PrivateAgentRuntime.prototype.runConversation = async function () {
    children.push(this.options);
    const child = createAgenticToolRegistry(this.options);
    for (const forbidden of ['delegate_task', 'delegate', 'memory', 'memory_write', 'clarify', 'execute_code']) {
      assert.ok(!child.names().includes(forbidden), `leaf alias exposed ${forbidden}`);
      await assert.rejects(() => child.execute(forbidden, {}), /tool_not_allowed/);
    }
    assert.ok(child.names().every((name) => registry.names().includes(name)));
    assert.notEqual(this.options.agenticConfig, settings);
    assert.deepEqual(this.options.agenticConfig, settings);
    assert.notEqual(this.options.extraBody, options.extraBody);
    assert.equal(this.options.mcpManager, options.mcpManager);
    assert.deepEqual(this.options.mcpServerScope, options.mcpServerScope);
    assert.equal(this.options.maxDelegationDepth, 2);
    const body = buildToolRequest({ ...this.options, profile: this.options.modelProfile, tools: child.toolSpecs() }).body;
    assert.equal(body.temperature, 0.73);
    assert.equal(body.top_p, 0.88);
    assert.equal(body.max_tokens, 5432);
    assert.equal(body.reasoning_effort, 'medium');
    assert.equal(body.chat_template_kwargs.preserve_thinking, true);
    createIterationBudget({ maxToolCalls: 20, sharedBudget: this.options.sharedToolBudget }).nextToolCalls(2);
    this.options.onEvent({ type: 'model_usage', output: { available: true, inputTokens: 10, outputTokens: 5 } });
    return { finalText: 'child success', finishReason: 'stop' };
  };
  try {
    await assert.rejects(() => registry.execute('delegate_task', { task: 'read then edit', tasks: ['read', 'edit'] }), /delegate_task_ambiguous/);
    await assert.rejects(() => registry.execute('delegate_task', { task: 'fix', toolsets: ['read_file', 'patch'] }), /use toolset categories/);
    assert.equal(children.length, 0, 'invalid delegation contracts must fail before spending child model calls');
    shared.reserve(1); // The parent's delegate call is charged once.
    const result = await registry.execute('delegate_task', { tasks: ['inspect one', 'inspect two'], toolsets: ['all'], role: 'leaf' });
    assert.equal(result.ok, false);
    assert.equal(result.results[0].finalText, 'child success');
    assert.equal(result.results[1].error, 'agentic_tool_budget_exceeded');
    assert.equal(shared.snapshot().toolCalls, 3);
    assert.equal(result.childUsage.inputTokens, 10);
    const empty = createAgenticToolRegistry({ ...options, allowedToolNames: [], toolsets: [] });
    assert.deepEqual(empty.names(), []);
    assert.deepEqual(empty.toolSpecs(), []);
    await assert.rejects(() => empty.execute('conversation_context', {}), /tool_not_allowed/);
    const canceled = new AbortController(); canceled.abort();
    const before = children.length;
    const cancelResult = await registry.execute('delegate_task', { tasks: ['pending one', 'pending two'] }, { signal: canceled.signal });
    assert.equal(cancelResult.ok, false);
    assert.equal(children.length, before);
    const depth = createAgenticToolRegistry({ ...options, delegationDepth: 2 });
    assert.equal((await depth.execute('delegate_task', { task: 'too deep' })).reason, 'delegation_depth_exceeded');
    const atomic = createSharedToolBudget(2);
    const budget = createIterationBudget({ sharedBudget: atomic });
    assert.throws(() => budget.nextToolCalls(3), /budget_exceeded/);
    assert.equal(atomic.snapshot().toolCalls, 0);
    const aggregate = new PrivateAgentRuntime({});
    aggregate.recordModelUsage({ usage: { inputTokens: 7, outputTokens: 3 } }, 1);
    aggregate.addUsageTotals(result.childUsage);
    assert.equal(aggregate.usageTotals.inputTokens, 17, 'root totals must include child usage once');
    aggregate.beginTurn({ longLived: false });
    assert.equal(aggregate.usageTotals.available, false, 'a new independent turn must reset usage');
    PrivateAgentRuntime.prototype.runConversation = async function () {
      const child = createAgenticToolRegistry(this.options);
      assert(child.names().includes('read_file'), 'default coding child can read');
      assert(child.names().includes('terminal'), 'default coding child can verify');
      assert(!child.names().includes('write_file'), 'default toolsets cannot expand parent permissions');
      return { finalText: 'inspected', finishReason: 'stop' };
    };
    const narrowed = createAgenticToolRegistry({ ...options, sharedToolBudget: createSharedToolBudget(3),
      toolsets: ['file', 'terminal', 'delegation'], allowedToolNames: ['read_file', 'terminal', 'delegate_task'] });
    assert.equal((await narrowed.execute('delegate_task', { task: 'inspect and verify' })).ok, true);
  } finally { PrivateAgentRuntime.prototype.runConversation = original; }
  console.log('SMOKE PASS: delegation settings, expanded leaf policy, shared budget, partial failure and cancellation');
}
main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
