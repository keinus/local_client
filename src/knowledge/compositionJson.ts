// Recover only escapes that JSON does not define. This preserves a literal
// backslash (common in TeX) without guessing at already-valid control escapes.
function parseCompositionJson(text) {
  try {return {value:JSON.parse(text),repairedEscapes:0};} catch {}
  let repaired='',inString=false,repairedEscapes=0;
  for(let index=0;index<text.length;index++) {
    const char=text[index];
    if(char==='"')inString=!inString;
    if(inString && char==='\\') {
      const next=text[index+1];
      if(next===undefined)throw new SyntaxError('Unterminated JSON escape');
      if(!/["\\/bfnrtu]/.test(next)) {repaired+='\\';repairedEscapes++;}
      repaired+=char+next;index++;continue;
    }
    repaired+=char;
  }
  if(!repairedEscapes)throw new SyntaxError('Invalid composition JSON');
  return {value:JSON.parse(repaired),repairedEscapes};
}
module.exports={parseCompositionJson};
