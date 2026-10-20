const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {documentIr} = require('../src/knowledge/documentIr');
const {documentElements} = require('../src/knowledge/documentElements');
const {composeWikisV3:composeWikis} = require('../src/knowledge/wikiComposerV3');
const {createV3Fixture} = require('./knowledge-composition-v3-fixture');
const {loadPrompt} = require('../src/promptResources');

async function runWritingScopeSmoke() {
  // Exercise the real client and orchestration with an output-limit retry, a
  // merged plan, protected content, repairs and checkpoint reuse. No live model.
  const prompt = loadPrompt('wiki/compose-v3.system.md');
  assert.equal(prompt, fs.readFileSync(path.join(__dirname, '../../resources/prompts/wiki/compose-v3.system.md'), 'utf8').replace(/\r\n?/g, '\n').trimEnd(), 'tests must run the current packaged prompt');
  const source = Array.from({length:12}, (_, i) => '## 절차 ' + (i+1) + '\n\n' +
    (i === 3 ? '```sh\nprintf "keep exact literals"\n```' : '단계 ' + (i+1) + '은 준비가 끝났을 때 실행한다. 실패하면 다음 단계로 진행하지 않는다.') + '\n\n').join('');
  const ir = documentIr(source), elements = documentElements(source, ir).elements;
  assert.equal(elements.length, 24);
  const original = elements.map(e => source.slice(e.startUtf16, e.endUtf16));
  const fixture = createV3Fixture({omit:true}), requests = [], cache = new Map();
  const checkpoint = {get:(key, digest) => cache.get(key+digest), put:(key, digest, value) => cache.set(key+digest, value)};
  const instructions = '절차 중심으로 정리하고 조건과 예제를 유지해줘';
  const runtime = {baseUrl:'http://127.0.0.1:1/v1',model:'fixture-200k',modelMeta:{context_length:206336},maxBodyBytes:100000,
    fetchImpl:async (_url, init) => {
      const request = JSON.parse(init.body), payload = JSON.parse(request.messages.at(-1).content);
      requests.push({system:request.messages[0].content,payload});
      let value, finishReason = 'stop';
      if (payload.stage === 'write' && payload.primary.length === 20) {
        assert.equal(payload.primary.length, 20, 'start with a batch inside the merged topic');
        value = {body:''}; finishReason = 'length';
      } else {
        value = fixture.reply(payload);
        // Omit prose for the repair scenario without violating the protected
        // insertion contract, which is checked before the semantic audit.
        if (payload.stage === 'write') value.body += '\n\n' + payload.sourceInsertions.map(s => s.token).join('\n\n');
        if (payload.stage === 'plan') value.pages[0].headings = payload.primary.filter(e => e.kind === 'heading').map(e => e.text.trim().replace(/^## /, ''));
      }
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:finishReason}]}));
    }};
  const args = {body:source,ir,runtime,checkpoint,instructions,imageMode:'off'};
  const result = await composeWikis(args);
  assert.equal(fixture.phases.plan, 2);
  assert.equal(fixture.phases.boundary, 1);
  assert.equal(result.items.length, 1, 'adjacent plans should assemble into the merged topic');
  assert.equal(result.qualityReport.status, 'reviewed');
  const writes = requests.filter(r => r.payload.stage === 'write');
  assert.deepEqual(writes.map(r => [r.payload.writingScope.firstElement,r.payload.writingScope.lastElement]), [[1,20],[1,10],[11,20],[21,24]], 'output-limit splitting must recalculate the writing assignment');
  const repairs = requests.filter(r => r.payload.stage === 'repair');
  assert.equal(repairs.length, 3);
  for (const {system,payload} of [...writes,...repairs]) {
    const scope = payload.writingScope;
    assert.equal(scope.totalElements, 24, 'positions belong to the merged topic, not a plan window or retry batch');
    assert.equal(scope.startsTopic, scope.firstElement === 1);
    assert.equal(scope.endsTopic, scope.lastElement === 24);
    assert.deepEqual(payload.primary.map(e => e.text), original.slice(scope.firstElement-1,scope.lastElement));
    assert.deepEqual(scope.primaryIds, payload.primary.map(e => e.id), 'scope IDs must use the same request-local aliases as the evidence');
    assert(scope.primaryIds.every(id => /^r\d+$/.test(id)), 'full stored IDs must not leak into the scoped assignment');
    assert.equal(payload.wiki.headings, undefined, 'the entire outline must not masquerade as the assigned section headings');
    assert.deepEqual(payload.wiki.referenceHeadings, Array.from({length:12}, (_, i) => '절차 ' + (i+1)));
    assert.equal(payload.userInstructions, instructions);
    assert(system.includes('writingScope.primaryIds is the exhaustive assignment'));
    assert(system.includes('wiki.referenceHeadings describes the whole topic'));
    assert(system.includes('Apply userInstructions'));
    assert(!system.includes('stage plan:') && !system.includes('stage audit:'), 'stage extraction must retain only the writer contract');
  }
  for (const {payload} of repairs) {
    const write = writes.find(r => r.payload.writingScope.firstElement === payload.writingScope.firstElement && r.payload.writingScope.lastElement === payload.writingScope.lastElement);
    assert.deepEqual(payload.writingScope, write.payload.writingScope, 'repair must keep the exact successful writing assignment');
  }
  for (const {system,payload} of requests.filter(r => r.payload.stage === 'plan')) {
    assert(system.includes('Keep a continuing topic in one Wiki'));
    assert(system.includes('Headings describe the whole proposed Wiki'));
    assert(system.includes('Apply userInstructions'));
    assert(!system.includes('stage write or repair:'), 'planner must not receive the writer output contract');
    assert.equal(payload.userInstructions, instructions);
  }
  for (const {payload} of requests.filter(r => ['source_analysis','checklist_review','audit','independent','editorial'].includes(r.payload.stage))) {
    assert.equal(payload.userInstructions, '', 'writer preferences must remain hidden from independent checks');
    assert.equal(payload.writingScope, undefined);
  }
  assert(result.items[0].body.includes('printf "keep exact literals"'), 'source insertion must still restore protected content');
  assert.deepEqual(result.items[0].primaryElementIds, elements.map(e => e.id), 'all assigned evidence must survive assembly');
  const count = requests.length;
  const replay = await composeWikis(args);
  assert.equal(requests.length, count+1, 'only the uncached oversized parent request is retried; scoped writes and repairs reuse checkpoints');
  assert.deepEqual(replay.items, result.items);

  const small = '## 준비\n\n설정 파일을 확인한다.', smallFixture = createV3Fixture();
  let singleScope;
  await composeWikis({body:small,ir:documentIr(small),runtime:{...runtime,modelMeta:{context_length:16384},fetchImpl:async (_url, init) => {
    const request = JSON.parse(init.body), p = JSON.parse(request.messages.at(-1).content);
    assert(Buffer.byteLength(init.body)+request.max_tokens+2304 <= 16384, 'the expanded instructions must leave room for evidence in a 16K context');
    if (p.stage === 'write') singleScope = p.writingScope;
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(smallFixture.reply(p))},finish_reason:'stop'}]}));
  }},imageMode:'off'});
  assert.deepEqual({...singleScope,primaryIds:[]}, {primaryIds:[],firstElement:1,lastElement:2,totalElements:2,startsTopic:true,endsTopic:true}, 'a single request owns both topic boundaries');
  console.log(JSON.stringify({ok:true,suite:'knowledge-writing-scope',checks:['merged-topic','adaptive-output-split','scoped-repair','reference-outline','request-local-IDs','protected-content','stage-isolation','checkpoint-resume','single-section-16K']}));
}

if (require.main === module) runWritingScopeSmoke().catch(error => {console.error('SMOKE FAIL:', error.stack || error);process.exitCode = 1;});
module.exports = {runWritingScopeSmoke};
