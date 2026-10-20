const assert=require('node:assert/strict');
const {createCompositionTokenizer}=require('../src/knowledge/compositionTokenizer');
const {createCompositionClient}=require('../src/knowledge/compositionClient');

async function run() {
  const sdkPath=require.resolve('@lmstudio/sdk'),original=require.cache[sdkPath];
  let opened=0,closed=0,countCalls=0,templateCalls=0,hang=false;
  const model={identifier:'fixture',path:'same-model-file',countTokens:async value=>{
    countCalls++;if (hang) return new Promise(()=>{});return Math.ceil(value.length/4);
  },applyPromptTemplate:async messages=>{templateCalls++;return JSON.stringify(messages);}};
  let models=[model];
  class FakeClient {
    llm={listLoaded:async()=>models};
    constructor() {opened++;}
    async [(Symbol as any).asyncDispose]() {closed++;}
  }
  require.cache[sdkPath]={exports:{LMStudioClient:FakeClient,Chat:{from:value=>value}}} as any;
  const runtime={baseUrl:'http://127.0.0.1:1234/v1',model:'fixture',modelMeta:{context_length:12000}};
  const loaded={models:[{type:'llm',key:'fixture',loaded_instances:[{id:'fixture',config:{context_length:12000}}]}]};
  try {
    assert.equal(await createCompositionTokenizer({...runtime,baseUrl:'https://example.invalid/v1'},loaded),null);
    assert.equal(opened,0,'unsupported providers receive no tokenizer traffic');
    const tokenizer=await createCompositionTokenizer(runtime,loaded);
    assert(tokenizer);assert.equal(await tokenizer.countText('abcdefgh'),2);
    assert.equal(await tokenizer.countText('abcdefgh'),2);assert.equal(countCalls,1,'same text is cached');
    const messages=[{role:'user',content:'hello'}];
    await tokenizer.countMessages(messages);await tokenizer.countMessages(messages);assert.equal(templateCalls,1);
    await tokenizer.close();await tokenizer.close();assert.equal(closed,1);
    const abort=new AbortController(),pending=await createCompositionTokenizer(runtime,loaded,abort.signal);
    hang=true;const counting=pending.countText('new');abort.abort();
    await assert.rejects(counting,/knowledge_canceled/);assert.equal(closed,2,'cancel disposes tokenizer connection');hang=false;
    models=[];assert.equal(await createCompositionTokenizer(runtime,loaded),null);assert.equal(closed,3,'missing loaded model does not auto-load');models=[model];
    const client=await createCompositionClient({protocolVersion:4,runtime:{...runtime,fetchImpl:async()=>new Response(JSON.stringify(loaded),{status:200})}});
    try {
      const payload={source:'A'.repeat(10000)};
      assert(!client.fits('review',payload),'byte bound does not fit the synthetic context');
      assert(await client.fitsAsync('review',payload),'actual chat tokens plus reserve do fit');
      const measured=await client.measureAsync(client.build('review',payload));assert.equal(measured.tokenCountMethod,'model-tokenizer');
      assert(measured.inputUpperBound+measured.outputTokens<measured.contextTokens);
    } finally {await client.close();}
    console.log(JSON.stringify({ok:true,suite:'composition-tokenizer',cases:6}));
  } finally {if (original) require.cache[sdkPath]=original;else delete require.cache[sdkPath];}
}
if (require.main===module) run().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
module.exports={run};
