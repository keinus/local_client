// Short request-local references reduce copying errors without changing stored
// source identities or applying fuzzy matches to a model's response.
const REFERENCE_KEYS=new Set(['id','parentId','targetId','elementId','primaryIds','contextIds','relatedIds','readIds','sourceIds']);
const ELEMENT_ID=/^[ef]_[0-9a-f]{20}$/;
function createCompositionReferences(payload) {
  const reserved=new Set<string>(),sourceIds=new Set<string>();
  function collect(value,key='') {
    if (Array.isArray(value)) {value.forEach((item) => collect(item,key));return;}
    if (value && typeof value==='object') {for (const [name,item] of Object.entries(value)) collect(item,name);return;}
    if (typeof value==='string') {
      for (const match of value.matchAll(/\{\{source:([^}]+)\}\}/g)) reserved.add(match[1]);
      if (REFERENCE_KEYS.has(key)) {reserved.add(value);if (ELEMENT_ID.test(value)) sourceIds.add(value);}
    }
  }
  collect(payload);
  const toAlias=new Map<string,string>(),toSource=new Map<string,string>();let ordinal=0;
  for (const id of sourceIds) {
    let alias;do {alias='r'+(++ordinal);} while (reserved.has(alias));
    toAlias.set(id,alias);toSource.set(alias,id);
  }
  const markers=(text,map) => text.replace(/\{\{source:([^}]+)\}\}/g,(token,id) => map.has(id) ? '{{source:'+map.get(id)+'}}' : token);
  function transform(value,map,key='',decodeBody=false) {
    if (Array.isArray(value)) return value.map((item) => transform(item,map,key,decodeBody));
    if (value && typeof value==='object') return Object.fromEntries(Object.entries(value).map(([name,item]) => [name,transform(item,map,name,decodeBody)]));
    if (typeof value!=='string') return value;
    if (REFERENCE_KEYS.has(key)) return map.get(value) || value;
    if (key==='token' || decodeBody && key==='body') return markers(value,map);
    // Source text, quotes, captions, titles and prose remain byte-for-byte intact.
    return value;
  }
  return {
    encode:(value) => transform(value,toAlias),
    decode:(value,decodeBody=false) => transform(value,toSource,'',decodeBody),
    correction:(value) => markers(value,toAlias).replace(/\bFor (e_[0-9a-f]{20}),/g,(text,id) => toAlias.has(id) ? 'For '+toAlias.get(id)+',' : text),
    mapping:Object.fromEntries(toSource)
  };
}
module.exports={createCompositionReferences};
