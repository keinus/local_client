/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticSession, appendAgenticMessage, openAgenticSessionDb, listAgenticSessionMessages } = require('../src/agentic/sessionDb');
const {
  compactMessagesForContinuation,
  createCompressedContinuationSession,
  sanitizeToolPairsForContinuation
} = require('../src/agentic/runtime/contextCompressor');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { buildToolRequest } = require('../src/agentic/openAiToolClient');
const { estimateJsonBytes } = require('../src/ragPromptBudget');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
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

async function startUpstream() {
  const calls = [];
  const contextFailures = {
    manual: 0,
    auto: 0
  };
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    const requestChars = (Array.isArray(body.messages) ? body.messages : [])
      .reduce((sum, message) => sum + String(message?.content || '').length, 0);
    const isManualCompressionProbe = (Array.isArray(body.messages) ? body.messages : [])
      .some((message) => String(message?.content || '').includes('compress me'));
    const isAutoCompressionProbe = (Array.isArray(body.messages) ? body.messages : [])
      .some((message) => String(message?.content || '').includes('auto compress me'));
    const isHardCapPreflightProbe = (Array.isArray(body.messages) ? body.messages : [])
      .some((message) => String(message?.content || '').includes('hard cap preflight me'));
    if (isHardCapPreflightProbe) {
      const bytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
      if (bytes > 100000) {
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          error: {
            code: 'upstream_input_too_large',
            message: `request body ${bytes} bytes exceeds upstream input hard cap 100000 bytes`
          }
        }));
        return;
      }
    }
    const probe = isAutoCompressionProbe ? 'auto' : isManualCompressionProbe ? 'manual' : '';
    if (probe && requestChars > (probe === 'auto' ? 30000 : 4000) && contextFailures[probe] < 1) {
      contextFailures[probe] += 1;
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        error: {
          code: 'upstream_input_too_large',
          message: 'request (20000 tokens) exceeds the available context size (8192 tokens), try increasing it',
          type: 'exceed_context_size_error',
          n_prompt_tokens: 20000,
          n_ctx: 8192
        }
      }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      id: `chatcmpl-agentic-compression-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'smoke-model',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'compressed runtime final' },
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

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-context-compression-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  createAgenticSession(dataRoot, {
    id: 'parent-session',
    workspaceId: workspace.id,
    threadId: 'compression-thread',
    model: 'smoke-model'
  });
  appendAgenticMessage(dataRoot, 'parent-session', { role: 'user', content: 'Important active task detail A.' });
  appendAgenticMessage(dataRoot, 'parent-session', { role: 'assistant', content: 'Important active task detail B.' });

  const out = createCompressedContinuationSession(dataRoot, {
    parentSessionId: 'parent-session',
    childSessionId: 'child-session',
    workspaceId: workspace.id,
    threadId: 'compression-thread',
    model: 'smoke-model',
    workspaceRoot: workspace.root,
    policySummary: { writeMode: workspace.policy.writeMode },
    messages: [
      { role: 'user', content: 'Important active task detail A.' },
      { role: 'assistant', content: 'Important active task detail B.' },
      { role: 'user', content: 'Latest exact task detail C.' }
    ]
  });
  assert(out.childSessionId === 'child-session', 'child session id mismatch');
  const db = openAgenticSessionDb(dataRoot);
  try {
    const parent = db.prepare('SELECT status, end_reason FROM sessions WHERE id = ?').get('parent-session');
    const child = db.prepare('SELECT parent_session_id, workspace_id FROM sessions WHERE id = ?').get('child-session');
    assert(parent.status === 'compressed' && parent.end_reason === 'context_compression', 'parent should be marked compressed');
    assert(child.parent_session_id === 'parent-session', 'child should link to parent');
    assert(child.workspace_id === workspace.id, 'child should preserve workspace id');
  } finally {
    db.close();
  }
  const childMessages = listAgenticSessionMessages(dataRoot, 'child-session', 5);
  assert(!childMessages.some((row) => row.role === 'system'), 'compressed child should not store system as a message row');
  assert(childMessages.some((row) => row.content.includes('Important active task detail A.')), 'summary should preserve active task');
  assert(!childMessages.some((row) => row.content.includes('Workspace root:')), 'summary boundary should not duplicate workspace state');
  assert(!childMessages[0]?.content.includes('summary_metadata:'), 'diagnostic metadata should stay out of the model prompt');
  assert(childMessages[0]?.content.includes('latest retained user message wins'), 'summary boundary should document latest-user-wins');

  const compacted = compactMessagesForContinuation([
    { role: 'user', content: 'old user detail' },
    { role: 'assistant', content: 'old assistant detail' },
    { role: 'user', content: 'latest user wins detail' },
    { role: 'assistant', content: 'latest assistant tail detail' }
  ], { maxChars: 1400, parentSessionId: 'parent-session' });
  assert(compacted.metadata.retained_tail_count === 2, 'compression should retain latest user turn and later messages');
  assert(compacted.messages.some((message) => message.content.includes('latest user wins detail')), 'retained tail should include latest user content');
  assert(compacted.boundaryMessage.content.startsWith('[Compressed agentic history'), 'compacted boundary should use the minimal summary wrapper');
  assert(!compacted.boundaryMessage.content.includes('summary_metadata:'), 'compacted boundary should not inject diagnostic metadata');
  const freshSource = JSON.stringify({ ok: true, content: 'Exact source condition. '.repeat(300), nextOffset: 7000 });
  const freshRead = { role: 'tool', name: 'read_source', tool_call_id: 'fresh-read', content: freshSource };
  const readCompacted = compactMessagesForContinuation([
    { role: 'user', content: 'Enrich the existing paragraph from exact source.' },
    { role: 'assistant', content: 'Earlier analysis. '.repeat(1000) },
    { role: 'assistant', content: '', reasoning_content: 'Long planning. '.repeat(2000),
      tool_calls: [{ id: 'fresh-read', type: 'function', function: { name: 'read_source', arguments: '{"sourceId":"source","offset":0,"limit":7000}' } }] },
    freshRead
  ], { maxChars: 12000, preserveLatestUser: true });
  assert(readCompacted.retainedTail.find(message => message.tool_call_id === 'fresh-read')?.content === freshSource,
    'the newest source page must reach the model intact before it can be summarized');
  const afterEdit = compactMessagesForContinuation([
    ...readCompacted.retainedTail,
    { role: 'assistant', content: '', tool_calls: [{ id: 'read-target', type: 'function', function: { name: 'read_file', arguments: '{"path":"result.md"}' } }] },
    { role: 'tool', name: 'read_file', tool_call_id: 'read-target', content: '{"ok":true,"content":"Existing paragraph and exception to preserve."}' },
    { role: 'assistant', content: 'First unit saved; the next unit still uses the same source page.',
      tool_calls: [{ id: 'write-unit', type: 'function', function: { name: 'patch', arguments: JSON.stringify({ path: 'result.md', old_string: 'old', new_string: 'new body '.repeat(500) }) } }] },
    { role: 'tool', name: 'patch', tool_call_id: 'write-unit', content: '{"ok":true,"changedPaths":["result.md"]}' }
  ], { maxChars: 10000, preserveLatestUser: true });
  assert(afterEdit.retainedTail.find(message => message.tool_call_id === 'fresh-read')?.content === freshSource,
    'an intervening edit must not discard the exact source page needed by the next unit');
  assert(afterEdit.retainedTail.some(message => message.tool_call_id === 'read-target' && message.content.includes('Existing paragraph and exception')),
    'the target read must remain available with the source read after an edit');
  const fallbackRead = { role: 'user', agenticInternal: 'tool_result', content: '<tool_response>\n' + JSON.stringify({ tool: 'read_source', result: JSON.parse(freshSource) }) + '\n</tool_response>' };
  const fallbackCompacted = compactMessagesForContinuation([
    { role: 'user', content: 'Read the next exact page.' },
    { role: 'assistant', content: '<tool_call>{"name":"read_source","arguments":{"sourceId":"source"}}</tool_call>' }, fallbackRead
  ], { maxChars: 1200, preserveLatestUser: true });
  assert(fallbackCompacted.retainedTail.some(message => message.content === fallbackRead.content), 'text tool replay also preserves the unread source page');
  const recompressed = compactMessagesForContinuation([
    ...compacted.messages,
    { role: 'user', content: 'internal work state duplicate', agenticInternal: 'work_state' }
  ], { maxChars: 1200 });
  const recompressedText = recompressed.messages.map((message) => String(message.content || '')).join('\n');
  assert((recompressedText.match(/\[Compressed agentic history/g) || []).length <= 1, 'recompression must not nest summary wrappers');
  assert(!recompressedText.includes('internal work state duplicate'), 'recompression must discard regenerated internal work state');

  const latestUserStart = 'LATEST_USER_MARKER_START_8f5f9a13';
  const latestUserMiddle = 'LATEST_USER_MARKER_MIDDLE_4db0b0bc';
  const latestUserEnd = 'LATEST_USER_MARKER_END_12f2ed95';
  const longLatestUser = [
    latestUserStart,
    'A'.repeat(18000),
    latestUserMiddle,
    'B'.repeat(18000),
    latestUserEnd
  ].join('\n');
  const oversized = compactMessagesForContinuation([{ role: 'user', content: longLatestUser }], { maxChars: 1400 });
  assert(oversized.rejected && oversized.metadata.reason === 'latest_user_exceeds_compaction_budget', 'oversized current user request must report a rejected candidate');
  assert(oversized.messages[0].content === longLatestUser, 'rejected candidate must keep the user input intact');
  const markerCompacted = compactMessagesForContinuation([
    { role: 'user', content: longLatestUser }
  ], { maxChars: 40000, parentSessionId: 'parent-session' });
  const markerContent = markerCompacted.retainedTail.map((message) => String(message.content || '')).join('\n');
  assert(markerCompacted.metadata.retained_tail_count === 1, 'marker compression should retain the latest user row');
  assert(markerContent.includes(latestUserStart), 'latest user compression should preserve start marker');
  assert(markerContent.includes(latestUserMiddle), 'latest user compression should preserve middle marker');
  assert(markerContent.includes(latestUserEnd), 'latest user compression should preserve end marker');
  assert(markerContent === longLatestUser, 'latest user compression must preserve the current request exactly');

  const recoveryCompacted = compactMessagesForContinuation([
    { role: 'user', content: `old context ${'o'.repeat(5000)}` },
    { role: 'assistant', content: 'old answer' },
    { role: 'user', content: 'REAL_USER_TASK_MUST_SURVIVE' },
    { role: 'assistant', content: 'interim acknowledgement' },
    { role: 'user', content: 'INTERNAL_RECOVERY_ONLY', agenticInternal: 'recovery' }
  ], { maxChars: 1200, parentSessionId: 'parent-session' });
  assert(recoveryCompacted.metadata.latest_user_index === 2, 'internal recovery must not replace the latest real user boundary');
  assert(
    recoveryCompacted.retainedTail.some((message) => String(message.content || '').includes('REAL_USER_TASK_MUST_SURVIVE')),
    'latest real user task should survive compression before internal recovery'
  );

  const multimodalCompacted = compactMessagesForContinuation([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'inspect the attached image' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
      ]
    }
  ], { maxChars: 1200, parentSessionId: 'parent-session' });
  const multimodalTail = multimodalCompacted.retainedTail[0]?.content;
  assert(Array.isArray(multimodalTail), 'latest multimodal user content should remain structured');
  assert(multimodalTail.some((part) => part?.type === 'image_url'), 'context compression must preserve the latest image_url part');

  const largeToolArgs = JSON.stringify({ path: 'large.txt', content: 'z'.repeat(5000) });
  const toolArgsCompacted = compactMessagesForContinuation([
    { role: 'user', content: 'write a large file' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'large-call', type: 'function', function: { name: 'write_file', arguments: largeToolArgs } }]
    },
    { role: 'tool', tool_call_id: 'large-call', name: 'write_file', content: '{"ok":true}' }
  ], { maxChars: 1200, parentSessionId: 'parent-session' });
  const compactedToolCall = toolArgsCompacted.retainedTail.find((message) => Array.isArray(message.tool_calls))?.tool_calls?.[0];
  assert(
    String(compactedToolCall?.function?.arguments || '').length < 1000,
    'large completed tool-call arguments should be compacted before continuation'
  );

  createAgenticSession(dataRoot, {
    id: 'todo-parent-session',
    workspaceId: workspace.id,
    threadId: 'todo-compression-thread',
    model: 'smoke-model'
  });
  const todoRuntime = new PrivateAgentRuntime({
    dataRoot,
    sessionId: 'todo-parent-session',
    threadId: 'todo-compression-thread',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    }
  });
  todoRuntime.systemMessage = { role: 'system', content: 'system prompt' };
  todoRuntime.messages = [
    { role: 'user', content: `이전 긴 문서 리포트 분석 ${'t'.repeat(5000)}` },
    { role: 'assistant', content: 'old planning' },
    { role: 'user', content: '현재 작업을 이어서 완료한다' },
    { role: 'assistant', content: 'planning' }
  ];
  todoRuntime.todoStore.set([
    { id: 'read', content: '남은 문서 chunk를 offset/limit로 읽는다', status: 'in_progress' },
    { id: 'draft', content: '근거 기반 리포트를 작성한다', status: 'pending' },
    { id: 'done', content: '완료된 항목은 압축 후 재실행하지 않는다', status: 'completed' }
  ]);
  todoRuntime.persistedIncrementally = true;
  for (const message of todoRuntime.messages) todoRuntime.persistMessage(message);
  const todoCompressed = todoRuntime.maybeCompressContext({
    dataRoot,
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    contextCompressionMaxChars: 1200
  }, 1, { force: true, maxChars: 1200 });
  assert(todoCompressed === true, 'todo runtime should compress');
  const todoRequestMessages = todoRuntime.buildRequestMessages();
  assert(todoRequestMessages.filter((message) => message.agenticInternal === 'work_state').length === 1, 'work state should be injected exactly once');
  assert(!todoRequestMessages.some((message) => message.agenticInternal === 'todo_state'), 'todo state should not be duplicated as a separate message');
  assert(todoRequestMessages.some((message) => String(message.content || '').includes('read: 남은 문서 chunk')), 'in-progress todo should survive in the bounded work state');
  assert(!todoRequestMessages.some((message) => String(message.content || '').includes('done: 완료된 항목')), 'completed todo should not be injected into active work state');

  const boundedTodoRuntime = new PrivateAgentRuntime({
    workspaceContext: { workspaceRoot: workspace.root }
  });
  boundedTodoRuntime.messages = [{ role: 'user', content: 'TODO_BOUNDARY_EXACT' }];
  boundedTodoRuntime.todoStore.set(Array.from({ length: 256 }, (_, index) => ({
    id: `todo_${index + 1}`,
    content: `large todo ${index + 1} ${'d'.repeat(4000)}`,
    status: index === 0 ? 'in_progress' : 'pending'
  })));
  const boundedWorkState = boundedTodoRuntime.formatWorkStateForInjection();
  const boundedRequest = boundedTodoRuntime.buildRequestMessages();
  assert(boundedWorkState.length <= 4000, `work state must stay within 4000 chars, got ${boundedWorkState.length}`);
  assert(boundedWorkState.includes('additional active todo(s) omitted'), 'bounded work state should report omitted todos');
  assert(boundedRequest.filter((message) => message.agenticInternal === 'work_state').length === 1, 'large todo state should still be injected once');
  assert(Buffer.byteLength(JSON.stringify(boundedRequest), 'utf8') < 10000, '256 active todos must not inflate the outbound request');

  const sanitized = sanitizeToolPairsForContinuation([
    { role: 'tool', tool_call_id: 'orphan', content: 'orphan result' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'dangling', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'assistant', content: '', tool_calls: [{ id: 'ok', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'ok', name: 'read_file', content: '{"ok":true}' },
    { role: 'tool', tool_call_id: 'ok', name: 'read_file', content: '{"ok":true,"duplicate":true}' },
    { role: 'user', content: 'after tools' }
  ]);
  assert(sanitized.metadata.orphan_tool_results_removed === 1, 'tool sanitizer should remove orphan tool results');
  assert(sanitized.metadata.dangling_tool_call_messages_removed === 1, 'tool sanitizer should remove dangling assistant tool calls');
  assert(sanitized.metadata.duplicate_tool_results_removed === 1, 'tool sanitizer should remove duplicate tool results');
  assert(sanitized.messages.some((message) => message.role === 'assistant' && message.tool_calls?.[0]?.id === 'ok'), 'tool sanitizer should keep complete tool pair');

  createAgenticSession(dataRoot, {
    id: 'unpersisted-cancel-parent',
    workspaceId: workspace.id,
    threadId: 'unpersisted-cancel-thread',
    model: 'smoke-model'
  });
  const cancelledCompressionRuntime = new PrivateAgentRuntime({
    dataRoot,
    sessionId: 'unpersisted-cancel-parent',
    threadId: 'unpersisted-cancel-thread',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    runtime: { baseUrl: 'http://cancelled-compression.invalid', model: 'smoke-model' }
  });
  cancelledCompressionRuntime.messages = [
    { role: 'user', content: `pre-turn context ${'p'.repeat(3000)}` },
    { role: 'assistant', content: 'pre-turn answer' }
  ];
  cancelledCompressionRuntime.persistedIncrementally = false;
  const cancelledCompressionSnapshot = cancelledCompressionRuntime.beginTurn({ longLived: true });
  cancelledCompressionRuntime.appendTurnMessages({
    messages: [{ role: 'user', content: 'CANCELLED_AFTER_COMPRESSION' }]
  });
  const cancelledCompressionApplied = cancelledCompressionRuntime.maybeCompressContext({
    dataRoot,
    threadId: 'unpersisted-cancel-thread',
    runtime: { model: 'smoke-model' },
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    }
  }, 1, { force: true, maxChars: 1200 });
  assert(cancelledCompressionApplied === false, 'unsaved originals must prevent durable context replacement');
  assert(cancelledCompressionRuntime.persistedIncrementally === false, 'failed persistence must not be reported as saved');
  const cancelledCompressionError: any = new Error('agentic_run_cancelled');
  cancelledCompressionError.name = 'AbortError';
  cancelledCompressionRuntime.cleanupTurnAfterError(cancelledCompressionError, cancelledCompressionSnapshot);
  assert(cancelledCompressionRuntime.sessionId === 'unpersisted-cancel-parent', 'cancel rollback should restore the parent session id');
  assert(cancelledCompressionRuntime.persistedIncrementally === false, 'cancel rollback should restore an explicit pre-turn persistedIncrementally=false');
  assert(
    !cancelledCompressionRuntime.messages.some((message) => String(message.content || '').includes('CANCELLED_AFTER_COMPRESSION')),
    'cancel rollback should restore the pre-compression transcript'
  );

  const upstream = await startUpstream();
  try {
    const events = [];
    const runtime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'runtime-parent-session',
      threadId: 'runtime-compression-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [
        { role: 'user', content: 'old compress me context' },
        { role: 'assistant', content: `old compression response ${'x'.repeat(5000)}` },
        { role: 'user', content: 'compress me and preserve this exact current task' }
      ],
      maxSteps: 1,
      contextCompressionMaxChars: 1200,
      toolsets: ['conversation'],
      onEvent: (event) => events.push(event)
    });
    const runtimeOut = await runtime.runConversation();
    assert(runtimeOut.persistedIncrementally === true, 'runtime compression path should persist incrementally');
    assert(events.some((event) => event.type === 'context_compression'), 'runtime should emit context_compression');
    const db = openAgenticSessionDb(dataRoot);
    try {
      const child = db.prepare('SELECT id, parent_session_id, system_prompt FROM sessions WHERE id = ?')
        .get('runtime-parent-session');
      assert(child?.id === runtime.sessionId, 'runtime compression should preserve the session id');
      assert(String(child.system_prompt || '').includes('Agentic Execution Workflow'), 'runtime compression should preserve original system prompt');
      const compressedMessages = require('../src/agentic/contextStore').loadAgenticContext(dataRoot, child.id).messages;
      assert(!compressedMessages.some((row) => row.role === 'system'), 'compressed child should not store system messages');
      assert(compressedMessages[0]?.role === 'user' && compressedMessages[0].content.includes('[Compressed agentic history'), 'compressed child should store the minimal summary boundary first');
      assert(!compressedMessages[0]?.content.includes('summary_metadata:'), 'runtime summary boundary should exclude diagnostic metadata');
    } finally {
      db.close();
    }

    const autoEvents = [];
    const beforeAutoCallCount = upstream.calls.length;
    const autoRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      modelProfile: {
        id: 'smoke-model',
        limit: {
          context: 8192,
          output: 2048
        }
      },
      sessionId: 'runtime-auto-compression-session',
      threadId: 'runtime-auto-compression-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'assistant', content: 'z'.repeat(50000) }, { role: 'user', content: 'auto compress me' }],
      maxSteps: 1,
      toolsets: ['conversation'],
      onEvent: (event) => autoEvents.push(event)
    });
    await autoRuntime.runConversation();
    assert(autoEvents.some((event) => event.type === 'context_compression'), 'runtime should compress after context error');
    const autoCalls = upstream.calls.slice(beforeAutoCallCount);
    assert(autoCalls.length >= 2, `context-error retry should call upstream at least twice, got ${autoCalls.length}`);
    const firstAutoRequestChars = (Array.isArray(autoCalls[0]?.messages) ? autoCalls[0].messages : [])
      .reduce((sum, message) => sum + String(message?.content || '').length, 0);
    const retryAutoRequestChars = (Array.isArray(autoCalls[autoCalls.length - 1]?.messages) ? autoCalls[autoCalls.length - 1].messages : [])
      .reduce((sum, message) => sum + String(message?.content || '').length, 0);
    assert(firstAutoRequestChars > 30000, `first request should try full context before compression, got ${firstAutoRequestChars}`);
    assert(
      retryAutoRequestChars < firstAutoRequestChars && autoCalls.at(-1).messages.some((message) => message.role === 'user' && message.content === 'auto compress me'),
      `capacity recovery must shrink old logs and preserve the exact current user request, got ${retryAutoRequestChars}`
    );

    // Legacy byte-budget scenarios are intentionally disabled: agentic requests
    // now use only an authoritative model context window and reactive upstream
    // capacity recovery. RAG byte-budget behavior remains covered separately.
    if (false) {
    const hardCapEvents = [];
    const beforeHardCapCallCount = upstream.calls.length;
    const hardCapRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'runtime-hard-cap-preflight-session',
      threadId: 'runtime-hard-cap-preflight-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'assistant', content: 'h'.repeat(150000) }, { role: 'user', content: 'hard cap preflight me' }],
      maxSteps: 1,
      toolsets: ['conversation'],
      onEvent: (event) => hardCapEvents.push(event)
    });
    await hardCapRuntime.runConversation();
    assert(
      hardCapEvents.some((event) => event.type === 'context_compression' && /byte_.*preflight/.test(String(event.output?.reason || ''))),
      'runtime should preflight-compress before local input hard cap'
    );
    const hardCapCalls = upstream.calls.slice(beforeHardCapCallCount);
    assert(hardCapCalls.length >= 1, 'hard cap preflight should still call upstream after compression');
    const firstHardCapBytes = Buffer.byteLength(JSON.stringify(hardCapCalls[0]), 'utf8');
    const firstHardCapChars = (Array.isArray(hardCapCalls[0]?.messages) ? hardCapCalls[0].messages : [])
      .reduce((sum, message) => sum + String(message?.content || '').length, 0);
    assert(firstHardCapBytes <= 100000, `preflight request should fit hard cap, got ${firstHardCapBytes}`);
    assert(firstHardCapChars < 150000, `preflight should reduce oversized message chars, got ${firstHardCapChars}`);

    const repeatedHardCapEvents = [];
    const repeatedHardCapRuntime = new PrivateAgentRuntime({
      ragConfig: { upstreamMaxBytes: 100000 },
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      onEvent: (event) => repeatedHardCapEvents.push(event)
    });
    repeatedHardCapRuntime.systemMessage = { role: 'system', content: 'system' };
    repeatedHardCapRuntime.messages = [{ role: 'user', content: `repeat hard cap preflight me ${'r'.repeat(1500000)}` }];
    repeatedHardCapRuntime.compressedOnce = true;
    repeatedHardCapRuntime.compressionCount = 1;
    const repeatedParams = repeatedHardCapRuntime.preflightCompressContextForRequest({
      runtime: { model: 'smoke-model' },
      messages: repeatedHardCapRuntime.messages,
      tools: [],
      toolChoice: 'none'
    }, 2);
    const repeatedHardCapBytes = Buffer.byteLength(JSON.stringify({
      model: 'smoke-model',
      stream: false,
      messages: repeatedParams.messages,
      tool_choice: 'none'
    }), 'utf8');
    assert(
      repeatedHardCapEvents.some((event) => event.type === 'context_compression' && Number(event.output?.compressionCount || 0) === 2),
      'runtime should allow repeated preflight compression after a prior compression'
    );
    assert(repeatedHardCapBytes <= 100000, `repeated preflight should fit hard cap, got ${repeatedHardCapBytes}`);

    const exhaustedHardCapEvents = [];
    const exhaustedHardCapRuntime = new PrivateAgentRuntime({
      ragConfig: { upstreamMaxBytes: 100000 },
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      onEvent: (event) => exhaustedHardCapEvents.push(event)
    });
    exhaustedHardCapRuntime.systemMessage = { role: 'system', content: 'system' };
    exhaustedHardCapRuntime.messages = [{ role: 'user', content: `post-limit hard cap preflight me ${'l'.repeat(150000)}` }];
    exhaustedHardCapRuntime.compressedOnce = true;
    exhaustedHardCapRuntime.compressionCount = 6;
    const exhaustedParams = exhaustedHardCapRuntime.preflightCompressContextForRequest({
      runtime: { model: 'smoke-model' },
      messages: exhaustedHardCapRuntime.messages,
      tools: [],
      toolChoice: 'none'
    }, 8);
    const exhaustedHardCapBytes = Buffer.byteLength(JSON.stringify({
      model: 'smoke-model',
      stream: false,
      messages: exhaustedParams.messages,
      tool_choice: 'none'
    }), 'utf8');
    assert(
      exhaustedHardCapEvents.some((event) => event.type === 'context_compression' && Number(event.output?.compressionCount || 0) >= 7),
      'preflight compression should continue after earlier steps consumed six compression passes'
    );
    assert(exhaustedHardCapBytes <= 100000, `post-limit preflight should fit hard cap, got ${exhaustedHardCapBytes}`);

    const softBudgetEvents = [];
    const softBudgetRuntime = new PrivateAgentRuntime({
      ragConfig: { upstreamMaxBytes: 100000 },
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      onEvent: (event) => softBudgetEvents.push(event)
    });
    softBudgetRuntime.systemMessage = { role: 'system', content: `large system prompt ${'s'.repeat(90000)}` };
    softBudgetRuntime.messages = [{ role: 'user', content: 'short user message' }];
    const softBudgetParams = softBudgetRuntime.preflightCompressContextForRequest({
      runtime: { model: 'smoke-model' },
      messages: softBudgetRuntime.messages,
      tools: [],
      toolChoice: 'none'
    }, 3);
    const softBudgetBytes = estimateJsonBytes({
      model: 'smoke-model',
      stream: false,
      messages: softBudgetParams.messages,
      tool_choice: 'none'
    });
    assert(
      softBudgetEvents.some((event) => event.type === 'context_compression' && event.output?.reason === 'byte_budget_preflight'),
      'runtime should preflight-compress when soft byte target is exceeded'
    );
    assert(String(softBudgetParams.messages?.[0]?.content || '').includes('system prompt was compacted'), 'soft target compression should compact oversized system prompt');
    assert(softBudgetBytes <= 85000, `soft target preflight should fit target bytes, got ${softBudgetBytes}`);

    const qwenBudgetEvents = [];
    const qwenProfile = {
      id: 'qwen/qwen3.6-27b',
      family: 'qwen',
      toolCallStrategy: 'native_then_json_fallback',
      capabilities: { toolcall: true, qwenAgentic: true }
    };
    const qwenTools = Array.from({ length: 24 }, (_, index) => ({
      type: 'function',
      function: {
        name: `qwen_budget_tool_${index}`,
        description: `Qwen budget regression tool ${index}`,
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query used by this regression tool.' }
          }
        }
      }
    }));
    const qwenBudgetRuntime = new PrivateAgentRuntime({
      ragConfig: { upstreamMaxBytes: 100000 },
      modelProfile: qwenProfile,
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      onEvent: (event) => qwenBudgetEvents.push(event)
    });
    qwenBudgetRuntime.systemMessage = { role: 'system', content: `qwen system ${'q'.repeat(30000)}` };
    qwenBudgetRuntime.messages = [{ role: 'user', content: `qwen transformed request ${'u'.repeat(52000)}` }];
    const qwenBudgetParams = qwenBudgetRuntime.preflightCompressContextForRequest({
      runtime: { model: qwenProfile.id, modelProfile: qwenProfile },
      profile: qwenProfile,
      messages: qwenBudgetRuntime.messages,
      tools: qwenTools,
      toolChoice: 'auto',
      stream: true
    }, 4);
    const qwenBuilt = buildToolRequest({
      ...qwenBudgetParams,
      runtime: { model: qwenProfile.id, modelProfile: qwenProfile },
      profile: qwenProfile,
      tools: qwenTools,
      toolChoice: 'auto',
      stream: true
    });
    const qwenBudgetBytes = estimateJsonBytes(qwenBuilt.body);
    assert(
      qwenBudgetEvents.some((event) => event.type === 'context_compression' && /byte_.*preflight/.test(String(event.output?.reason || ''))),
      'Qwen preflight should include transformed tool-prompt overhead'
    );
    assert(qwenBudgetBytes <= 85000, `Qwen transformed preflight request should fit target bytes, got ${qwenBudgetBytes}`);

    const fixedOverheadEvents = [];
    const fixedOverheadTools = Array.from({ length: 24 }, (_, index) => ({
      type: 'function',
      function: {
        name: `fixed_overhead_tool_${index}`,
        description: 'd'.repeat(3400),
        parameters: { type: 'object', properties: { query: { type: 'string' } } }
      }
    }));
    const fixedOverheadRuntime = new PrivateAgentRuntime({
      ragConfig: { upstreamMaxBytes: 100000 },
      modelProfile: qwenProfile,
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      onEvent: (event) => fixedOverheadEvents.push(event)
    });
    fixedOverheadRuntime.systemMessage = { role: 'system', content: 's'.repeat(2000) };
    fixedOverheadRuntime.messages = [{ role: 'user', content: 'u'.repeat(2000) }];
    const fixedOverheadParams = fixedOverheadRuntime.preflightCompressContextForRequest({
      runtime: { model: qwenProfile.id, modelProfile: qwenProfile },
      profile: qwenProfile,
      messages: fixedOverheadRuntime.messages,
      tools: fixedOverheadTools,
      toolChoice: 'auto',
      stream: true
    }, 5);
    const fixedOverheadBody = buildToolRequest({
      ...fixedOverheadParams,
      runtime: { model: qwenProfile.id, modelProfile: qwenProfile },
      profile: qwenProfile,
      tools: fixedOverheadTools,
      toolChoice: 'auto',
      stream: true
    }).body;
    const fixedOverheadBytes = estimateJsonBytes(fixedOverheadBody);
    const fixedOverheadCompressions = fixedOverheadEvents.filter((event) => event.type === 'context_compression').length;
    assert(fixedOverheadBytes <= 100000, `fixed tool-schema overhead must remain below the hard cap, got ${fixedOverheadBytes}`);
    assert(
      fixedOverheadCompressions < 6,
      `preflight should stop when repeated compression cannot reduce fixed tool-schema overhead, got ${fixedOverheadCompressions}`
    );

    const customCapEvents = [];
    const beforeCustomCapCallCount = upstream.calls.length;
    const customCapRuntime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      ragConfig: { upstreamMaxBytes: 32768 },
      sessionId: 'runtime-custom-cap-preflight-session',
      threadId: 'runtime-custom-cap-preflight-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'assistant', content: 'c'.repeat(70000) }, { role: 'user', content: 'custom low cap preflight me' }],
      maxSteps: 1,
      toolsets: ['conversation'],
      onEvent: (event) => customCapEvents.push(event)
    });
    await customCapRuntime.runConversation();
    assert(
      customCapEvents.some((event) => event.type === 'context_compression' && /byte_.*preflight/.test(String(event.output?.reason || ''))),
      'runtime should preflight-compress using custom upstreamMaxBytes'
    );
    const customCapCalls = upstream.calls.slice(beforeCustomCapCallCount);
    assert(customCapCalls.length >= 1, 'custom cap preflight should still call upstream after compression');
    const firstCustomCapBytes = Buffer.byteLength(JSON.stringify(customCapCalls[0]), 'utf8');
    assert(firstCustomCapBytes <= 32768, `custom cap preflight request should fit 32768 bytes, got ${firstCustomCapBytes}`);
    }
  } finally {
    upstream.server.close();
    await once(upstream.server, 'close');
  }

  const { summarizeChunk } = require('../src/agentic/runtime/llmContextCompactor');
  const { historyCheckpoint } = require('./fixtures/agentic-history');
  await require('node:assert/strict').rejects(summarizeChunk('user: enrich existing.md. No write has occurred.', {
    runtime: { baseUrl: 'https://compaction.invalid/v1', model: 'fixture' },
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: {
      content: 'assistant: Let me patch the file.\nassistant tool_calls: [{"function":{"name":"patch_file","arguments":"{}"}}]'
    }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } })
  }), /agentic_compaction_summary_incomplete/, 'a fabricated execution transcript must never become a history checkpoint');
  let formatAttempts = 0;
  const repairedCheckpoint = await summarizeChunk('user: enrich existing.md. No write has occurred.', {
    runtime: { baseUrl: 'https://compaction.invalid/v1', model: 'fixture' },
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: {
      content: ++formatAttempts === 1 ? 'assistant tool_calls: [{"function":{"name":"patch_file"}}]'
        : historyCheckpoint('existing.md is unchanged; first edit remains pending.')
    }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } })
  });
  assert(formatAttempts === 2 && repairedCheckpoint.includes('unchanged') && !repairedCheckpoint.includes('tool_calls'),
    'one format repair can recover a checkpoint without adopting the fabricated action');
  const summaryProfile = require('../src/openAiModelProfile').resolveOpenAiModelProfile('qwen3.8-27b');
  const summary = await summarizeChunk('Verified sections 1-3; compare section 4 next.', {
    runtime: { baseUrl: 'https://compaction.invalid/v1', model: 'qwen3.8-27b' }, profile: summaryProfile,
    fetchImpl: async (_url, init) => {
      const request = JSON.parse(init.body);
      assert(request.reasoning_effort === 'low', 'checkpoint generation must select advertised low effort instead of an unbounded server default');
      return new Response(JSON.stringify({ choices: [{ message: { content: historyCheckpoint('Completed: sections 1-3. Pending: section 4.') }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } });
    }
  });
  assert(summary.includes('section 4'), 'a complete semantic checkpoint must preserve the next unit');
  await summarizeChunk('Verified sections 1-3; compare section 4 next.', {
    runtime: { baseUrl: 'http://localhost:1234/v1', model: 'qwen3.8-27b', contextWindowProvider: 'lmstudio',
      loadedContextModel: 'qwen3.8-27b', loadedReasoningOptions: ['off', 'on'] }, profile: summaryProfile,
    fetchImpl: async (_url, init) => {
      assert(JSON.parse(init.body).reasoning_effort === 'none', 'confirmed LM Studio summaries must use the effective off switch');
      return new Response(JSON.stringify({ choices: [{ message: { content: historyCheckpoint('Pending: section 4.') }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } });
    }
  });
  const summaryBudgets = [];
  const retriedSummary = await summarizeChunk('Verified sections 1-3; compare section 4 next.', {
    runtime: { baseUrl: 'https://compaction.invalid/v1', model: 'qwen3.8-27b', contextWindowTokens: 32768 }, profile: summaryProfile,
    fetchImpl: async (_url, init) => {
      const request = JSON.parse(init.body); summaryBudgets.push(request.max_tokens);
      return new Response(JSON.stringify({ choices: [{ message: { content: request.max_tokens >= 6000 ? historyCheckpoint('Completed: sections 1-3. Pending: section 4.') : '', reasoning_content: 'Comparing prior progress.' },
        finish_reason: request.max_tokens >= 6000 ? 'stop' : 'length' }] }), { headers: { 'content-type': 'application/json' } });
    }
  });
  assert(summaryBudgets.join(',') === '3000,6000' && retriedSummary.includes('section 4'), 'a truncated checkpoint needs a bounded larger output reservation when the exact request fits');
  console.log(JSON.stringify({ ok: true, summaryChars: out.summaryChars }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
