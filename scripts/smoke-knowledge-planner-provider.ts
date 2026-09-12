const assert = require('node:assert/strict');
const {documentIr} = require('../src/knowledge/documentIr');
const {semanticSplitPlan} = require('../src/knowledge/semanticSplitPlanner');

async function main() {
  const body = Array.from({length:48},(_,i)=>'Paragraph '+i+' explains an independent rule.\n\n').join('');
  const ir = documentIr(body);
  for (const rejectedStatus of [400,422]) {
    const formats = [];
    const runtime = {baseUrl:'http://127.0.0.1:1/v1',model:'gpt-4.1',fetchImpl:async (_url,options)=>{
      const request = JSON.parse(options.body);
      formats.push(request.response_format || null);
      if (request.response_format) return new Response(JSON.stringify({error:"'response_format.type' must be 'json_schema' or 'text'"}),{status:rejectedStatus});
      const input = JSON.parse(request.messages.at(-1).content);
      const plan = {schemaVersion:1,windowId:input.windowId,sections:[{
        title:'Rule group',summary:'Rules from the source.',tags:[],
        startBlockId:input.core[0].id,endBlockId:input.core.at(-1).id
      }]};
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(plan)},finish_reason:'stop'}]}),{status:200});
    }};
    const result = await semanticSplitPlan({body,ir,runtime});
    assert.deepEqual(formats[0],{type:'json_object'});
    assert.ok(formats.length>=3,'multiple windows exercised');
    assert.ok(formats.slice(1).every(value=>value===null),'unsupported format stays disabled for later windows');
    assert.equal(result.sections[0].first,0);
    assert.equal(result.sections.at(-1).last,ir.blocks.length-1);
    assert.equal(result.calls,formats.length,'failed request counts against budget');
  }
  for (const status of [400,401]) {
    let calls = 0;
    const runtime = {baseUrl:'http://127.0.0.1:1/v1',model:'gpt-4.1',fetchImpl:async()=>{
      calls++;
      return new Response(JSON.stringify({error:'unrelated provider failure'}),{status});
    }};
    await assert.rejects(semanticSplitPlan({body,ir,runtime}),new RegExp('knowledge_llm_http_'+status));
    assert.equal(calls,1,'unrelated failure must not retry without format');
  }
  console.log(JSON.stringify({ok:true,suite:'knowledge-planner-provider'}));
}
main().catch(error=>{console.error('SMOKE FAIL:',error.stack||error);process.exitCode=1;});
