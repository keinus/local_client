const assert = require('node:assert/strict');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { reviewCompletion } = require('../src/agentic/runtime/completionReview');
const { reviewDocumentChanges } = require('../src/agentic/runtime/documentReview');
const { createSourceEvidenceStore } = require('../src/agentic/sourceEvidence');
const { completionReply } = require('./fixtures/completion-runtime');

const chunk = delta => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }] })}\n\n`;
const end = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
const runtime = { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' };
const contract = { requirements: [{ id: 'r1', kind: 'answer', description: 'Explain.' }] };
const verdict = { requirements: [{ id: 'r1', status: 'satisfied', evidenceIds: ['answer'], reason: 'Explained.' }], claims: [] };
const input = { contract, observations: [{ id: 'answer', kind: 'answer', content: 'The explanation.' }] };

function reasoningUntilAborted(signal, count) {
  return new Response(new ReadableStream({ start(controller) {
    const timer = setInterval(() => {
      count.value++;
      controller.enqueue(new TextEncoder().encode(chunk({ reasoning_content: 'Still reviewing. ' })));
    }, 10);
    const abort = () => { clearInterval(timer); controller.error(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  } }), { headers: { 'content-type': 'text/event-stream' } });
}

async function visibleReview() {
  const events = [];
  let release;
  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  const agent = new PrivateAgentRuntime({ runtime, toolsets: ['conversation'], maxSteps: 2,
    messages: [{ role: 'user', content: 'Explain the requested content.' }], onEvent: event => events.push(event),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.messages[0].content.startsWith('Define task')) return completionReply({ documentReview: null, tasks: [],
        requirements: [{ ...contract.requirements[0], sourceField: 'actualUserRequest' }] });
      if (!body.messages[0].content.startsWith('Evaluate a candidate')) return completionReply('The final explanation.');
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode(chunk({ reasoning_content: 'REVIEW_REASONING_PROGRESS' })));
        release = () => { controller.enqueue(new TextEncoder().encode(chunk({ content: JSON.stringify(verdict) }) + end)); controller.close(); };
        started();
      } }), { headers: { 'content-type': 'text/event-stream' } });
    }
  });
  const running = agent.runConversation();
  try {
    await waiting;
    await new Promise(resolve => setTimeout(resolve, 30));
    const reviewIndex = events.findIndex(event => event.type === 'completion_review' && event.output.status === 'started');
    assert(reviewIndex >= 0);
    assert(events.slice(reviewIndex).some(event => event.type === 'reasoning_delta' && event.reasoning.includes('REVIEW_REASONING_PROGRESS')),
      'internal review reasoning must reach the UI while the final response is withheld');
    assert(events.slice(reviewIndex).some(event => event.type === 'completion_review_progress' && event.output.requests >= 1),
      'review requests must publish progress instead of leaving the last model stop as current activity');
    assert(!events.some(event => ['text_delta', 'final_text'].includes(event.type)), 'internal JSON and the unreviewed answer stay private');
  } finally {
    release?.();
    await running;
  }
  assert.equal(events.filter(event => event.type === 'final_text').length, 1);
}

async function boundedReviews() {
  const streamed = { value: 0 };
  const result = await reviewCompletion(input, { runtime, reviewDeadlineAt: Date.now() + 150,
    fetchImpl: async (_url, init) => reasoningUntilAborted(init.signal, streamed) });
  assert(streamed.value > 1, 'exercise active output, not an idle timeout');
  assert.equal(result.reason, 'review_time_budget_exhausted');
  assert.equal(result.status, 'unavailable');

  let requests = 0;
  const text = 'Exact evidence. '.repeat(5000);
  const progress = [];
  const paged = await reviewCompletion({ ...input, observations: [{ id: 'answer', kind: 'answer', content:
    { reviewEvidenceRef: 'snapshot', chars: text.length } }] }, { runtime, reviewDeadlineAt: Date.now() + 150,
    readEvidence: () => text, onProgress: value => progress.push(value),
    fetchImpl: async () => { requests++; await new Promise(resolve => setTimeout(resolve, 25)); return completionReply(verdict); } });
  assert(requests > 1, 'exercise repeated stop responses with unread evidence');
  assert.equal(paged.reason, 'review_time_budget_exhausted', 'new requests must not reset the whole-review deadline');
  assert(progress.some(row => row.readChars > 0 && row.totalChars === text.length), 'publish actual evidence coverage');

  const store = createSourceEvidenceStore({});
  const source = store.capture('source.md', 'Original source.', 'fixture');
  const output = store.capture('result.md', 'Final result.', 'fixture');
  const document = await reviewDocumentChanges({ store, sourceIds: [source.sourceId], resultIds: [output.sourceId],
    userRequest: 'Rewrite the document.' }, { runtime, reviewDeadlineAt: Date.now() + 150,
    fetchImpl: async (_url, init) => reasoningUntilAborted(init.signal, { value: 0 }) });
  assert.equal(document.status, 'pending');
  assert.equal(document.reason, 'review_time_budget_exhausted', 'document comparison must share the bounded completion phase');

  const controller = new AbortController();
  controller.abort(new Error('user_cancelled_review'));
  await assert.rejects(reviewCompletion(input, { runtime, signal: controller.signal }), /user_cancelled_review/);
}

async function main() {
  await visibleReview();
  await boundedReviews();
  console.log('SMOKE PASS: completion review progress, reasoning, shared deadline, and cancellation');
}
main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
