/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { initWiki } = require('../src/wikiStore');
const { completionProtocolReply } = require('./fixtures/agentic-completion');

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

const inlineReportCases = [
  {
    task: '스택과 큐의 차이를 짧은 리포트로 답변해줘.',
    answer: '# 스택과 큐 비교\n\n스택은 마지막에 넣은 항목을 먼저 꺼내고, 큐는 먼저 넣은 항목을 먼저 꺼냅니다. 스택은 실행 취소에, 큐는 순서대로 처리할 작업 대기에 적합합니다.'
  },
  {
    task: '파일 생성 없이 캐시의 장단점을 분석해서 리포트를 답변으로 내줘.',
    answer: [
      '# 캐시 분석 리포트',
      '',
      ...Array.from({ length: 5 }, (_, index) => `${index + 1}. 캐시는 반복 계산이나 반복 조회의 결과를 보관하여 같은 요청에 필요한 작업을 줄입니다. 자주 사용하는 데이터에는 응답 시간과 처리량 개선을 기대할 수 있습니다. 다만 저장 공간을 사용하고 원본이 바뀔 때 기존 값을 갱신하거나 무효화해야 합니다. 유효 기간, 일관성 요구, 조회 빈도를 함께 고려하여 적용 범위를 정하는 것이 좋습니다.`),
      '',
      '결론: 반복 조회가 많고 갱신 정책을 명확히 정할 수 있는 데이터부터 적용하는 것이 적절합니다.'
    ].join('\n')
  }
];

