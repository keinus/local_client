/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { saveWorkspacePolicy } = require('../src/agentic/workspacePolicy');
const {
  extractRequestedArtifactPathsFromMessages,
  extractRequestedArtifactPathsFromText
} = require('../src/agentic/artifactCompletion');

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

function startProvider({ upstream, dataRoot }) {
  const providerKey = 'provider-smoke-key';
  const provider = startProviderServer({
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
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;
  const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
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
  assert(resp.status === 200, `agentic artifact status ${resp.status}`);
  return await resp.json();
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
    const finalText = String(payload.choices?.[0]?.message?.content || '');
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
    const finalText = String(payload.choices?.[0]?.message?.content || '');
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
    const finalText = String(payload.choices?.[0]?.message?.content || '');
    assert(!fs.existsSync(path.join(workspaceRoot, 'explain.md')), 'approval-gated write should not create explain.md');
    assert(!finalText.includes('작성했습니다.'), 'approval-required write must not be reported as completed');
    assert(upstream.calls.length >= 3, `approval final should be blocked by recovery, got ${upstream.calls.length} calls`);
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
  await runApprovalArtifactCase();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
