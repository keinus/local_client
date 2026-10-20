const {fail}=require('./contracts');

function tableCells(line) {
  const cells=[];
  let value='',escaped=false;
  for (const char of line.trim()) {
    if (char==='|' && !escaped) {cells.push(value.trim());value='';}
    else value+=char;
    escaped=char==='\\' && !escaped;
  }
  cells.push(value.trim());
  if(cells[0]==='') cells.shift();
  if(cells.at(-1)==='') cells.pop();
  return cells;
}
function validateRewriteMarkdown(body,source) {
  const lines=body.split(/\r?\n/),visible=[],errors=[];
  const originalSource=source.replace(/\r\n?/g,'\n');
  let fence='',literalSource=false,literalLines=[];
  for(const line of lines) {
    const marker=line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if(!fence && marker) {
      fence=marker[1];literalSource=line.slice(marker[0].length).trim()==='source';literalLines=[];
      visible.push('');continue;
    }
    if(fence) {
      if(marker && marker[1][0]===fence[0] && marker[1].length>=fence.length && !line.slice(marker[0].length).trim()) {
        if(literalSource) {
          const quoted=literalLines.join('\n');
          if((!quoted.trim() || !originalSource.includes(quoted)) && errors.length<8) errors.push('A source fence is not an unchanged contiguous source block. Copy its original text, values and symbols exactly; only CRLF/LF differences are allowed');
        }
        fence='';literalSource=false;
      } else if(literalSource) literalLines.push(line);
      visible.push('');continue;
    }
    visible.push(line);
  }
  if(fence && literalSource) errors.push('Close the source fence so its literal content can be verified');
  const tableErrors=[];
  for(let i=1;i<visible.length;i++) {
    const separator=tableCells(visible[i]);
    if(!visible[i].includes('|') || !visible[i-1].includes('|') || !separator.length || !separator.every(cell=>/^:?-+:?$/.test(cell))) continue;
    const width=tableCells(visible[i-1]).length;
    const mismatches=new Set();
    for(let row=i;row<visible.length && visible[row].includes('|') && visible[row].trim();row++) {
      const actual=tableCells(visible[row]).length;
      if(actual!==width) mismatches.add(actual);
    }
    if(mismatches.size && tableErrors.length<8) tableErrors.push('line '+i+': '+width+' header cells, other rows have '+[...mismatches].join('/')+' cells');
  }
  if(tableErrors.length) errors.push('Mismatched table widths ('+tableErrors.join('; ')+
    '). Preserve ALL source cells with matching header/separator/body widths; never trim excess cells. If structure is ambiguous, keep the exact source table in a source fence with a Korean uncertainty note');
  // Check inline Markdown image targets outside fenced source examples.
  // A caption or an ordinary link in the source is not an image destination.
  // Compare image syntax, not arbitrary source substrings such as "Figure".
  const prose=visible.join('\n');
  // JSON accepts \t, \b, \f and \r as control escapes. A model can therefore
  // return valid JSON while silently turning common TeX commands into controls.
  // Report the corruption; never guess and replace mathematical source content.
  // Only inspect explicit math, so ordinary tab-separated prose is not rejected.
  // This is a targeted escape check, not a mathematical correctness validator.
  const math=[...prose.matchAll(/\$\$[\s\S]*?\$\$|(?<!\\)\$(?!\$)[^\n]*?(?<!\\)\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)/g)].map(match=>match[0]).join('\n');
  const corruptMath=[...math.matchAll(/(?:\t(?:ext(?:bf|rm|tt)?|imes|heta|au)|\u0008(?:eta|egin)|\f(?:rac)|\r(?:ho|ight))\b/g)]
    .filter(match=>!source.includes(match[0]));
  if(corruptMath.length) errors.push('Possible JSON escape corruption in a TeX command: '+JSON.stringify(corruptMath[0][0])+
    '. Escape each mathematical backslash twice in JSON (for example "\\\\text"); do not emit a tab followed by "ext"');
  const imageTargets=value=>[...value.matchAll(/!\[[^\]\r\n]*\]\(\s*<?([^)\s>]+)>?/g)].map(match=>match[1]);
  const sourceTargets=new Set(imageTargets(source));
  const unknown=new Set();
  for(const target of imageTargets(prose)) if(!sourceTargets.has(target)) unknown.add(target);
  if(unknown.size) errors.push('Image target is absent from the supplied source image links: '+[...unknown].slice(0,3).map(value=>String(value).slice(0,100)).join(', ')+
    '. Remove invented image URLs/placeholders, preserving the full translated caption as ordinary text');
  if(errors.length) fail('knowledge_invalid_composition_json',errors.join('; '));
}
module.exports={validateRewriteMarkdown,tableCells};
