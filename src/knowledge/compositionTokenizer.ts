const {hash,checkAbort}=require('./contracts');
const {lmStudioModelsUrl,loadedModelContext}=require('../lmStudioContext');

// Tokenization is a utility RPC, not a generation. Never load a model or send
// source text to a different provider when the configured tokenizer is absent.
async function createCompositionTokenizer(runtime,loaded,signal) {
  const ids=loadedModelContext(loaded,runtime.model)?.instanceIds;
  if (!lmStudioModelsUrl(runtime) || !ids?.length) return null;
  const {LMStudioClient,Chat}=require('@lmstudio/sdk');
  const url=new URL(lmStudioModelsUrl(runtime));
  url.pathname=url.pathname.replace(/\/api\/v1\/models$/,'');
  url.protocol=url.protocol==='https:' ? 'wss:' : 'ws:';
  const sdk=new LMStudioClient({baseUrl:url.toString().replace(/\/$/,''),
    ...(runtime.token?.startsWith('sk-lm-') ? {apiToken:runtime.token} : {}),
    logger:{debug:()=>{},info:()=>{},warn:()=>{},error:()=>{}}});
  let closed=false;
  const cache=new Map();
  async function close() {
    if (closed) return;
    closed=true;cache.clear();await sdk[(Symbol as any).asyncDispose]();
  }
  async function bounded(work) {
    checkAbort(signal);
    if (closed) throw new Error('knowledge_tokenizer_unavailable');
    let timer,onAbort;
    try {
      return await Promise.race([work(),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(new Error('knowledge_tokenizer_timeout')),5000);
        onAbort=()=>reject(new Error('knowledge_canceled'));
        signal?.addEventListener('abort',onAbort,{once:true});
      })]);
    } catch(error) {await close();checkAbort(signal);throw error;}
    finally {clearTimeout(timer);signal?.removeEventListener('abort',onAbort);}
  }
  try {
    const models:any=await bounded(()=>sdk.llm.listLoaded());
    // If a key routes to several instances, require the same model file.
    const candidates=models.filter(model=>ids.includes(model.identifier));
    if (candidates.length!==ids.length || new Set(candidates.map(model=>model.path)).size!==1) {await close();return null;}
    const model=candidates[0];
    const identity={provider:'lmstudio',model:runtime.model,modelPath:model.path,endpointHash:hash(runtime.baseUrl)};
    async function count(value,messages=false) {
      const key=hash(JSON.stringify([messages,value]));
      if (cache.has(key)) return cache.get(key);
      const count:any=await bounded(async()=>model.countTokens(messages ? await model.applyPromptTemplate(Chat.from(value)) : value));
      if (!Number.isSafeInteger(count) || count<0) {await close();throw new Error('knowledge_invalid_token_count');}
      if (cache.size>=256) cache.clear();
      cache.set(key,count);return count;
    }
    return {identity,countText:value=>count(value),countMessages:value=>count(value,true),close};
  } catch(error) {await close();checkAbort(signal);return null;}
}
module.exports={createCompositionTokenizer};
