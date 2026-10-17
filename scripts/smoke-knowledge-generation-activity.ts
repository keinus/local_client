const assert = require('node:assert/strict');
const {createGenerationActivity,generationCompletion} = require('../src/knowledge/generationActivity');
const {semanticSplitPlan} = require('../src/knowledge/semanticSplitPlanner');
const {documentIr} = require('../src/knowledge/documentIr');

async function runActivitySmoke() {
  let saved;
  const journal = createGenerationActivity(null, value => {saved = structuredClone(value);});
  let finish;
  const streamed = new Promise<void>(resolve => {finish = resolve;});
  const encoder = new TextEncoder();
  const events = [];
  const onActivity = (event) => {events.push(event); journal.record(event);};
  const runtime = {model:'activity-fixture',baseUrl:'http://127.0.0.1:1/v1',token:'secret-token',fetchImpl:async () =>
    new Response(new ReadableStream({async start(controller) {
      const send = delta => controller.enqueue(encoder.encode('data: '+JSON.stringify({choices:[{delta}]})+'\n\n'));
      send({role:'assistant',reasoning_content:'Fixture reasoning'});
      send({content:'{"notes":'});
      await streamed;
      send({content:'"ready"}'});
      controller.enqueue(encoder.encode('data: [DONE]\n\n')); controller.close();
    }}),{headers:{'Content-Type':'text/event-stream'}})};
  const request = generationCompletion({runtime,fetchImpl:runtime.fetchImpl,reasoningAsContent:false,body:{model:runtime.model,messages:[
    {role:'system',content:'Explain the document.'},
    {role:'user',content:[{type:'text',text:'Source text'},{type:'image_url',image_url:{url:'data:image/jpeg;base64,PRIVATE_IMAGE'}}]}
  ]}}, {onActivity,phase:'원문 읽기',attempt:1});
  try {
    const deadline = Date.now()+5000;
    while (!events.some(event => event.type === 'delta' && event.content) && Date.now()<deadline) await new Promise(resolve => setTimeout(resolve,10));
    assert.equal(journal.snapshot().entries[0].content,'{"notes":','partial output arrives before completion');
    assert.equal(journal.snapshot().entries[0].reasoning,'Fixture reasoning');
    assert.equal(journal.snapshot().entries[0].status,'running');
  } finally {finish();}
  await request;
  assert.equal(saved.entries[0].content,'{"notes":"ready"}');
  assert.equal(saved.entries[0].status,'received');
  assert(saved.entries[0].prompt.includes('[이미지 첨부]'));
  assert(!JSON.stringify(saved).includes('PRIVATE_IMAGE') && !JSON.stringify(saved).includes('secret-token'));
  const canceled = new AbortController(); canceled.abort();
  await assert.rejects(generationCompletion({runtime,signal:canceled.signal,body:{model:runtime.model,messages:[]}},
    {onActivity,phase:'중지 검증',attempt:1}));
  assert.equal(journal.snapshot().entries.at(-1).status,'error');
  assert.equal(journal.snapshot().entries.at(-1).content,'요청을 중지했습니다.');
  for (let i=0;i<30;i++) journal.record({type:'note',phase:'검토',content:'x'.repeat(100000)});
  assert.equal(journal.snapshot().entries.length,12,'long generations keep a bounded transcript');
  assert(journal.snapshot().omitted>0);
  assert(JSON.stringify(saved).length<220000,'bounded persisted messages');

  const body = 'Rule one.\n\nRule two.', ir = documentIr(body), fallbackEvents=[];
  const invalidRuntime = {model:'activity-fixture',baseUrl:runtime.baseUrl,fetchImpl:async () =>
    new Response(JSON.stringify({choices:[{message:{content:'{"sections":[]}'}}]}))};
  const result = await semanticSplitPlan({body,ir,runtime:invalidRuntime,onActivity:event=>fallbackEvents.push(event)});
  assert(result.warnings.some(warning => warning.code==='structure_fallback'));
  assert.equal(result.sections[0].first,0); assert.equal(result.sections.at(-1).last,ir.blocks.length-1);
  assert(fallbackEvents.some(event=>event.content?.includes('원문 구조로 나눕니다')),'fallback is disclosed');
  await assert.rejects(semanticSplitPlan({body,ir,runtime:{...invalidRuntime,fetchImpl:async()=>new Response('denied',{status:401})}}),/knowledge_llm_http_401/,'auth errors never become source partitions');
  const {composeWikisV2:composeWikis} = require('../src/knowledge/wikiComposer');
  const fixture = require('./knowledge-composition-smoke').createCompositionFixture();
  const contextEvents = [];
  let limited = false;
  const contextResult = await composeWikis({body,ir,title:'Context recovery',runtime:{...invalidRuntime,fetchImpl:async (_url,options) => {
    const payload = JSON.parse(JSON.parse(options.body).messages.at(-1).content);
    if (!limited) {limited=true;return new Response(JSON.stringify({error:'context length exceeded'}),{status:413});}
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(fixture.reply(payload))},finish_reason:'stop'}]}));
  }},onActivity:event=>contextEvents.push(event)});
  assert.equal(contextResult.items.length,1,'context-limit recovery still returns authored and verified Wiki content');
  assert(contextEvents.some(event=>event.content?.includes('구간별로 읽은 뒤')));
  assert(contextResult.items[0].body.includes('LLM 작성 검증'));
  console.log(JSON.stringify({ok:true,suite:'knowledge-generation-activity'}));
}
module.exports = {runActivitySmoke};
if (require.main===module) runActivitySmoke().catch(error=>{console.error('SMOKE FAIL:',error.stack||error);process.exitCode=1;});
