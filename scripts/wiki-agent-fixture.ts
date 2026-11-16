// Deterministic authoring transport. Exercises the production tools/checkpoints;
// it is not a substitute for a real model's translation or semantic judgment.
function createWikiAgentFixture(hooks:any={}) {
  return options=>require('../src/knowledge/wikiAgentRunner').composeWikisAgent({...options,
    createTransport:async ({signal,onModelRequest})=>({
      startThread:async()=> 'fixture-thread',
      close:async()=>{},
      runTurn:async ({input,onTool})=>{
        await hooks.beforeTurn?.({input,signal});
        let cursor=input.progress.nextCursor,index=input.progress.completedWikis.length;
        while (true) {
          onModelRequest();
          const read=await onTool('read_document',{target:'source',...(cursor ? {cursor} : {}),maxBytes:6000});
          if (!read.ok) throw new Error(read.error);
          if (read.text) {
            const result=await onTool('write_wiki',{draftId:'fixture-'+(++index),sequence:1,endCursor:read.endCursor,
              title:'Wiki '+index,tags:[],body:'## Wiki '+index+'\n\n'+read.text.replace(/^# /gm,'## '),final:true});
            if (!result.ok) throw new Error(result.error);
          }
          cursor=read.endCursor;
          if (read.eof) break;
        }
        const finished=await onTool('finish_wikis',{});
        if (!finished.ok) throw new Error(finished.error);
        return {status:'completed'};
      }
    })});
}
module.exports={createWikiAgentFixture};
