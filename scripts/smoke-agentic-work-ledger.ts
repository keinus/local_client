/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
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

function streamChunk(res, model, delta, finishReason = null) {
  res.write(`data: ${JSON.stringify({
    id: `chatcmpl-agentic-work-ledger-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  })}\n\n`);
}

function streamText(res, model, content) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  streamChunk(res, model, { content }, null);
  streamChunk(res, model, {}, 'stop');
  res.end('data: [DONE]\n\n');
}

function streamToolCall(res, model, id, name, args) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  streamChunk(res, model, {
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
  streamChunk(res, model, {}, 'tool_calls');
  res.end('data: [DONE]\n\n');
}

async function startUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push(body);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const text = messages.map((message) => String(message?.content || '')).join('\n');
    const toolMessages = messages.filter((message) => message?.role === 'tool');
    const lastTool = toolMessages[toolMessages.length - 1] || null;
    if (!text.includes('Do not finalize yet') && toolMessages.length === 0) {
      streamText(res, body.model || 'smoke-model', '요약:\n문서를 봤습니다.\n문제는 큽니다.\n끝입니다.');
      return;
    }
    if (text.includes('Do not finalize yet') && !toolMessages.length) {
      streamToolCall(res, body.model || 'smoke-model', 'call_todo_set', 'todo', {
        action: 'set',
        items: [
          { id: 'plan', content: '긴 문서 분석 계획을 세우고 검증 기준을 정한다', status: 'completed' },
          { id: 'read', content: 'report-source.txt 근거 범위를 읽고 요약한다', status: 'in_progress' },
          { id: 'write', content: '근거 기반 긴 리포트를 작성한다', status: 'pending' }
        ]
      });
      return;
    }
    if (lastTool?.name === 'todo' && /"status"\s*:\s*"in_progress"/.test(String(lastTool?.content || ''))) {
      streamToolCall(res, body.model || 'smoke-model', 'call_read_source', 'read_file', {
        path: 'report-source.txt',
        offset: 1,
        limit: 40
      });
      return;
    }
    if (lastTool?.name === 'read_file') {
      streamToolCall(res, body.model || 'smoke-model', 'call_todo_done', 'todo', {
        action: 'set',
        items: [
          { id: 'plan', content: '긴 문서 분석 계획을 세우고 검증 기준을 정한다', status: 'completed' },
          { id: 'read', content: 'report-source.txt 근거 범위를 읽고 요약한다', status: 'completed' },
          { id: 'write', content: '근거 기반 긴 리포트를 작성한다', status: 'completed' }
        ]
      });
      return;
    }
    streamText(res, body.model || 'smoke-model', [
      '# 긴 문서 분석 리포트',
      '',
      'report-source.txt의 근거를 기준으로 분석했습니다. 첫째, 문서는 agentic loop가 전체 문서를 한 번에 삼키려 할 때 컨텍스트 압축이 단순 메시지 요약으로 바뀌며 세부 근거가 사라질 수 있음을 보여줍니다.',
      '둘째, 작업 목록이 없으면 모델은 어느 범위를 읽었는지, 어떤 항목이 남았는지 확인하지 못한 채 짧은 최종 답변으로 멈출 수 있습니다.',
      '셋째, 읽은 범위와 다음 offset, 남은 todo가 함께 보존되어야 긴 분석 작업에서 중간 압축 이후에도 같은 목적을 유지할 수 있습니다.',
      '따라서 최종 결과는 todo가 완료되고, 최소한 하나 이상의 실제 읽기 결과가 ledger에 기록되고, 보고서 본문이 그 근거를 반영한 뒤에만 수락되어야 합니다.',
      '운영 관점에서는 이 방식이 모델의 선의에만 기대지 않는다는 점이 중요합니다. 모델이 처음에는 짧은 답변을 내더라도 runtime은 todo 상태, read_file 결과, evidence note를 보고 최종화가 이른지 판단합니다.',
      '또한 report-source.txt의 세 줄은 각각 컨텍스트 압박, 작업 목록의 필요성, 근거 기반 최종화라는 별도 근거로 기록됩니다. 보고서가 이 세 근거를 반영하지 못하면 추가 읽기나 todo 갱신으로 돌아가야 합니다.',
      '결론적으로 이 smoke는 첫 4줄 응답이 완료 처리되지 않고, todo 계획 수립과 파일 읽기, todo 완료 후 충분한 길이의 근거 기반 답변으로 이어지는지 검증합니다.'
    ].join('\n'));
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
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-work-ledger-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'report-source.txt'), [
    'Long document evidence section A: context pressure can erase exact detail.',
    'Long document evidence section B: a task list preserves remaining work.',
    'Long document evidence section C: final answers should be grounded in reads.'
  ].join('\n'), 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const upstream = await startUpstream();
  const events = [];
  try {
    const runtime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'work-ledger-session',
      threadId: 'work-ledger-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'report-source.txt 전체를 분석해서 긴 리포트를 작성해줘.' }],
      maxSteps: 6,
      toolsets: ['private_agent'],
      onEvent: (event) => events.push(event)
    });
    const out = await runtime.runConversation();
    assert(events.some((event) => event.type === 'recovery' && event.output?.reason === 'insufficient_work_coverage'), 'short final should trigger insufficient_work_coverage recovery');
    assert(out.toolCalls >= 3, `runtime should continue through todo/read/todo tools, got ${out.toolCalls}`);
    assert(out.finalText.includes('# 긴 문서 분석 리포트'), `final report should be the later grounded report, finish=${out.finishReason}, calls=${upstream.calls.length}, events=${events.map((event) => event.type).join(',')}, got: ${out.finalText.slice(0, 240)}`);
    assert(out.finalText.length > 600, 'final report should not be the initial four-line response');
    assert(upstream.calls.some((body) => (body.messages || []).some((message) => String(message?.content || '').includes('[Agentic working state - runtime maintained]'))), 'requests should include runtime work ledger state');
  } finally {
    upstream.server.close();
    await once(upstream.server, 'close');
  }
  console.log(JSON.stringify({ ok: true, calls: upstream.calls.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
