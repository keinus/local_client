const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {documentIr, sliceBlocks} = require('../src/knowledge/documentIr');
const {automaticWikiSizing, automaticWikiSections} = require('../src/knowledge/autoWikiPolicy');
const {createImportService} = require('../src/knowledge/importService');
const {parseDocument} = require('../src/knowledge/documentParser');
const {closeAllAppDbs} = require('../src/sqliteDb');

async function main() {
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
  let calls = 0, splitEveryBlock = true;
  const runtime = {baseUrl:'http://127.0.0.1:1/v1',model:'knowledge-test-model',fetchImpl:async (_url,options) => {
    calls++;
    const payload = JSON.parse(JSON.parse(options.body).messages.at(-1).content.split('\nYour previous')[0]);
    const groups = splitEveryBlock ? payload.core.map((block) => [block]) : [payload.core];
    const plan = {schemaVersion:1,windowId:payload.windowId,sections:groups.map((blocks) => ({
      title:'자동 제목',summary:'내용 요약',tags:['테스트'],startBlockId:blocks[0].id,endBlockId:blocks.at(-1).id
    }))};
    return new Response(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify(plan)},finish_reason:'stop'}]}),{status:200,headers:{'content-type':'application/json'}});
  }};
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-auto-wiki-'));
  let service;
  try {
    service = await createImportService(root,{semanticSearchEnabled:false,searchSyncMode:'manual'},{parseDocument});
    async function capture(body,organization = 'wiki_draft') {
      const file = path.join(root,'input.txt'); fs.writeFileSync(file,body);
      let session = service.create({requestId:require('node:crypto').randomUUID(),title:'자동 구성 문서',capture:{file,name:'input.txt',kind:'text',size:Buffer.byteLength(body)},attachments:[]});
      session = await service.extract({sessionId:session.id});
      const canonical = session.draft.body;
      assert.equal(session.draft.autoSizing.split,automaticWikiSizing(canonical).split);
      session = service.saveSource({sessionId:session.id,expectedRevision:session.revision,organization,acceptExtraction:true});
      return {session,canonical};
    }
    const short = await capture('# 짧은 문서\n\n첫 문단입니다.\n\n## 둘째 주제\n\n두 번째 문단입니다.');
    let draft = await service.plan({sessionId:short.session.id,expectedRevision:short.session.revision},runtime);
    assert.equal(draft.draft.generationOptions.mode,'auto','IPC/service default is automatic');
    assert.equal(draft.draft.items.length,1,'short document stays one Wiki even when model over-splits');
    assert.equal(draft.draft.items[0].body,short.canonical);
    splitEveryBlock = false;
    const long = await capture('단락 없이 붙여넣은 긴 문장을 원형 그대로 보관합니다. 🧪 '.repeat(500));
    draft = await service.plan({sessionId:long.session.id,expectedRevision:long.session.revision,mode:'auto'},runtime);
    draft = service.review({sessionId:draft.id});
    assert.ok(draft.draft.items.length > 1,'large document splits even when model requests one section');
    assert.equal(draft.draft.items.map((item) => item.body).join(''),long.canonical);
    assert.equal(draft.coverage.valid,true);
    for (const item of draft.draft.items) assert.equal(service.sourcePreview({sessionId:draft.id,itemId:item.id}).body,item.body);
    const receipt = service.apply({requestId:require('node:crypto').randomUUID(),sessionId:draft.id,expectedDraftRevision:draft.draft.draftRevision,
      expectedPlanRevision:draft.draft.planRevision,expectedSnapshotDigest:draft.draft.snapshotDigest,includedItemIds:draft.draft.items.map((item) => item.id),reviewDigest:draft.coverage.digest});
    assert.deepEqual(receipt.paths,draft.draft.items.map((item) => item.path),'saved order follows source');
    assert.equal(service.db.prepare('SELECT body_markdown FROM wiki_docs WHERE id=?').get(receipt.sourceId).body_markdown,long.canonical);
    const before = calls;
    const sourceOnly = await capture('Source만 보관할 긴 문서. '.repeat(4000),'source_only');
    assert.equal(sourceOnly.session.state,'committed');
    assert.equal(sourceOnly.session.receipt.wikiIds.length,0);
    assert.equal(calls,before,'Source-only never calls the model, even over 40,000 chars');
    console.log(JSON.stringify({ok:true,suite:'knowledge-auto-wiki',longWikiCount:receipt.wikiIds.length,calls}));
  } finally {
    await service?.shutdown(); closeAllAppDbs();
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(root).startsWith('knowledge-auto-wiki-'));
    fs.rmSync(root,{recursive:true,force:true});
  }
}
main().catch((error) => {console.error('SMOKE FAIL:',error.stack || error);process.exitCode = 1;});
