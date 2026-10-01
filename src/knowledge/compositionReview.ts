const {boundedText,fail} = require('./contracts');

// PDF text can contain NUL layout separators as well as line/page whitespace.
// Normalize those separators only; words, punctuation and literal "\\0" stay intact.
const normalizeQuote = (text) => text.replace(/[\s\u0000]+/gu,' ').trim();
function retainDocumentContext(previous, current) {
  const evidence=[...new Map([...previous.evidence,...current.evidence].map(item => [item.sourceBlock+':'+normalizeQuote(item.quote),item])).values()];
  const text=boundedText(evidence.map(item => item.quote).join('\n'),6000,'document_context');
  if (evidence.length>20) fail('knowledge_document_context');
  return {text,evidence};
}
function validateEvidence(evidence, rows) {
  if (!Array.isArray(evidence) || !evidence.length || evidence.length>20) fail('knowledge_review_evidence','Include evidence [{sourceBlock,quote}] quoting the supplied original exactly.');
  const source=new Map(rows);
  return evidence.map(({sourceBlock,quote}) => {
    const text=boundedText(quote,6000,'source_quote');
    if (!Number.isSafeInteger(sourceBlock) || !source.has(sourceBlock) || !normalizeQuote(text) ||
        !normalizeQuote(source.get(sourceBlock)).includes(normalizeQuote(text)))
      fail('knowledge_review_quote_mismatch','Quote must occur in original block '+sourceBlock+'. Actual block: '+JSON.stringify(source.get(sourceBlock) || '').slice(0,800)+
        '. Quote a shorter exact substring if you cannot reproduce a character; never substitute it.');
    return {sourceBlock,quote:text};
  });
}

function validateBoundaryEvidence(review, at, original) {
  const raw=review.evidence;
  const boundaryError=() => fail('knowledge_boundary_evidence',
    'Boundary at='+at+' is BEFORE block '+at+', the first block on the right. Return evidence as {before:{sourceBlock,quote},after:{sourceBlock,quote}}. '+
    'before must cite sourceBlock < '+at+' from '+JSON.stringify(original.filter(([ordinal])=>ordinal<at).map(([ordinal])=>ordinal))+'; '+
    'after must cite sourceBlock >= '+at+' from '+JSON.stringify(original.filter(([ordinal])=>ordinal>=at).map(([ordinal])=>ordinal))+'. '+
    'Use exact original quotes for BOTH sides of the requested boundary, even when moving it.');
  // Accept validated audits saved with the earlier flat evidence format.
  const legacy=Array.isArray(raw);
  if (!legacy && (!raw || typeof raw.before!=='object' || !raw.before || typeof raw.after!=='object' || !raw.after)) boundaryError();
  const evidence=validateEvidence(legacy ? raw : [raw.before,raw.after],original);
  if (!evidence.some(item=>item.sourceBlock<at) || !evidence.some(item=>item.sourceBlock>=at) ||
      !legacy && (raw.before.sourceBlock>=at || raw.after.sourceBlock<at)) boundaryError();
  return evidence;
}

function validateEdits(value, body, original) {
  if (!value || Object.keys(value).some(key => !['edits','uncertainties'].includes(key)) ||
      !Array.isArray(value.edits) || value.edits.length>30 || !Array.isArray(value.uncertainties) || value.uncertainties.length>100)
    fail('knowledge_source_review_required','Return edits and uncertainties only; never a replacement body.');
  const edits=value.edits.map((edit,index) => {
    const record: any={id:index,before:boundedText(edit.before,12000,'edit_before'),after:boundedText(edit.after,12000,'edit_after'),
      reason:boundedText(edit.reason,2400,'edit_reason'),evidence:edit.evidence,status:'proposed'};
    try {
      record.evidence=validateEvidence(edit.evidence,original);
      const start=body.indexOf(record.before);
      if (!record.before || start<0 || body.indexOf(record.before,start+1)>=0 || record.before===record.after || !record.reason.trim())
        fail('knowledge_review_anchor','Use an exact, unique nonempty span of previousBody.');
      record.start=start;record.end=start+record.before.length;
    } catch(error) {record.status='rejected';record.validationError=String(error.code || error.message);}
    return record;
  });
  // Reject both conflicting proposals rather than choosing an arbitrary order.
  const proposed=edits.filter(edit => edit.status==='proposed');
  for (const edit of proposed) if (proposed.some(other => other!==edit && edit.start<other.end && other.start<edit.end)) {
    edit.status='rejected';edit.validationError='knowledge_review_overlapping_edits';
  }
  return {edits,uncertainties:value.uncertainties.map(text => boundedText(text,2400,'uncertainty'))};
}

