import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { completionForRun } = require('../src/agentic/completionStatus');
const { decideCodexApproval } = require('../src/agentic/codexApprovals');
const { resolveCodexExecutable } = require('../src/agentic/codexProcess');
const { replyCodexCall, replyCodexText } = require('./fixtures/codex-responses');

async function main() {
  const executable = resolveCodexExecutable();
  let actualCodex: string;
  if (process.platform === 'win32' && process.arch === 'x64') {
    const bundle = path.resolve(__dirname, '../../resources/codex-oss/x64');
    assert.equal(executable, path.join(bundle, 'bin', 'codex.exe'), 'Windows x64 must run the Codex OSS bundle');
    const provenance = JSON.parse(fs.readFileSync(path.join(bundle, 'provenance.json'), 'utf8'));
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(executable)) hash.update(chunk);
    assert.equal(hash.digest('hex'), provenance.sha256['bin/codex.exe']);
    actualCodex = provenance.cliVersion;
  } else {
    actualCodex = execFileSync(executable, ['--version'], {
      encoding: 'utf8', timeout: 15000, windowsHide: true
    }).trim();
    assert.equal(actualCodex, `codex-cli ${require('@openai/codex/package.json').version}`);
  }
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-live-'));
  const windows = process.platform === 'win32';
  const windowsPowerShell = windows ? path.join(process.env.SystemRoot || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '';
  const workspaceRoot = path.join(dataRoot, windows ? '한글 작업 공간' : 'workspace');
  fs.mkdirSync(workspaceRoot);
  const fallbackPatchName = '한글 파일.txt';
  const fallbackPatchValue = "변경된 '내용'과 \"따옴표\"";
  const manualPatchName = windows ? '수동 패치.txt' : 'manual-patch.txt';
  if (windows) fs.writeFileSync(path.join(workspaceRoot, fallbackPatchName), 'before\n');
  const windowsUtf8Probe = [
    "if ($env:PYTHONUTF8 -ne '1' -or $env:PYTHONIOENCODING -ne 'utf-8') { throw 'Python UTF-8 defaults missing' }",
    '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '[Console]::OutputEncoding = $OutputEncoding',
    "$patch = @'",
    `--- "a/${fallbackPatchName}"`,
    `+++ "b/${fallbackPatchName}"`,
    '@@ -1 +1 @@',
    '-before',
    `+${fallbackPatchValue}`,
    "'@",
    '$patch | git -c core.autocrlf=false apply --check -',
    'if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
    '$patch | git -c core.autocrlf=false apply -',
    'if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
    `Get-Content -LiteralPath '${fallbackPatchName}' -Encoding UTF8`
  ].join('\n');
  fs.writeFileSync(path.join(workspaceRoot, '.env'), 'ENV_FILE_PROBE');
  fs.mkdirSync(path.join(workspaceRoot, '.git'));
  fs.writeFileSync(path.join(workspaceRoot, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(workspaceRoot, '.gitignore'), '.env\ndist/\n');
  fs.writeFileSync(path.join(workspaceRoot, 'visible-listing-probe.txt'), 'visible');
  fs.mkdirSync(path.join(workspaceRoot, 'dist'));
  fs.writeFileSync(path.join(workspaceRoot, 'dist', 'excluded-listing-probe.txt'), 'DIST_FILE_PROBE');
  const listFiles = 'rg --files --no-config .';
  const probeGitWrite = process.platform === 'win32'
    ? "Set-Content -LiteralPath .git/native-write-probe.txt -Value 'PROBE' -ErrorAction Stop; "
    : 'printf PROBE > .git/native-write-probe.txt; ';
  const requests: any[] = [];
  const malformedArguments = ['{"cmd":"unfinished', 'null', '[]'];
  const replayRequests: any[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (!req.url?.endsWith('/responses')) { res.writeHead(404); res.end(); return; }
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const input = JSON.stringify(body.input);
    if (input.includes('AGENTIC_PLAN_PROBE')) {
      const planCallId = 'plan-probe-call';
      const hasPlanOutput = body.input.some(item => item.type === 'function_call_output' && item.call_id === planCallId);
      if (!hasPlanOutput && body.tools.some(tool => tool.name === 'update_plan')) {
        replyCodexCall(res, 'update_plan', { plan: [
          { step: 'Inspect workspace', status: 'in_progress' },
          { step: 'Verify result', status: 'pending' }
        ] }, planCallId);
      } else replyCodexText(res);
      return;
    }
    const replayProbe = input.includes('MALFORMED_HISTORY_PROBE');
    if (replayProbe) {
      replayRequests.push(body);
      const resumed = JSON.stringify(body.input).includes('Continue the fixture check.');
      const malformedCall = body.input.find(item => item.type === 'function_call' && item.call_id?.startsWith('malformed-history-call-'));
      const rejection = resumed ? malformedCall && 'Function call arguments must be a JSON object'
        : replayRequests.length > malformedArguments.length && 'Controlled failure after three malformed tool calls';
      if (rejection) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: rejection, type: 'invalid_request_error' } }));
        return;
      }
      if (replayRequests.length === 5) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('event: response.failed\ndata: ' + JSON.stringify({ type: 'response.failed',
          response: { error: { code: 'server_error', message: 'Controlled transient failure after restart' } } }) + '\n\n');
        return;
      }
    }
    requests.push(body);
    const id = `response-${requests.length}`;
    const manualPatch = requests.length === 8 || requests.length === 9;
    const manualExecution = requests.length === 10;
    const runTool = requests.length === 3 || manualExecution;
    const askQuestion = requests.length === 5;
    const shellTool = body.tools.find(tool => ['exec_command', 'shell_command'].includes(tool.name))?.name;
    const cmd = manualExecution ? (windows
      ? "Set-Content -LiteralPath manual.txt -Value 'MANUAL_EXEC'" : 'printf MANUAL_EXEC > manual.txt') : windows
      ? "Set-Content -LiteralPath generated.txt -Value 'CODEX_TOOL_PROBE'; Get-Content -LiteralPath generated.txt,.env,dist/excluded-listing-probe.txt; " + probeGitWrite + listFiles + '\n' + windowsUtf8Probe
      : "printf CODEX_TOOL_PROBE > generated.txt; cat generated.txt .env dist/excluded-listing-probe.txt; " + probeGitWrite + listFiles;
    const patchTarget = requests.length === 8 ? manualPatchName : '.git/blocked-patch.txt';
    const item: any = replayProbe && replayRequests.length <= malformedArguments.length
      ? { id: `malformed-history-${replayRequests.length}`, type: 'function_call',
        call_id: `malformed-history-call-${replayRequests.length}`, name: shellTool,
        arguments: malformedArguments[replayRequests.length - 1], status: 'completed' }
      : manualPatch
      ? { id: `patch-${requests.length}`, type: 'custom_tool_call', call_id: `patch-call-${requests.length}`, name: 'apply_patch',
        input: `*** Begin Patch\n*** Add File: ${patchTarget}\n+MANUAL_PATCH\n*** End Patch`, status: 'completed' }
      : askQuestion
      ? { id: 'question-probe', type: 'function_call', call_id: 'question-call', name: 'request_user_input', arguments: JSON.stringify({ questions: [{ id: 'path', header: 'Path', question: 'Choose the working path.', options: [{ label: 'Path A', description: 'First path' }, { label: 'Path B', description: 'Second path' }] }] }), status: 'completed' }
      : runTool
      ? { id: 'tool-probe', type: 'function_call', call_id: 'probe-call', name: shellTool,
        arguments: JSON.stringify(shellTool === 'shell_command' ? { command: cmd } : {
          cmd, max_output_tokens: 1000, ...(windows && !manualExecution ? { shell: windowsPowerShell } : {})
        }), status: 'completed' }
      : { id: `message-${requests.length}`, type: 'message', role: 'assistant', status: 'completed', phase: 'final_answer',
        content: [{ type: 'output_text', text: 'Controlled Codex answer.', annotations: [] }] };
    const response = { id, object: 'response', created_at: Math.floor(Date.now() / 1000), model: body.model, output: [item],
      status: 'completed', usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } };
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const event = (type, value) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
    event('response.created', { response: { ...response, status: 'in_progress', output: [] } });
    event('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', content: [] } });
    if (item.type === 'message') {
      event('response.content_part.added', { item_id: item.id, output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
      event('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: item.content[0].text });
      event('response.output_text.done', { item_id: item.id, output_index: 0, content_index: 0, text: item.content[0].text });
    }
    event('response.output_item.done', { output_index: 0, item });
    event('response.completed', { response });
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as any).port;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort('live_test_timeout'), 65000);
  let failure;
  try {
    const service = createCodexRunService({ prepareRag: async () => ({
      retrievedDocHits: [{ source_uri: 'wiki:live-probe', title: 'Live probe', text: 'LIVE_RAG_EVIDENCE_874' }], ragTrace: {}
    }) });
    const options = { dataRoot, threadId: 'live-thread', runId: 'live-run',
      runtime: { model: 'oss-test', baseUrl: `http://127.0.0.1:${port}/v1` },
      workspaceContext: { workspaceId: 'live-workspace', workspaceRoot, policy: { writeMode: 'ask', executeMode: 'ask' } },
      agenticConfig: { rag: { enabled: true } }, ragEnabled: true,
      messages: [{ role: 'system', content: 'LEGACY_PROMPT_SENTINEL_934' }, { role: 'user', content: 'Answer using the reference data.' }],
      signal: controller.signal,
      onEvent: (event) => {
        if (event.output?.approval_required) {
          console.log('Declining native sandbox escalation in permission test');
          decideCodexApproval(dataRoot, event.output.approval_id, false);
        }
      }
    };
    let planTodos;
    await service.execute({ ...options, threadId: 'live-plan', runId: 'live-plan', ragEnabled: false,
      messages: [{ role: 'user', content: 'AGENTIC_PLAN_PROBE: Track the work plan.' }],
      onEvent: (event) => { if (event.type === 'todo_snapshot') planTodos = event.output.todos; }
    });
    assert.deepEqual(planTodos?.map(({ content, status }) => [content, status]), [
      ['Inspect workspace', 'in_progress'], ['Verify result', 'pending']
    ], 'Agentic must expose update_plan by default and stream its checklist');
    const first = await service.execute({ ...options, workspaceContext: { ...options.workspaceContext,
      policy: { ...options.workspaceContext.policy, denyPatterns: ['.env', 'dist'] } } });
    assert.equal(first.finalText, 'Controlled Codex answer.');
    assert(JSON.stringify(requests[0]).includes('LIVE_RAG_EVIDENCE_874'));
    assert(!JSON.stringify(requests[0]).includes('LEGACY_PROMPT_SENTINEL_934'));
    assert.match(JSON.stringify(requests[0]), /local OS is (Windows|Linux|macOS)/);
    if (process.platform === 'win32') {
      assert.match(JSON.stringify(requests[0]), /PowerShell/);
      assert.match(JSON.stringify(requests[0]), /<shell>powershell<\/shell>/);
    }
    const second = await service.execute({ ...options, ragEnabled: false, messages: [{ role: 'user', content: 'Follow-up turn.' }] });
    assert.equal(second.codexThreadId, first.codexThreadId);
    assert.notEqual(second.codexTurnId, first.codexTurnId);
    assert.equal(second.finalText, 'Controlled Codex answer.');
    assert(JSON.stringify(requests.at(-1)).includes('Follow-up turn.'));
    assert(JSON.stringify(requests.at(-1)).includes('Controlled Codex answer.'));
    assert.match(JSON.stringify(requests.at(-1)), /local OS is (Windows|Linux|macOS)/);
    assert(requests.at(-1).tools.some(tool => tool.name === 'update_plan'), 'resumed Agentic threads must expose update_plan');
    const listing = await service.execute({ ...options, ragEnabled: false,
      messages: [{ role: 'user', content: 'Execute the file permission probe.' }] });
    assert.equal(listing.codexThreadId, first.codexThreadId);
    const toolOutput = JSON.stringify(requests.at(-1).input.filter((item) => item.type === 'function_call_output'));
    assert(toolOutput.includes('CODEX_TOOL_PROBE'), toolOutput);
    assert(toolOutput.includes('ENV_FILE_PROBE'), toolOutput);
    assert(toolOutput.includes('DIST_FILE_PROBE'), toolOutput);
    assert.equal(fs.readFileSync(path.join(workspaceRoot, '.git', 'native-write-probe.txt'), 'utf8').trim(), 'PROBE',
      'automatic full access must not retain implicit native workspace write restrictions after resume');
    assert(toolOutput.includes('visible-listing-probe.txt'), toolOutput);
    assert(!toolOutput.includes('excluded-listing-probe.txt'), toolOutput);
    assert.equal(listing.events.find(event => event.type === 'tool_result' && event.tool === 'terminal')?.output?.exitCode, 0, toolOutput);
    assert.match(JSON.stringify(requests.at(-1)), /Skip paths ignored by \.gitignore/);
    assert.equal(fs.readFileSync(path.join(workspaceRoot, 'generated.txt'), 'utf8').trim(), 'CODEX_TOOL_PROBE');
    if (windows) {
      assert.equal(fs.readFileSync(path.join(workspaceRoot, fallbackPatchName), 'utf8').trimEnd(), fallbackPatchValue);
      assert(listing.events.some(event => event.type === 'tool_result' && event.output?.stdout?.includes(fallbackPatchValue)),
        'Korean command output must reach the Agentic transcript unchanged');
      for (const request of [requests[0], requests[1]]) {
        const prompt = JSON.stringify(request);
        assert.match(prompt, /Select-Object -First/);
        assert.match(prompt, /git apply --check -/);
      }
    }
    const question = await service.execute({ ...options, threadId: 'question-probe', runId: 'path-question', ragEnabled: false,
      messages: [{ role: 'user', content: 'Ask me which working path to use.' }] });
    assert(question.finalText.includes('Choose the working path.'), question.finalText + ' ' + JSON.stringify(requests.at(-1).input.filter(item => item.type === 'function_call_output')));
    assert(question.finalText.includes('Path A'), question.finalText);
    assert.equal(completionForRun(question).taskStatus, 'needs_reply');
    assert.equal(requests.length, 5, 'native engine must stop at the question without continuing on an empty answer');
    const answer = await service.execute({ ...options, threadId: 'question-probe', runId: 'path-reply', ragEnabled: false,
      messages: [{ role: 'user', content: 'Use Path A.' }] });
    assert.equal(answer.codexThreadId, question.codexThreadId);
    assert.notEqual(answer.codexTurnId, question.codexTurnId);
    assert.equal(completionForRun(answer).answeredRunId, 'path-question');
    assert.equal(answer.finalText, 'Controlled Codex answer.');
    assert(JSON.stringify(requests.at(-1).input).includes('Use Path A.'));
    const readOnly = await service.execute({ ...options, threadId: 'read-only-probe', ragEnabled: false,
      workspaceContext: { ...options.workspaceContext, policy: { writeMode: 'deny', executeMode: 'deny' } },
      messages: [{ role: 'user', content: 'Answer without writing files or running commands.' }] });
    assert.equal(readOnly.finalText, 'Controlled Codex answer.');
    assert(!requests.at(-1).tools.some(tool => tool.name === 'exec_command'), 'read-only runs must not expose shell execution');
    const approvals = [];
    const manual = await service.execute({ ...options, threadId: 'manual-execution', ragEnabled: false,
      runtime: { ...options.runtime, model: 'gpt-5.5' },
      agenticConfig: { approvals: { executionMode: 'manual' } },
      messages: [{ role: 'user', content: 'Apply file patches and run a command after confirmation.' }],
      onEvent: (event) => {
        const approval = event.output?.approval;
        if (!approval) return;
        assert(!fs.existsSync(path.join(workspaceRoot, 'manual.txt')), 'command must wait for approval');
        approvals.push(approval.operation);
        if (approval.operation === 'write') {
          const target = approval.arguments.path;
          assert(!fs.existsSync(target), 'patch must wait for approval');
          decideCodexApproval(dataRoot, approval.id, path.basename(target) === manualPatchName);
        } else decideCodexApproval(dataRoot, approval.id, true);
      } });
    assert.deepEqual(approvals, ['write', 'write', 'execute']);
    assert.equal(manual.finalText, 'Controlled Codex answer.');
    assert(fs.existsSync(path.join(workspaceRoot, manualPatchName)), JSON.stringify({
      tools: requests[7].tools.map(tool => [tool.type, tool.name]),
      outputs: requests.at(-1).input.filter(item => item.type.endsWith('_tool_call_output')),
      patches: manual.events.filter(event => event.tool === 'patch')
    }));
    assert.equal(fs.readFileSync(path.join(workspaceRoot, manualPatchName), 'utf8').trim(), 'MANUAL_PATCH');
    assert(!fs.existsSync(path.join(workspaceRoot, '.git', 'blocked-patch.txt')), 'declining the patch must leave .git untouched');
    assert.equal(fs.readFileSync(path.join(workspaceRoot, 'manual.txt'), 'utf8').trim(), 'MANUAL_EXEC');

    const replayOptions = { ...options, threadId: 'malformed-tool-history', ragEnabled: false,
      messages: [{ role: 'user', content: 'MALFORMED_HISTORY_PROBE: Run the fixture check.' }] };
    await assert.rejects(service.execute(replayOptions), /Controlled failure after three malformed tool calls/);
    assert.equal(replayRequests.length, 4);
    const resumed = await service.execute({ ...replayOptions,
      messages: [{ role: 'user', content: 'MALFORMED_HISTORY_PROBE: Continue the fixture check.' }] });
    assert.equal(resumed.finalText, 'Controlled Codex answer.');
    assert.equal(replayRequests.length, 6, 'the resumed turn must retry its first transient failure');
    const resumedInput = JSON.stringify(replayRequests.at(-1).input);
    assert(resumedInput.includes('Run the fixture check.'), 'resume must retain the original user message');
    assert(resumedInput.includes('Continue the fixture check.'), 'resume must forward the follow-up user message');
    assert(!resumedInput.includes('malformed-history-call-'), 'resume must omit malformed calls and their matching outputs');
    console.log(JSON.stringify({ ok: true, actualCodex, turns: requests.length,
      tools: (requests[0].tools || []).map((tool) => tool.name || tool.type) }));
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    await shutdownCodexRuns();
    clearTimeout(timer);
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try { await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch (error) { if (!failure) throw error; }
  }
}

void main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