async function startUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    const completionReply = completionProtocolReply(body, (input) => inlineReportCases.some((item) => item.task === input.actualUserRequest)
      ? [{ kind: 'answer' }] : [{ kind: 'source' }, { kind: 'answer' }]);
    if (completionReply) {
      streamText(res, body.model, completionReply);
      return;
    }
    calls.push(body);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const text = messages.map((message) => String(message?.content || '')).join('\n');
    const toolMessages = messages.filter((message) => message?.role === 'tool');
    const lastTool = toolMessages[toolMessages.length - 1] || null;
    const inlineReport = inlineReportCases.find((item) => messages.some((message) => message.role === 'user' && message.content === item.task));
    if (inlineReport) {
      streamText(res, body.model || 'smoke-model', inlineReport.answer);
      return;
    }
    if (!text.includes('Do not finalize yet') && toolMessages.length === 0) {
      streamText(res, body.model || 'smoke-model', '요약:\n문서를 봤습니다.\n문제는 큽니다.\n끝입니다.');
      return;
    }
    if (text.includes('Do not finalize yet') && !toolMessages.length) {
      streamToolCall(res, body.model || 'smoke-model', 'call_todo_set', 'todo', {
        action: 'set',
        items: [
          { id: 'plan', content: 'SW 코드 리뷰 범위와 검증 기준을 정한다', status: 'completed', requirementIds: ['r0', 'r1'], acceptanceCriteria: ['소스 검토와 답변 범위를 정한다'] },
          { id: 'read', content: 'src/review-target.ts 실제 소스를 읽고 분석한다', status: 'in_progress', requirementIds: ['r0'], acceptanceCriteria: ['실제 소스를 읽어 근거를 확보한다'] },
          { id: 'write', content: 'workspace 근거 기반 코드 리뷰를 작성한다', status: 'pending', requirementIds: ['r1'], acceptanceCriteria: ['소스에 근거한 리뷰를 답변한다'] }
        ]
      });
      return;
    }
    if (lastTool?.name === 'todo' && /"status"\s*:\s*"in_progress"/.test(String(lastTool?.content || ''))) {
      streamToolCall(res, body.model || 'smoke-model', 'call_read_source', 'read_file', {
        path: 'src/review-target.ts',
        offset: 1,
        limit: 40
      });
      return;
    }
    // Deliberately leave read/write TODOs active when returning the grounded final.
    streamText(res, body.model || 'smoke-model', [
      '# SW 코드 리뷰',
      '',
      'src/review-target.ts의 실제 소스를 기준으로 검토했습니다. exported 함수 normalizeReviewTarget은 입력 문자열의 앞뒤 공백을 제거하고 소문자로 정규화하므로 현재 구현 자체는 단순하고 예측 가능합니다.',
      '첫째, 함수의 계약이 빈 문자열을 허용하는지 명시되어 있지 않습니다. 현재는 공백만 있는 입력도 빈 문자열로 정상 반환하므로 호출자가 빈 값을 오류로 간주한다면 경계에서 별도 검증이 필요합니다.',
      '둘째, toLowerCase는 일반적인 식별자 정규화에는 충분하지만 locale별 대소문자 규칙이 중요한 사용자 표시 문자열에는 적합하지 않을 수 있습니다. 이 함수가 내부 key 전용인지 문서화하면 오용 가능성이 줄어듭니다.',
      '셋째, 입력 타입은 TypeScript의 string으로 제한되지만 런타임 경계에서 null이나 객체가 들어올 수 있는 IPC 또는 외부 JSON 경로라면 호출 전 schema 검증이 필요합니다. 함수 내부에 무조건 방어 코드를 넣기보다 실제 경계 계층이 책임지는 편이 명확합니다.',
      '테스트 관점에서는 일반 문자열, 선행·후행 공백, 이미 소문자인 값, 공백 전용 값, 비 ASCII 문자를 포함한 값을 표로 검증하는 것이 적절합니다. 특히 결과가 저장 key로 사용된다면 서로 다른 입력이 같은 key로 합쳐지는 충돌 정책도 확인해야 합니다.',
      '유지보수성은 양호합니다. 함수가 짧고 부작용이 없으며 이름도 동작을 설명합니다. 다만 공개 API라면 JSDoc으로 입력 의미와 locale 정책, 빈 문자열 처리 방식을 남기는 것이 다음 변경에서의 회귀를 줄일 수 있습니다.',
      '결론적으로 즉시 수정이 필요한 치명적 결함은 보이지 않지만, 빈 값 계약과 locale 범위를 명시하고 경계 입력 테스트를 추가하는 개선을 권장합니다. 이 결론은 Wiki 검색이 아니라 workspace의 src/review-target.ts 읽기 결과에 근거합니다.'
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
  fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'review-target.ts'), [
    'export function normalizeReviewTarget(value: string) {',
    '  return value.trim().toLowerCase();',
    '}'
  ].join('\n'), 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const upstream = await startUpstream();
  const events = [];
  try {
    for (const [index, item] of inlineReportCases.entries()) {
      const answerEvents = [];
      const answerRuntime = new PrivateAgentRuntime({
        dataRoot,
        runtime: { baseUrl: upstream.baseUrl, model: 'smoke-model' },
        sessionId: `inline-report-session-${index}`,
        threadId: `inline-report-thread-${index}`,
        workspaceContext: {
          workspaceId: workspace.id,
          workspaceRoot: workspace.root,
          policy: workspace.policy,
          policyHash: workspace.policyHash
        },
        messages: [{ role: 'user', content: item.task }],
        maxSteps: 1,
        toolsets: ['private_agent'],
        onEvent: (event) => answerEvents.push(event)
      });
      const answerOut = await answerRuntime.runConversation();
      assert(answerOut.finishReason === 'stop', `inline report should complete without coverage recovery: ${answerOut.finishReason}`);
      assert(answerOut.finalText === item.answer, 'inline report should preserve the model answer');
      assert(answerOut.toolCalls === 0 && answerOut.steps === 1, 'inline report should not require tools or extra model turns');
      assert(!answerEvents.some((event) => event.type === 'recovery' || event.type === 'continuation_required'), 'inline report should not emit recovery or continuation events');
      assert(!answerEvents.some((event) => event.type === 'completion_evidence' && event.output?.status === 'incomplete'), 'inline questions must not be labelled incomplete for missing file changes');
      assert(answerRuntime.todoStore.summary().completed === 1, 'inline report should complete the runtime task automatically');
      assert(answerRuntime.artifactTargets.length === 0, 'inline report should not require a file artifact');
    }

    const gateRuntime = new PrivateAgentRuntime({});
    gateRuntime.messages = [{ role: 'user', content: inlineReportCases[0].task }];
    gateRuntime.seedRuntimeTaskTodo();
    gateRuntime.recordToolResultForLedger({ name: 'skill_view', arguments: {} }, { content: 'Report writing guidance' }, { persist: false });
    assert(gateRuntime.finalizationRecoveryInstruction(2, inlineReportCases[0].answer, 1) === '', 'an incidental skill lookup should not require source evidence for an inline answer');
    gateRuntime.todoStore.add({ id: 'compare', content: '스택과 큐를 비교한다', status: 'in_progress' });
    assert(gateRuntime.finalizationRecoveryInstruction(2, inlineReportCases[0].answer, 1) === '', 'stale plan status alone must not reject an otherwise accepted final answer');
    gateRuntime.settleRuntimeTaskTodo(2, 'completed', 'Final response completed.');
    assert(gateRuntime.todoStore.active().length === 0, 'accepted final answer must settle plan bookkeeping without another model turn');
    assert(gateRuntime.todoStore.list().find((item) => item.id === 'compare').evidence.includes('독립 검증을 뜻하지 않'), 'automatic settlement must distinguish model finalization from independent verification');
    assert(gateRuntime.finalizationRecoveryInstruction(3, inlineReportCases[0].answer, 1) === '', 'completed inline work should not require arbitrary source counts or length');

    const evidenceRuntime = new PrivateAgentRuntime({});
    evidenceRuntime.messages = [{ role: 'user', content: 'Wiki 지식을 요약해서 리포트로 답해줘.' }];
    evidenceRuntime.recordToolResultForLedger({ name: 'rag_retrieve', arguments: { query: 'cache' } }, {
      results: [{ path: 'wiki/cache.md', body: 'Cache evidence from RAG', trust_level: 'approved_wiki' }]
    }, { persist: false });
    evidenceRuntime.recordToolResultForLedger({ name: 'wiki_get_doc', arguments: { path: 'wiki/cache.md' } }, {
      path: 'wiki/cache.md', bodyMarkdown: 'Full cache document evidence'
    }, { persist: false });
    evidenceRuntime.recordToolResultForLedger({ name: 'wiki_read_chunk', arguments: {} }, {
      chunk: { chunk_id: 'wiki/cache.md#chunk-2', path: 'wiki/cache.md', body: 'Chunk evidence' }
    }, { persist: false });
    assert(evidenceRuntime.workLedger.evidence.length === 3, 'RAG, Wiki documents, and Wiki chunks should count as source evidence');
    assert(evidenceRuntime.formatWorkStateForInjection().includes('Full cache document evidence'), 'retrieved knowledge evidence should survive working-state injection');
    evidenceRuntime.recordToolResultForLedger({ name: 'rag_retrieve', arguments: {} }, { ok: false, error: 'lookup_failed', results: [{ body: 'not evidence' }] }, { persist: false });
    assert(evidenceRuntime.workLedger.evidence.length === 3, 'failed retrieval must not create evidence');
    assert(evidenceRuntime.finalizationRecoveryInstruction(2, '캐시는 반복 조회 결과를 재사용합니다.', 3) === '', 'grounded Wiki answers should not need a plan or minimum length');

    evidenceRuntime.workLedger.task = '이 sw의 코드 리뷰를 작성해줘.';
    assert(evidenceRuntime.finalizationRecoveryInstruction(3, '코드 검토 결과입니다.', 3).includes('no workspace source or Git evidence'), 'Wiki evidence must not substitute for workspace code inspection');
    evidenceRuntime.recordToolResultForLedger({ name: 'read_file', arguments: { path: 'missing.ts' } }, { ok: false, path: 'missing.ts', error: 'file_not_found' }, { persist: false });
    assert(evidenceRuntime.workLedger.reads.length === 0, 'failed file reads must not count as source coverage');
    assert(evidenceRuntime.finalizationRecoveryInstruction(4, '코드 검토 결과입니다.', 4).includes('no workspace source or Git evidence'), 'failed file reads must not satisfy code-review grounding');
    evidenceRuntime.recordToolResultForLedger({ name: 'git_diff', arguments: {} }, { ok: true, diff: '+ const cacheEnabled = true;' }, { persist: false });
    assert(evidenceRuntime.finalizationRecoveryInstruction(5, '변경은 캐시 활성화 플래그 추가입니다.', 5) === '', 'a successful Git inspection should allow a concise review without a separate todo plan');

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
      messages: [{ role: 'user', content: '이 sw의 코드 리뷰를 작성해줘. 길게 작성해.' }],
      maxSteps: 6,
      toolsets: ['private_agent'],
      onEvent: (event) => events.push(event)
    });
    const out = await runtime.runConversation();
    assert(events.some((event) => event.type === 'recovery' && event.output?.reason === 'insufficient_work_coverage'), 'short final should trigger insufficient_work_coverage recovery');
    assert(!events.some((event) => event.type === 'plan_start'), 'code review must not enter the hardcoded long-form RAG planner');
    assert(!events.some((event) => event.type === 'tool_start' && event.tool === 'rag_retrieve'), 'code review must not be forced through rag_retrieve');
    assert(upstream.calls[0]?.tools?.some((tool) => tool?.function?.name === 'read_file'), 'the first model turn should receive the normal workspace tool set');
    assert(out.toolCalls === 2, `runtime should accept the grounded final after todo/read without requiring todo cleanup, got ${out.toolCalls}`);
    assert(events.filter((event) => event.type === 'recovery' && event.output?.reason === 'insufficient_work_coverage').length === 1, 'stale TODOs must not trigger another completion recovery');
    assert(runtime.todoStore.active().length === 0, 'accepted final must settle active TODOs in the full conversation loop');
    assert(out.finalText.includes('# SW 코드 리뷰'), `final report should be the later grounded code review, finish=${out.finishReason}, calls=${upstream.calls.length}, events=${events.map((event) => event.type).join(',')}, got: ${out.finalText.slice(0, 240)}`);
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
