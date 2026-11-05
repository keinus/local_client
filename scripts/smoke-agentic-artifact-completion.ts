/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startChatTestServer } = require('./chat-test-server');
const { initWiki } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { saveWorkspacePolicy } = require('../src/agentic/workspacePolicy');
const {
  extractRequestedArtifactPathsFromMessages,
  extractRequestedArtifactPathsFromText,
  isApprovalStatusFinal
} = require('../src/agentic/artifactCompletion');
const {
  appendAgenticMessage,
  createAgenticSession,
  upsertAgenticThread
} = require('../src/agentic/sessionDb');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { executeToolCalls } = require('../src/agentic/runtime/toolExecutor');
const { AgenticSessionManager } = require('../src/agentic/runtime/sessionManager');
const { decideApproval, listPendingApprovals } = require('../src/agentic/approvalStore');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
const { postAgenticSse } = require('./agentic-smoke-http');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function completion(content) {
  return {
    id: `chatcmpl-agentic-artifact-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'llama-3.1-8b-instruct',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop'
      }
    ]
  };
}

function runArtifactIntentExtractionCase() {
  const koreanWriteRequest = [
    '\uD504\uB85C\uC81D\uD2B8 \uBD84\uC11D \uB0B4\uC6A9\uC744',
    'explain.md',
    '\uD30C\uC77C\uB85C \uC791\uC131\uD574'
  ].join(' ');
  const koreanReviewRequest = [
    'python \uAC00\uC774\uB4DC\uB77C\uC778\uC744 \uC138\uC6E0\uB294\uB370',
    '\uC81C\uB300\uB85C \uC791\uC131\uB418\uC5C8\uB294\uC9C0 \uAC80\uD1A0\uD574\uC918.',
    'prd.md\uB97C \uCC38\uACE0\uD574.'
  ].join(' ');

  assert(
    extractRequestedArtifactPathsFromText('Create explain.md').includes('explain.md'),
    'direct English write request should extract explain.md'
  );
  assert(
    extractRequestedArtifactPathsFromText(koreanWriteRequest).includes('explain.md'),
    'direct Korean write request should extract explain.md'
  );
  assert(
    extractRequestedArtifactPathsFromText(koreanReviewRequest).length === 0,
    'Korean review/read prompt must not treat prd.md as a required artifact'
  );
  assert(
    extractRequestedArtifactPathsFromText('Read prd.md and review whether the Python guideline is correctly written.').length === 0,
    'English review/read prompt must not treat prd.md as a required artifact'
  );
  assert(
    extractRequestedArtifactPathsFromText('Read prd.md and write a short answer.').length === 0,
    'source document mentioned in a read prompt must not become a required artifact'
  );
  assert(
    extractRequestedArtifactPathsFromText('Review README.md update').length === 0,
    'passive update review must not treat README.md as a required artifact'
  );
  for (const prompt of [
    'Review the update to README.md',
    'Analyze how to update README.md',
    'Explain how to create report.md',
    'Check the plan to edit manual.md'
  ]) {
    assert(
      extractRequestedArtifactPathsFromText(prompt).length === 0,
      `indirect write wording must remain review-only: ${prompt}`
    );
  }
  assert(
    extractRequestedArtifactPathsFromText('README.md update\uAC00 \uB410\uB294\uC9C0 \uD655\uC778\uD574\uC918').length === 0,
    'passive mixed-language update check must not treat README.md as a required artifact'
  );
  assert(
    extractRequestedArtifactPathsFromText('README.md\uB97C \uC5C5\uB370\uC774\uD2B8\uD574\uC918').includes('README.md'),
    'Korean update request should extract README.md'
  );
  assert(
    extractRequestedArtifactPathsFromText('README.md\uC5D0 \uB0B4\uC6A9\uC744 \uCD94\uAC00\uD574\uC918').includes('README.md'),
    'Korean add request should extract README.md'
  );
  assert(
    extractRequestedArtifactPathsFromText('README.md update\uD574\uC918').includes('README.md'),
    'mixed-language update request should extract README.md'
  );
  assert(
    extractRequestedArtifactPathsFromText('Read README.md and update it').includes('README.md'),
    'a direct write action after the path should still extract README.md'
  );
  assert(
    isApprovalStatusFinal('Approval required; the file has not been created.') === true,
    'negated English completion wording should remain a valid approval-pending final'
  );
  assert(
    isApprovalStatusFinal('\uC2B9\uC778\uC774 \uD544\uC694\uD558\uBA70 \uC544\uC9C1 \uC644\uB8CC\uB418\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4.') === true,
    'negated Korean completion wording should remain a valid approval-pending final'
  );
  assert(
    isApprovalStatusFinal('Approval pending; the file was created.') === false,
    'a positive completion claim must not be accepted as approval-only status'
  );
  assert(
    extractRequestedArtifactPathsFromMessages([
      {
        role: 'user',
        content: 'tool result JSON\n{"tool":"write_file","arguments":{"path":"explain.md","content":"ok"}}'
      }
    ]).length === 0,
    'fallback tool result replay must not become a user artifact request'
  );
}

async function startArtifactUpstream(mode) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    const completionReply = require('./fixtures/agentic-completion').completionProtocolReply(body, [{ kind: 'artifact', path: 'explain.md' }], (input) => {
      const artifact = input.observations.find((row) => row.kind === 'artifact' && row.path === 'explain.md' && row.exists && row.readable);
      const blocked = input.observations.some((row) => row.kind === 'blocker') && input.observations[0].text === '파일 작성은 승인 대기 중입니다.';
      return { requirements: [{ id: 'r0', status: artifact ? 'satisfied' : blocked ? 'blocked' : 'missing', blockingKind: 'artifact',
        evidenceIds: artifact ? [artifact.id] : [], reason: 'Requested artifact evidence.' }], claims: [] };
    });
    if (completionReply) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completion(completionReply)));
      return;
    }
    calls.push(body);
    const callNumber = calls.length;
    const messageText = Array.isArray(body.messages) ? body.messages.map((msg) => msg.content).join('\n') : '';
    assert(!Array.isArray(body.tools), 'artifact fallback request must not send native tools');
    assert(messageText.includes('Available tools JSON') || messageText.includes('"name":"write_file"'), 'artifact fallback tool manifest missing');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });

    if (mode === 'allow') {
      if (callNumber === 1) {
        res.end(JSON.stringify(completion(JSON.stringify({
          final: 'explain.md 작성했습니다.'
        }))));
        return;
      }
      if (callNumber === 2) {
        assert(messageText.includes('explain.md'), 'artifact recovery should name requested file');
        res.end(JSON.stringify(completion(JSON.stringify({
          tool: 'write_file',
          arguments: {
            path: 'explain.md',
            content: '# Project Analysis\n\nAgentic artifact completion smoke content.\n'
          }
        }))));
        return;
      }
      assert(/tool result JSON/i.test(messageText), 'artifact write result should be replayed');
      res.end(JSON.stringify(completion(JSON.stringify({
        final: 'explain.md 파일 작성과 검증을 완료했습니다.'
      }))));
      return;
    }

    if (mode === 'terminal-created') {
      if (callNumber === 1) {
        res.end(JSON.stringify(completion(JSON.stringify({
          tool: 'terminal',
          arguments: {
            command: "Set-Content -LiteralPath explain.md -Value '# Terminal Artifact' -Encoding UTF8",
            timeoutMs: 10000
          }
        }))));
        return;
      }
      if (callNumber === 2) {
        assert(/tool result JSON/i.test(messageText), 'terminal result should be replayed before final');
        res.end(JSON.stringify(completion(JSON.stringify({
          final: 'terminal artifact complete'
        }))));
        return;
      }
      res.end(JSON.stringify(completion(JSON.stringify({
        final: 'terminal artifact recovery should not be needed'
      }))));
      return;
    }

    if (callNumber === 1) {
      res.end(JSON.stringify(completion(JSON.stringify({
        tool: 'write_file',
        arguments: {
          path: 'explain.md',
          content: '# Blocked\n\nThis content requires approval.\n'
        }
      }))));
      return;
    }
    if (callNumber === 2) {
      assert(messageText.includes('approval_required'), 'approval result should be replayed before final');
      res.end(JSON.stringify(completion(JSON.stringify({
        final: 'explain.md 작성했습니다.'
      }))));
      return;
    }
    res.end(JSON.stringify(completion(JSON.stringify({
      final: '파일 작성은 승인 대기 중입니다.'
    }))));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function startFinalOnlyUpstream(finalText) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    const completionReply = require('./fixtures/agentic-completion').completionProtocolReply(body, [{ kind: 'artifact', path: 'explain.md' }]);
    if (completionReply) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completion(completionReply)));
      return;
    }
    calls.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(completion(String(finalText || 'artifact final'))));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function startProvider({ upstream, dataRoot }) {
  const providerKey = 'provider-smoke-key';
  const provider = startChatTestServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: () => {},
    getRuntimeState: () => ({
      upstreamToken: '',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 5000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'llama-3.1-8b-instruct'
        },
        rag: {
          enabledDefault: false
        },
        wiki: {}
      }
    })
  });
  return { provider, providerKey };
}

async function requestAgentic({ provider, providerKey, workspaceId, maxSteps, threadId }) {
  const result = await requestAgenticResponse({ provider, providerKey, workspaceId, maxSteps, threadId });
  assert(result.status === 200, `agentic artifact status ${result.status}`);
  assert(result.doneSeen, 'agentic artifact SSE completion missing');
  return result;
}

async function requestAgenticResponse({ provider, providerKey, workspaceId, maxSteps, threadId }) {
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;
  return await postAgenticSse(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${providerKey}`
    },
    body: JSON.stringify({
      model: 'llama-3.1-8b-instruct',
      messages: [{ role: 'user', content: 'Create explain.md with a short smoke note.' }],
      stream: false,
      metadata: {
        rag: { enabled: false },
        agentic: { enabled: true, workspace_id: workspaceId, max_steps: maxSteps },
        thread_id: threadId
      }
    })
  });
}

