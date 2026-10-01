const string={type:'string'};
const integer={type:'integer'};
const array=(items) => ({type:'array',items});
const object=(properties) => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const range=object({first:integer,last:integer});
const evidence=array(object({sourceBlock:integer,quote:string}));
function boundaryReview(payload) {
  const reviews=payload.boundariesToReview.map(at=>{
    const side=(before)=>object({
      sourceBlock:{type:'integer',enum:payload.boundaryEvidence.filter(([ordinal])=>before ? ordinal<at : ordinal>=at).map(([ordinal])=>ordinal)},
      quote:string
    });
    return object({at:{type:'integer',enum:[at]},decision:{type:'string',enum:['keep','move']},reason:string,
      evidence:object({before:side(true),after:side(false)})});
  });
  return reviews.length===1 ? reviews[0] : {anyOf:reviews};
}

function compositionSchema(kind, payload) {
  let schema;
  if (kind==='read') schema=object({first:{type:'integer',enum:[payload.first]},last:{type:'integer',enum:[payload.last]},notes:string});
  else if (kind==='plan') schema=object({
    ...(payload.boundariesToReview?.length ? {boundaryReviews:array(boundaryReview(payload))} : {}),
    pages:array(object({title:string,summary:string,tags:array(string),reason:string,sourceRanges:array(range)})),
    excludedSources:array(object({first:integer,last:integer,reason:string})),imageIds:array(string),
    documentContext:object({evidence})
  });
  else if (kind==='outline') schema=object({
    ...(payload.boundariesToReview?.length ? {boundaryReviews:array(boundaryReview(payload))} : {}),
    sections:array(object({title:string,sourceRanges:array(range)}))
  });
  else if (kind==='review') schema=object({edits:array(object({before:string,after:string,reason:string,evidence})),uncertainties:array(string)});
  else if (kind==='judge') schema=object({decisions:array(object({id:integer,decision:{type:'string',enum:['accept','reject','uncertain']},reason:string}))});
  else if (kind==='metadata') schema=object({title:string,summary:string,tags:array(string),evidence});
  else schema=object({body:string,uncertainties:array(string)});
  return {type:'json_schema',json_schema:{name:'wiki_'+kind,strict:true,schema}};
}
module.exports={compositionSchema};
