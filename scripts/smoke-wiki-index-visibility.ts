const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {openWikiSearchDb,closeWikiSearchDbs} = require('../src/wikiSearchStore');

async function main() {
  if (process.argv[2]==='writer') {
    const db=await openWikiSearchDb(process.argv[3]);
    const table=await db.openTable('visibility_fixture');
    await table.add([{id:'after',text:'Newly imported Wiki'}]);
    await closeWikiSearchDbs(process.argv[3]);
    return;
  }
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'wiki-index-visibility-'));
  try {
    const db=await openWikiSearchDb(root,{create:true});
    const table=await db.createTable('visibility_fixture',[{id:'before',text:'Original Wiki'}]);
    assert.equal(await table.countRows(),1);
    execFileSync(process.execPath,[__filename,'writer',root],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,stdio:'pipe'});
    assert.equal(await openWikiSearchDb(root),db,'reuse the existing application connection');
    assert.equal(await table.countRows(),2,'the existing reader sees worker commits without reopening or restarting');
    assert((await table.query().toArray()).some((row) => row.id==='after'));
    console.log(JSON.stringify({ok:true,suite:'wiki-index-visibility'}));
  } finally {
    await closeWikiSearchDbs(root);
    assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep) && path.basename(root).startsWith('wiki-index-visibility-'));
    fs.rmSync(root,{recursive:true,force:true});
  }
}
main().catch((error) => {console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
