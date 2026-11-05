const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PrivateAgentRuntime } = require('../../src/agentic/runtime/privateAgentRuntime');
const { registerFixtureCheck } = require('./verification-plan');

function completionReply(value, calls?) {
  return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant',
    content: typeof value === 'string' ? value : JSON.stringify(value), ...(calls ? { tool_calls: calls } : {}) },
    finish_reason: calls ? 'tool_calls' : 'stop' }] }), { headers: { 'content-type': 'application/json' } });
}

function optimisticReview(input) {
  return { requirements: input.contract.requirements.map(row => ({ id: row.id, status: 'satisfied',
    reason: 'Injected optimistic verdict: the runtime must still enforce observed facts.',
    evidenceIds: input.observations.filter(item => item.kind === (row.kind === 'check' ? 'execution' : row.kind)
      && (row.kind !== 'check' || item.exitCode === 0)).map(item => item.id) })), claims: [] };
}

async function completionFixture(kinds, options: any = {}) {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-completion-integrity-'));
  const root = path.join(dataRoot, 'workspace');
  fs.mkdirSync(root);
  for (const [name, content] of Object.entries({ 'value.cjs': 'module.exports = 0;\n',
    'test.cjs': "require('node:assert/strict').equal(require('./value.cjs'), 2);\n",
    'unrelated.test.cjs': "console.log('unrelated check passed');\n", ...options.files })) {
    fs.writeFileSync(path.join(root, name), content);
  }
  const requests = [];
  const requirements = kinds.map((kind, index) => ({ id: `r${index}`, kind: typeof kind === 'string' ? kind : kind.kind,
    description: `Requested ${typeof kind === 'string' ? kind : kind.kind} outcome`, sourceField: 'actualUserRequest',
    ...(typeof kind === 'object' ? kind : {}) }));
  const runtimeOptions = { dataRoot, sessionId: 'integrity', runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' },
    workspaceContext: options.workspaceContext || { workspaceRoot: root, workspaceId: 'integrity', policy: { writeMode: 'allow', executeMode: 'allow', readRoots: [root] } },
    toolsets: ['private_agent'], agenticConfig: { approvals: { mode: 'off' } },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body); requests.push(body);
      return completionReply(body.messages[0].content.startsWith('Define task') ? { requirements, documentReview: options.documentReview || null }
        : body.messages[0].content.startsWith('Review document edits') && options.documentReviewer
          ? options.documentReviewer(JSON.parse(body.messages[1].content), body)
          : (options.reviewer || optimisticReview)(JSON.parse(body.messages[1].content)));
    }
  };
  const runtime = new PrivateAgentRuntime(runtimeOptions);
  runtime.buildRegistry(runtimeOptions);
  runtime.messages = [{ role: 'user', content: options.task || 'Perform the explicitly requested outcomes for these paths: '
    + JSON.stringify(requirements.map(row => row.path).filter(Boolean)) }];
  await runtime.prepareCompletionContract();
  let sequence = 0;
  const run = (name, args) => {
    if (options.autoPlan !== false && name === 'terminal') registerFixtureCheck(runtime, args.command, args.workdir || '.', args.args);
    return runtime.executeToolCalls([{ id: `integrity-${++sequence}`, name, arguments: args }], sequence, 'native');
  };
  const assess = async (text = 'The requested outcome is complete.') => {
    const recovery = await runtime.completionRecoveryInstructions(sequence, text, sequence);
    return { ...runtime.completionEvidence, recovery: Boolean(recovery.workRecovery || recovery.artifactRecovery) };
  };
  return { runtime, requests, root, dataRoot, run, assess };
}

module.exports = { completionFixture, completionReply, optimisticReview };
