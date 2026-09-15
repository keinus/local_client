const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { consumeUpstreamLlmResponseForTest: consume, createUpstreamLlmClient } = require('../src/upstreamLlmClient');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { requestToolChat } = require('../src/agentic/openAiToolClient');

const qwen = resolveOpenAiModelProfile('qwen3.6-plus', { supportedParameters: ['tools'] });
const generic = resolveOpenAiModelProfile('assembly-test', { supportedParameters: ['tools'] });
const event = (delta, finishReason = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;
const tool = (index, id, name, args) => ({ index, ...(id ? { id } : {}), function: { ...(name ? { name } : {}), arguments: args } });
const done = 'data: [DONE]\n\n';
const response = (body) => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
const tools = [{ type: 'function', function: {
  name: 'read_file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false }
} }];
const agentRequest = (body, profile = qwen, extra: any = {}) => requestToolChat({
  runtime: { baseUrl: 'http://assembly-test.invalid/v1', model: profile.id },
  profile, strategy: 'native', tools, messages: [{ role: 'user', content: 'Read files.' }],
  fetchImpl: async () => response(body), ...extra
});

async function textCases() {
  let checks = 0;
  for (const profile of [qwen, generic]) {
    for (const parts of [['#', '## Title'], ['ha', 'ha', 'haha'], ['x'.repeat(128), 'x'.repeat(128)], [' ', '  ', '😀한글']]) {
      const streamed = [];
      const result = await consume(response(parts.map((text) => event({ content: text, reasoning_content: text })).join('') + event({}, 'stop') + done), {
        profile, onEvent: (row) => streamed.push(row)
      });
      assert.equal(result.content, parts.join(''));
      assert.equal(result.reasoningContent, parts.join(''));
      assert.equal(streamed.map((row) => row.contentDelta).join(''), parts.join(''));
      checks++;
    }
    const cumulative = resolveOpenAiModelProfile(profile.id, {}, { [profile.id]: { streamTextMode: 'cumulative' } });
    assert.equal(cumulative.options.streamTextMode, 'cumulative');
    const prefix = 'a'.repeat(9000);
    const snapshots = [prefix, prefix, prefix + '😀', prefix, prefix + '😀 끝']
      .map((text) => event({ content: text, reasoning_content: text })).join('') + event({}, 'stop') + done;
    const result = await agentRequest(snapshots, cumulative, {
      tools: [], toolChoice: 'none', fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        assert.equal(body.streamTextMode, undefined, 'client assembly mode must not leak into the API body');
        return response(snapshots);
      }
    });
    assert.equal(result.content, prefix + '😀 끝');
    assert.equal(result.reasoning, prefix + '😀 끝');
    const relayed = [];
    await consume(response(event({ content: 'A', reasoning: 'R' }) + event({ content: 'AB', reasoning: 'RS' }, 'stop') + done), {
      profile: cumulative, onEvent: (row) => { if (row.payload) relayed.push(row); }
    });
    assert.equal(relayed.map((row) => JSON.parse(row.data).choices[0].delta.content).join(''), 'AB');
    assert.equal(relayed.map((row) => row.payload.choices[0].delta.reasoning_content).join(''), 'RS');
    assert.equal(relayed[1].payload.choices[0].delta.reasoning, undefined, 'relays must not emit both raw and normalized reasoning');
    assert.ok(relayed[1].raw.includes('"content":"AB"'), 'diagnostics must retain the original snapshot');
    await assert.rejects(consume(response(event({ content: 'before' }) + event({ content: 'different' }, 'stop') + done), { profile: cumulative }),
      (error) => error.code === 'invalid_upstream_cumulative_text');
    checks += 3;
  }
  return checks;
}