async function runAllowedArtifactCase() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-artifact-allow-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  let workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  saveWorkspacePolicy(workspaceRoot, { ...workspace.policy, writeMode: 'allow' });
  workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);

  const upstream = await startArtifactUpstream('allow');
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  try {
    const payload = await requestAgentic({
      provider,
      providerKey,
      workspaceId: workspace.id,
      maxSteps: 5,
      threadId: 'agentic-artifact-allow-smoke'
    });
    const finalText = payload.finalText;
    const filePath = path.join(workspaceRoot, 'explain.md');
    assert(finalText.includes('완료'), `artifact final answer missing completion text: ${JSON.stringify({ finalText, calls: upstream.calls.length })}`);
    assert(fs.existsSync(filePath), 'requested explain.md was not created');
    assert(fs.readFileSync(filePath, 'utf8').includes('Agentic artifact completion smoke content'), 'requested explain.md content mismatch');
    assert(upstream.calls.length === 3, `artifact final should be blocked until write_file, got ${upstream.calls.length} calls`);
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

async function runTerminalCreatedArtifactCase() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-artifact-terminal-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  let workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  saveWorkspacePolicy(workspaceRoot, { ...workspace.policy, executeMode: 'allow' });
  workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);

  const upstream = await startArtifactUpstream('terminal-created');
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  try {
    const payload = await requestAgentic({
      provider,
      providerKey,
      workspaceId: workspace.id,
      maxSteps: 4,
      threadId: 'agentic-artifact-terminal-smoke'
    });
    const finalText = payload.finalText;
    const filePath = path.join(workspaceRoot, 'explain.md');
    assert(finalText.includes('terminal artifact complete'), 'terminal-created artifact final text mismatch');
    assert(fs.existsSync(filePath), 'terminal-created explain.md was not created');
    assert(fs.readFileSync(filePath, 'utf8').includes('Terminal Artifact'), 'terminal-created explain.md content mismatch');
    assert(upstream.calls.length === 2, `terminal-created artifact should finalize without recovery, got ${upstream.calls.length} calls`);
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

async function runApprovedTerminalArtifactCase() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-artifact-terminal-approval-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const threadId = 'agentic-artifact-terminal-approval-smoke';
  const sessionId = 'session_terminal_artifact_approval';
  const runId = 'run_terminal_artifact_approval';
  const command = "Set-Content -LiteralPath explain.md -Value '# Approved Terminal Artifact' -Encoding UTF8";
  const toolCallId = 'terminal_artifact_call_1';

  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId,
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolsets: ['terminal']
  });
  const batch = await executeToolCalls(registry, [
    { id: toolCallId, name: 'terminal', arguments: { command, timeoutMs: 10000 } }
  ], {
    dataRoot,
    runId,
    sessionId,
    workspaceId: workspace.id
  });
  const output = batch.results[0].output;
  assert(output.approval_required === true, 'terminal should request approval before creating artifact');
  const pending = listPendingApprovals(dataRoot, workspace.id).find((row) => row.id === output.approvalId);
  assert(pending, 'pending terminal approval should be stored');
  const decided = await decideApproval(dataRoot, output.approvalId, { approved: true, decidedBy: 'smoke' });
  assert(decided.decision?.execution?.ok === true, 'approved terminal replay should succeed');
  const filePath = path.join(workspaceRoot, 'explain.md');
  assert(fs.existsSync(filePath), 'approved terminal replay should create explain.md');
  assert(fs.readFileSync(filePath, 'utf8').includes('Approved Terminal Artifact'), 'approved terminal artifact content mismatch');

  createAgenticSession(dataRoot, {
    id: sessionId,
    workspaceId: workspace.id,
    threadId,
    model: 'llama-3.1-8b-instruct',
    systemPrompt: 'Agentic artifact terminal approval smoke system'
  });
  appendAgenticMessage(dataRoot, sessionId, {
    role: 'user',
    content: 'Create explain.md with a short smoke note.'
  });
  appendAgenticMessage(dataRoot, sessionId, {
    role: 'assistant',
    content: '',
    tool_calls: [{
      id: toolCallId,
      type: 'function',
      function: { name: 'terminal', arguments: JSON.stringify({ command, timeoutMs: 10000 }) }
    }]
  });
  appendAgenticMessage(dataRoot, sessionId, {
    role: 'tool',
    tool_call_id: toolCallId,
    name: 'terminal',
    content: JSON.stringify({ ok: true, result: output })
  });
  appendAgenticMessage(dataRoot, sessionId, {
    role: 'assistant',
    content: 'Approval is required before I can continue.'
  });
  upsertAgenticThread(dataRoot, {
    threadId,
    workspaceId: workspace.id,
    activeSessionId: sessionId,
    systemPrompt: 'Agentic artifact terminal approval smoke system',
    promptSnapshotHash: 'artifact-terminal-approval-smoke-hash',
    status: 'active'
  });

  const upstream = await startFinalOnlyUpstream('approved terminal artifact final');
  try {
    const manager = new AgenticSessionManager();
    const resumed = await manager.runTurn({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'llama-3.1-8b-instruct'
      },
      threadId,
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'placeholder should not be appended during approval resume' }],
      approvalResume: {
        approvalId: decided.id,
        operation: decided.operation,
        toolCallId: decided.toolCallId,
        toolName: decided.toolName,
        arguments: decided.arguments,
        replayResult: decided.decision.execution
      },
      maxSteps: 1,
      toolsets: ['conversation']
    });
    const verification = resumed.events.find((event) => event.type === 'completion_evidence');
    assert(resumed.finalText === 'approved terminal artifact final', `approved terminal artifact final mismatch: ${resumed.finalText}`);
    assert(
      verification?.output?.assessment?.requirements?.some((target) => target.path === 'explain.md' && target.status === 'satisfied'),
      `approved terminal artifact must satisfy the fixed artifact requirement: ${JSON.stringify(verification)}`
    );
  } finally {
    upstream.server.close();
    await once(upstream.server, 'close');
  }
}

