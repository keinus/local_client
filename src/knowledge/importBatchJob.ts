// Compatibility entry point for callers of the old folder-import job. The job
// now prepares reviewed drafts through the shared generator, never direct saves.
function startImportBatchJob({jobs,imports},input) {
  const jobId=jobs.startJob('wiki_import',input);
  jobs.setStatus(jobId,'running','',{phase:'capturing',progress:{current:0,total:0,unit:'documents'}});
  setImmediate(async()=>{
    let active='';
    const timer=setInterval(()=>{
      if(jobs.isCancelRequested(jobId) && active)void imports.cancelImport({sessionId:active}).catch(()=>{});
    },250);
    const results=[];
    try {
      const staged=await imports.stageSources({requestId:jobId,kind:'folder',path:input.folderPath,collectionPath:input.collectionPath});
      for(const [index,row] of staged.sessions.entries()) {
        if(jobs.isCancelRequested(jobId))break;
        active=row.id;
        const session=await imports.getImport({sessionId:active});
        jobs.setStatus(jobId,'running','',{phase:'generating',progress:{current:index,total:staged.sessions.length,unit:'documents'},meta:{current_session_id:active}});
        const result=await imports.generateImport({sessionId:active,expectedRevision:session.revision});
        results.push({id:result.id,state:result.state,title:result.title});
        active='';
      }
      jobs.setResult(jobId,{batchId:staged.batchId,sessions:results,sessionIds:staged.sessions.map(row=>row.id),
        stats:{scanned:staged.sessions.length,generated:results.filter(row=>row.state==='reviewing').length,needsInput:results.filter(row=>row.state==='input_review').length}});
      jobs.setStatus(jobId,jobs.isCancelRequested(jobId)?'canceled':'completed','',{phase:jobs.isCancelRequested(jobId)?'canceled':'drafts_ready',
        progress:{current:results.length,total:staged.sessions.length,unit:'documents'},meta:{session_ids:staged.sessions.map(row=>row.id)}});
    } catch(error) {
      jobs.setStatus(jobId,jobs.isCancelRequested(jobId)?'canceled':'failed',String(error.message || error),{phase:'drafts_preserved',meta:{session_ids:results.map(row=>row.id),current_session_id:active}});
    } finally {clearInterval(timer);}
  });
  return {job_id:jobId};
}
module.exports={startImportBatchJob};
