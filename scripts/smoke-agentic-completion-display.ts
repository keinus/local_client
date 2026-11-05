const assert = require('node:assert/strict');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { createDesktopRunCoordinator } = require('../src/agentic/desktopRunCoordinator');
const { completionReply } = require('./fixtures/completion-runtime');

function streamReply(text) {
  const chunk = delta => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }] })}\n\n`;
  return new Response(chunk({ reasoning_content: '검토할 답변을 작성합니다.' }) + chunk({ content: text.slice(0, 8) })
    + chunk({ content: text.slice(8) }) + `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
  { headers: { 'content-type': 'text/event-stream' } });
}

async function scenario(mode) {
  const events = [];
  const controller = new AbortController();
  let authors = 0, reviews = 0;
  const candidates = ['REJECTED 작업을 완료했습니다.', 'ACCEPTED 검토된 최종 설명입니다.'];
  const stepLimit = mode.startsWith('step-limit');
  const incomplete = mode.endsWith('incomplete');
  const runtime = new PrivateAgentRuntime({
    runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' },
    toolsets: stepLimit ? ['todo'] : ['conversation'], maxSteps: stepLimit || mode === 'incomplete' ? 1 : 4, signal: controller.signal,
    messages: [{ role: 'user', content: '요청한 내용을 설명해 주세요.' }],
    onEvent: event => events.push(event),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.messages[0].content.startsWith('Define task')) return completionReply({ documentReview: null, tasks: [],
        requirements: [{ id: 'r1', kind: 'answer', description: 'Explain the requested content.', sourceField: 'actualUserRequest' }] });
      if (body.messages[0].content.startsWith('Evaluate a candidate')) {
        reviews++;
        assert(!events.some(event => ['text_delta', 'step_text_delta', 'final_text'].includes(event.type)),
          'unreviewed candidate must not reach the UI while the reviewer is pending');
        assert(events.some(event => event.type === 'reasoning_delta'), 'reasoning progress remains available');
        if (mode === 'cancel') { controller.abort(); throw Object.assign(new Error('Cancelled review'), { name: 'AbortError' }); }
        if (mode.endsWith('unavailable')) return completionReply('invalid review response');
        const rejected = incomplete || (mode === 'retry' && reviews === 1);
        return completionReply({ requirements: [{ id: 'r1', status: mode === 'blocked' ? 'blocked' : rejected ? 'missing' : 'satisfied',
          blockingKind: 'answer', evidenceIds: ['answer'], reason: mode === 'blocked' ? '필요한 원문이 제공되지 않았습니다.' : rejected ? 'The requested explanation is absent.' : 'Explanation provided.' }], claims: [] });
      }
      authors++;
      if (stepLimit && authors === 1) return completionReply('', [{ id: 'todo-list', type: 'function',
        function: { name: 'todo', arguments: JSON.stringify({ action: 'list' }) } }]);
      return streamReply(incomplete ? `부분 답변 ${authors}` : candidates[mode === 'retry' && authors > 1 ? 1 : 0]);
    }
  });
  if (mode === 'cancel') {
    await assert.rejects(() => runtime.runConversation(), error => error.name === 'AbortError');
    assert(!events.some(event => ['text_delta', 'final_text'].includes(event.type)));
    return;
  }
  let result;
  if (incomplete) {
    const coordinator = createDesktopRunCoordinator({ runService: {
      execute: options => runtime.runConversation({ ...options, onEvent: event => { events.push(event); options.onEvent(event); } })
    } });
    coordinator.start({ run: { runId: mode } });
    result = await coordinator.waitForRun(mode);
    assert.equal(result.status, 'failed');
    assert.equal(result.taskStatus, 'incomplete');
    assert.equal(authors, mode === 'repeat-incomplete' ? 3 : stepLimit ? 2 : 1);
    assert(result.finalText?.includes('The requested explanation is absent.'));
    assert(result.finalText.endsWith(`부분 답변 ${authors}`));
    assert.equal(result.events.at(-1).output.finalText, result.finalText);
  } else {
    result = await runtime.runConversation();
  }
  const text = events.filter(event => event.type === 'text_delta').map(event => event.text).join('');
  const finalIndex = events.findIndex(event => event.type === 'final_text');
  assert.equal(events.filter(event => event.type === 'final_text').length, 1);
  assert.equal(text, result.finalText, 'terminal text must be published once, without missing or duplicated chunks');
  assert.equal(events[finalIndex].text, text);
  const verdictIndex = events.map(event => event.type).lastIndexOf('completion_evidence');
  const textIndex = events.findIndex(event => event.type === 'text_delta');
  assert(verdictIndex >= 0 && verdictIndex < textIndex && textIndex < finalIndex, 'final text must follow the last verdict');
  if (mode.endsWith('unavailable') || mode === 'blocked') {
    assert(result.finalText.endsWith(candidates[0]), 'a non-passing verdict must preserve the final response');
    assert(result.finalText.includes(mode === 'blocked' ? '필요한 원문이 제공되지 않았습니다.' : '작업 완료를 확인할 수 없습니다.'));
    assert.equal(result.completionEvidence.taskStatus, mode === 'blocked' ? 'blocked' : 'unverified');
  } else if (!incomplete) {
    assert.equal(result.finalText, candidates[mode === 'retry' ? 1 : 0]);
    assert.equal(result.completionEvidence.taskStatus, 'complete');
    if (mode === 'retry') {
      assert.equal(authors, 2);
      assert(!text.includes(candidates[0]), 'rejected candidate remains private during recovery');
      assert(result.messages.some(message => message.role === 'assistant' && message.content === candidates[0]), 'recovery retains the rejected draft internally');
    }
  }
  if (stepLimit) {
    assert.equal(authors, 2, 'step limit must exercise the separate no-tools final synthesis');
    assert.equal(events[finalIndex].step, 2);
  }
}

async function main() {
  for (const mode of ['pass', 'retry', 'unavailable', 'blocked', 'cancel', 'incomplete', 'repeat-incomplete', 'step-limit', 'step-limit-unavailable', 'step-limit-incomplete']) {
    await scenario(mode);
    console.log(`PASS: completion display ${mode}`);
  }
  console.log('SMOKE PASS: only the terminal response is displayed with its completion verdict');
}
main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
