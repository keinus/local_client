/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { initWiki } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createIterationBudget } = require('../src/agentic/runtime/iterationBudget');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { completionProtocolReply } = require('./fixtures/agentic-completion');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function toolCallResponse(index) {
  return new Response(JSON.stringify({
    id: `chatcmpl-unlimited-step-${index}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'gpt-4o-mini',
    choices: [{
      index: 0,
      message: {
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: `unlimited-step-call-${index}`,
          type: 'function',
          function: {
            name: 'read_file',
            arguments: JSON.stringify({ path: 'probe.txt', offset: index })
          }
        }]
      },
      finish_reason: 'tool_calls'
    }]
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function finalResponse(content = 'probe.txt contains: step limit probe') {
  return new Response(JSON.stringify({
    id: 'chatcmpl-unlimited-step-final',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'gpt-4o-mini',
    choices: [{
      index: 0,
      message: { role: 'assistant', content },
      finish_reason: 'stop'
    }]
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

async function main() {
  const budget = createIterationBudget();
  for (let step = 0; step < 1000; step += 1) budget.nextStep();
  const budgetSnapshot = budget.snapshot();
  assert(budgetSnapshot.maxSteps === null, 'default iteration budget should not define a step cap');
  assert(budgetSnapshot.remainingSteps === null, 'unlimited iteration budget should not report remaining steps');

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-unlimited-steps-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'probe.txt'), 'step limit probe\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  let upstreamCalls = 0;
  const runtime = new PrivateAgentRuntime({
    dataRoot,
    runtime: {
      baseUrl: 'http://unlimited-step.invalid/v1/chat/completions',
      model: 'gpt-4o-mini'
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      const protocol = completionProtocolReply(body);
      if (protocol) return finalResponse(protocol);
      upstreamCalls += 1;
      return upstreamCalls <= 61 ? toolCallResponse(upstreamCalls) : finalResponse();
    },
    sessionId: 'unlimited-step-session',
    threadId: 'unlimited-step-thread',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    messages: [{ role: 'user', content: 'What is in probe.txt?' }],
    maxToolCalls: 100,
    toolsets: ['file']
  });
  const result = await runtime.runConversation();
  assert(upstreamCalls === 62, `unlimited runtime should continue past 60 steps, got ${upstreamCalls} calls`);
  assert(result.steps === 62, `unlimited runtime should finish on step 62, got ${result.steps}`);
  assert(result.finalText === 'probe.txt contains: step limit probe', 'unlimited runtime final text mismatch');
  assert(
    !result.messages.some((message) => String(message.content || '').includes('도구 사용 step limit에 도달했습니다')),
    'unlimited runtime must not inject the step-limit finalization prompt'
  );
  console.log(JSON.stringify({ ok: true, steps: result.steps, upstreamCalls }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
