import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

const { buildToolRequest } = require('../src/agentic/openAiToolClient');
const { summarizeChunk } = require('../src/agentic/runtime/llmContextCompactor');
const { historyCheckpoint } = require('./fixtures/agentic-history');
const { chatJson } = require('../src/llmClient');
const { __test: providerTest } = require('../src/providerServer');

function createSummaryStreamResponse(): Response {
  const chunks = [
    {
      id: 'chatcmpl-summary',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'gpt-4o',
      choices: [{ index: 0, delta: { content: historyCheckpoint('summary') }, finish_reason: null }],
    },
    {
      id: 'chatcmpl-summary',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'gpt-4o',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    },
  ];
  const body = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

async function main(): Promise<void> {
  const runtime = {
    baseUrl: 'http://127.0.0.1:1/v1/chat/completions',
    model: 'gpt-4o',
    timeoutMs: 5_000,
  };
  const messages = [{ role: 'user', content: 'Analyze the dataset.' }];
  const tools = [{
    type: 'function' as const,
    function: {
      name: 'read_file',
      description: 'Read a file.',
      parameters: { type: 'object', properties: {} },
    },
  }];

  const omittedStream = buildToolRequest({
    runtime,
    messages,
    tools,
    toolChoice: 'auto',
    strategy: 'native',
  });
  assert.equal(omittedStream.body.stream, true, 'Agentic tool requests must stream by default');

  assert.throws(() => buildToolRequest({
    runtime,
    messages,
    tools,
    toolChoice: 'auto',
    strategy: 'native',
    stream: true,
    extraBody: { stream: false },
  }), /reserved_generation_option:stream/, 'extraBody cannot overwrite transport fields');

  let capturedBody: Record<string, unknown> | null = null;
  const fetchImpl: typeof fetch = async (_input, init) => {
    capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    return createSummaryStreamResponse();
  };
  const summary = await summarizeChunk('dataset observations', { runtime, fetchImpl });
  assert.equal(JSON.parse(summary).goal, 'summary');
  assert.equal(capturedBody?.stream, true, 'Agentic context compaction must stream upstream');

  let jsonBody: Record<string, unknown> | null = null;
  const jsonResult = await chatJson({
    runtime,
    stream: false,
    fetchImpl: async (_input, init) => {
      jsonBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({
        choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }]
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    },
    messages: [{ role: 'user', content: 'Return JSON.' }]
  });
  assert.deepEqual(jsonResult, { ok: true });
  assert.equal(jsonBody?.stream, true, 'chatJson must stream upstream even when the caller requests non-stream mode');

  const response: any = new EventEmitter();
  response.headersSent = false;
  response.writableEnded = false;
  response.chunks = [];
  response.writeHead = (status, headers) => {
    response.status = status;
    response.headers = headers;
    response.headersSent = true;
  };
  response.write = (chunk) => {
    response.chunks.push(String(chunk));
    return true;
  };
  const stopHeartbeat = providerTest.startSseHeartbeat(response, { intervalMs: 10 });
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(response.status, 200);
  assert.equal(response.headers['X-Accel-Buffering'], 'no');
  assert.ok(response.chunks.filter((chunk) => chunk === ': agentic-heartbeat\n\n').length >= 2);
  stopHeartbeat();
  const stoppedChunkCount = response.chunks.length;
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(response.chunks.length, stoppedChunkCount, 'heartbeat must stop after cleanup');

  console.log(JSON.stringify({ ok: true }));
}

void main().catch((error) => {
  console.error(`SMOKE FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
});
