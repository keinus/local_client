const assert = require('node:assert/strict');
const {documentIr, sliceBlocks} = require('../src/knowledge/documentIr');
const {automaticWikiSizing, automaticWikiSections} = require('../src/knowledge/autoWikiPolicy');

async function main() {
  // Existing snapshots/legacy drafts retain this transport policy. The live
  // automatic path below delegates final organization and writing to the LLM.
  assert.equal(automaticWikiSizing('한'.repeat(2400)).split,false);
  assert.equal(automaticWikiSizing('한'.repeat(2401)).split,true);
  assert.equal(automaticWikiSizing('a'.repeat(7200)).split,false);
  assert.equal(automaticWikiSizing('a'.repeat(7201)).split,true);
  assert.equal(automaticWikiSizing('a'.repeat(1001),1000).split,true,'page character ceiling overrides token target');
  for (const body of ['문장과 emoji 🧪를 보존합니다. '.repeat(3000), '🧪'.repeat(10000), '공백없는한국어'.repeat(2000)]) {
    const ir = documentIr(body,{splitLongProse:true});
    const sections = automaticWikiSections(body,ir,[{first:0,last:ir.blocks.length-1,title:'연속 본문',tags:[],summary:''}]);
    assert.ok(sections.length > 1,'long unbroken prose splits without manual boundaries');
    assert.equal(sections.map((section) => sliceBlocks(body,ir,section.first,section.last)).join(''),body);
    for (const block of ir.blocks) {
      const part = sliceBlocks(body,ir,block.ordinal,block.ordinal);
      assert.equal(Buffer.from(part).toString(),part,'surrogate pairs never break');
      assert.ok(block.estimatedTokens <= 2400);
    }
  }
  for (const body of ['```ts\n' + 'const a = 1;\n'.repeat(700) + '```', '| 항목 | 값 |\n| --- | --- |\n' + '| a | b |\n'.repeat(900), '![' + '그림'.repeat(1500) + '](kb-asset:' + 'a'.repeat(64) + ')\n\nFigure 1 설명']) {
    assert.equal(documentIr(body,{splitLongProse:true}).blocks.length,1,'code, table and figure stay intact');
  }
  await require('./smoke-knowledge-llm-compose').runComposerSmoke();
}

main().catch((error) => {console.error('SMOKE FAIL:',error.stack || error);process.exitCode = 1;});