function validateDecisions(value, edits) {
  if (!Array.isArray(value?.decisions) || value.decisions.length!==edits.length) fail('knowledge_review_decisions');
  const pending=new Set(edits.map(edit => edit.id));
  return {decisions:value.decisions.map(({id,decision,reason}) => {
    if (!pending.delete(id) || !['accept','reject','uncertain'].includes(decision) || typeof reason!=='string' || !reason.trim())
      fail('knowledge_review_decisions');
    return {id,decision,reason:boundedText(reason,2400,'decision_reason')};
  })};
}

async function reviewSection({request,base,initial,validateBody,key,phase,fits}: any) {
  const review=await request('section-review-'+key,'review',{
    sourceTitle:base.sourceTitle,documentContext:base.documentContext,original:base.original,
    previousBody:initial.body,previousUncertainties:initial.uncertainties
  },value => validateEdits(value,initial.body,[...(base.documentContext?.evidence || []).map(({sourceBlock,quote}) => [sourceBlock,quote]),...base.original]),'원문 대조'+phase);
  const proposed=review.edits.filter(edit => edit.status==='proposed');
  if (proposed.length) {
    const judgeBase={sourceTitle:base.sourceTitle,documentContext:base.documentContext,original:base.original,previousBody:initial.body};
    const batches=[];let batch=[];
    for (const edit of proposed) {
      if (batch.length && !fits({...judgeBase,edits:[...batch,edit]},'judge')) {batches.push(batch);batch=[];}
      batch.push(edit);
    }
    if (batch.length) batches.push(batch);
    for (let i=0;i<batches.length;i++) {
      const edits=batches[i],payload={...judgeBase,edits};
      if (!fits(payload,'judge')) {
        for (const edit of edits) {edit.status='uncertain';edit.validationError='knowledge_review_input_limit';}
        continue;
      }
      const decisions=await request('section-judge-'+key+'-'+i,'judge',payload,value => validateDecisions(value,edits),'수정 근거 검증'+phase);
      for (const decision of decisions.decisions) {
        const edit=edits.find(edit => edit.id===decision.id);
        edit.status=decision.decision==='accept'?'accepted':decision.decision==='reject'?'rejected':'uncertain';
        edit.decisionReason=decision.reason;
      }
    }
  }
  let body=initial.body;
  const accepted=review.edits.filter(edit => edit.status==='accepted').sort((a,b) => b.start-a.start);
  for (const edit of accepted) body=body.slice(0,edit.start)+edit.after+body.slice(edit.end);
  const uncertainties=[...new Set([...initial.uncertainties,...review.uncertainties])];
  try {validateBody({body,uncertainties});}
  catch(error) {
    body=initial.body;
    for (const edit of accepted) {edit.status='rejected';edit.validationError=String(error.code || error.message);}
  }
  for (const edit of review.edits.filter(edit => edit.status!=='accepted'))
    uncertainties.push('자동 수정 보류: '+edit.reason+' ('+(edit.decisionReason || edit.validationError)+')');
  return {body,uncertainties,findings:review.edits};
}
async function finalizeMetadata({request,fits,parts,documentContext,sourceTitle,key}: any) {
  let rows=parts.map((part,index) => [index,part.body]);
  const metadataAudit=[];
  for (let level=0;level<4;level++) {
    const batches=[];let batch=[];
    for (const row of rows) {
      if (batch.length && !fits({sourceTitle,documentContext,sections:[...batch,row]},'metadata')) {batches.push(batch);batch=[];}
      batch.push(row);
    }
    if (batch.length) batches.push(batch);
    const descriptions=[];
    for (let i=0;i<batches.length;i++) {
      const sections=batches[i],payload={sourceTitle,documentContext,sections};
      if (!fits(payload,'metadata')) fail('knowledge_metadata_context');
      descriptions.push(await request('metadata-'+key+'-'+level+'-'+i,'metadata',payload,value => {
        const title=boundedText(value?.title,600,'title').trim(),summary=boundedText(value?.summary,2400,'summary').trim();
        if (!title || !summary || !Array.isArray(value.tags) || value.tags.length>20) fail('knowledge_metadata');
        return {title,summary,tags:value.tags.map(tag => boundedText(tag,160,'tag')),
          evidence:validateEvidence(value.evidence,[[-1,documentContext.text],...sections])};
      },'완성 본문 제목·요약 검토'));
    }
    metadataAudit.push({level,descriptions});
    if (descriptions.length===1) {
      const {title,summary,tags}=descriptions[0];
      return {title,summary,tags,metadataAudit};
    }
    rows=descriptions.map((item,index) => [index,item.title+'\n'+item.summary+'\n'+item.evidence.map(({quote}) => quote).join('\n')]);
  }
  fail('knowledge_metadata_context');
}
module.exports={validateEvidence,validateEdits,validateDecisions,reviewSection,finalizeMetadata,retainDocumentContext,validateBoundaryEvidence};
