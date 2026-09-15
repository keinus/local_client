const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { requestToolChat } = require('../src/agentic/openAiToolClient');
const { readExecutionLog, writeExecutionRecord } = require('../src/agentic/executionLog');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { compactAgenticEventsForStorage } = require('../src/agentic/sessionDb');
const { loadRendererModule } = require('./renderer-module-runtime');

const longText = '한글 원문과 줄바꿈\n'.repeat(16000) + 'FULL_CONTENT_END';
const packet = (delta, finishReason = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;
const response = (text) => new Response(packet({ content: text, reasoning_content: '모델 추론 원문' }) + packet({}, 'stop') + 'data: [DONE]\n\n', {
  headers: { 'Content-Type': 'text/event-stream' }
});

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-full-log-'));
  try {
    const executionLog = { dataRoot, runId: 'model-run', workspaceId: 'workspace-a', step: 1 };
    const runtime = { baseUrl: 'http://127.0.0.1:1234/v1', model: 'gpt-4o-mini', token: 'SECRET_HEADER_ONLY' };
    const messages = [{ role: 'system', content: '시스템 지침 전체' }, { role: 'user', content: longText }];
    let sent;
    await requestToolChat({ runtime, messages, tools: [], strategy: 'native', executionLog,
      fetchImpl: async (_url, init) => { sent = JSON.parse(init.body); return response(longText); } });
    const listed = readExecutionLog(dataRoot, 'model-run', { workspaceId: 'workspace-a' });
    assert.equal(listed.records.length, 1);
    assert(!('request' in listed.records[0]), 'list must not load large bodies');
    const detail = readExecutionLog(dataRoot, 'model-run', { recordId: listed.records[0].recordId }).record;
    assert.deepEqual(detail.request, sent, 'record the exact transformed request');
    assert.equal(detail.response.content, longText, 'long streamed response must survive without clipping');
    assert.equal(detail.response.reasoning_content, '모델 추론 원문');
    assert(!JSON.stringify(detail).includes('SECRET_HEADER_ONLY'), 'transport auth must not be recorded');
    messages[1].content = 'changed after request';
    assert.equal(readExecutionLog(dataRoot, 'model-run', { recordId: detail.recordId }).record.request.messages[1].content, longText);
    assert.equal(readExecutionLog(dataRoot, 'model-run', { workspaceId: 'workspace-b' }).records.length, 0);
    assert.equal(readExecutionLog(dataRoot, 'other-run', { recordId: detail.recordId }).record, null);

    let attempts = 0;
    await requestToolChat({ runtime, messages, tools: [{ type: 'function', function: { name: 'read_file', description: 'read', parameters: { type: 'object', properties: {} } } }],
      strategy: 'native_then_json_fallback', executionLog: { ...executionLog, runId: 'retry-run' },
      fetchImpl: async () => ++attempts === 1
        ? new Response(JSON.stringify({ error: { message: 'tools not supported' } }), { status: 400, headers: { 'Content-Type': 'application/json' } })
        : response('재시도 응답 전체') });
    const retries = readExecutionLog(dataRoot, 'retry-run').records;
    assert.equal(retries.length, 2, 'native rejection and fallback need separate records');
    assert.equal(retries[0].status, 'failed');
    assert.equal(retries[1].status, 'completed');
    assert(readExecutionLog(dataRoot, 'retry-run', { recordId: retries[0].recordId }).record.response.error.includes('tools not supported'));

    const encoder = new TextEncoder();
    let pulls = 0;
    await assert.rejects(requestToolChat({ runtime, messages, strategy: 'native', tools: [],
      executionLog: { ...executionLog, runId: 'interrupted-run' },
      fetchImpl: async () => new Response(new ReadableStream({
        async pull(controller) {
          if (pulls++ === 0) controller.enqueue(encoder.encode(packet({ content: '중단 직전 본문', reasoning_content: '중단 직전 추론' })));
          else { await new Promise((resolve) => setTimeout(resolve, 20)); controller.error(new Error('stream interrupted')); }
        }
      }), { headers: { 'Content-Type': 'text/event-stream' } }) }));
    const interrupted = readExecutionLog(dataRoot, 'interrupted-run').records[0];
    const partial = readExecutionLog(dataRoot, 'interrupted-run', { recordId: interrupted.recordId }).record;
    assert.equal(partial.status, 'failed');
    assert.equal(partial.response.partial, true);
    assert.equal(partial.response.content, '중단 직전 본문');

    const agent = new PrivateAgentRuntime({ dataRoot, runId: 'tool-run', workspaceContext: { workspaceId: 'workspace-a' } });
    agent.registry = {
      getEntry: () => ({ readOnly: true, schema: { parameters: { type: 'object' } } }),
      execute: async () => ({ ok: true, bodyMarkdown: longText, results: Array.from({ length: 12 }, (_, i) => ({ text: `전체 결과 ${i}` })) })
    };
    const call = { id: 'call-full-tool', name: 'inspect_text', arguments: { content: longText } };
    agent.emit({ type: 'tool_start', step: 2, tool: call.name, callId: call.id, input: call.arguments });
    await agent.executeToolCalls([call], 2);
    const toolRows = readExecutionLog(dataRoot, 'tool-run').records;
    assert.equal(toolRows.length, 1, 'request and response should share a tool record');
    const tool = readExecutionLog(dataRoot, 'tool-run', { recordId: toolRows[0].recordId }).record;
    assert.equal(tool.request.content, longText);
    assert.equal(tool.response.bodyMarkdown, longText, 'raw tool output must precede context truncation');
    assert.equal(tool.response.results.length, 12);
    compactAgenticEventsForStorage(agent.events);
    assert.equal(readExecutionLog(dataRoot, 'tool-run', { recordId: tool.recordId }).record.response.bodyMarkdown, longText);

    for (let i = 0; i < 405; i++) writeExecutionRecord(dataRoot, {
      runId: 'many-records', recordId: `record-${i}`, kind: 'model', step: i, title: '모델',
      status: 'completed', startedAt: new Date().toISOString(), request: { index: i }, response: { index: i }
    });
    const ids = [];
    let after = 0;
    do {
      const page = readExecutionLog(dataRoot, 'many-records', { after, limit: 200 });
      ids.push(...page.records.map((row) => row.recordId));
      after = page.nextCursor;
    } while (after != null);
    assert.equal(ids.length, 405, 'all middle records must be reachable across pages');
    assert.equal(new Set(ids).size, 405);

    const { renderExecutionRecord } = loadRendererModule(path.resolve(__dirname, '..', '..'), 'renderer/features/agentic/execution-log-view.ts');
    const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const html = renderExecutionRecord(detail, esc);
    assert(html.includes('시스템 지침') && html.includes('사용자'));
    assert(html.includes(longText) && html.includes('FULL_CONTENT_END'));
    const toolHtml = renderExecutionRecord({ kind: 'tool', request: { command: '<script>alert(1)</script>' }, response: { stdout: '끝까지\n표시', exitCode: 0 } }, esc);
    assert(toolHtml.includes('명령') && toolHtml.includes('표준 출력'));
    assert(!toolHtml.includes('<script>') && toolHtml.includes('&lt;script&gt;'));
    console.log('SMOKE PASS: full requests/responses, retries, interrupted streams, raw tool output, persistence, scope, pagination, readable rendering');
  } finally {
    if (path.dirname(path.resolve(dataRoot)) === path.resolve(os.tmpdir())) fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
