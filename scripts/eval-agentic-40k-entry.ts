// Read-only regression diagnostic of the actual desktop IPC input path.
// The handler is extracted from source; execution stops immediately after the
// prompt normalization, before touching a workspace, model, settings, or provider.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const assert = require('node:assert/strict');
const {asObject,asString} = require('../src/ipc/payload');

async function main() {
  const repo=path.resolve(__dirname,'../..');
  const output=path.resolve(process.env.AGENTIC_40K_OUTPUT || path.join(repo,'output/agentic-40k-eval-20260913'));
  const source=ts.createSourceFile('ipc.ts',fs.readFileSync(path.join(repo,'src/ipc.ts'),'utf8'),ts.ScriptTarget.ES2022,true);
  let handler, normalizePart;
  function visit(node) {
    if(ts.isCallExpression(node)&&node.expression.getText(source)==='ipcMain.handle'&&node.arguments[0]?.text==='agentic:start-run') handler=node.arguments[1];
    if(ts.isFunctionDeclaration(node)&&node.name?.text==='normalizeAgenticUserContentPart') normalizePart=node;
    ts.forEachChild(node,visit);
  }
  visit(source);
  assert(handler,'desktop start handler missing');
  const compiled=ts.transpileModule('const entry = '+handler.getText(source)+'; entry;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const fn=vm.runInNewContext(compiled,{asObject,asString,resolveAgenticCommand:()=>{throw new Error('passed_prompt_normalization');}});
  const long=fs.readFileSync(path.join(output,'prompt-long.md'),'utf8');
  const compact=fs.readFileSync(path.join(output,'prompt-compact.md'),'utf8');
  const cases=[];
  for(const [name,prompt] of [['boundary-20000','x'.repeat(20000)],['boundary-20001','x'.repeat(20001)],['compact',compact],['long-40k',long]]) {
    let outcome='unexpected_accept';
    try {await fn({}, {workspaceId:'fixture',prompt,userContent:prompt});} catch(error) {outcome=error.message;}
    cases.push({name,chars:prompt.length,outcome});
  }
  for(const test of cases) assert.equal(test.outcome,'passed_prompt_normalization');
  assert(normalizePart,'desktop user content normalizer missing');
  const partCode=ts.transpileModule(normalizePart.getText(source)+'; normalizeAgenticUserContentPart;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const partFn=vm.runInNewContext(partCode,{});
  const normalized=partFn({type:'text',text:long},{});
  const remainingRules=Array.from({length:18},(_,i)=>'R'+String(i+1).padStart(2,'0')).filter(id=>normalized.text.includes('### '+id+'\n'));
  assert.equal(normalized.text,long);
  assert.equal(remainingRules.length,18);
  const result={createdAt:new Date().toISOString(),method:'Execute actual extracted agentic:start-run handler with real payload helpers; stop after prompt normalization. Execute actual text-part normalizer separately.',
    modelInvoked:false,source:'src/ipc.ts',handlerLine:source.getLineAndCharacterOfPosition(handler.getStart(source)).line+1,cases,
    textPart:{inputChars:long.length,outputChars:normalized.text.length,silentlyTruncated:false,remainingRules}};
  fs.writeFileSync(path.join(output,'desktop-entry-after-fix.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
}
main().catch(error=>{console.error('SMOKE FAIL:',error.message);process.exitCode=1;});