async function toolCases() {
  let checks = 0;
  for (const profile of [qwen, generic]) {
    const complete = event({ tool_calls: [tool(0, 'call_a', 'read_file', '{"path":"a.ts"}')] });
    for (const ending of [event({}, 'tool_calls'), event({}, 'tool_calls') + done, done]) {
      for (const second of [tool(1, 'call_b', 'read_file', ''), tool(1, 'call_b', '', '{}'), tool(1, 'call_b', 'read_file', '{"path":')]) {
        const events = [];
        const body = complete + event({ tool_calls: [second] }) + ending;
        await assert.rejects(consume(response(body), { profile, onEvent: (row) => events.push(row) }), (error) => {
          assert.equal(error.code, 'provider_stream_terminated');
          assert.equal(error.errorDetails.transport.eofRecovery.outcome, 'incomplete_tool_arguments');
          return true;
        });
        assert.equal(events.some((row) => row.done), false, 'an incomplete batch must not publish DONE');
        await assert.rejects(agentRequest(body, profile), (error) => error.code === 'provider_stream_terminated');
        checks++;
      }
    }
    await assert.rejects(consume(response(complete + event({}, 'tool_calls') + 'da'), { profile }), (error) => {
      assert.equal(error.errorDetails.transport.eofRecovery.outcome, 'unconsumed_sse_tail');
      return true;
    });
    const truncated = await agentRequest(complete + event({ tool_calls: [tool(1, 'call_b', 'read_file', '{"path":')] }, 'length') + done, profile);
    assert.equal(truncated.finishReason, 'length');
    assert.equal(truncated.toolCalls.length, 0, 'an explicit length stop must not execute even the complete first call');
    checks += 2;
  }
  for (const repeatId of [false, true]) {
    for (const earlyArguments of [false, true]) {
      const body = event({ tool_calls: [tool(0, 'call_a', 'read_', earlyArguments ? '{"path":"a.ts"}' : '{"path":')] })
        + event({ tool_calls: [tool(1, 'call_b', 'read_', '{"path":')] })
        + event({ tool_calls: [tool(0, repeatId ? 'call_a' : '', 'file', earlyArguments ? '' : '"a.ts"}')] })
        + event({ tool_calls: [tool(1, repeatId ? 'call_b' : '', 'file', '"b.ts"}')] })
        + event({ tool_calls: [tool(0, '', 'read_file', ''), tool(1, '', 'read_file', '')] }, 'tool_calls') + done;
      const result = await agentRequest(body);
      assert.deepEqual(result.invalidToolCallErrors, []);
      assert.deepEqual(result.toolCalls.map((call) => [call.name, call.arguments.path]), [['read_file', 'a.ts'], ['read_file', 'b.ts']]);
      checks++;
    }
  }
  return checks;
}

async function delayedCases() {
  const terminal = event({ tool_calls: [tool(0, 'call_a', 'read_file', '{"path":"한글😀.ts"}')] }, 'tool_calls');
  const usage = 'data: {"choices":[],"usage":{"total_tokens":42}}\n\n';
  const sockets = new Set<any>();
  const server = http.createServer((req, res) => {
    req.resume();
    const kind = req.url.slice(1);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(terminal);
    let tail = usage + done;
    if (kind === 'fragmented-usage' || kind === 'stall' || kind === 'cancel') {
      res.write(usage.slice(0, 12));
      tail = usage.slice(12) + done;
    } else if (kind === 'fragmented-error') {
      res.write('data: {"error":');
      tail = '{"message":"late parser failure"}}\n\n' + done;
    }
    if (kind === 'stall' || kind === 'cancel') return;
    const timer = setTimeout(() => res.end(tail), 400);
    res.on('close', () => clearTimeout(timer));
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let checks = 0;
  try {
    const client = createUpstreamLlmClient();
    const request = (kind, extras: any = {}) => client.request({
      url: `http://127.0.0.1:${server.address().port}/${kind}`, profile: qwen,
      body: { model: qwen.id, messages: [], ...(kind === 'requested-usage' ? { stream_options: { include_usage: true } } : {}) },
      idleTimeoutMs: 700, overallTimeoutMs: 2500, transportRetries: 0, ...extras
    });
    for (const kind of ['fragmented-usage', 'requested-usage']) {
      const result: any = await request(kind);
      assert.equal(result.usage.total_tokens, 42, 'a delayed usage event must be preserved');
      assert.equal(result.doneSeen, true);
      assert.equal(JSON.parse(result.toolCalls[0].function.arguments).path, '한글😀.ts');
      checks++;
    }
    await assert.rejects(request('fragmented-error'), (error) => error.code === 'provider_stream_error' && error.message === 'late parser failure');
    await assert.rejects(request('stall'), (error) => error.code === 'llm_request_timeout');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort('assembly_cancel'), 350);
    try {
      await assert.rejects(request('cancel', { signal: controller.signal }), (error) => error.code === 'assembly_cancel');
    } finally { clearTimeout(timer); }
    checks += 3;
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  return checks;
}

async function main() {
  const checks = await textCases() + await toolCases() + await delayedCases();
  console.log(JSON.stringify({ ok: true, checks }));
}

main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
