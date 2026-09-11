/* eslint-disable no-console */
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { consumeUpstreamLlmResponseForTest, createUpstreamLlmClient } = require('../src/upstreamLlmClient');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');

const fileContent = `  파일 시작 😀\n${'  들여쓰기와 줄바꿈을 보존합니다.\n'.repeat(256)}파일 끝  \n`;
const fileArguments = JSON.stringify({ path: 'eof.txt', content: fileContent });
const splitAt = Math.floor(fileArguments.length / 2);
const event = (delta, finishReason = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finishReason }] })}`;
const tool = (args, index = 0) => ({ tool_calls: [{ index, id: `write-${index}`, type: 'function', function: { name: 'write_file', arguments: args } }] });
const first = `${event(tool(fileArguments.slice(0, splitAt)))}\n\n`;
const full = `${event(tool(fileArguments))}\n\n`;
const finished = `${event(tool(fileArguments), 'tool_calls')}\n\n`;
const finishTail = event(tool(fileArguments.slice(splitAt)), 'tool_calls');
const cases: any[] = [
  { name: 'buffered-finish', body: first + finishTail, finish: 'tool_calls', done: false },
  { name: 'buffered-done', body: `${full}data: [DONE]`, finish: '', done: true },
  { name: 'buffered-crlf', body: (first + finishTail + '\n').replace(/\n/g, '\r\n'), finish: 'tool_calls', done: false },
  { name: 'buffered-usage', body: `${finished}data: {"choices":[],"usage":{"total_tokens":42}}`, finish: 'tool_calls', done: false, usage: 42 },
  { name: 'comment-tail', body: `${finished}: keepalive`, finish: 'tool_calls', done: false },
  { name: 'missing-completion', body: full, finish: 'tool_calls', done: false, inferred: true },
  { name: 'buffered-tool-without-completion', body: first + event(tool(fileArguments.slice(splitAt))), finish: 'tool_calls', done: false, inferred: true },
  { name: 'unmarked-comment-tail', body: `${full}: keepalive`, finish: 'tool_calls', done: false, inferred: true },
  { name: 'unmarked-multiple-tools', body: full + event(tool(fileArguments, 1)), finish: 'tool_calls', done: false, inferred: true, toolCount: 2 },
  { name: 'unmarked-partial-tool', body: first, blocked: 'incomplete_tool_arguments', cleanEof: true },
  { name: 'unmarked-unfinished-call', body: full + event(tool('{"path":', 1)), blocked: 'incomplete_tool_arguments', cleanEof: true },
  { name: 'unmarked-invalid-arguments', body: event(tool('[]')), blocked: 'incomplete_tool_arguments', cleanEof: true },
  { name: 'unmarked-text-only', body: `${event({ content: 'partial text' })}\n\n`, blocked: 'missing_completion_signal', cleanEof: true },
  { name: 'unmarked-partial-field', body: full + 'da', blocked: 'unconsumed_sse_tail', cleanEof: true },
  { name: 'partial-sse-json', body: first + finishTail.slice(0, -3), blocked: 'invalid_sse_tail' },
  { name: 'partial-done', body: `${finished}data: [DO`, blocked: 'invalid_sse_tail' },
  { name: 'partial-tool-arguments', body: first + event({}, 'tool_calls'), blocked: 'incomplete_tool_arguments' },
  { name: 'done-with-partial-tool', body: `${first}data: [DONE]`, blocked: 'incomplete_tool_arguments' },
  { name: 'unfinished-additional-call', body: finished + event(tool('{"path":', 1), 'tool_calls'), blocked: 'incomplete_tool_arguments' },
  { name: 'missing-tool-name', body: event({ tool_calls: [{ index: 0, function: { arguments: '{}' } }] }, 'tool_calls'), blocked: 'incomplete_tool_arguments' },
  { name: 'tool-finish-without-tool', body: event({}, 'tool_calls'), blocked: 'incomplete_tool_arguments' },
  { name: 'partial-sse-field', body: finished + 'da', blocked: 'unconsumed_sse_tail' },
  { name: 'partial-field-after-json', body: first + finishTail + '\nda', blocked: 'unconsumed_sse_tail' },
  { name: 'provider-error-tail', body: `${finished}data: {"error":{"message":"Invalid EOF state"}}`, blocked: 'tail_event_error', providerError: true },
  { name: 'no-body', body: '', blocked: 'missing_completion_signal' }
];

function errorResponse(parts, eofError, contentType = 'text/event-stream') {
  let index = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (index < parts.length) controller.enqueue(parts[index++]);
      else controller.error(eofError);
    }
  }, { highWaterMark: 0 }), { headers: { 'Content-Type': contentType } });
}

async function checkFixture(fixture, request, realHttp = false, cleanEof = false) {
  const events = [];
  let result;
  let failure;
  try { result = await request((row) => events.push(row)); } catch (error) { failure = error; }
  if (!fixture.blocked) {
    assert.ifError(failure);
    assert.equal(result.finishReason, fixture.finish, fixture.name);
    assert.equal(result.doneSeen, fixture.done, fixture.name);
    assert.equal(Boolean(result.finishReasonInferred), Boolean(fixture.inferred), 'inferred finish must be distinguishable from a received marker');
    const toolCount = fixture.toolCount || 1;
    assert.equal(result.toolCalls.length, toolCount, `${fixture.name}: tool duplicated or lost`);
    for (const call of result.toolCalls) assert.deepEqual(JSON.parse(call.function.arguments), { path: 'eof.txt', content: fileContent });
    assert.equal(events.filter((row) => row.done).length, fixture.done ? 1 : 0, 'DONE must be emitted once');
    assert.equal(events.flatMap((row) => row.toolCallDeltas).map((row) => row.argumentsDelta).join(''), fileArguments.repeat(toolCount), 'tail arguments must be emitted once');
    if (fixture.usage) assert.equal(result.usage.total_tokens, fixture.usage);
  } else {
    assert(failure, `${fixture.name}: incomplete response was accepted`);
    assert(!events.some((row) => row.done), `${fixture.name}: failed recovery must not emit DONE`);
    const details = JSON.parse(JSON.stringify(failure.errorDetails));
    assert.equal(details.transport.eofRecovery.outcome, fixture.blocked, fixture.name);
    assert.equal(details.transport.httpStatus, 200);
    if (fixture.providerError) assert.equal(failure.code, 'provider_stream_error');
    else if (cleanEof) assert.equal(failure.code, 'provider_stream_terminated');
    else {
      assert(details.rootCause.message.includes('Invalid EOF state'), `${fixture.name}: original parser cause must survive tail validation`);
      if (!realHttp) assert.equal(details.rootCause.code, 'HPE_INVALID_EOF_STATE');
    }
    if (realHttp) {
      assert.equal(details.transport.response['transfer-encoding'], 'chunked');
      assert(details.rootCause.location.file.includes('client-h1.js'), 'fixture must exercise the real Undici HTTP parser');
    }
  }
}

async function main() {
  let checks = 0;
  const profiles = [undefined, resolveOpenAiModelProfile('qwen3.6-plus', { supportedParameters: ['tools'] })];
  for (const profile of profiles) {
    for (const fixture of cases) {
      const eofError = new Error('terminated', { cause: Object.assign(new Error('Invalid EOF state'), { code: 'HPE_INVALID_EOF_STATE' }) });
      // Split every byte, including Korean/emoji UTF-8 sequences, across reader reads.
      const bytes = new TextEncoder().encode(fixture.body);
      const parts = Array.from(bytes, (_value, index) => bytes.subarray(index, index + 1));
      await checkFixture(fixture, (onEvent) => consumeUpstreamLlmResponseForTest(errorResponse(parts, eofError), { profile, onEvent }));
      checks += 1;
    }
    for (const fixture of cases.filter((row) => row.inferred || row.cleanEof)) {
      await checkFixture(fixture, (onEvent) => consumeUpstreamLlmResponseForTest(new Response(fixture.body, {
        headers: { 'Content-Type': 'text/event-stream' }
      }), { profile, onEvent }), false, true);
      checks += 1;
    }
  }

  const sockets = new Set<any>();
  const timers = new Set<any>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.once('data', (request) => {
      const name = request.toString().split(' ')[1].slice(1);
      const fixture = cases.find((row) => row.name === name);
      socket.write('HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n');
      if (fixture.body) socket.write(`${Buffer.byteLength(fixture.body).toString(16)}\r\n${fixture.body}\r\n`);
      // Deliberately omit the final HTTP zero chunk after delivering the SSE bytes.
      const timer = setTimeout(() => { timers.delete(timer); socket.end(); }, 25);
      timers.add(timer);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    for (const fixture of cases) {
      await checkFixture(fixture, (onEvent) => createUpstreamLlmClient().request({
        url: `http://127.0.0.1:${server.address().port}/${fixture.name}`,
        body: { model: 'smoke-model', messages: [] },
        idleTimeoutMs: 1500, overallTimeoutMs: 2500, transportRetries: 0, onEvent
      }), true);
      checks += 1;
    }
  } finally {
    for (const timer of timers) clearTimeout(timer);
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  const body = new TextEncoder().encode(first + finishTail);
  for (const code of ['AbortError', 'UND_ERR_BODY_TIMEOUT', 'EIO']) {
    const error = Object.assign(new Error(code), { code });
    const events = [];
    await assert.rejects(consumeUpstreamLlmResponseForTest(errorResponse([body], error), { onEvent: (row) => events.push(row) }), (failure) => failure === error);
    assert.equal(events.length, 1, 'non-EOF errors must not consume the tail');
    checks += 1;
  }
  for (const options of [{ choiceCount: 2 }, { signal: AbortSignal.abort('cancelled') }]) {
    const error = new Error('Invalid EOF state');
    const events = [];
    await assert.rejects(consumeUpstreamLlmResponseForTest(errorResponse([body], error), { ...options, onEvent: (row) => events.push(row) }), (failure) => failure === error);
    assert.equal(events.length, 1, 'multi-choice/cancelled streams must not recover their tail');
    checks += 1;
  }
  const controller = new AbortController();
  const cancelledError = new Error('Invalid EOF state');
  await assert.rejects(consumeUpstreamLlmResponseForTest(errorResponse([body], cancelledError), {
    signal: controller.signal,
    onEvent: (row) => { if (row.finishReason) controller.abort('cancelled_during_tail'); }
  }), (error) => error === cancelledError && error.errorDetails.transport.signalAborted);
  checks += 1;

  const callbackError = new Error('Invalid EOF state');
  await assert.rejects(consumeUpstreamLlmResponseForTest(errorResponse([body], new Error('Invalid EOF state')), {
    onEvent: (row) => { if (row.finishReason) throw callbackError; }
  }), (error) => error === callbackError && error.errorDetails.transport.eofRecovery.outcome === 'tail_event_error');
  checks += 1;

  const jsonError = new Error('Invalid EOF state');
  await assert.rejects(consumeUpstreamLlmResponseForTest(errorResponse([new TextEncoder().encode('{"choices":[]}')], jsonError, 'application/json')), (error) => error === jsonError);
  checks += 1;

  // A complete first tool must not end an open response before a later tool.
  let openStream;
  let settled = false;
  const pending = consumeUpstreamLlmResponseForTest(new Response(new ReadableStream({
    start(controller) {
      openStream = controller;
      controller.enqueue(new TextEncoder().encode(full));
    }
  }), { headers: { 'Content-Type': 'text/event-stream' } }));
  pending.then(() => { settled = true; }, () => { settled = true; });
  try {
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(settled, false, 'complete tool arguments must still wait while the connection is open');
    openStream.enqueue(new TextEncoder().encode(event(tool(fileArguments, 1))));
    openStream.close();
    const result = await pending;
    assert.equal(result.toolCalls.length, 2, 'later complete tool must be preserved');
    assert.equal(result.finishReasonInferred, true);
    checks += 1;
  } finally {
    if (!settled) openStream.error(new Error('smoke_cleanup'));
  }
  console.log(JSON.stringify({ ok: true, checks, scenarios: cases.length, realHttpScenarios: cases.length }));
}

main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
