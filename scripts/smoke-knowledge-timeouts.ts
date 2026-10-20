const assert = require('node:assert/strict');
const http = require('node:http');
const {once} = require('node:events');
const {chatCompletion} = require('../src/llmClient');
const {buildKnowledgeRuntime, compositionRequestRuntime} = require('../src/knowledge/compositionRuntime');
const {createCompositionClient} = require('../src/knowledge/compositionClient');
const {reviewWikis} = require('../src/knowledge/wikiComposerSimple');

async function main() {
  let checks = 0;
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST') {res.end('{"data":[]}');return;}
    let raw = '';for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw), scenario = body.model;
    const timers = [];
    const later = (ms, fn) => timers.push(setTimeout(() => {if (!res.destroyed) fn();}, ms));
    res.on('close', () => timers.forEach(clearTimeout));
    if (scenario === 'no-headers') return;
    const json = scenario === 'delayed-json';
    res.writeHead(200, {'Content-Type': json ? 'application/json' : 'text/event-stream'});
    res.flushHeaders();
    const send = (content, finish = null) => res.write('data: ' + JSON.stringify({choices:[{index:0,delta:{content},finish_reason:finish}]}) + '\n\n');
    const done = () => {send('', 'stop');res.end('data: [DONE]\n\n');};
    if (scenario === 'delayed-json') {
      later(220, () => res.write('{"choices":[{"message":{"content":"'));
      for (let i = 1; i <= 6; i++) later(220 + i * 60, () => res.write('x'));
      later(640, () => res.end('"},"finish_reason":"stop"}]}'));
    } else if (scenario === 'stall-after-output') {
      later(30, () => send('started'));
    } else if (scenario === 'active-stream') {
      for (let i = 0; i < 8; i++) later(20 + i * 60, () => send('x'));
      later(510, done);
    } else if (scenario === 'keepalive-only') {
      res.write('data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n');
      for (let i = 1; i < 30; i++) later(i * 30, () => res.write(': keepalive\n\n'));
    } else {
      for (let i = 1; i < 8; i++) later(i * 30, () => res.write(': keepalive\n\n'));
      later(260, () => {
        send(JSON.stringify({issues:[],summary:'Checked the supplied source.'}));done();
      });
    }
  });
  server.listen(0, '127.0.0.1');await once(server, 'listening');
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1';
  const config = {upstream:{baseUrl,model:'delayed-review',modelMeta:{contextWindow:32768}},
    provider:{upstreamTimeoutMs:900000},wiki:{compositionFirstResponseTimeoutMs:600,
      compositionIdleTimeoutMs:120,compositionOverallTimeoutMs:1500}};
  const runtime = buildKnowledgeRuntime(config, 'fixture-token');
  const request = (model, limits: any = {}, extras: any = {}) => chatCompletion({
    runtime:compositionRequestRuntime({...runtime,model,compositionTimeouts:{...runtime.compositionTimeouts,...limits}}),
    body:{model,messages:[{role:'user',content:'deadline fixture'}]},timeoutCode:'knowledge_llm_timeout',...extras
  });
  async function failure(promise, code, phase) {
    await assert.rejects(promise, error => {
      assert.equal(error.code, code);
      assert.equal(error.errorDetails.transport.deadlinePhase, phase);
      assert.equal(typeof error.errorDetails.transport.elapsedMs, 'number');
      return true;
    });checks++;
  }
  try {
    const delayed = await request('delayed-review');
    assert(delayed.completion.timing.firstResponseMs >= 220);
    assert(delayed.completion.timing.firstBodyMs < delayed.completion.timing.firstResponseMs);
    assert.equal(delayed.completion.timing.idleTimeoutMs, 120);checks++;
    await failure(request('no-headers',{firstResponseTimeoutMs:180,idleTimeoutMs:900}), 'knowledge_llm_first_response_timeout', 'first_response');
    await failure(request('keepalive-only',{firstResponseTimeoutMs:180}), 'knowledge_llm_first_response_timeout', 'first_response');
    await failure(request('stall-after-output'), 'knowledge_llm_timeout', 'stream_idle');
    await failure(request('no-headers',{firstResponseTimeoutMs:900,idleTimeoutMs:900,overallTimeoutMs:150}), 'knowledge_llm_overall_timeout', 'first_response');
    await failure(request('active-stream',{firstResponseTimeoutMs:900,idleTimeoutMs:900,overallTimeoutMs:200}), 'knowledge_llm_overall_timeout', 'stream_idle');
    let transportAttempts=0, retryNotices=0;
    await failure(request('retry-before-response',{firstResponseTimeoutMs:180}, {
      fetchImpl:async () => {transportAttempts++;throw Object.assign(new Error('fetch failed'),{code:'ECONNRESET'});},
      onTransportRetry:() => {retryNotices++;}
    }), 'knowledge_llm_first_response_timeout', 'first_response');
    assert.equal(transportAttempts,1);assert.equal(retryNotices,1,'The original first-response deadline must interrupt retry backoff');
    const active = await request('active-stream',{firstResponseTimeoutMs:180});
    assert.equal(active.completion.content, 'xxxxxxxx');checks++;
    const json = await request('delayed-json',{firstResponseTimeoutMs:400});
    assert.equal(json.completion.content, 'xxxxxx');
    assert(json.completion.timing.firstResponseMs < json.completion.timing.elapsedMs);checks++;
    for (const model of ['no-headers','stall-after-output']) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort('test_cancelled'), 70);
      try {await assert.rejects(request(model,{}, {signal:controller.signal}), error => error.code === 'test_cancelled');}
      finally {clearTimeout(timer);}checks++;
    }
    const client = await createCompositionClient({runtime,protocolVersion:4});
    try {
      const reports = await reviewWikis(client, 'Original.', [{title:'Title',summary:'',tags:[],body:'번역.'}]);
      assert(reports[0].complete);
      assert.deepEqual(client.audit[0].timeouts, runtime.compositionTimeouts);
      assert(client.audit[0].timing.firstResponseMs >= 220);checks++;
    } finally {await client.close();}
    const failing = await createCompositionClient({runtime:{...runtime,model:'keepalive-only',compositionTimeouts:{...runtime.compositionTimeouts,firstResponseTimeoutMs:180}},protocolVersion:4});
    try {
      const reports = await reviewWikis(failing, 'Original.', [{title:'Title',summary:'',tags:[],body:'번역.'}]);
      assert.equal(reports[0].complete, false);
      assert.equal(failing.audit[0].error.code, 'knowledge_llm_first_response_timeout');
      assert.equal(failing.audit[0].error.errorDetails.transport.firstResponseMs, null);checks++;
    } finally {await failing.close();}
    // Successful requests after cancellation/failures also prove queue release.
    assert.equal((await request('delayed-review')).completion.ok, true);checks++;
    console.log('SMOKE PASS: Wiki runtime and three deadlines (' + checks + ' checks)');
  } finally {server.closeAllConnections();await new Promise(resolve => server.close(resolve));}
}
main().catch(error => {console.error('SMOKE FAIL:',error);process.exitCode=1;});