async function runApprovalArtifactCase() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-artifact-approval-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);

  const upstream = await startArtifactUpstream('approval');
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  try {
    const payload = await requestAgentic({
      provider,
      providerKey,
      workspaceId: workspace.id,
      maxSteps: 3,
      threadId: 'agentic-artifact-approval-smoke'
    });
    const finalText = payload.finalText;
    assert(!fs.existsSync(path.join(workspaceRoot, 'explain.md')), 'approval-gated write should not create explain.md');
    assert(!finalText.includes('작성했습니다.'), 'approval-required write must not be reported as completed');
    assert(upstream.calls.length >= 3, `approval final should be blocked by recovery, got ${upstream.calls.length} calls`);
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

async function runArtifactRecoveryLimitCase() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-artifact-limit-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const threadId = 'agentic-artifact-limit-smoke';

  const candidate = 'Partial report. '.repeat(100) + 'explain.md is complete';
  const upstream = await startFinalOnlyUpstream(candidate);
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  try {
    const resp = await requestAgenticResponse({
      provider,
      providerKey,
      workspaceId: workspace.id,
      maxSteps: 8,
      threadId
    });
    assert(resp.status === 200, `streaming artifact recovery should return SSE status 200, got ${resp.status}`);
    assert(resp.doneSeen, 'artifact recovery error stream should finish with DONE');
    const message = String(resp.events.find((event) => event.type === 'runtime_error')?.message || '');
    assert(/insufficient_work_coverage/.test(message), 'failure message should include repeated unmet requirement reason');
    assert(resp.finalText.includes('미완료') && resp.finalText.endsWith(candidate), 'SSE should also deliver the last answer with the incomplete verdict');
    assert(upstream.calls.length === 3, `artifact recovery should stop after 3 finalization recoveries, got ${upstream.calls.length} model calls`);

    const runs = createAgenticSessionStore(dataRoot).listRuns(threadId, 1, { includeEvents: true });
    assert(runs.length === 1, 'stored artifact recovery-limit run missing');
    assert(runs[0].status === 'failed', `stored artifact recovery-limit run should be failed, got ${runs[0].status}`);
    assert(runs[0].final_text === resp.finalText && runs[0].taskStatus === 'incomplete', 'the saved run must preserve the displayed final text and verdict');
    const events = runs[0].events || [];
    assert(events.find(event => event.type === 'final_text')?.text === resp.finalText, 'reopening the transcript must use the same full answer');
    const recoveryEvents = events.filter((event) => event.type === 'recovery' && event.output?.reason === 'insufficient_work_coverage');
    assert(recoveryEvents.length === 3, `expected 3 artifact recovery events, got ${recoveryEvents.length}`);
    assert(recoveryEvents[2].output?.count === 3, 'third artifact recovery should expose repeat count');
    assert(events.some((event) => event.type === 'recovery_limit' && event.output?.reason === 'insufficient_work_coverage'), 'artifact recovery limit event missing');
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

async function main() {
  runArtifactIntentExtractionCase();
  await runAllowedArtifactCase();
  await runTerminalCreatedArtifactCase();
  await runApprovedTerminalArtifactCase();
  await runApprovalArtifactCase();
  await runArtifactRecoveryLimitCase();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.stack || err.message}`);
  process.exit(1);
});
