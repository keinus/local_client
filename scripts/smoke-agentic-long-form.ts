/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startChatTestServer } = require('./chat-test-server');
const { initWiki, createWikiDoc } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
const { postAgenticSse } = require('./agentic-smoke-http');
const {
  isAgenticExecutionRequest,
  isAgenticMutationRequest,
  isWorkspaceGroundedRequest,
  shouldUseLongFormPlanning
} = require('../src/agentic/longFormPlanner');

function assert(cond, message) {
  if (!cond) throw new Error(message);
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

function completion(content) {
  return {
    id: `chatcmpl-agentic-long-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'smoke-model',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop'
      }
    ]
  };
}

async function startLongFormUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    const completionReply = require('./fixtures/agentic-completion').completionProtocolReply(body);
    if (completionReply) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completion(completionReply)));
      return;
    }
    calls.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    if (Array.isArray(body.tools) && body.tools.length) {
      const toolNames = body.tools.map((tool) => tool?.function?.name).filter(Boolean);
      assert(toolNames.includes('todo'), 'private long-form request should expose todo');
      assert(toolNames.includes('search_files'), 'private long-form request should expose search_files');
      assert(toolNames.includes('read_file'), 'private long-form request should expose read_file');
      assert(toolNames.includes('write_file'), 'private long-form request should expose write_file');
      const toolText = Array.isArray(body.messages) ? body.messages.map((msg) => String(msg.content || '')).join('\n') : '';
      if (toolText.includes('Fallback Target')) {
        res.end(JSON.stringify(completion('I can\'t provide such a long answer in one response.')));
        return;
      }
      res.end(JSON.stringify(completion('Private tool loop handled the long-form request.')));
      return;
    }
    const text = Array.isArray(body.messages) ? body.messages.map((msg) => String(msg.content || '')).join('\n') : '';
    if (text.includes('Create a research and writing plan') || text.includes('조사와 작성 계획')) {
      const genericTopic = text.includes('재생 에너지 저장 전략');
      res.end(JSON.stringify(completion(JSON.stringify({
        title: genericTopic ? '재생 에너지 저장 전략 보고서' : 'ATT&CK Mitigation Agentic Chat Client 보고서',
        sections: genericTopic
          ? [
              { heading: '목표와 범위', objective: '에너지 저장 목표 정의', queries: ['재생 에너지 저장 목표'] },
              { heading: '기술 대안', objective: '저장 기술 비교', queries: ['배터리 양수 저장 기술 비교'] },
              { heading: '실행 로드맵', objective: '단계별 실행 계획', queries: ['재생 에너지 저장 실행 로드맵'] }
            ]
          : [
              { heading: '목표와 범위', objective: '목표 정의', queries: ['ATT&CK mitigation agentic client goal'] },
              { heading: 'Mitigation 지식 모델', objective: '지식 모델', queries: ['ATT&CK mitigation knowledge model'] },
              { heading: 'Agentic RAG 아키텍처', objective: '아키텍처', queries: ['agentic RAG architecture mitigation'] },
              { heading: '플래닝과 도구 호출', objective: '플래닝', queries: ['agent planning tool calling RAG'] },
              { heading: '검증과 운영', objective: '검증', queries: ['mitigation validation operations'] }
            ]
      }))));
      return;
    }
    const sectionMatch = text.match(/Section \d+\/\d+: ([^\n]+)/);
    if (!sectionMatch) {
      res.end(JSON.stringify(completion('I can\'t provide such a long answer in one response.')));
      return;
    }
    const heading = sectionMatch ? sectionMatch[1] : `섹션 ${calls.length}`;
    assert(text.includes('Local evidence JSON'), 'section draft should include evidence');
    if (text.includes('재생 에너지 저장 전략')) {
      res.end(JSON.stringify(completion(`## ${heading}\n\n${heading} 본문입니다. wiki/concepts/renewable-energy-storage.md 근거를 사용해 한국어 보고서 섹션을 작성합니다.\n\n- 핵심 근거: 저장 기술과 실행 여건을 연결합니다.`)));
      return;
    }
    res.end(JSON.stringify(completion(`## ${heading}\n\n${heading} 본문입니다. wiki/concepts/attack-mitigation-agentic.md 근거를 사용해 한국어 보고서 섹션을 작성합니다.\n\n- 핵심 근거: ATT&CK mitigation과 agentic RAG를 연결합니다.`)));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function startProvider({ upstream, dataRoot }) {
  const providerKey = 'provider-smoke-key';
  const provider = startChatTestServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: () => {},
    getRuntimeState: () => ({
      upstreamToken: '',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 10000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: true
        },
        wiki: {}
      }
    })
  });
  return { provider, providerKey };
}

