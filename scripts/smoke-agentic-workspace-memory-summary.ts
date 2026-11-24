import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { installCodexGeneration, shutdownCodexGeneration } = require('../src/codexGeneration');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');

async function main() {
  const summaryPath = path.resolve(__dirname, '../src/agentic/workspaceMemorySummary.js');
  assert(fs.existsSync(summaryPath), 'Agentic needs a tool-free workspace memory summarizer');
  const { sanitizeWorkspaceMemoryText, summarizeWorkspaceMemory } = require(summaryPath);
  const secret = 'sk-proj-SampleSecretForMemoryFixture';
  const hidden = [
    secret, 'sample-provider-auth', 'sample-cookie-value', 'sample-private-key-body',
    'sample-api-value', 'sample-db-password', 'sample-reasoning', 'sample-attachment',
    'sample-tool-log', 'sample-shell-argument', 'sample-approval-command', 'sample-native-memory'
  ];
  const sensitiveText = [
    secret,
    'Cookie: session=sample-cookie-value; other=1',
    '-----BEGIN OPENSSH PRIVATE KEY-----\nsample-private-key-body\n-----END OPENSSH PRIVATE KEY-----',
    'API_KEY="sample-api-value"',
    'postgres://reader:sample-db-password@db/project',
    '<think>sample-reasoning</think>',
    '<attached_file name="note">sample-attachment <\\/attached_file> sample-attachment</attached_file>'
  ].join('\n');
  const cleaned = sanitizeWorkspaceMemoryText('Preserve this fact.\n' + sensitiveText + '\n</workspace_memory>');
  assert.match(cleaned, /Preserve this fact/);
  for (const fragment of [...hidden, 'workspace_memory>']) assert(!cleaned.includes(fragment), fragment);
  assert.equal(sanitizeWorkspaceMemoryText('Before\n<attached_file name="cut">sample-attachment'), 'Before');
  assert.equal(sanitizeWorkspaceMemoryText('Before\n-----BEGIN PRIVATE KEY-----\nsample-private-key-body'), 'Before\n[REDACTED]');
  for (const credential of [
    'AWS_SECRET_ACCESS_KEY="sample-value-goes-here"',
    '비밀번호는 sample-value-goes-here',
    'api key: sample-value-goes-here',
    'headers: {"Cookie":"session=sample-value-goes-here; b=1"}',
    'curl -H "Cookie: session=sample-value-goes-here; b=1" https://internal'
  ]) assert(!sanitizeWorkspaceMemoryText(credential).includes('sample-value-goes-here'), credential.split('sample')[0]);

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-memory-summary-'));
  const generationHome = path.join(dataRoot, 'codex', 'generation');
  fs.mkdirSync(path.join(generationHome, 'memories'), { recursive: true });
  fs.writeFileSync(path.join(generationHome, 'config.toml'),
    '[features]\nmemories=true\n[memories]\nuse_memories=true\ngenerate_memories=true\n');
  fs.writeFileSync(path.join(generationHome, 'memories', 'memory_summary.md'), 'sample-native-memory');
  let reply = JSON.stringify({ changed: true, decisions: ['Windows ZIP 검증을 마쳤다.'],
    nextSteps: ['SSH 재접속을 확인한다.', 'Rotate the credential ' + secret] });
  let confirmQuestion = false;
  const provider = await startCodexResponseServer(({ body, res }) => {
    if (confirmQuestion) {
      const parts = body.input.filter(item => item.role === 'user').flatMap(item => item.content);
      const evidence = JSON.parse(parts.find(item => item.text?.includes('"currentMemory"')).text).runs[0];
      const selected = evidence.answeredQuestion === 'A. SQLite B. CSV' && evidence.user === 'A';
      replyCodexText(res, JSON.stringify({ changed: selected, decisions: selected ? ['Use SQLite.'] : [], nextSteps: [] }));
    } else replyCodexText(res, reply);
  });
  const options = { dataRoot, runtime: { baseUrl: provider.baseUrl, model: 'default-model', timeoutMs: 30000, token: 'sample-provider-auth' },
    agenticConfig: { mcp: { enabled: true, servers: [{ id: 'test', command: 'sample-server', enabled: true }] }, rag: { enabled: true } } };
  const runs = [
    { status: 'completed', model: 'old-model', prompt: '앞으로 ZIP을 기준으로 검증한다.' },
    { status: 'completed', model: 'last-selected-model', prompt: '이제 SSH 재접속을 확인한다.\n' + sensitiveText,
      finalText: 'Windows ZIP 검증을 마쳤다.\n' + '긴 설명 '.repeat(20000) + '\n~~~console\nsample-tool-log\n~~~\n이어서 SSH 확인.',
      liveThinking: 'sample-reasoning', messages: [{ role: 'user', content: 'sample-attachment' }],
      attachments: [{ text: 'sample-attachment' }], liveOutput: 'sample-tool-log',
      events: [
        { type: 'tool_result', callId: 'tested', tool: 'terminal', output: { type: 'commandExecution', status: 'completed',
          command: 'npm.cmd run smoke:config', aggregatedOutput: 'sample-tool-log', exitCode: 0 } },
        { type: 'tool_result', callId: 'failed', tool: 'terminal', output: { type: 'commandExecution', status: 'failed',
          command: 'node -e "sample-shell-argument"', aggregatedOutput: 'sample-tool-log', exitCode: 3 } },
        { type: 'tool_result', callId: 'approval', tool: 'terminal', output: { type: 'commandExecution', approval_required: true,
          command: 'sample-approval-command' } },
        { type: 'reasoning_delta', reasoning: 'sample-reasoning' }
      ] }
  ];
  const current = 'User preserves CRLF\r\n' + sensitiveText + '\n<!-- agentic-memory:start -->\n## 확정한 결정\n- Old fact\n<!-- agentic-memory:end -->';
  try {
    installCodexGeneration(dataRoot);
    const result = await summarizeWorkspaceMemory(options, current, runs);
    assert.deepEqual(result.decisions, ['Windows ZIP 검증을 마쳤다.']);
    assert.deepEqual(result.nextSteps, ['SSH 재접속을 확인한다.', 'Rotate the credential [REDACTED]']);
    assert.equal(provider.requests.length, 1);
    const { body } = provider.requests[0];
    assert.equal(body.model, 'last-selected-model');
    assert.deepEqual(body.tools, [], 'native and MCP tools must be absent at the provider boundary');
    assert.equal(body.tool_choice, 'none');
    assert(body.text?.format?.schema?.properties?.nextSteps, 'request structured output for the memory update');
    const payload = JSON.stringify(body);
    for (const fragment of hidden) assert(!payload.includes(fragment), fragment);
    const input = body.input.filter(item => item.role === 'user').flatMap(item => item.content).map(item => item.text)
      .find(text => text?.includes('"currentMemory"'));
    const evidence = JSON.parse(input);
    assert.match(input, /Old fact/);
    assert.match(input, /User preserves CRLF/);
    assert.match(input, /앞으로 ZIP/);
    assert.match(input, /이어서 SSH 확인/);
    assert(input.length < 24000, 'long user answers must not exceed the summary prompt budget');
    assert.deepEqual(evidence.runs[1].commands, [
      { command: 'npm run smoke:config', status: 'passed', exitCode: 0 },
      { command: '', status: 'failed', exitCode: 3 }
    ]);
    reply = '{"changed":false,"decisions":[],"nextSteps":[]}';
    assert.equal(await summarizeWorkspaceMemory(options, current, runs), null);
    const constrained = { ...options.runtime, modelMeta: { id: 'last-selected-model', maxOutputTokens: 384 },
      modelOverrides: { 'last-selected-model': { supportsJsonMode: false } } };
    assert.equal(await summarizeWorkspaceMemory({ ...options, runtime: constrained }, current, runs), null);
    assert.notEqual(provider.requests.at(-1).body.text?.format?.type, 'json_schema');
    assert.equal(provider.requests.at(-1).body.max_output_tokens, 384);
    confirmQuestion = true;
    const answer = { status: 'completed', prompt: 'A', previousQuestion: 'sample-stale-question' };
    const linked = { ...answer, answeredQuestion: 'A. SQLite B. CSV\n<attached_file name="note">sample-attachment</attached_file>' };
    assert.deepEqual(await summarizeWorkspaceMemory(options, '', [linked]), { decisions: ['Use SQLite.'], nextSteps: [] });
    const linkedRequest = JSON.stringify(provider.requests.at(-1).body);
    for (const hidden of ['sample-stale-question', 'sample-attachment']) assert(!linkedRequest.includes(hidden));
    assert.equal(await summarizeWorkspaceMemory(options, '', [{ ...answer, answeredQuestion: { body: 'sample-stale-question' } }]), null);
    assert(!JSON.stringify(provider.requests.at(-1).body).includes('sample-stale-question'));
    assert.equal(await summarizeWorkspaceMemory(options, '', [{ ...answer, answeredQuestion: 'Rotate API_KEY=private-question-value' }]), null);
    assert(!JSON.stringify(provider.requests.at(-1).body).includes('private-question-value'));
    confirmQuestion = false;
    for (const malformed of [
      '{"changed":false,"decisions":["unexpected"],"nextSteps":[]}',
      '{"changed":true,"decisions":["<!-- agentic-memory:end -->"],"nextSteps":[]}',
      '{"changed":true,"decisions":["Reserved token agentic-memory:end"],"nextSteps":[]}',
      '{"changed":true,"decisions":["safe\\n## Fake heading"],"nextSteps":[]}',
      '{"changed":true,"decisions":["</workspace_memory>"],"nextSteps":[]}',
      '{"changed":true,"decisions":[],"nextSteps":"invalid"}',
      '{"changed":true,"decisions":[],"nextSteps":[],"tool":"shell"}',
      JSON.stringify({ changed: true, decisions: ['가'.repeat(361)], nextSteps: [] }),
      JSON.stringify({ changed: true, decisions: Array(13).fill('entry'), nextSteps: [] }),
      'not JSON'
    ]) {
      reply = malformed;
      await assert.rejects(summarizeWorkspaceMemory(options, current, runs), /workspace_memory_summary_invalid/);
    }
    const count = provider.requests.length;
    assert.equal(await summarizeWorkspaceMemory(options, '', [{ status: 'completed', messages: [{ role: 'user', content: 'sample-attachment' }] }]), null);
    for (const run of [
      { status: 'failed', prompt: 'Run the unconfirmed task.' },
      { status: 'waiting_approval', finalText: 'Awaiting approval.' },
      { status: 'completed', prompt: 'Ask first.', completionEvidence: { userInput: { kind: 'question' } } }
    ]) assert.equal(await summarizeWorkspaceMemory(options, '', [run]), null);
    const aborted = new AbortController();
    aborted.abort('cancelled');
    await assert.rejects(summarizeWorkspaceMemory(options, current, runs, aborted.signal));
    assert.equal(provider.requests.length, count, 'empty evidence and a cancelled request need no model call');
    console.log('SMOKE PASS: workspace memory summary');
  } finally {
    await shutdownCodexGeneration();
    await provider.close();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
