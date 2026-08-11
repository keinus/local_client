import assert from 'node:assert/strict';

const { buildToolRequest } = require('../src/agentic/openAiToolClient');
const { summarizeChunk } = require('../src/agentic/runtime/llmContextCompactor');

function createSummaryStreamResponse(): Response {
  const chunks = [
    {
      id: 'chatcmpl-summary',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'gpt-4o',
      choices: [{ index: 0, delta: { content: 'summary' }, finish_reason: null }],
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

  const overriddenStream = buildToolRequest({
    runtime,
    messages,
    tools,
    toolChoice: 'auto',
    strategy: 'native',
    stream: true,
    extraBody: { stream: false },
  });
  assert.equal(overriddenStream.body.stream, true, 'extraBody must not disable Agentic streaming');

  let capturedBody: Record<string, unknown> | null = null;
  const fetchImpl: typeof fetch = async (_input, init) => {
    capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    return createSummaryStreamResponse();
  };
  const summary = await summarizeChunk('dataset observations', { runtime, fetchImpl });
  assert.equal(summary, 'summary');
  assert.equal(capturedBody?.stream, true, 'Agentic context compaction must stream upstream');

  console.log(JSON.stringify({ ok: true }));
}

void main().catch((error) => {
  console.error(`SMOKE FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
});
