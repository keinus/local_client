/* eslint-disable no-console */
const http = require('node:http');
const { once } = require('node:events');
const { Agent, getGlobalDispatcher, setGlobalDispatcher } = require('undici');
const { chatCompletion } = require('../src/llmClient');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(req): Promise<any> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => resolve(raw ? JSON.parse(raw) : {}));
    req.on('error', reject);
  });
}

function chunk(model, delta, finishReason = null) {
  return JSON.stringify({
    id: `chatcmpl-${model}`,
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  });
}

async function startUpstream() {
  const closed = new Map();
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body = await readJson(req);
    const model = String(body.model || 'unknown');
    calls.push(model);
    closed.set(model, false);
    res.on('close', () => closed.set(model, true));

    if (model === 'no-header-json') {
      res.writeHead(200);
      res.end(JSON.stringify({
        model,
        choices: [{ index: 0, message: { role: 'assistant', content: 'NO HEADER JSON' }, finish_reason: 'stop' }]
      }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    if (model === 'truncated') {
      res.end(`data: ${chunk(model, { content: 'partial' })}\n\n`);
      return;
    }
    if (model === 'multi-data') {
      res.end([
        'data: {"choices":[{"delta":{"content":"MULTI"}',
        'data: ,"finish_reason":"stop"}]}',
        '',
        'data: [DONE]',
        ''
      ].join('\n'));
      return;
    }
    if (model === 'done-open') {
      res.write(`data: ${chunk(model, { content: 'DONE OPEN' })}\n\n`);
      res.write(`data: ${chunk(model, {}, 'stop')}\n\n`);
      res.write('data: [DONE]\n\n');
      const timer = setInterval(() => {
        if (!res.destroyed) res.write(': keepalive\n\n');
      }, 25);
      res.on('close', () => clearInterval(timer));
      return;
    }
    if (model === 'multiple-choices') {
      res.write(`data: ${chunk(model, { content: 'CHOICE ZERO' }, 'stop')}\n\n`);
      await new Promise((resolve) => setTimeout(resolve, 350));
      res.end('data: {"choices":[{"index":1,"delta":{"content":"CHOICE ONE"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
      return;
    }
    if (model.startsWith('finish-')) {
      const toolCall = {
        index: 0, id: 'finish-call', type: 'function',
        function: { name: 'read_file', arguments: model === 'finish-incomplete-tool' ? '{"path":' : '{"path":"README.md"}' }
      };
      const isTool = model.includes('tool');
      res.write(`data: ${chunk(model, { reasoning_content: 'thinking' })}\n\n`);
      res.write(`data: ${chunk(model, isTool ? { tool_calls: [toolCall] } : { content: 'FINISHED' }, isTool ? 'tool_calls' : 'stop')}\n\n`);
      const interval = setInterval(() => {
        if (!res.destroyed) res.write(': keepalive\n\n');
      }, 25);
      const tail = setTimeout(() => {
        if (res.destroyed) return;
        if (model === 'finish-tool-disconnect') res.destroy();
        if (model === 'finish-usage') {
          res.write('data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3,"total_tokens":10}}\n\n');
          res.end('data: [DONE]\n\n');
        }
        if (model === 'finish-malformed') res.write('data: {invalid}\n\n');
        if (model === 'finish-error') res.write('data: {"error":{"message":"upstream failed"}}\n\n');
        if (model === 'finish-partial-frame') {
          clearInterval(interval);
          res.write('data: {"error":');
        }
      }, 60);
      res.on('close', () => { clearInterval(interval); clearTimeout(tail); });
      return;
    }
    if (model === 'malformed') {
      res.write('data: {not-json}\n\n');
      const timer = setInterval(() => {
        if (!res.destroyed) res.write(': keepalive\n\n');
      }, 25);
      res.on('close', () => clearInterval(timer));
      return;
    }
    if (model === 'active-beyond-idle-timeout') {
      for (let index = 0; index < 6; index += 1) {
        res.write(`data: ${chunk(model, { content: String(index) })}\n\n`);
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      res.end(`data: ${chunk(model, {}, 'stop')}\n\ndata: [DONE]\n\n`);
      return;
    }
    if (model === 'active-until-overall-timeout') {
      for (let index = 0; index < 8; index += 1) {
        res.write(`data: ${chunk(model, { content: String(index) })}\n\n`);
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      res.end(`data: ${chunk(model, {}, 'stop')}\n\ndata: [DONE]\n\n`);
      return;
    }
    if (model === 'app-idle-outlives-undici-body-timeout') {
      res.write(`data: ${chunk(model, { content: 'BEFORE ' })}\n\n`);
      await new Promise((resolve) => setTimeout(resolve, 2200));
      res.end(`data: ${chunk(model, { content: 'AFTER' }, 'stop')}\n\ndata: [DONE]\n\n`);
      return;
    }

    res.write(`data: ${chunk(model, { content: 'first' })}\n\n`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    closed,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function requestStream(baseUrl, model, options: any = {}) {
  const result = await chatCompletion({
    runtime: {
      baseUrl,
      model,
      timeoutMs: options.timeoutMs || 2000
    },
    timeoutCode: options.timeoutCode || 'smoke_stream_timeout',
    overallTimeoutMs: options.overallTimeoutMs,
    overallTimeoutCode: options.overallTimeoutCode,
    signal: options.signal,
    onEvent: options.onEvent,
    modelProfile: options.modelProfile,
    body: {
      model,
      stream: true,
      ...(options.n ? { n: options.n } : {}),
      messages: [{ role: 'user', content: 'stream resilience smoke' }]
    }
  });
  return result.completion;
}

async function expectError(promise, code) {
  let actual = '';
  try {
    await promise;
  } catch (err) {
    actual = String(err?.code || err?.message || '');
  }
  assert(actual === code, `expected ${code}, got ${actual || 'no error'}`);
}

async function waitFor(condition, timeoutMs, label) {
  const startedAt = Date.now();
  while (!condition()) {
    if (Date.now() - startedAt >= timeoutMs) throw new Error(`timeout:${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function main() {
  const upstream: any = await startUpstream();
  try {
    const callsBeforePreflight = upstream.calls.length;
    await expectError(chatCompletion({
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'small-context',
        modelMeta: { contextWindow: 4096, maxOutputTokens: 512 },
        timeoutMs: 2000
      },
      body: {
        model: 'small-context',
        stream: false,
        messages: [{ role: 'user', content: `preflight ${'x'.repeat(17000)}` }]
      }
    }), 'context_window_input_too_large');
    assert(upstream.calls.length === callsBeforePreflight, 'llm context preflight should reject before fetch');

    await expectError(requestStream(upstream.baseUrl, 'header-timeout', {
      timeoutMs: 100,
      timeoutCode: 'smoke_stream_timeout'
    }), 'smoke_stream_timeout');
    await waitFor(() => upstream.closed.get('header-timeout') === true, 1000, 'header_timeout_close');

    const activeBeyondIdle = await requestStream(upstream.baseUrl, 'active-beyond-idle-timeout', {
      timeoutMs: 100,
      timeoutCode: 'smoke_stream_idle_timeout'
    });
    assert(activeBeyondIdle.content === '012345', `active stream content mismatch: ${activeBeyondIdle.content}`);

    await expectError(requestStream(upstream.baseUrl, 'active-until-overall-timeout', {
      timeoutMs: 100,
      timeoutCode: 'smoke_stream_idle_timeout',
      overallTimeoutMs: 170,
      overallTimeoutCode: 'smoke_stream_overall_timeout'
    }), 'smoke_stream_overall_timeout');

    const originalDispatcher = getGlobalDispatcher();
    const shortBodyDispatcher = new Agent({ bodyTimeout: 1000, headersTimeout: 5000 });
    setGlobalDispatcher(shortBodyDispatcher);
    try {
      const bodyTimeoutGuard = await requestStream(upstream.baseUrl, 'app-idle-outlives-undici-body-timeout', {
        timeoutMs: 3000,
        timeoutCode: 'smoke_stream_idle_timeout',
        overallTimeoutMs: 6000,
        overallTimeoutCode: 'smoke_stream_overall_timeout'
      });
      assert(bodyTimeoutGuard.content === 'BEFORE AFTER', `body timeout guard content mismatch: ${bodyTimeoutGuard.content}`);
    } finally {
      setGlobalDispatcher(originalDispatcher);
      await shortBodyDispatcher.close();
    }

    const controller = new AbortController();
    const cancelRequest = requestStream(upstream.baseUrl, 'header-cancel', {
      timeoutMs: 2000,
      signal: controller.signal
    });
    setTimeout(() => controller.abort('smoke_user_cancel'), 75);
    await expectError(cancelRequest, 'smoke_user_cancel');
    await waitFor(() => upstream.closed.get('header-cancel') === true, 1000, 'header_cancel_close');

    await expectError(requestStream(upstream.baseUrl, 'truncated'), 'provider_stream_terminated');

    const doneStartedAt = Date.now();
    const done = await requestStream(upstream.baseUrl, 'done-open');
    assert(done.content === 'DONE OPEN', `DONE-open content mismatch: ${done.content}`);
    assert(done.finishReason === 'stop', `DONE-open finish mismatch: ${done.finishReason}`);
    assert(Date.now() - doneStartedAt < 500, 'DONE-open should finish without waiting for EOF');
    await waitFor(() => upstream.closed.get('done-open') === true, 1000, 'done_open_close');

    const finishedStartedAt = Date.now();
    const finished = await requestStream(upstream.baseUrl, 'finish-open');
    assert(finished.content === 'FINISHED' && finished.reasoningContent === 'thinking', 'finish-only content/reasoning lost');
    assert(finished.doneSeen === false && finished.finishReason === 'stop', 'finish-only must preserve the actual completion signal');
    assert(Date.now() - finishedStartedAt < 1200, 'finish-only response must not wait for idle timeout or repeated heartbeats');
    await waitFor(() => upstream.closed.get('finish-open') === true, 1000, 'finish_open_close');

    const usage = await requestStream(upstream.baseUrl, 'finish-usage');
    assert(usage.doneSeen && usage.usage?.total_tokens === 10, 'trailing usage and DONE must be retained');
    let secondChoiceSeen = false;
    const multipleChoices = await requestStream(upstream.baseUrl, 'multiple-choices', {
      n: 2,
      onEvent: (event) => {
        if (event.payload?.choices?.some((choice) => choice.index === 1)) secondChoiceSeen = true;
      }
    });
    assert(multipleChoices.doneSeen && secondChoiceSeen, 'one finished choice must not close other choices in the same request');
    for (const model of ['finish-tool-open', 'finish-tool-disconnect']) {
      const tool = await requestStream(upstream.baseUrl, model);
      assert(tool.toolCalls.length === 1 && tool.finishReason === 'tool_calls', `${model}: completed tool call lost`);
      assert(JSON.parse(tool.toolCalls[0].function.arguments).path === 'README.md', `${model}: tool arguments changed`);
      await waitFor(() => upstream.closed.get(model) === true, 1000, `${model}_close`);
    }
    const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
    const qwenTool = await requestStream(upstream.baseUrl, 'finish-tool-open', {
      modelProfile: resolveOpenAiModelProfile('qwen3.5-397b', { provider: 'vllm' })
    });
    assert(qwenTool.toolCalls.length === 1 && qwenTool.finishReason === 'tool_calls', 'Qwen finish-only tool call lost');
    await expectError(requestStream(upstream.baseUrl, 'finish-incomplete-tool'), 'provider_stream_terminated');
    await expectError(requestStream(upstream.baseUrl, 'finish-malformed'), 'invalid_upstream_sse_json');
    await expectError(requestStream(upstream.baseUrl, 'finish-error'), 'provider_stream_error');
    await expectError(requestStream(upstream.baseUrl, 'finish-partial-frame', { timeoutMs: 450 }), 'smoke_stream_timeout');
    const finishCancel = new AbortController();
    await expectError(requestStream(upstream.baseUrl, 'finish-cancel', {
      signal: finishCancel.signal,
      onEvent: (event) => {
        if (event.finishReason) finishCancel.abort('finish_user_cancel');
      }
    }), 'finish_user_cancel');

    await expectError(requestStream(upstream.baseUrl, 'malformed'), 'invalid_upstream_sse_json');
    await waitFor(() => upstream.closed.get('malformed') === true, 1000, 'malformed_close');

    const noHeader = await requestStream(upstream.baseUrl, 'no-header-json');
    assert(noHeader.content === 'NO HEADER JSON', `no-header JSON mismatch: ${noHeader.content}`);

    const multi = await requestStream(upstream.baseUrl, 'multi-data');
    assert(multi.content === 'MULTI', `multi-data content mismatch: ${multi.content}`);
    assert(multi.finishReason === 'stop', `multi-data finish mismatch: ${multi.finishReason}`);

    console.log(JSON.stringify({ ok: true, checks: 30 }));
  } finally {
    upstream.server.closeAllConnections?.();
    upstream.server.close();
    await once(upstream.server, 'close');
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
