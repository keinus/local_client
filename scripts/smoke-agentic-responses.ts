/* eslint-disable no-console */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const { requestToolChat } = require('../src/agentic/openAiToolClient');
const { buildResponsesBody, responseMessageFields } = require('../src/responsesApi');
const { createAgenticSession, appendAgenticMessage, listAgenticSessionMessages, upsertAgenticThread } = require('../src/agentic/sessionDb');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
const { saveAgenticContext, loadAgenticContext } = require('../src/agentic/contextStore');
const { sanitizeToolPairsForContinuation, compactMessagesForContinuation } = require('../src/agentic/runtime/contextCompressor');
const { AgenticSessionManager } = require('../src/agentic/runtime/sessionManager');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { initWiki } = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { completionProtocolReply } = require('./fixtures/agentic-completion');
const { buildModelCatalogUrls } = require('../src/modelCatalog');
const { chatCompletion } = require('../src/llmClient');

const tool = { type: 'function', function: { name: 'echo', description: 'Return input.', parameters: {
  type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false
} } };
const reasoning = { type: 'reasoning', id: 'rs_1', encrypted_content: 'opaque-encrypted-state', summary: [{ type: 'summary_text', text: '요약' }] };
const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'echo', arguments: '{"text":"안녕"}', status: 'completed' };
const finalItem = text => ({ type: 'message', id: 'msg_final', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] });
const payload = (output, status = 'completed', incomplete_details = null) => ({ id: 'resp_test', status, output, incomplete_details,
  usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40 }, total_tokens: 120 } });
