/* eslint-disable no-console */
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { captureErrorDiagnostics, attachErrorDiagnostics, diagnosticInput, omitDiagnosticDetails, redactDiagnosticText } = require('../src/errorDiagnostics');
const { createUpstreamLlmClient, consumeUpstreamLlmResponseForTest } = require('../src/upstreamLlmClient');
const { resultDigest } = require('../src/agentic/runtime/executionEvidence');

async function main() {
  const root = Object.assign(new Error('socket closed; Authorization: Bearer top-secret'), {
    code: 'HPE_INVALID_EOF_STATE',
    socket: { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1', bytesRead: 421, remotePort: 8000 }
  });
  root.stack = 'HTTPParserError: Invalid EOF state\n    at onHttpSocketEnd (D:\\app\\client-h1.js:946:18)';
  const failure = new Error('terminated', { cause: root });
  attachErrorDiagnostics(failure, {
    currentFunction: 'consumeUpstreamLlmResponse', phase: 'response_body_read', runId: '', step: 0,
    sourceFile: 'src/upstreamLlmClient.ts',
    transport: { url: 'https://user:password@host/v1/chat?api_key=secret-query', receivedBytes: 421 }
  });
  const details = captureErrorDiagnostics(failure, { currentFunction: 'runConversation', step: 3, runId: 'run-3' });
  const serialized = JSON.stringify(details);
  assert(!serialized.includes('top-secret') && !serialized.includes('secret-query') && !serialized.includes('user:password'));
  const roundTrip = JSON.parse(serialized);
  assert.equal(roundTrip.context.currentFunction, 'consumeUpstreamLlmResponse', 'outer catch must preserve the actual failing phase');
  assert.equal(roundTrip.context.step, 3);
  assert.equal(roundTrip.context.runId, 'run-3');
  assert.equal(roundTrip.location.file, 'D:\\app\\client-h1.js');
  assert.equal(roundTrip.location.line, 946);
  assert.equal(roundTrip.cause.socket.bytesRead, 421);
  assert(roundTrip.cause.stack.includes('onHttpSocketEnd'));
  assert.equal(roundTrip.boundaries.length, 2);
  assert.equal(roundTrip.explanation.category, 'stream_interrupted');
  attachErrorDiagnostics(failure, { currentFunction: 'runTurn', retryAttempt: 1 });
  assert.equal(captureErrorDiagnostics(failure, { currentFunction: 'runTurn', retryAttempt: 2 }).context.retryAttempt, 2, 'reusing an Error must not retain an earlier retry number');
  const circular: any = new Error('circular cause');
  circular.cause = circular;
  assert(JSON.stringify(captureErrorDiagnostics(circular)).includes('circular reference'));
  const aggregate = captureErrorDiagnostics(new AggregateError([new Error('first'), new Error('second')], 'combined'));
  assert.equal(aggregate.errors[1].message, 'second');
  assert(aggregate.errors[1].stack.includes('second'));
  const reported = captureErrorDiagnostics({ error: 'build failed', exitCode: 2, stderr: 'diagnostic: TS2322' }, { currentFunction: 'executeOne' });
  assert.equal(reported.location, null, 'a returned failure must not invent a throw site');
  assert(reported.observationStack.includes('Failure observed here'));
  assert.equal(reported.explanation.category, 'process_exit');
  const input = diagnosticInput({ path: 'test.ts', content: 'DO_NOT_RECORD_FILE_BODY', password: 'do-not-record', command: 'curl --token command-secret' });
  assert.equal(input.contentChars, 23);
  assert(!JSON.stringify(input).includes('DO_NOT_RECORD_FILE_BODY'));
  assert(!JSON.stringify(input).includes('command-secret'));
  assert.equal(resultDigest('terminal', { ok: false, error: 'bad', errorDetails: { capturedAt: 'one' } }),
    resultDigest('terminal', { ok: false, error: 'bad', errorDetails: { capturedAt: 'two' } }), 'diagnostics must not reset repeated-error detection');
  assert(!JSON.stringify(omitDiagnosticDetails({ ok: true, result: { ok: false, errorDetails: details } })).includes('errorDetails'));
  const long = captureErrorDiagnostics(Object.assign(new Error('large'), { stderr: 'x'.repeat(200000), stdout: 'y'.repeat(200000) }));
  assert(long.stderr.includes('truncated') && JSON.stringify(long).length < 120000, 'bounded details must survive DB limits and indicate truncation');

  const sockets = new Set<any>();
  const responseText = 'if (a && b) {\n  return "조립된 응답";\n}';
  const responseReasoning = '파일 생성 준비 중';
  const argumentsText = '{"path":"demo.ts","api_key":"response-secret","content":"unfinished';
  const pendingFrame = 'data: {"choices":[{"delta":{"content":"잘린 마지막 이벤트';
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.once('data', () => {
      const frame = `data: ${JSON.stringify({ choices: [{ delta: { content: responseText, reasoning_content: responseReasoning,
        tool_calls: [{ index: 0, id: 'file-call', function: { name: 'write_file', arguments: argumentsText } }] }, finish_reason: null }] })}\n\n${pendingFrame}`;
      socket.write('HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\nX-Request-ID: upstream-42\r\n\r\n');
      socket.write(`${Buffer.byteLength(frame).toString(16)}\r\n${frame}\r\n`);
      setTimeout(() => socket.end(), 20);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let networkError;
  try {
    await createUpstreamLlmClient().request({
      url: `http://127.0.0.1:${server.address().port}/v1/chat/completions?api_key=hidden-token`,
      body: { model: 'smoke-model', messages: [{ role: 'user', content: 'DO_NOT_RECORD_PROMPT' }] },
      idleTimeoutMs: 1500, overallTimeoutMs: 2500, transportRetries: 0
    });
  } catch (error) { networkError = error; }
  finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  assert(networkError, 'fixture must fail at HTTP EOF');
  const observed = JSON.parse(JSON.stringify(networkError.errorDetails));
  assert.equal(observed.transport.response['x-request-id'], 'upstream-42');
  assert.equal(observed.transport.response['transfer-encoding'], 'chunked');
  assert.equal(observed.transport.doneSeen, false);
  assert.equal(observed.transport.toolCalls[0].name, 'write_file');
  assert.equal(observed.transport.toolCalls[0].argumentsComplete, false);
  assert(observed.transport.receivedBytes > 0 && observed.transport.receivedEvents > 0);
  assert(observed.transport.lastChunkAgoMs >= 0 && observed.transport.elapsedMs >= 0);
  assert(!JSON.stringify(observed).includes('hidden-token') && !JSON.stringify(observed).includes('DO_NOT_RECORD_PROMPT'));
  const assembly = observed.transport.responseAssembly;
  assert.equal(assembly.content, responseText, 'assembled code must preserve whitespace and operators');
  assert.equal(assembly.reasoningContent, responseReasoning);
  assert.equal(assembly.toolCalls[0].argumentsText, argumentsText.replace('response-secret', '[REDACTED]'));
  assert.equal(assembly.toolCallCount, 1);
  assert.equal(assembly.unparsedBuffer, pendingFrame);
  assert.equal(assembly.lastSseEvent, pendingFrame, 'failing tail must survive its parse error');
  assert.equal(assembly.lastSseEventCharacters, pendingFrame.length);
  assert(!JSON.stringify(observed).includes('response-secret'));

  let escapedSecret = JSON.stringify({ api_key: 'escaped-secret-value' });
  assert.equal(redactDiagnosticText('{"api_key":"cut-secret'), '{"api_key":"[REDACTED]', 'redaction must not repair a cut JSON string');
  for (let depth = 0; depth < 3; depth += 1) {
    escapedSecret = JSON.stringify({ arguments: escapedSecret });
    assert(!redactDiagnosticText(escapedSecret).includes('escaped-secret-value'), `escaped response credentials leaked at depth ${depth}`);
  }

  const rawJson = '{"api_key":"json-secret","choices":[{"message":{"content":"partial JSON body';
  let part = 0;
  let jsonFailure;
  try {
    await consumeUpstreamLlmResponseForTest(new Response(new ReadableStream({
      pull(controller) {
        if (part++ === 0) controller.enqueue(new TextEncoder().encode(rawJson));
        else controller.error(new Error('Invalid EOF state'));
      }
    }, { highWaterMark: 0 }), { headers: { 'Content-Type': 'application/json' } }));
  } catch (error) { jsonFailure = error; }
  assert(jsonFailure);
  assert.equal(jsonFailure.errorDetails.transport.responseAssembly.rawJson, rawJson.replace('json-secret', '[REDACTED]'));
  assert.equal(jsonFailure.errorDetails.transport.responseAssembly.rawJsonCharacters, rawJson.length);

  const largeContent = `CONTENT_HEAD${'x'.repeat(150000)}CONTENT_TAIL`;
  const largeArguments = `{"path":"large.ts","content":"FILE_HEAD${'y'.repeat(150000)}FILE_TAIL`;
  const badEvent = 'data: {malformed-event}\n\n';
  let largeFailure;
  try {
    await consumeUpstreamLlmResponseForTest(new Response(`data: ${JSON.stringify({ choices: [{ delta: {
      content: largeContent, tool_calls: [{ index: 0, function: { name: 'write_file', arguments: largeArguments } }]
    } }] })}\n\n${badEvent}`, { headers: { 'Content-Type': 'text/event-stream' } }));
  } catch (error) { largeFailure = error; }
  const largeDetails = captureErrorDiagnostics(largeFailure, { currentFunction: 'outerBoundary' });
  const largeAssembly = largeDetails.transport.responseAssembly;
  assert.equal(largeAssembly.contentCharacters, largeContent.length);
  assert(largeAssembly.content.startsWith('CONTENT_HEAD') && largeAssembly.content.endsWith('CONTENT_TAIL') && largeAssembly.content.includes('truncated'));
  assert(largeAssembly.toolCalls[0].argumentsText.includes('FILE_HEAD') && largeAssembly.toolCalls[0].argumentsText.endsWith('FILE_TAIL'));
  assert.equal(largeAssembly.lastSseEvent, badEvent.trimEnd(), 'delimited malformed event must survive frame removal');
  assert(JSON.stringify(largeDetails).length < 120000, 'response diagnostics must fit persisted event limits');
  console.log('SMOKE PASS: structured causes, locations, redaction, result stability, real HTTP EOF telemetry');
}

main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
