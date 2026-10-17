const text={type:'string'};
const array=(items) => ({type:'array',items});
const object=(properties) => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const choice=(values) => ({type:'string',enum:values});
const ids=array(text);
function compositionV3Schema(stage) {
  let schema;
  if (stage==='structure') schema=object({elements:array(object({id:text,kind:choice(require('./documentElements').KINDS),parentId:{type:['string','null']},relatedIds:ids,uncertain:{type:'boolean'}})),questions:array(object({question:text,expectedAnswer:text,sourceIds:ids}))});
  else if (stage==='plan') schema=object({pages:array(object({title:text,purpose:text,headings:ids,primaryIds:ids,contextIds:ids})),readIds:ids,searchQueries:ids});
  else if (stage==='boundary') schema=object({merge:{type:'boolean'},reason:text});
  else if (stage==='write' || stage==='repair') schema=object({body:text});
  else if (stage==='source_analysis') schema=object({elements:array(object({id:text,facts:array(object({statement:text,sourceQuote:text}))}))});
  else if (stage==='checklist_review') schema=object({elements:array(object({id:text,status:choice(['complete','incomplete','uncertain']),reason:text,missing:array(object({statement:text,sourceQuote:text}))})),facts:array(object({id:text,status:choice(['supported','changed','uncertain']),reason:text}))});
  else if (stage==='audit') schema=object({coverage:array(object({id:text,facts:array(object({id:text,wikiUnitIds:ids,reason:text,status:choice(['covered','partial','changed','uncertain'])})),reason:text,status:choice(['covered','partial','changed','uncertain'])})),support:array(object({id:text,sourceIds:ids,reason:text,status:choice(['supported','unsupported','uncertain'])}))});
  else if (stage==='editorial') schema=object({status:choice(['clear','issues','uncertain']),issues:array(object({field:choice(['title','summary','body']),unitId:text,reason:text}))});
  else if (stage==='independent') schema=object({answers:array(object({id:text,answer:text,wikiQuote:text})),issues:array(object({quote:text,reason:text}))});
  else if (stage==='answers') schema=object({results:array(object({id:text,status:choice(['answered','missing','changed','uncertain']),reason:text}))});
  else if (stage==='metadata') schema=object({title:text,summary:text,tags:ids});
  else if (stage==='metadata_audit') schema=object({status:choice(['supported','unsupported','uncertain'])});
  else throw new Error('knowledge_invalid_composition_stage');
  return {type:'json_schema',json_schema:{name:'wiki_v3_'+stage,strict:true,schema}};
}
module.exports={compositionV3Schema};