const frame = event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-responses-'));
  const requests: any[] = [];
  let handler = (_req, res, _body) => { res.end(JSON.stringify(payload([finalItem('완료')]))); };
  let serverError;
  const server = http.createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      requests.push({ url: req.url, body, auth: req.headers.authorization });
      await handler(req, res, body);
    } catch (error) { serverError = error; res.writeHead(500); res.end('mock failure'); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as any;
  const runtime = { baseUrl: `http://127.0.0.1:${address.port}/v1/chat/completions`, model: 'gpt-5-mini', apiMode: 'responses', token: 'test-token',
    timeoutMs: 2000, modelMeta: { supportedParameters: ['tools', 'reasoning_effort', 'max_completion_tokens', 'response_format'], reasoningEfforts: ['low', 'medium', 'high'] } };
  const options = { runtime, tools: [tool], messages: [{ role: 'user', content: '테스트' }], maxTokens: 512 };
  try {
    assert.deepEqual(buildModelCatalogUrls(runtime.baseUrl.replace('/chat/completions', '/responses')), [`http://127.0.0.1:${address.port}/v1/models`]);
    handler = (_req, res, body) => {
      assert.equal(body.reasoning.effort, 'high');
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const wire = Buffer.from([
        frame({ type: 'response.created', response: { id: 'resp_test' } }),
        frame({ type: 'response.reasoning_summary_text.delta', delta: '요약' }),
        frame({ type: 'response.output_item.added', output_index: 1, item: { ...call, arguments: '', status: 'in_progress' } }),
        frame({ type: 'response.function_call_arguments.delta', output_index: 1, delta: '{"text":' }),
        frame({ type: 'response.function_call_arguments.delta', output_index: 1, delta: '"안녕"}' }),
        frame({ type: 'response.function_call_arguments.done', output_index: 1, arguments: call.arguments }),
        frame({ type: 'response.output_item.done', output_index: 1, item: call }),
        frame({ type: 'response.completed', response: payload([reasoning, call]) })
      ].join(''));
      for (let offset = 0; offset < wire.length; offset += 17) res.write(wire.subarray(offset, offset + 17));
      res.end();
    };
    const deltas: any[] = [];
    const first = await requestToolChat({ ...options, extraBody: { reasoning_effort: 'high' }, onDelta: delta => deltas.push(delta) });
    assert.equal(first.toolCalls[0].id, 'call_1', 'call_id must be used instead of the output item id');
    assert.deepEqual(first.toolCalls[0].arguments, { text: '안녕' });
    assert.equal(first.usage.cachedInputTokens, 40);
    assert.equal(deltas.filter(x => x.reasoning).map(x => x.reasoning).join(''), '요약');
    assert.equal(deltas.filter(x => x.toolCallDelta).map(x => x.toolCallDelta.argumentsDelta).join(''), call.arguments);
    assert.equal(requests[0].url, '/v1/responses');
    assert.equal(requests[0].auth, 'Bearer test-token');
    assert.equal(requests[0].body.store, false);
    assert.equal(requests[0].body.max_output_tokens, 512);
    assert.deepEqual(requests[0].body.include, ['reasoning.encrypted_content']);
    assert.equal(requests[0].body.tools[0].name, 'echo');
    assert.equal(requests[0].body.tools[0].strict, false);
    assert.equal(requests[0].body.messages, undefined);

    const assistant = { role: 'assistant', content: first.content, tool_calls: first.toolCalls.map(x => x.raw), ...responseMessageFields(first) };
    createAgenticSession(dataRoot, { id: 'resume-test', threadId: 'thread' });
    for (const message of [...options.messages, assistant, { role: 'tool', tool_call_id: 'call_1', content: '안녕' }]) appendAgenticMessage(dataRoot, 'resume-test', message);
    const restored = listAgenticSessionMessages(dataRoot, 'resume-test');
    assert.deepEqual(restored[1].responsesItems, [reasoning, call], 'DB reopen must retain exact output items');
    const active = loadAgenticContext(dataRoot, 'resume-test');
    saveAgenticContext(dataRoot, 'resume-test', restored, active);
    assert.deepEqual(loadAgenticContext(dataRoot, 'resume-test').messages[1].responsesItems, [reasoning, call]);
    const continuation = sanitizeToolPairsForContinuation(restored).messages;
    assert.deepEqual(continuation[1].responsesItems, [reasoning, call]);
    const compressed = compactMessagesForContinuation(continuation, { maxChars: 16000, preserveLatestUser: true });
    assert(compressed.messages.some(message => message.responsesItems?.some(item => item.encrypted_content === reasoning.encrypted_content)),
      'Compaction must preserve a retained exchange with its reasoning items');
    // A native result must follow the persisted reasoning and call in order.
    handler = (_req, res, body) => {
      assert.deepEqual(body.input.slice(1, 3), [reasoning, call]);
      assert.deepEqual(body.input[3], { type: 'function_call_output', call_id: 'call_1', output: '안녕' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload([finalItem('완료')])));
    };
    const second = await requestToolChat({ ...options, messages: continuation, toolChoice: 'none' });
    assert.equal(second.content, '완료');
    assert.equal(second.finishReason, 'stop');
    const store = createAgenticSessionStore(dataRoot);
    store.appendRun({ runId: 'store-test', sessionId: 'store-session', threadId: 'store-thread', messages: [assistant], finalText: '' });
    assert.deepEqual(listAgenticSessionMessages(dataRoot, 'store-session')[0].responsesItems, [reasoning, call]);

    const mapped = buildResponsesBody({ model: 'test', messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AA==', detail: 'low' } }] }],
      response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema: { type: 'object' } } }, tool_choice: { type: 'function', function: { name: 'echo' } }, tools: [tool] });
    assert.equal(mapped.input[0].content[0].type, 'input_image');
    assert.equal(mapped.text.format.name, 'result');
    assert.deepEqual(mapped.tool_choice, { type: 'function', name: 'echo' });
    assert.throws(() => buildResponsesBody({ messages: [], reasoning: { max_tokens: 100 } }), /unsupported_generation_option:reasoning_budget/);

    handler = (_req, res) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(frame({ type: 'response.incomplete', response: payload([call], 'incomplete', { reason: 'max_output_tokens' }) })); };
    const incomplete = await requestToolChat(options);
    assert.equal(incomplete.finishReason, 'length');
    assert.equal(incomplete.toolCalls.length, 0, 'Incomplete responses must never execute partial tool batches');
    assert.deepEqual(responseMessageFields(incomplete), {});
    handler = (_req, res) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(frame({ type: 'response.output_item.added', output_index: 0, item: call })); };
    await assert.rejects(requestToolChat(options), (error: any) => error.code === 'provider_stream_terminated');
    handler = (_req, res) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(frame({ type: 'error', code: 'server_error', message: 'stream failure' })); };
    await assert.rejects(requestToolChat(options), /stream failure/);
    handler = (_req, res) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(
      frame({ type: 'response.output_item.added', output_index: 0, item: call })
      + frame({ type: 'response.output_item.added', output_index: 1, item: { ...call, call_id: 'missing_call' } })
      + frame({ type: 'response.completed', response: payload([call]) })); };
    await assert.rejects(requestToolChat(options), (error: any) => error.code === 'provider_incomplete_tool_call');
    handler = (_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(payload([finalItem('{"tool":"echo","arguments":{"text":"text-only"}}')]))); };
    assert.equal((await requestToolChat(options)).toolCalls.length, 0, 'Text JSON must not become an executable function call');
    handler = (_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(payload([call]))); };
    const duplicate = await requestToolChat({ ...options, messages: continuation });
    assert.equal(duplicate.toolCalls.length, 0, 'Reused call ids must not execute again');
    assert(duplicate.invalidToolCallErrors.some(x => x.includes('duplicate_tool_call_id')));

    // Exercise the real Agentic loop, including its internal completion calls.
    initWiki(dataRoot);
    const workspaceRoot = path.join(dataRoot, 'workspace');
    fs.mkdirSync(workspaceRoot);
    fs.writeFileSync(path.join(workspaceRoot, 'sample.txt'), 'response runtime evidence');
    const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
    let reads = 0;
    handler = (_req, res, body) => {
      const messages = body.input.filter(item => item.role).map(item => ({ role: item.role,
        content: typeof item.content === 'string' ? item.content : item.content.map(part => part.text || '').join('') }));
      const protocol = completionProtocolReply({ messages });
      let output;
      if (protocol) output = [finalItem(protocol)];
      else if (body.input.some(item => item.type === 'function_call_output')) {
        const index = body.input.findIndex(item => item.type === 'function_call' && item.call_id === 'runtime_read');
        assert(index > 0 && body.input[index - 1].encrypted_content === reasoning.encrypted_content, 'Runtime must replay reasoning before its call');
        assert(body.input.some(item => item.type === 'function_call_output' && item.output.includes('response runtime evidence')));
        output = [finalItem('sample.txt 내용은 response runtime evidence입니다.')];
      } else {
        reads += 1;
        output = [reasoning, { ...call, id: 'fc_runtime', call_id: 'runtime_read', name: 'read_file', arguments: '{"path":"sample.txt"}' }];
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload(output)));
    };
    const manager = new AgenticSessionManager();
    const runtimeOptions = { dataRoot, runtime, sessionId: 'runtime-session', threadId: 'runtime-thread',
      workspaceContext: { workspaceId: workspace.id, workspaceRoot: workspace.root, policy: workspace.policy, policyHash: workspace.policyHash },
      messages: [{ role: 'user', content: 'sample.txt 파일 내용을 읽고 알려줘.' }], maxSteps: 4, toolsets: ['file'],
      agenticConfig: { apiMode: 'responses', rag: { enabled: false }, approvals: { alwaysAllow: true }, toolOutput: {}, terminal: { backend: 'local' } } };
    const result = await manager.runTurn(runtimeOptions);
    assert.equal(reads, 1, 'The model should request one read without retrying executed tools');
    assert(result.events.some(event => event.type === 'tool_result' && event.tool === 'read_file'));
    assert(result.finalText.includes('response runtime evidence'));
    assert(listAgenticSessionMessages(dataRoot, result.sessionId || 'runtime-session').some(message => message.responsesItems?.some(item => item.call_id === 'runtime_read')),
      'Runtime persistence must retain native items');
    const restarted = await new AgenticSessionManager().runTurn({ ...runtimeOptions, messages: [{ role: 'user', content: '읽은 내용을 다시 알려줘.' }] });
    assert(restarted.finalText.includes('response runtime evidence'));
    assert.equal(reads, 1, 'A restored runtime must use the saved tool result');

    createAgenticSession(dataRoot, { id: 'approval-responses', threadId: 'approval-responses', workspaceId: workspace.id });
    const approvalCall = { ...call, call_id: 'approved_read', name: 'read_file', arguments: '{"path":"sample.txt"}' };
    appendAgenticMessage(dataRoot, 'approval-responses', { role: 'user', content: '승인한 파일 읽기 결과를 알려줘.' });
    appendAgenticMessage(dataRoot, 'approval-responses', { role: 'assistant', content: '', responsesItems: [reasoning, approvalCall],
      tool_calls: [{ id: 'approved_read', type: 'function', function: { name: 'read_file', arguments: approvalCall.arguments } }] });
    appendAgenticMessage(dataRoot, 'approval-responses', { role: 'tool', tool_call_id: 'approved_read', content: '{"approval_required":true}' });
    upsertAgenticThread(dataRoot, { threadId: 'approval-responses', workspaceId: workspace.id, activeSessionId: 'approval-responses', status: 'active' });
    handler = (_req, res, body) => {
      const protocol = completionProtocolReply({ messages: body.input.filter(item => item.role).map(item => ({ role: item.role,
        content: typeof item.content === 'string' ? item.content : item.content.map(part => part.text || '').join('') })) });
      if (!protocol) {
        assert(body.input.some(item => item.encrypted_content === reasoning.encrypted_content));
        assert(body.input.some(item => item.type === 'function_call_output' && item.call_id === 'approved_read' && item.output.includes('approved evidence')));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload([finalItem(protocol || 'approved evidence')])));
    };
    const approved = await new AgenticSessionManager().runTurn({ ...runtimeOptions, threadId: 'approval-responses',
      approvalResume: { toolCallId: 'approved_read', toolName: 'read_file', replayResult: { ok: true, content: 'approved evidence' } } });
    assert(approved.events.some(event => event.type === 'approval_resume_projected'));
    assert.equal(approved.finalText, 'approved evidence');

    handler = (_req, res) => { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"error":{"message":"Responses unsupported","code":"unsupported"}}'); };
    const beforeError = requests.length;
    await assert.rejects(requestToolChat(options), /Responses unsupported/);
    assert.equal(requests.length, beforeError + 1, 'An API error must not silently switch protocols');
    handler = (_req, res) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(frame({ type: 'response.created', response: { id: 'pending' } })); };
    await assert.rejects(requestToolChat({ ...options, runtime: { ...runtime, firstResponseTimeoutMs: 80 } }), /first_response_timeout/);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort('test_cancelled'), 60);
    try { await assert.rejects(requestToolChat({ ...options, signal: controller.signal }), /test_cancelled/); }
    finally { clearTimeout(timer); }

    handler = (_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: 'legacy' }, finish_reason: 'stop' }] })); };
    const legacy = await chatCompletion({ runtime: { ...runtime, apiMode: 'chat_completions' }, body: { model: runtime.model, messages: continuation } });
    assert.equal(legacy.completion.content, 'legacy');
    assert.equal(requests.at(-1).url, '/v1/chat/completions');
    assert(!requests.at(-1).body.messages.some(message => message.responsesItems));
    if (serverError) throw serverError;
    console.log(JSON.stringify({ ok: true, requests: requests.length, cases: ['stream', 'tool-replay', 'session-restore', 'runtime-restart', 'approval-resume', 'compaction', 'incomplete', 'truncated', 'errors', 'timeout', 'abort', 'duplicate-call', 'legacy'] }));
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    closeAllAppDbs();
    assert.equal(path.dirname(path.resolve(dataRoot)), path.resolve(os.tmpdir()));
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