async function main() {
  const reportMessages = [{ role: 'user', content: '양자 암호 전환 전략을 전체적으로 분석한 상세 보고서로 작성해줘.' }];
  const workspaceReportMessages = [{ role: 'user', content: '프로젝트 구조를 전체적으로 분석한 상세 보고서를 작성해줘.' }];
  const changeMessages = [{ role: 'user', content: '프로젝트 전체를 분석해서 문제를 고쳐 적용해줘.' }];
  const exactReviewMessages = [{ role: 'user', content: '이 sw의 코드 리뷰를 작성해줘. 길게 작성해.' }];
  assert(shouldUseLongFormPlanning(reportMessages) === false, 'length wording alone must not pre-route a request away from the normal tool loop');
  assert(shouldUseLongFormPlanning(reportMessages, { longForm: true }) === true, 'explicit API long-form mode should retain the Wiki report planner');
  assert(isWorkspaceGroundedRequest(workspaceReportMessages) === true, 'project report should be classified as workspace-grounded');
  assert(shouldUseLongFormPlanning(workspaceReportMessages) === false, 'workspace-grounded report should stay in the real tool loop');
  assert(isWorkspaceGroundedRequest(exactReviewMessages) === true, 'the reported Korean SW code-review command should be workspace-grounded');
  assert(shouldUseLongFormPlanning(exactReviewMessages) === false, 'the reported Korean SW code-review command must enter the normal tool loop');
  assert(shouldUseLongFormPlanning(exactReviewMessages, { longForm: true }) === false, 'explicit long-form mode must not override workspace code-review grounding');
  assert(
    shouldUseLongFormPlanning([{ role: 'user', content: 'report-source.txt 전체를 분석해서 긴 리포트를 작성해줘.' }]) === false,
    'explicit workspace file analysis should stay in the real tool loop'
  );
  assert(isAgenticExecutionRequest(changeMessages) === true, 'Korean implementation request should be classified as execution');
  assert(isAgenticMutationRequest(changeMessages) === true, 'Korean implementation request should require mutation evidence');
  assert(isAgenticMutationRequest('프로젝트 설정 수정 좀 부탁드립니다.') === true, 'natural Korean mutation request should require action evidence');
  assert(isAgenticExecutionRequest('I need you to fix the repository bug.') === true, 'natural English mutation request should require action evidence');
  assert(isWorkspaceGroundedRequest('dist 아래 Qwen Code 프로젝트 폴더를 분석해줘.') === true, 'project folder analysis should stay workspace-grounded');
  assert(shouldUseLongFormPlanning(changeMessages) === false, 'implementation request must not enter the RAG-only long-form planner');
  assert(shouldUseLongFormPlanning(changeMessages, { longForm: true }) === false, 'explicit long-form mode must not override implementation intent');
  assert(
    shouldUseLongFormPlanning([{ role: 'user', content: 'Analyze the whole repository and then fix the bug.' }]) === false,
    'English implementation request must not enter the RAG-only long-form planner'
  );
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-long-'));
  const workspaceRoot = path.join(dataRoot, 'agentic-workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  initWiki(dataRoot);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/attack-mitigation-agentic.md',
    title: 'ATT&CK Mitigation Agentic Client',
    summary: 'ATT&CK mitigation agentic RAG client architecture and validation.',
    bodyMarkdown: '# ATT&CK Mitigation Agentic Client\n\nAgentic RAG uses planning, evidence retrieval, section drafting, and validation for ATT&CK mitigation reports.',
    tags: ['attack', 'mitigation', 'agentic']
  });
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/renewable-energy-storage.md',
    title: '재생 에너지 저장 전략',
    summary: '배터리와 양수 저장을 비교하고 단계별 실행 로드맵을 설계한다.',
    bodyMarkdown: '# 재생 에너지 저장 전략\n\n저장 기술은 비용, 지속 시간, 입지 조건을 함께 비교해야 한다.',
    tags: ['energy', 'storage', 'roadmap']
  });

  const upstream = await startLongFormUpstream();
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const resp = await postAgenticSse(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'ATT&CK mitigation agentic chat client를 전체적으로 자세히 4페이지 이상 한국어로 작성해줘.' }],
        stream: false,
        metadata: {
          rag: { enabled: true },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 5, long_form: true },
          thread_id: 'agentic-long-form-smoke'
        }
      })
    });
    assert(resp.status === 200, `long-form status ${resp.status}`);
    const answer = resp.finalText;
    assert(
      answer.includes('# ATT&CK Mitigation Agentic Chat Client 보고서'),
      `private long-form planner report title missing: status=${resp.status} calls=${upstream.calls.length} answer=${answer.slice(0, 500)}`
    );
    assert(answer.includes('## 목표와 범위'), 'private long-form planner section missing');
    assert(answer.includes('ATT&CK mitigation agentic chat client를 전체적으로 자세히'), 'planned report should preserve the real user request');
    assert(!answer.includes('[Agentic working state - runtime maintained]'), 'runtime work-state injection must not replace the long-form user request');
    assert(upstream.calls.length === 6, `long-form request should use one plan plus five section calls, got ${upstream.calls.length}`);
    assert(!upstream.calls[0]?.tools?.length, 'long-form plan request should not expose native tools');
    assert(
      upstream.calls.slice(1).every((call) => !call?.tools?.length),
      'long-form section drafting should use no-tools synthesis requests'
    );
    const storedLongFormRuns = createAgenticSessionStore(dataRoot).listRuns('agentic-long-form-smoke', 1, { includeEvents: true });
    assert(storedLongFormRuns.length === 1, 'stored long-form run missing');
    const displayEvents = storedLongFormRuns[0].events;
    const approvedIndex = displayEvents.findIndex(event => event.type === 'completion_evidence' && event.output?.taskStatus === 'complete');
    const textIndex = displayEvents.findIndex(event => event.type === 'text_delta');
    assert(approvedIndex >= 0 && textIndex > approvedIndex, 'long-form body must follow completion approval');
    assert(!displayEvents.some(event => ['section_start', 'section_delta'].includes(event.type)), 'unreviewed sections must not be displayed');
    const longFormTodoSnapshots = storedLongFormRuns[0].events.filter((event) => event.type === 'todo_snapshot');
    const plannedTodoSnapshot = longFormTodoSnapshots.find((event) => event.output?.todos?.length === 5 && event.output.todos.every((todo) => todo.id.startsWith('plan_section_')));
    const completedTodoSnapshot = [...longFormTodoSnapshots].reverse().find((event) => event.output?.todos?.length === 5 && event.output.todos.every((todo) => todo.status === 'completed'));
    assert(plannedTodoSnapshot, 'long-form plan should project its sections into the task list');
    assert(completedTodoSnapshot, 'long-form task list should complete every drafted section');
    assert(completedTodoSnapshot.output.summary?.completed_with_evidence === 5, 'long-form task completion should preserve section evidence');

    const fallbackCallStart = upstream.calls.length;
    const fallbackResp = await postAgenticSse(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'Fallback Target에 대해 답해줘.' }],
        stream: false,
        metadata: {
          rag: { enabled: true },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 5 },
          thread_id: 'agentic-long-form-refusal-smoke'
        }
      })
    });
    assert(fallbackResp.status === 200, `fallback status ${fallbackResp.status}`);
    const fallbackAnswer = fallbackResp.finalText;
    assert(fallbackAnswer.includes('can\'t provide such a long answer'), `normal loop response should be returned without silently switching routes: ${fallbackAnswer}`);
    assert(upstream.calls.length - fallbackCallStart === 1, `length refusal must not trigger hidden RAG planning, got ${upstream.calls.length - fallbackCallStart} upstream calls`);
    const storedFallbackRuns = createAgenticSessionStore(dataRoot).listRuns('agentic-long-form-refusal-smoke', 1, { includeEvents: true });
    assert(storedFallbackRuns.length === 1, 'stored normal-loop refusal run missing');
    assert(!storedFallbackRuns[0].events.some((event) => event.type === 'plan_start'), 'length refusal must not emit a hidden long-form plan');
    assert(!storedFallbackRuns[0].events.some((event) => event.type === 'tool_start' && event.tool === 'rag_retrieve'), 'length refusal must not force rag_retrieve');

    const genericCallStart = upstream.calls.length;
    const genericResp = await postAgenticSse(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: '재생 에너지 저장 전략을 기술 대안과 실행 로드맵으로 나눠 상세 보고서로 작성해줘.' }],
        stream: false,
        metadata: {
          rag: { enabled: true },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 5, long_form: true },
          thread_id: 'agentic-long-form-generic-smoke'
        }
      })
    });
    assert(genericResp.status === 200, `generic long-form status ${genericResp.status}`);
    const genericAnswer = genericResp.finalText;
    assert(genericAnswer.includes('# 재생 에너지 저장 전략 보고서'), 'generic long-form title missing');
    assert(genericAnswer.includes('## 결론'), 'generic long-form conclusion missing');
    assert(!genericAnswer.includes('ATT&CK'), 'generic long-form report must not leak ATT&CK-specific wording');
    assert(!genericAnswer.includes('mitigation'), 'generic long-form report must not leak mitigation-specific wording');
    assert(upstream.calls.length - genericCallStart === 4, `generic long-form request should use one plan plus three sections, got ${upstream.calls.length - genericCallStart}`);
    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length, chars: answer.length, fallback_chars: fallbackAnswer.length, generic_chars: genericAnswer.length }));
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
