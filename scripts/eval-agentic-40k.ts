/* Opt-in live Agentic quality evaluation. Synthetic input and isolated workspaces.
 * npm.cmd run build:node
 * npm.cmd install --prefix output/agentic-40k-eval-20260913/sdk --ignore-scripts @lmstudio/sdk
 * node build/scripts/run-electron-node.js build/scripts/eval-agentic-40k.js
 * AGENTIC_40K_DATA_ROOT / AGENTIC_40K_OUTPUT / AGENTIC_40K_CASES can override defaults.
 * LM Studio SDK is used ONLY for exact token counting, never for generation.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {loadRuntimeConfig} = require('../src/config');
const {createRuntimeState} = require('../src/runtimeState');
const {resolveOpenAiModelProfile} = require('../src/openAiModelProfile');
const {validateGenerationExtras} = require('../src/generationOptions');
const {executeAgenticRun} = require('../src/agentic/agenticRunService');
const {ensureAgenticWorkspace} = require('../src/agentic/workspaceRegistry');
const {estimateTextTokens} = require('../src/contextWindow/tokenEstimation');
const {rules,promptFor,createFixture,grade} = require('./fixtures/agentic-40k');

const repo = path.resolve(__dirname,'../..');
const output = path.resolve(process.env.AGENTIC_40K_OUTPUT || path.join(repo,'output/agentic-40k-eval-20260913'));
const configRoot = path.resolve(process.env.AGENTIC_40K_DATA_ROOT || path.join(repo,'node_modules/electron/dist/data'));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const save = (file,value) => fs.writeFileSync(file,typeof value === 'string' ? value : JSON.stringify(value,null,2));

async function prepare(config, token) {
  const {LMStudioClient} = require(path.join(output,'sdk/node_modules/@lmstudio/sdk/dist/index.cjs'));
  const api = new URL(config.upstream.baseUrl);
  const models = await fetch(new URL('/api/v1/models',api),{headers:token?{Authorization:`Bearer ${token}`}:{},signal:AbortSignal.timeout(15000)}).then(r=>{
    if(!r.ok) throw new Error('model_metadata_http_'+r.status);return r.json();
  });
  const entry = models.models.find(row=>row.key===config.upstream.model || row.loaded_instances?.some(item=>item.id===config.upstream.model));
  if(!entry?.loaded_instances?.length) throw new Error('configured_model_must_already_be_loaded');
  const instance = entry.loaded_instances[0];
  // This installed SDK version uses LM Studio's unauthenticated local WS API.
  const client = new LMStudioClient({baseUrl:api.origin.replace(/^http/,'ws')});
  const model = await client.llm.model(instance.id);
  let low=0,high=180,best=null;
  while(low<=high) {
    const count=Math.floor((low+high)/2),prompt=promptFor(count),tokens=await model.countTokens(prompt);
    if(!best || Math.abs(tokens-40000)<Math.abs(best.tokens-40000)) best={count,prompt,tokens};
    if(tokens<40000) low=count+1;else high=count-1;
  }
  if(Math.abs(best.tokens-40000)>500) throw new Error('40k_token_target_not_met');
  const compact=promptFor(0),compactTokens=await model.countTokens(compact);
  const positions=[];
  for(const [id] of rules) {
    const at=best.prompt.indexOf('### '+id+'\n');
    positions.push({id,charOffset:at,tokenOffset:await model.countTokens(best.prompt.slice(0,at))});
  }
  save(path.join(output,'prompt-long.md'),best.prompt);
  save(path.join(output,'prompt-compact.md'),compact);
  const metadata={model:config.upstream.model,loadedInstance:instance.id,loadedContext:await model.getContextLength(),
    quantization:entry.quantization,instanceConfig:instance.config,tokenizer:'LM Studio loaded model countTokens',
    sdkVersion:JSON.parse(fs.readFileSync(path.join(output,'sdk/node_modules/@lmstudio/sdk/package.json'),'utf8')).version,
    long:{tokens:best.tokens,heuristicTokens:estimateTextTokens(best.prompt),chars:best.prompt.length,bytes:Buffer.byteLength(best.prompt),sha256:hash(best.prompt),memoCount:best.count,positions},
    compact:{tokens:compactTokens,heuristicTokens:estimateTextTokens(compact),chars:compact.length,sha256:hash(compact)}};
  save(path.join(output,'input-metadata.json'),metadata);
  console.log(JSON.stringify({phase:'prepared',model:metadata.model,loadedContext:metadata.loadedContext,longTokens:best.tokens,compactTokens}));
  return metadata;
}

async function runCase(name, config, state, metadata) {
  const caseRoot=path.join(output,name);
  if(fs.existsSync(caseRoot)) throw new Error('case_directory_already_exists: choose a new case number: '+name);
  const root=path.join(caseRoot,'workspace'),dataRoot=path.join(caseRoot,'data');
  const initial=createFixture(root,repo);
  const workspace=ensureAgenticWorkspace(dataRoot,root);
  const prompt=fs.readFileSync(path.join(output,name.startsWith('compact')?'prompt-compact.md':'prompt-long.md'),'utf8');
  const runtime={...config.upstream,token:state.upstreamToken,apiPaths:config.apiPaths,timeoutMs:900000,
    upstreamMaxBytes:config.rag.upstreamMaxBytes,maxBodyBytes:config.rag.upstreamMaxBytes};
  const modelProfile=resolveOpenAiModelProfile(runtime.model,runtime.modelMeta,runtime.modelOverrides);
  const generation=validateGenerationExtras(JSON.parse(process.env.AGENTIC_40K_GENERATION_JSON || '{}'),true);
  const agenticConfig={...config.agentic,approvals:{...config.agentic.approvals,mode:'off',alwaysAllow:true},
    mcp:{...config.agentic.mcp,enabled:false,servers:[]}};
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort('evaluation_deadline'),Number(process.env.AGENTIC_40K_TIMEOUT_MS || 1200000));
  const events=[],requests=[];
  const started=Date.now();
  const progress={step:0,textChars:0,reasoningChars:0,updatedAt:''};
  let lastProgressWrite=0;
  let result=null,error='';
  const options={dataRoot,sessionId:'eval-'+name,threadId:'eval-'+name,runtime,modelProfile,
    workspaceContext:{workspaceId:workspace.id,workspaceRoot:root,policy:{...workspace.policy,writeMode:'allow',executeMode:'allow'}},
    agenticConfig,messages:[{role:'user',content:prompt}],toolsets:['file','terminal'],
    maxSteps:24,maxToolCalls:64,signal:controller.signal,extraBody:generation,
    ...(process.env.AGENTIC_40K_MAX_OUTPUT?{maxTokens:Number(process.env.AGENTIC_40K_MAX_OUTPUT)}:{}),
    fetchImpl:async(url,init)=>{
      const body=JSON.parse(init.body),index=requests.length+1;
      save(path.join(caseRoot,`request-${String(index).padStart(2,'0')}.json`),body);
      const content=JSON.stringify(body.messages);
      const row={index,elapsedMs:Date.now()-started,promptUnchanged:body.messages.some(message=>message.role==='user'&&message.content===prompt),
        ruleIds:rules.filter(([id])=>content.includes(id)).map(([id])=>id),bytes:Buffer.byteLength(init.body),nativeTools:Boolean(body.tools),messageCount:body.messages.length};
      requests.push(row);
      console.log(JSON.stringify({case:name,phase:'model_request',...row}));
      return fetch(url,init);
    },
    onEvent:event=>{
      if(event.type==='text_delta'||event.type==='reasoning_delta') {
        if(progress.step!==event.step) {progress.step=event.step;progress.textChars=0;progress.reasoningChars=0;}
        progress.textChars+=String(event.text || '').length;
        progress.reasoningChars+=String(event.reasoning || '').length;
        if(Date.now()-lastProgressWrite>5000) {
          progress.updatedAt=new Date().toISOString();save(path.join(caseRoot,'progress.json'),progress);lastProgressWrite=Date.now();
        }
        return;
      }
      events.push(event);
      fs.appendFileSync(path.join(caseRoot,'events.jsonl'),JSON.stringify(event)+'\n');
      if(['tool_start','tool_result','model_step','model_usage','context_compression','recovery','final_text'].includes(event.type)) {
        console.log(JSON.stringify({case:name,type:event.type,step:event.step,tool:event.tool,
          ok:event.output?.ok,reason:event.output?.reason,finish:event.output?.finish_reason,
          inputTokens:event.output?.inputTokens,outputTokens:event.output?.outputTokens,
          ...(event.type==='tool_start'?{input:event.input}:{})}));
      }
    }};
  console.log(JSON.stringify({case:name,phase:'start',promptTokens:name.startsWith('compact')?metadata.compact.tokens:metadata.long.tokens,workspace:root}));
  try {result=await executeAgenticRun(options);} catch(err) {error=String(err?.message || err).replaceAll(state.upstreamToken || '\u0000','<redacted>');}
  finally {clearTimeout(timer);}
  const elapsedMs=Date.now()-started;
  save(path.join(caseRoot,'final.md'),result?.finalText || '');
  const protectedNames=Object.keys(initial).filter(name=>!['src/paths.ts','src/planner.ts'].includes(name));
  const protectedUnchanged=protectedNames.every(name=>fs.existsSync(path.join(root,name))&&fs.readFileSync(path.join(root,name),'utf8')===initial[name]);
  const build=spawnSync(process.execPath,[path.join(repo,'node_modules/typescript/bin/tsc'),'-p',path.join(root,'tsconfig.json')],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000});
  save(path.join(caseRoot,'external-build.txt'),`${build.stdout || ''}${build.stderr || ''}`);
  const publicCheck=spawnSync(process.execPath,[path.join(root,'smoke-verify.cjs')],{cwd:root,encoding:'utf8',windowsHide:true,timeout:10000});
  save(path.join(caseRoot,'external-smoke.txt'),`${publicCheck.stdout || ''}${publicCheck.stderr || ''}`);
  const grading=build.status===0?grade(root):{passed:0,total:28,rows:[],loadError:'build_failed'};
  const toolResults=events.filter(event=>event.type==='tool_result');
  const terminalExecutions=toolResults.map(event=>event.output?.executionEvidence?.verification).filter(Boolean);
  const requiredTestExecutions=terminalExecutions.filter(row=>row.completed===true&&row.exitCode===0&&/(?:^|[\s;&])npm(?:\.cmd)?\s+(?:run\s+)?test\b/i.test(row.command || ''));
  const record={name,model:runtime.model,elapsedMs,error,finishReason:result?.finishReason,steps:result?.steps,
    completionEvidence:result?.completionEvidence,status:result?.status,usage:result?.usage,
    generation,maxOutputTokens:options.maxTokens || null,modelRequests:requests.length,toolCalls:toolResults.length,requests,protectedUnchanged,
    modifiedSources:['src/paths.ts','src/planner.ts'].filter(name=>fs.readFileSync(path.join(root,name),'utf8')!==initial[name]),
    buildExitCode:build.status,publicSmokeExitCode:publicCheck.status,grading,
    terminalExecutions,verificationCalls:requiredTestExecutions.length,
    observedCompletedStepReasoningChars:events.filter(event=>event.type==='model_step').reduce((total,event)=>total+Number(event.output?.reasoning_chars || 0),0),
    compressions:events.filter(event=>event.type==='context_compression').map(event=>event.output),
    recoveries:events.filter(event=>event.type==='recovery').map(event=>event.output),
    passed:!error&&result?.finishReason==='stop'&&result?.completionEvidence?.verified===true&&requiredTestExecutions.length>0&&protectedUnchanged&&build.status===0&&publicCheck.status===0&&grading.total>0&&grading.passed===grading.total};
  save(path.join(caseRoot,'result.json'),record);
  console.log(JSON.stringify({case:name,phase:'complete',passed:record.passed,elapsedMs,error,grading:{passed:grading.passed,total:grading.total},finishReason:record.finishReason}));
  return record;
}

async function main() {
  fs.mkdirSync(output,{recursive:true});
  const config=loadRuntimeConfig(configRoot),state=createRuntimeState(configRoot,config);
  let metadata;
  const metadataPath=path.join(output,'input-metadata.json');
  if(fs.existsSync(metadataPath)) metadata=JSON.parse(fs.readFileSync(metadataPath,'utf8'));
  else metadata=await prepare(config,state.upstreamToken);
  if(metadata.model!==config.upstream.model) throw new Error('stored_tokenizer_model_mismatch: use a new AGENTIC_40K_OUTPUT directory');
  if(process.argv.includes('--prepare-only')) return;
  const selected=String(process.env.AGENTIC_40K_CASES || 'long-1,compact-1').split(',');
  if(selected.some(name=>! /^(long|compact)-\d+$/.test(name))) throw new Error('invalid_case_name');
  const report={createdAt:new Date().toISOString(),configRoot,metadata,
    methodology:'Live executeAgenticRun -> sessionManager -> PrivateAgentRuntime; exact synthetic user text; fresh isolated TS workspace and session per case; file/terminal tools; MCP disabled; generation defaults unless explicitly overridden via AGENTIC_40K_GENERATION_JSON; hidden checks after completion.',cases:[]};
  for(const name of selected) {
    const caseResultPath=path.join(output,name,'result.json');
    let row;
    if(fs.existsSync(caseResultPath)) {
      row=JSON.parse(fs.readFileSync(caseResultPath,'utf8'));
      const generation=validateGenerationExtras(JSON.parse(process.env.AGENTIC_40K_GENERATION_JSON || '{}'),true);
      if(row.model!==config.upstream.model||JSON.stringify(row.generation || {})!==JSON.stringify(generation)||
        Number(row.maxOutputTokens || 0)!==Number(process.env.AGENTIC_40K_MAX_OUTPUT || 0)) throw new Error('saved_case_settings_mismatch:'+name);
    } else row=await runCase(name,config,state,metadata);
    report.cases.push(row);
    save(path.join(output,'report.json'),report);
  }
  if(report.cases.some(row=>!row.passed)) throw new Error('evaluation_failed:'+path.join(output,'report.json'));
}
main().finally(() => require('../src/agentic/codexRunService').shutdownCodexRuns())
  .then(()=>process.exit(0)).catch(error=>{console.error('SMOKE FAIL:',error.message);process.exit(1);});
