const assert=require('node:assert/strict');
const {parseCompositionJson}=require('../src/knowledge/compositionJson');
const {validateRewriteMarkdown}=require('../src/knowledge/rewriteValidation');
const {createCompositionClient}=require('../src/knowledge/compositionClient');
async function run() {
  const invalid=String.raw`{"body":"$ \ell + \alpha $","tags":[]}`;
  const recovered=parseCompositionJson(invalid);
  assert.equal(recovered.repairedEscapes,2);
  assert.equal(recovered.value.body,String.raw`$ \ell + \alpha $`);
  const valid=JSON.stringify({body:String.raw`$ \ell + \alpha $`});
  assert.equal(parseCompositionJson(valid).repairedEscapes,0);
  assert.equal(parseCompositionJson(valid).value.body,recovered.value.body);
  assert.equal(parseCompositionJson(String.raw`{"body":"a\nb\tc"}`).value.body,'a\nb\tc');
  const controls=parseCompositionJson(String.raw`{"body":"$\text{x}$"}`).value.body;
  assert.throws(()=>validateRewriteMarkdown(controls,''),/escape corruption/);
  for(const value of [String.raw`{"body":"\ell`,String.raw`{"body":"\uXYZ1"}`,String.raw`{"body":"\ell",}`,String.raw`{"body":"a "b" \ell"}`]) {
    assert.throws(()=>parseCompositionJson(value));
  }
  let calls=0;
  const runtime={baseUrl:'http://127.0.0.1:1/v1',model:'fixture',modelMeta:{context_length:100000,max_output_tokens:20000},
    fetchImpl:async(url,init)=>{
      if(init?.method!=='POST')return new Response(JSON.stringify({data:[]}));
      calls++;
      return new Response(JSON.stringify({choices:[{message:{content:invalid},finish_reason:'stop'}]}));
    }};
  const client=await createCompositionClient({runtime,protocolVersion:4});
  try {
    const result=await client.request('escape','write',{source:'formula',unit:{title:'수식'}},value=>{
      validateRewriteMarkdown(value.body,'');return value;
    });
    assert.equal(result.body,recovered.value.body);
    assert.equal(calls,1,'lossless JSON repair must not call the model again');
    assert.equal(client.audit[0].repairedJsonEscapes,2);
  } finally {await client.close();}
  console.log('SMOKE PASS: composition JSON literal escape recovery');
}
run().catch(error=>{console.error('SMOKE FAIL:',error);process.exitCode=1;});
