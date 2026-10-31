/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
const { getAgenticThread, openAgenticSessionDb, upsertAgenticThread } = require('../src/agentic/sessionDb');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { AgenticSessionManager } = require('../src/agentic/runtime/sessionManager');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { postAgenticSse } = require('./agentic-smoke-http');
const { completionProtocolReply } = require('./fixtures/agentic-completion');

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

function writeStreamChunk(res, model, delta, finishReason = null) {
  res.write(`data: ${JSON.stringify({
    id: `chatcmpl-agentic-runtime-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  })}\n\n`);
}

function writeStreamTextCompletion(res, model, content, finishReason = 'stop') {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  writeStreamChunk(res, model, { content }, null);
  writeStreamChunk(res, model, {}, finishReason);
  res.end('data: [DONE]\n\n');
}

function writeStreamEmptyCompletion(res, model) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  writeStreamChunk(res, model, {}, 'stop');
  res.end('data: [DONE]\n\n');
}

function writeStreamReasoningOnlyCompletion(res, model, reasoning, finishReason = 'stop') {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  writeStreamChunk(res, model, { reasoning_content: reasoning }, null);
  writeStreamChunk(res, model, {}, finishReason);
  res.end('data: [DONE]\n\n');
}

function writeStreamToolCall(res, model, id, name, args) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  writeStreamChunk(res, model, {
    tool_calls: [{
      index: 0,
      id,
      type: 'function',
      function: {
        name,
        arguments: JSON.stringify(args)
      }
    }]
  }, null);
  writeStreamChunk(res, model, {}, 'tool_calls');
  res.end('data: [DONE]\n\n');
}

async function startUpstream() {
  const calls = [];
  const ackAttempts = new Map();
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    const completionReply = completionProtocolReply(body, (input) => [{ kind: input.actualUserRequest === '프로젝트 설정을 고쳐 적용해줘. command execution recovery' ? 'change' : 'answer' }]);
    if (completionReply) {
      writeStreamTextCompletion(res, body.model, completionReply);
      return;
    }
    calls.push(body);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const messageText = messages.map((message) => String(message?.content || '')).join('\n');
    const todoEvidenceSnapshot = messageText.includes('todo evidence snapshot');
    if (todoEvidenceSnapshot && !messages.some((message) => message?.role === 'tool')) {
      assert(Array.isArray(body.tools), 'todo evidence snapshot should send native tools');
      assert(body.tools.some((tool) => tool?.function?.name === 'todo'), 'todo evidence snapshot should expose todo tool');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        id: `chatcmpl-agentic-runtime-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: 'smoke-model',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: 'I will update the visible todo list.',
              tool_calls: [{
                id: 'call_todo_evidence',
                type: 'function',
                function: {
                  name: 'todo',
                  arguments: JSON.stringify({
                    action: 'set',
                    items: [
                      { id: 'todo_1', content: 'Record completed todo evidence', requirementIds: ['r0'], acceptanceCriteria: ['Record completion evidence in the snapshot.'], status: 'completed', evidence: 'runtime smoke evidence passed' },
                      { id: 'todo_2', content: 'Keep pending todo visible', requirementIds: ['r0'], acceptanceCriteria: ['Preserve the pending task in the snapshot.'], status: 'pending' }
                    ]
                  })
                }
              }]
            },
            finish_reason: 'tool_calls'
          }
        ]
      }));
      return;
    }
    if (todoEvidenceSnapshot) {
      writeStreamTextCompletion(res, body.model || 'smoke-model', 'todo evidence snapshot final');
      return;
    }
    const streamNativeToolDuplicate = messageText.includes('stream native tool duplicate');
    if (streamNativeToolDuplicate && !messages.some((message) => message?.role === 'tool')) {
      assert(body.stream === true, 'stream native tool duplicate should request stream=true');
      assert(Array.isArray(body.tools), 'stream native tool duplicate should send native tools');
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      writeStreamChunk(res, body.model || 'smoke-model', { content: 'I will inspect AGENTS.md.' }, null);
      writeStreamChunk(res, body.model || 'smoke-model', {
        tool_calls: [{
          index: 0,
          id: 'call_runtime_read',
          type: 'function',
          function: {
            name: 'read_file',
            arguments: JSON.stringify({ path: 'AGENTS.md' })
          }
        }]
      }, null);
      writeStreamChunk(res, body.model || 'smoke-model', {}, 'tool_calls');
      res.end('data: [DONE]\n\n');
      return;
    }
    if (streamNativeToolDuplicate) {
      writeStreamTextCompletion(res, body.model || 'smoke-model', 'private streamed native final');
      return;
    }
    const reasoningOnlyFallback = messageText.includes('reasoning-only fallback recovery');
    if (reasoningOnlyFallback) {
      if (!messageText.includes('Native tool-call mode produced reasoning only')) {
        writeStreamReasoningOnlyCompletion(res, body.model || 'smoke-model', 'reasoning without assistant content');
        return;
      }
      assert(messageText.includes('When local evidence is needed, return {"tool":"tool_name","arguments":{...}}'), 'reasoning-only retry should switch to JSON fallback instructions');
      writeStreamTextCompletion(res, body.model || 'smoke-model', '{"final":"reasoning-only recovered final"}');
      return;
    }
    const reasoningOnlyLengthFallback = messageText.includes('reasoning-only length fallback recovery');
    if (reasoningOnlyLengthFallback) {
      const attempt = calls.filter((call) => (call.messages || [])
        .some((message) => String(message?.content || '').includes('reasoning-only length fallback recovery'))).length;
      if (attempt === 1) {
        writeStreamReasoningOnlyCompletion(res, body.model || 'qwen3.8-27b@q4_k_s', 'reasoning consumed the output budget', 'length');
        return;
      }
      assert(body.think === undefined, 'reasoning-only length retry should preserve Qwen thinking settings');
      assert(Array.isArray(body.tools), 'reasoning-only length retry should preserve native tool mode');
      writeStreamTextCompletion(res, body.model || 'qwen3.8-27b@q4_k_s', 'reasoning-only length recovered final');
      return;
    }
    const visibleTruncationContinuation = messageText.includes('visible truncation continuation');
    if (visibleTruncationContinuation) {
      const attempt = calls.filter((call) => (call.messages || [])
        .some((message) => String(message?.content || '').includes('visible truncation continuation'))).length;
      if (attempt === 1) {
        writeStreamTextCompletion(res, body.model || 'smoke-model', 'visible partial prefix', 'length');
        return;
      }
      assert(messages.some((message) => message?.role === 'assistant' && message?.content === 'visible partial prefix'), 'visible truncation retry should preserve the partial assistant prefix');
      writeStreamTextCompletion(res, body.model || 'smoke-model', 'visible continuation suffix');
      return;
    }
    const partialFinalRecovery = messageText.includes('partial final after repeated empty response with evidence');
    if (partialFinalRecovery) {
      if (!messages.some((message) => message?.role === 'tool')) {
        writeStreamToolCall(res, body.model || 'smoke-model', 'call_partial_read', 'read_file', {
          path: 'AGENTS.md',
          offset: 1,
          limit: 20
        });
        return;
      }
      writeStreamEmptyCompletion(res, body.model || 'smoke-model');
      return;
    }
    const repeatIdenticalToolCall = messageText.includes('repeat identical tool call guard');
    if (repeatIdenticalToolCall) {
      if (messageText.includes('repeated_tool_call_skipped')) {
        writeStreamTextCompletion(res, body.model || 'smoke-model', 'repeat guard final');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        id: `chatcmpl-agentic-runtime-repeat-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: 'smoke-model',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: 'I will search the same files.',
              tool_calls: [{
                id: `call_repeat_search_${calls.length}`,
                type: 'function',
                function: {
                  name: 'write_file',
                  arguments: JSON.stringify({
                    path: 'repeat-guard.txt',
                    content: 'stable repeated write'
                  })
                }
              }]
            },
            finish_reason: 'tool_calls'
          }
        ]
      }));
      return;
    }
    const commandExecutionRecovery = messageText.includes('command execution recovery');
    if (commandExecutionRecovery) {
      const hasToolResult = messages.some((message) => message?.role === 'tool' && message?.name === 'write_file');
      if (hasToolResult) {
        writeStreamTextCompletion(res, body.model || 'smoke-model', '설정 변경을 실제 파일에 적용하고 검증했습니다.');
        return;
      }
      if (messageText.includes('Do not finalize yet')) {
        writeStreamToolCall(res, body.model || 'smoke-model', 'call_command_execution_write', 'write_file', {
          path: 'command-execution.txt',
          content: 'applied by agentic runtime\n'
        });
        return;
      }
      writeStreamTextCompletion(res, body.model || 'smoke-model', '프로젝트 설정 변경을 적용했습니다.');
      return;
    }
    const alwaysAck = messages.some((message) => String(message?.content || '').includes('always intermediate acknowledgement'));
    if (alwaysAck) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        id: `chatcmpl-agentic-runtime-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: 'smoke-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'I will check.' },
            finish_reason: 'stop'
          }
        ]
      }));
      return;
    }
    const triggerAck = messages.some((message) => String(message?.content || '').includes('trigger intermediate acknowledgement'));
    const ackKey = messages.some((message) => String(message?.content || '').includes('recovery-reset-thread'))
      ? 'recovery-reset-thread'
      : 'default';
    if (triggerAck && !ackAttempts.get(ackKey)) {
      ackAttempts.set(ackKey, 1);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        id: `chatcmpl-agentic-runtime-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: 'smoke-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'I will check.' },
            finish_reason: 'stop'
          }
        ]
      }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      id: `chatcmpl-agentic-runtime-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'smoke-model',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'private runtime final' },
          finish_reason: 'stop'
        }
      ]
    }));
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
          model: 'smoke-model'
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

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-runtime-loop-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'Runtime smoke project context.\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const runtime = new PrivateAgentRuntime({
    agenticConfig: {
      approvals: { alwaysAllow: true },
      terminal: { backend: 'local' },
      toolOutput: {}
    }
  });
  const alwaysAllowRegistry = runtime.buildRegistry({
    dataRoot,
    wikiConfig: {},
    historyStore: null,
    threadId: 'agentic-runtime-loop-smoke',
    sessionId: 'agentic-runtime-loop-smoke',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    runtime: {
      baseUrl: 'http://127.0.0.1/unused',
      model: 'smoke-model'
    },
    agenticConfig: {
      approvals: { alwaysAllow: true },
      terminal: { backend: 'local' },
      toolOutput: {}
    },
    toolsets: ['file', 'terminal']
  });
  const allowedTerminal = await alwaysAllowRegistry.execute('terminal', {
    command: process.platform === 'win32' ? 'Write-Output agentic-always-allow' : 'printf agentic-always-allow'
  });
  assert(allowedTerminal.ok === true, 'PrivateAgentRuntime should pass admin alwaysAllow to terminal tools');
  const allowedWrite = await alwaysAllowRegistry.execute('write_file', { path: 'always-allow.txt', content: 'allowed\n' });
  assert(allowedWrite.ok === true, 'PrivateAgentRuntime should pass admin alwaysAllow to file tools');
  assert(fs.readFileSync(path.join(workspaceRoot, 'always-allow.txt'), 'utf8') === 'allowed\n', 'alwaysAllow write content mismatch');
  const upstream = await startUpstream();
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const prompt = 'Inspect the runtime smoke project context and answer briefly.';
    const resp = await postAgenticSse(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: prompt }],
        stream: false,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 2 },
          thread_id: 'agentic-runtime-loop-smoke'
        }
      })
    });
    assert(resp.status === 200, `runtime status ${resp.status}`);
    assert(resp.finalText.includes('private runtime final'), 'final text missing');
    assert(upstream.calls.length === 1, `private loop should make one direct model call, got ${upstream.calls.length}`);
    const firstCall = upstream.calls[0] || {};
    assert(firstCall.messages?.[0]?.role === 'system', 'provider request should inject system as first message');
    assert(firstCall.messages.filter((msg) => msg?.role === 'system').length === 1, 'provider request should include exactly one system message');
    const toolNames = Array.isArray(firstCall.tools)
      ? firstCall.tools.map((tool) => tool?.function?.name).filter(Boolean)
      : [];
    assert(toolNames.includes('todo'), 'private loop request should expose todo');
    assert(toolNames.includes('search_files'), 'private loop request should expose search_files');
    assert(toolNames.includes('read_file'), 'private loop request should expose read_file');
    assert(toolNames.includes('write_file'), 'private loop request should expose write_file');
    assert(!firstCall.messages?.some((msg) => String(msg?.content || '').includes('long-form-plan')), 'private loop should not enter long-form planner');
    const runs = createAgenticSessionStore(dataRoot).listRuns('agentic-runtime-loop-smoke', 1, { includeEvents: true, includeMessages: true });
    assert(runs.length === 1, 'stored run missing');
    assert(runs[0].messages.length > 0, 'incremental session messages missing');
    assert(!runs[0].messages.some((message) => message.role === 'system'), 'incremental session should not store system as a message row');
    assert(runs[0].messages.length <= 4, 'agentic runtime should not duplicate stored messages');
    const db = openAgenticSessionDb(dataRoot);
    try {
      const systemRows = db.prepare("SELECT COUNT(*) AS count FROM messages WHERE session_id = ? AND role = 'system'")
        .get(runs[0].session_id);
      const session = db.prepare('SELECT system_prompt FROM sessions WHERE id = ?').get(runs[0].session_id);
      assert(Number(systemRows.count || 0) === 0, 'session DB should not persist system message rows');
      assert(String(session.system_prompt || '').includes('Agentic Execution Workflow'), 'session DB should persist the shared execution prompt');
    } finally {
      db.close();
    }
    const events = runs[0].events;
    assert(events.some((event) => event.type === 'private_runtime_start'), 'private runtime start event missing');
    assert(events.some((event) => event.type === 'prompt_snapshot'), 'prompt snapshot event missing');
    assert(events.some((event) => event.type === 'workspace_context'), 'workspace context event missing');
    const runtimeTodoSnapshots = events.filter((event) => event.type === 'todo_snapshot');
    const runtimeTodoStarted = runtimeTodoSnapshots.find((event) => event.output?.todos?.some((todo) => todo.id === 'runtime_task' && todo.status === 'in_progress'));
    const runtimeTodoCompleted = [...runtimeTodoSnapshots].reverse().find((event) => event.output?.todos?.some((todo) => todo.id === 'runtime_task' && todo.status === 'completed'));
    assert(runtimeTodoStarted, 'runtime should publish an in-progress task before the model responds');
    assert(runtimeTodoStarted.output.todos.find((todo) => todo.id === 'runtime_task')?.content === prompt, 'runtime task should preserve the real user request');
    assert(runtimeTodoCompleted, 'runtime should publish a completed task after the final response');

    const resp2 = await postAgenticSse(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model-second',
        messages: [{ role: 'user', content: 'Continue in the same runtime thread.' }],
        stream: false,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 2 },
          thread_id: 'agentic-runtime-loop-smoke'
        }
      })
    });
    assert(resp2.status === 200, `runtime second status ${resp2.status}`);
    assert(upstream.calls.length === 2, `same thread should make a second model call, got ${upstream.calls.length}`);
    const firstSystem = upstream.calls[0]?.messages?.find((msg) => msg?.role === 'system')?.content || '';
    const secondSystem = upstream.calls[1]?.messages?.find((msg) => msg?.role === 'system')?.content || '';
    assert(upstream.calls[1].messages?.[0]?.role === 'system', 'second request should inject system as first message');
    assert(upstream.calls[1].messages.filter((msg) => msg?.role === 'system').length === 1, 'second request should include exactly one system message');
    const withoutSkillGuidance = (text) => text.replace(/## Available Skills\n[\s\S]*?(?=## Project Context\n)/, '').replace(/\s+/g, ' ').trim();
    assert(firstSystem && secondSystem && withoutSkillGuidance(firstSystem) === withoutSkillGuidance(secondSystem), 'same thread should reuse stable prompt blocks while updating skill recommendations');
    assert(secondSystem.includes('model: smoke-model'), 'second turn should not rebuild prompt with changed model');
    assert(upstream.calls[1].messages.some((msg) => msg?.role === 'assistant' && String(msg.content || '').includes('private runtime final')), 'second turn should include previous assistant history');

    const restartManager = new AgenticSessionManager();
    const restartOut = await restartManager.runTurn({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model-after-restart'
      },
      threadId: 'agentic-runtime-loop-smoke',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'Continue after manager restart.' }],
      maxSteps: 1,
      toolsets: ['conversation']
    });
    assert(restartOut.finalText.includes('private runtime final'), 'restart manager final text missing');
    assert(upstream.calls.length === 3, `restart manager should make a third model call, got ${upstream.calls.length}`);
    const restartSystem = upstream.calls[2]?.messages?.find((msg) => msg?.role === 'system')?.content || '';
    assert(withoutSkillGuidance(restartSystem).trim() === withoutSkillGuidance(firstSystem).trim(), 'restart manager should restore stable context and refresh skill guidance');
    assert(upstream.calls[2].messages.some((msg) => msg?.role === 'user' && String(msg.content || '').includes('Continue in the same runtime thread.')), 'restart manager should restore previous thread history');

    const fileOnlyLongFormCallStart = upstream.calls.length;
    const fileOnlyLongFormEvents = [];
    const fileOnlyLongFormRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'file-only-long-form-session',
      threadId: 'file-only-long-form-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'Use the file-only runtime and answer directly.' }],
      maxSteps: 1,
      longForm: true,
      toolsets: ['file'],
      onEvent: (event) => fileOnlyLongFormEvents.push(event)
    });
    const fileOnlyLongFormOut = await fileOnlyLongFormRuntime.runConversation();
    assert(fileOnlyLongFormOut.finalText.includes('private runtime final'), 'file-only long-form request should stay on the normal private runtime loop');
    const fileOnlyLongFormCalls = upstream.calls.slice(fileOnlyLongFormCallStart);
    assert(fileOnlyLongFormCalls.length === 1, `file-only long-form request should make one normal model call, got ${fileOnlyLongFormCalls.length}`);
    const fileOnlyToolNames = (Array.isArray(fileOnlyLongFormCalls[0]?.tools) ? fileOnlyLongFormCalls[0].tools : [])
      .map((tool) => String(tool?.function?.name || ''));
    assert(fileOnlyToolNames.includes('read_file'), 'file-only runtime should expose allowed file tools');
    assert(!fileOnlyToolNames.includes('rag_retrieve'), 'file-only runtime must not expose rag_retrieve');
    assert(
      !fileOnlyLongFormCalls[0]?.messages?.some((message) => String(message?.content || '').includes('Create a research and writing plan')),
      'file-only long-form request must not enter the RAG planner'
    );
    assert(
      !fileOnlyLongFormEvents.some((event) => event?.tool === 'rag_retrieve'),
      'file-only long-form request must not invoke rag_retrieve through the registry'
    );

    const recoveryManager = new AgenticSessionManager();
    const recoveryOut = await recoveryManager.runTurn({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      threadId: 'recovery-reset-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'recovery-reset-thread trigger intermediate acknowledgement' }],
      maxSteps: 3,
      toolsets: ['conversation']
    });
    assert(recoveryOut.finalText.includes('private runtime final'), 'recovery turn final text missing');
    const recoveryRuntime = [...recoveryManager.runtimes.values()][0];
    assert(Number(recoveryRuntime.recoveryReasonCounts.get('intermediate_ack') || 0) === 1, 'first recovery turn should record recovery count');
    await recoveryManager.runTurn({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      threadId: 'recovery-reset-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'same cached thread normal follow-up' }],
      maxSteps: 1,
      toolsets: ['conversation']
    });
    assert(recoveryRuntime.recoveryReasonCounts.size === 0, 'recovery counters should reset at the next long-lived turn');

    const nativeStepEvents = [];
    const nativeStreamRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'gpt-4o-mini'
      },
      sessionId: 'native-step-stream-session',
      threadId: 'native-step-stream-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'stream native tool duplicate' }],
      maxSteps: 3,
      toolsets: ['file'],
      agenticConfig: {
        approvals: { alwaysAllow: true },
        terminal: { backend: 'local' },
        toolOutput: {}
      },
      onEvent: (event) => nativeStepEvents.push(event)
    });
    const nativeStreamOut = await nativeStreamRuntime.runConversation();
    const nativeLiveStepText = nativeStepEvents
      .filter((event) => event.type === 'text_delta' && Number(event.step || 0) === 1)
      .map((event) => String(event.text || ''))
      .join('');
    const nativeReplayedStepText = nativeStepEvents
      .filter((event) => event.type === 'step_text_delta' && Number(event.step || 0) === 1)
      .map((event) => String(event.text || ''))
      .join('');
    assert(nativeStreamOut.finalText === 'private streamed native final', 'native streamed tool final mismatch');
    assert(nativeLiveStepText === 'I will inspect AGENTS.md.', `native streamed step text missing: ${JSON.stringify(nativeLiveStepText)}`);
    assert(nativeReplayedStepText === '', `private runtime should not replay streamed step text: ${JSON.stringify(nativeReplayedStepText)}`);

    const reasoningOnlyEvents = [];
    const reasoningOnlyCallStart = upstream.calls.length;
    const reasoningOnlyRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'reasoning-only-fallback-session',
      threadId: 'reasoning-only-fallback-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'reasoning-only fallback recovery' }],
      maxSteps: 4,
      toolsets: ['file'],
      agenticConfig: {
        approvals: { alwaysAllow: true },
        terminal: { backend: 'local' },
        toolOutput: {}
      },
      onEvent: (event) => reasoningOnlyEvents.push(event)
    });
    const reasoningOnlyOut = await reasoningOnlyRuntime.runConversation();
    const reasoningOnlyCalls = upstream.calls.slice(reasoningOnlyCallStart);
    const reasoningRecovery = reasoningOnlyEvents.find((event) => event.type === 'recovery' && event.output?.reason === 'empty_response');
    assert(reasoningOnlyOut.finalText === 'reasoning-only recovered final', 'reasoning-only fallback final mismatch');
    assert(reasoningRecovery?.output?.details?.some((row) => /reasoning only/i.test(String(row || ''))), 'reasoning-only recovery should expose detail');
    assert(reasoningOnlyCalls.some((body) => (body.messages || []).some((message) => String(message?.content || '').includes('When local evidence is needed, return {"tool":"tool_name","arguments":{...}}'))), 'reasoning-only retry should use JSON fallback request');

    const reasoningOnlyLengthEvents = [];
    const reasoningOnlyLengthCallStart = upstream.calls.length;
    const reasoningOnlyLengthRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'qwen3.8-27b@q4_k_s',
        modelMeta: { ownedBy: 'organization_owner' }
      },
      modelProfile: resolveOpenAiModelProfile('qwen3.8-27b@q4_k_s', { ownedBy: 'organization_owner' }),
      sessionId: 'reasoning-only-length-fallback-session',
      threadId: 'reasoning-only-length-fallback-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'reasoning-only length fallback recovery' }],
      maxSteps: 4,
      toolsets: ['file'],
      agenticConfig: {
        approvals: { alwaysAllow: true },
        terminal: { backend: 'local' },
        toolOutput: {}
      },
      onEvent: (event) => reasoningOnlyLengthEvents.push(event)
    });
    const reasoningOnlyLengthOut = await reasoningOnlyLengthRuntime.runConversation();
    const reasoningOnlyLengthCalls = upstream.calls.slice(reasoningOnlyLengthCallStart);
    const reasoningOnlyLengthRecovery = reasoningOnlyLengthEvents.find((event) => event.type === 'recovery');
    assert(reasoningOnlyLengthOut.finalText === 'reasoning-only length recovered final', 'reasoning-only length fallback final mismatch');
    assert(reasoningOnlyLengthRecovery?.output?.reason === 'truncation', 'reasoning-only length response should recover as truncation');
    assert(!reasoningOnlyLengthEvents.some((event) => event.type === 'recovery' && event.output?.reason === 'empty_response'), 'length must not be treated as a format error');
    assert(reasoningOnlyLengthCalls.length === 2, `reasoning-only length recovery should finish in two model calls, got ${reasoningOnlyLengthCalls.length}`);

    const visibleTruncationEvents = [];
    const visibleTruncationCallStart = upstream.calls.length;
    const visibleTruncationRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'visible-truncation-session',
      threadId: 'visible-truncation-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'visible truncation continuation' }],
      maxSteps: 3,
      toolsets: ['conversation'],
      agenticConfig: {
        approvals: { alwaysAllow: true },
        terminal: { backend: 'local' },
        toolOutput: {}
      },
      onEvent: (event) => visibleTruncationEvents.push(event)
    });
    const visibleTruncationOut = await visibleTruncationRuntime.runConversation();
    const visibleTruncationCalls = upstream.calls.slice(visibleTruncationCallStart);
    assert(visibleTruncationOut.finalText === 'visible continuation suffix', 'visible truncation continuation final mismatch');
    assert(visibleTruncationEvents.some((event) => event.type === 'recovery' && event.output?.reason === 'truncation'), 'visible partial response should retain truncation recovery');
    assert(visibleTruncationCalls.length === 2, `visible truncation recovery should finish in two model calls, got ${visibleTruncationCalls.length}`);

    const partialEvents = [];
    const partialRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'partial-final-recovery-session',
      threadId: 'partial-final-recovery-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'partial final after repeated empty response with evidence' }],
      maxSteps: 6,
      toolsets: ['file'],
      agenticConfig: {
        approvals: { alwaysAllow: true },
        terminal: { backend: 'local' },
        toolOutput: {}
      },
      onEvent: (event) => partialEvents.push(event)
    });
    let partialError: any = null;
    try {
      await partialRuntime.runConversation();
    } catch (err) {
      partialError = err;
    }
    assert(partialError?.code === 'agentic_recovery_repeated', 'repeated empty response should remain retryable instead of returning a partial completion');
    assert(partialEvents.some((event) => event.type === 'recovery_limit' && event.output?.partialFinal !== true), 'recovery limit should no longer claim a partial final');
    assert(!partialEvents.some((event) => event.type === 'recovery_partial_final'), 'partial-final completion event should not be emitted');

    const repeatEvents = [];
    const repeatRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'repeat-tool-call-guard-session',
      threadId: 'repeat-tool-call-guard-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'repeat identical tool call guard' }],
      maxSteps: 5,
      toolsets: ['file'],
      agenticConfig: {
        approvals: { alwaysAllow: true },
        terminal: { backend: 'local' },
        toolOutput: {}
      },
      onEvent: (event) => repeatEvents.push(event)
    });
    const repeatOut = await repeatRuntime.runConversation();
    assert(repeatOut.finalText === 'repeat guard final', 'repeat tool guard final mismatch');
    const repeatToolResults = repeatEvents.filter((event) => event.type === 'tool_result' && event.tool === 'write_file');
    assert(repeatToolResults.length === 3, `repeat tool guard should produce 3 tool results, got ${repeatToolResults.length}`);
    assert(repeatToolResults[0].output?.ok === true && repeatToolResults[1].output?.ok === true, 'first two identical tool calls should execute successfully');
    const blockedRepeat = repeatToolResults[2];
    assert(blockedRepeat.output?.ok === true, 'third identical tool call should be a non-failing skip result');
    assert(blockedRepeat.output?.reason === 'repeated_tool_call_skipped', 'third identical tool call should be skipped');
    assert(blockedRepeat.output?.previousSuccessCount === 2, 'skipped repeat should expose previous success count');
    assert(!repeatEvents.some((event) => event.type === 'runtime_error'), 'skipped repeat should not create a runtime error');

    const commandExecutionEvents = [];
    const commandExecutionRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'command-execution-recovery-session',
      threadId: 'command-execution-recovery-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: '프로젝트 설정을 고쳐 적용해줘. command execution recovery' }],
      maxSteps: 4,
      toolsets: ['file'],
      agenticConfig: {
        approvals: { alwaysAllow: true },
        terminal: { backend: 'local' },
        toolOutput: {}
      },
      onEvent: (event) => commandExecutionEvents.push(event)
    });
    const commandExecutionOut = await commandExecutionRuntime.runConversation();
    assert(commandExecutionOut.finalText.includes('실제 파일에 적용'), 'command execution recovery final mismatch');
    assert(
      commandExecutionEvents.some((event) => event.type === 'recovery' && event.output?.reason === 'insufficient_work_coverage'),
      'prose-only completion claim should trigger an unmet requirement recovery'
    );
    assert(
      commandExecutionEvents.some((event) => event.type === 'tool_result' && event.tool === 'write_file' && event.output?.ok === true),
      'command execution recovery should produce a successful write_file result'
    );
    assert(
      fs.readFileSync(path.join(workspaceRoot, 'command-execution.txt'), 'utf8') === 'applied by agentic runtime\n',
      'command execution recovery should land the requested change'
    );
    assert(!commandExecutionEvents.some((event) => event.type === 'plan_start'), 'implementation recovery must not enter long-form planning');

    let processObservation = 0;
    const dynamicRuntime = new PrivateAgentRuntime({});
    dynamicRuntime.registry = {
      getEntry() {
        return {
          interactive: true,
          readOnly: false,
          schema: {
            parameters: {
              type: 'object',
              properties: {
                operation: { type: 'string' },
                processId: { type: 'string' }
              },
              required: ['operation']
            }
          }
        };
      },
      async execute() {
        processObservation += 1;
        return { ok: true, status: processObservation >= 3 ? 'exited' : 'running' };
      }
    };
    const processResults = [];
    for (let index = 0; index < 5; index += 1) {
      processResults.push(await dynamicRuntime.executeToolCalls([{
        id: `process-observation-${index}`,
        name: 'process',
        arguments: { operation: 'get', processId: 'process-smoke' }
      }], index + 1, 'native'));
    }
    assert(processObservation === 5, 'changing process observations should not be blocked as an exact repeat');
    assert(processResults[2].results[0]?.output?.status === 'exited', 'third process observation should see changed state');
    assert(processResults[4].results[0]?.output?.status === 'exited', 'fifth process observation should remain available after the state change');

    let identicalObservationCount = 0;
    const identicalObservationRuntime = new PrivateAgentRuntime({});
    identicalObservationRuntime.registry = {
      getEntry() {
        return { readOnly: true, mutates: false, toolset: 'file' };
      },
      async execute() {
        identicalObservationCount += 1;
        return { ok: true, path: 'stable.txt', content: 'unchanged' };
      }
    };
    const identicalObservationResults = [];
    for (let index = 0; index < 5; index += 1) {
      identicalObservationResults.push(await identicalObservationRuntime.executeToolCalls([{
        id: `identical-observation-${index}`,
        name: 'read_file',
        arguments: { path: 'stable.txt' }
      }], index + 1, 'native'));
    }
    assert(identicalObservationCount === 4, 'four identical read observations should execute before the repeat guard intervenes');
    assert(identicalObservationResults[4].results[0]?.output?.reason === 'repeated_tool_call_skipped', 'fifth identical read observation should be skipped');

    let identicalFailureCount = 0;
    const identicalFailureRuntime = new PrivateAgentRuntime({});
    identicalFailureRuntime.registry = {
      getEntry() {
        return { readOnly: true, mutates: false, toolset: 'mcp' };
      },
      async execute() {
        identicalFailureCount += 1;
        return { ok: false, error: 'MCP error -32601: Method not found' };
      }
    };
    const identicalFailureResults = [];
    for (let index = 0; index < 3; index += 1) {
      identicalFailureResults.push(await identicalFailureRuntime.executeToolCalls([{
        id: `identical-failure-${index}`,
        name: 'mcp_get_prompt',
        arguments: {
          serverId: 'playwright',
          name: 'browser_navigate',
          arguments: { url: 'http://localhost:8765/#mapping' }
        }
      }], index + 1, 'native'));
    }
    assert(identicalFailureCount === 2, 'two identical failed calls should execute before the repeat guard intervenes');
    assert(identicalFailureResults[0].results[0]?.output?.ok === false, 'first identical failure should reach the tool');
    assert(identicalFailureResults[1].results[0]?.output?.ok === false, 'second identical failure should reach the tool');
    const blockedFailure = identicalFailureResults[2].results[0]?.output;
    assert(blockedFailure?.ok === true, 'third identical failed call should become a non-failing skip result');
    assert(blockedFailure?.reason === 'repeated_failed_tool_call_skipped', 'third identical failed call should be skipped');
    assert(blockedFailure?.previousFailureCount === 2, 'skipped failed repeat should expose previous failure count');
    assert(String(blockedFailure?.previousResultPreview || '').includes('-32601'), 'skipped failed repeat should preserve the previous error preview');

    const completionGateRuntime = new PrivateAgentRuntime({});
    completionGateRuntime.messages = [{ role: 'user', content: '프로젝트 설정을 수정해줘.' }];
    completionGateRuntime.workLedger = completionGateRuntime.createEmptyWorkLedger();
    completionGateRuntime.workLedger.task = '프로젝트 설정을 수정해줘.';
    assert(completionGateRuntime.actionFinalizationRecoveryInstruction('수정했습니다.'), 'mutation claim without action evidence should be rejected');
    completionGateRuntime.workLedger.clarifications.push({ tool: 'clarify', question: '어느 설정을 바꿀까요?' });
    assert(completionGateRuntime.actionFinalizationRecoveryInstruction('어느 설정을 바꿀까요?') === '', 'a real clarification tool result should allow a blocking question');
    completionGateRuntime.workLedger.clarifications = [];
    completionGateRuntime.workLedger.blockers.push({ tool: 'write_file', error: 'workspace_write_denied' });
    assert(completionGateRuntime.actionFinalizationRecoveryInstruction('workspace 쓰기 권한이 없어 수정하지 못했습니다.') === '', 'a real denied tool result should allow an honest blocker report');

    const todoEvents = [];
    const todoRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'todo-evidence-snapshot-session',
      threadId: 'todo-evidence-snapshot-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'todo evidence snapshot' }],
      maxSteps: 3,
      toolsets: ['todo'],
      agenticConfig: {
        approvals: { alwaysAllow: true },
        terminal: { backend: 'local' },
        toolOutput: {}
      },
      onEvent: (event) => todoEvents.push(event)
    });
    const todoOut = await todoRuntime.runConversation();
    assert(todoOut.finalText === 'todo evidence snapshot final', 'todo evidence final mismatch');
    const todoSnapshot = todoEvents.find((event) => event.type === 'todo_snapshot' && event.output?.todos?.some((todo) => todo.id === 'todo_1'));
    assert(todoSnapshot, 'todo_snapshot event missing after todo tool result');
    assert(todoSnapshot.output?.todos?.length === 2, `todo_snapshot should include 2 todos, got ${todoSnapshot.output?.todos?.length}`);
    const completedTodo = todoSnapshot.output.todos.find((todo) => todo.id === 'todo_1');
    assert(completedTodo?.status === 'completed', 'completed todo status missing from snapshot');
    assert(completedTodo?.evidence === 'runtime smoke evidence passed', 'completed todo evidence missing from snapshot');
    assert(Boolean(completedTodo?.completedAt), 'completed todo timestamp missing from snapshot');
    assert(todoSnapshot.output?.summary?.completed_with_evidence === 1, 'todo snapshot summary should count completed evidence');

    const longLivedTurnRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'long-lived-turn-reset-session',
      threadId: 'long-lived-turn-reset-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      __longLivedSession: true,
      toolsets: ['todo']
    });
    longLivedTurnRuntime.messages = [
      { role: 'user', content: 'previous detailed analysis report' },
      { role: 'assistant', content: 'previous task paused before completion' }
    ];
    longLivedTurnRuntime.workLedger = longLivedTurnRuntime.createEmptyWorkLedger();
    longLivedTurnRuntime.workLedger.task = 'previous detailed analysis report';
    longLivedTurnRuntime.workLedger.evidence = [
      { source: 'old-a.ts', summary: 'old evidence a' },
      { source: 'old-b.ts', summary: 'old evidence b' }
    ];
    longLivedTurnRuntime.todoStore.set([
      { id: 'todo_1', content: 'Finish previous task', status: 'in_progress' }
    ]);
    upsertAgenticThread(dataRoot, {
      threadId: 'long-lived-turn-reset-thread',
      workspaceId: workspace.id,
      activeSessionId: 'long-lived-turn-reset-session',
      status: 'active'
    });
    longLivedTurnRuntime.persistContinuationState('paused');
    longLivedTurnRuntime.beginTurn({ longLived: true });
    longLivedTurnRuntime.appendTurnMessages({
      messages: [{ role: 'user', content: 'new detailed analysis report' }]
    });
    longLivedTurnRuntime.buildRegistry({
      dataRoot,
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      toolsets: ['todo']
    });
    const preservedTodoList = await longLivedTurnRuntime.registry.execute('todo', { action: 'list' });
    assert(longLivedTurnRuntime.workLedger.task === 'previous detailed analysis report', 'same-thread continuation should preserve the original work ledger task');
    assert(longLivedTurnRuntime.latestUserInstruction === 'new detailed analysis report', 'same-thread continuation should retain the latest user instruction separately');
    assert(preservedTodoList.todos.length === 1, `same-thread continuation should preserve incomplete todos, got ${preservedTodoList.todos.length}`);
    assert(preservedTodoList.todos[0].id === 'todo_1' && preservedTodoList.todos[0].status === 'in_progress', 'same-thread continuation should preserve todo id and status');
    const blockedTodoClear = await longLivedTurnRuntime.registry.execute('todo', { action: 'clear' });
    assert(blockedTodoClear.ok === false && blockedTodoClear.error === 'todo_reset_requires_new_conversation', 'same-thread continuation should reject clearing active todos');
    const blockedTodoReplacement = await longLivedTurnRuntime.registry.execute('todo', {
      action: 'set',
      items: [{ id: 'replacement', content: 'Replace the preserved task', status: 'in_progress' }]
    });
    assert(blockedTodoReplacement.ok === false && blockedTodoReplacement.preservedIds?.includes('todo_1'), 'same-thread continuation should reject replacing an omitted active todo');
    assert(longLivedTurnRuntime.formatWorkStateForInjection().includes('Finish previous task'), 'preserved todo should be injected into the continuation request');
    const persistedThread = getAgenticThread(dataRoot, 'long-lived-turn-reset-thread', workspace.id);
    assert(persistedThread?.continuationState?.todos?.[0]?.id === 'todo_1', 'thread continuation state should persist the incomplete todo');

    const restoredContinuationManager = new AgenticSessionManager();
    const restoredContinuationRuntime = restoredContinuationManager.restoreRuntime({
      dataRoot,
      threadId: 'long-lived-turn-reset-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      }
    });
    assert(restoredContinuationRuntime.todoStore.list().some((todo) => todo.id === 'todo_1' && todo.status === 'in_progress'), 'runtime restore should hydrate persisted incomplete todos');
    const freshConversationRuntime = restoredContinuationManager.restoreRuntime({
      dataRoot,
      threadId: 'explicit-new-conversation-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      }
    });
    assert(freshConversationRuntime.todoStore.list().length === 0, 'a new conversation thread should start with an empty todo list');

    const abortController = new AbortController();
    const abortRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'abort-cleanup-session',
      threadId: 'abort-cleanup-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'this turn should rollback after abort' }],
      maxSteps: 1,
      toolsets: ['conversation'],
      signal: abortController.signal
    });
    abortController.abort('smoke_abort');
    let abortThrown = false;
    try {
      await abortRuntime.runConversation();
    } catch (err) {
      abortThrown = true;
      assert(err.name === 'AbortError', 'abort cleanup should throw AbortError');
    }
    assert(abortThrown, 'abort cleanup should throw');
    assert(abortRuntime.messages.length === 0, 'abort cleanup should rollback in-memory current turn');
    const abortDb = openAgenticSessionDb(dataRoot);
    try {
      const row = abortDb.prepare('SELECT COUNT(*) AS count FROM messages WHERE session_id = ?').get('abort-cleanup-session');
      assert(Number(row.count || 0) > 0, 'abort should retain original rows for audit');
      assert(require('../src/agentic/contextStore').loadAgenticContext(dataRoot, 'abort-cleanup-session').messages.length === 0, 'abort should remove cancelled turns from active context');
    } finally {
      abortDb.close();
    }
    const abortedThread = getAgenticThread(dataRoot, 'abort-cleanup-thread', workspace.id);
    assert(abortedThread?.continuationState?.lifecycle === 'paused', 'explicit abort should persist a paused thread continuation state');
    assert(
      abortedThread?.continuationState?.todos?.some((todo) => todo.status === 'in_progress' && String(todo.content || '').includes('this turn should rollback')),
      'explicit abort should preserve the unfinished runtime todo independently from the rolled-back transcript'
    );

    const compressedCancelRuntime = new PrivateAgentRuntime({});
    compressedCancelRuntime.messages = [
      { role: 'user', content: `old turn ${'o'.repeat(3000)}` },
      { role: 'assistant', content: 'old answer' }
    ];
    const compressedCancelSnapshot = compressedCancelRuntime.beginTurn({ longLived: true });
    compressedCancelRuntime.appendTurnMessages({
      messages: [{ role: 'user', content: `CANCELLED_COMPRESSED_TURN ${'x'.repeat(3000)}` }]
    });
    compressedCancelRuntime.maybeCompressContext({
      workspaceContext: { workspaceId: workspace.id, workspaceRoot: workspace.root }
    }, 1, { force: true, maxChars: 1200 });
    const compressedCancelError: any = new Error('compressed_cancel');
    compressedCancelError.name = 'AbortError';
    compressedCancelRuntime.options.signal = { aborted: true, reason: 'agentic_run_cancelled' };
    compressedCancelRuntime.cleanupTurnAfterError(compressedCancelError, compressedCancelSnapshot);
    assert(
      !compressedCancelRuntime.messages.some((message) => String(message.content || '').includes('CANCELLED_COMPRESSED_TURN')),
      'abort after context compression should restore the pre-turn transcript'
    );

    let lastStepCalls = 0;
    const lastStepRuntime = new PrivateAgentRuntime({
      runtime: { baseUrl: 'http://last-step.invalid/v1/chat/completions', model: 'smoke-model' },
      fetchImpl: async (_url, init) => {
        const completionReply = completionProtocolReply(JSON.parse(init.body));
        if (!completionReply) lastStepCalls += 1;
        const content = completionReply || (lastStepCalls === 1 ? '' : 'last-step recovered final');
        return new Response(JSON.stringify({
          choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
      messages: [{ role: 'user', content: 'last step empty response recovery' }],
      maxSteps: 1,
      toolsets: ['conversation']
    });
    const lastStepOut = await lastStepRuntime.runConversation();
    assert(lastStepCalls === 2, `last-step empty response should receive one finalization retry, got ${lastStepCalls}`);
    assert(lastStepOut.finalText === 'last-step recovered final', 'last-step recovery should not accept an empty successful final');

    const budgetRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: { baseUrl: 'http://tool-budget.invalid/v1/chat/completions', model: 'gpt-4o-mini' },
      fetchImpl: async () => new Response(JSON.stringify({
        choices: [{
          message: {
            role: 'assistant',
            content: '',
            tool_calls: [0, 1, 2].map((index) => ({
              id: `budget-call-${index}`,
              type: 'function',
              function: { name: 'read_file', arguments: JSON.stringify({ path: 'AGENTS.md' }) }
            }))
          },
          finish_reason: 'tool_calls'
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      sessionId: 'tool-budget-session',
      threadId: 'tool-budget-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'tool budget probe' }],
      maxSteps: 1,
      maxToolCalls: 2,
      toolsets: ['file']
    });
    let budgetThrown = false;
    try {
      await budgetRuntime.runConversation();
    } catch (err) {
      budgetThrown = true;
      assert(err.code === 'agentic_tool_budget_exceeded', `unexpected tool budget error: ${err.code || err.message}`);
    }
    assert(budgetThrown, 'tool-call fanout over the turn budget should fail before execution');
    assert(budgetRuntime.events.some((event) => event.type === 'tool_budget_exceeded'), 'tool budget event missing');

    const failedRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'failed-cleanup-session',
      threadId: 'failed-cleanup-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'always intermediate acknowledgement' }],
      maxSteps: 4,
      recoveryRepeatLimit: 2,
      toolsets: ['conversation']
    });
    let failedThrown = false;
    try {
      await failedRuntime.runConversation();
    } catch (err) {
      failedThrown = true;
      assert(err.code === 'agentic_recovery_repeated', 'failed cleanup should surface recovery limit');
    }
    assert(failedThrown, 'failed cleanup should throw');
    assert(failedRuntime.messages.length === 1 && failedRuntime.messages[0].role === 'user', 'failed cleanup should keep only the submitted user turn');
    assert(!failedRuntime.messages.some((message) => String(message.content || '').includes('I will check')), 'failed cleanup should remove trailing interim acknowledgements');

    const evictionManager = new AgenticSessionManager({ maxRuntimes: 4 });
    for (let index = 0; index < 4; index += 1) {
      const key = `workspace:eviction-${index}`;
      evictionManager.runtimes.set(key, { closeMcpManager: async () => {} });
      evictionManager.touchRuntime(key);
    }
    evictionManager.evictIdleRuntimeForInsert('workspace:eviction-new');
    evictionManager.runtimes.set('workspace:eviction-new', { closeMcpManager: async () => {} });
    evictionManager.touchRuntime('workspace:eviction-new');
    assert(evictionManager.runtimes.size === 4, `runtime cache should remain bounded, got ${evictionManager.runtimes.size}`);
    assert(!evictionManager.runtimes.has('workspace:eviction-0'), 'runtime cache should evict the least-recently-used idle thread');

    const burstManager = new AgenticSessionManager({ maxRuntimes: 4 });
    const burstReleases = new Map();
    let burstCloseCount = 0;
    burstManager.restoreRuntime = function restoreBurstRuntime(options: any = {}) {
      const threadId = String(options.threadId || 'default');
      const workspaceId = String(options.workspaceId || 'workspace');
      const key = `${workspaceId}:${threadId}`;
      let release = null;
      const completion = new Promise((resolve) => {
        release = resolve;
      });
      const runtime = {
        sessionId: `session-${threadId}`,
        async runConversation() {
          await completion;
          return { finalText: `completed-${threadId}` };
        },
        async closeMcpManager() {
          burstCloseCount += 1;
        }
      };
      this.evictIdleRuntimeForInsert(key);
      this.runtimes.set(key, runtime);
      this.touchRuntime(key);
      burstReleases.set(key, release);
      return runtime;
    };
    const burstRuns = Array.from({ length: 6 }, (_, index) => burstManager.runTurn({
      threadId: `burst-${index}`,
      workspaceId: 'burst-workspace'
    }));
    assert(burstManager.running.size === 6, `all burst runtimes should be running, got ${burstManager.running.size}`);
    assert(burstManager.runtimes.size === 6, `running burst may temporarily exceed the cache cap, got ${burstManager.runtimes.size}`);
    for (const key of burstManager.running) {
      assert(burstManager.runtimes.has(key), `running runtime must not be evicted: ${key}`);
    }
    for (let index = 0; index < burstRuns.length; index += 1) {
      const key = `burst-workspace:burst-${index}`;
      burstReleases.get(key)();
      await burstRuns[index];
      for (const runningKey of burstManager.running) {
        assert(burstManager.runtimes.has(runningKey), `running runtime must survive idle eviction: ${runningKey}`);
      }
    }
    assert(burstManager.running.size === 0, 'burst runtimes should all leave the running set');
    assert(burstManager.runtimes.size === 4, `runtime cache should converge to the configured cap, got ${burstManager.runtimes.size}`);
    assert(burstCloseCount === 2, `only overflow idle runtimes should close, got ${burstCloseCount}`);

    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length, events: events.length }));
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
