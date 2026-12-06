const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const {loadRendererModule}=require('./renderer-module-runtime');

async function main() {
  const repo=path.resolve(__dirname,'../..');
  const {renderWikiWorkspace}=loadRendererModule(repo,'renderer/features/knowledge/wiki-workspace-view.ts');
  const esc=(s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const item={id:'wiki-1',title:'연구 결과와 적용 범위',body:'## 연구 범위\n\n성인 120명을 4주 동안 관찰했다. 소아는 조사하지 않았다.',tags:[],qualityReport:{coverage:[{status:'partial',reason:'통계적 유의성 설명을 확인하세요.',wikiQuote:'성인 120명'}],support:[],metadataStatus:'supported',independence:{issues:[]}}};
  const session:any={state:'reviewing',collectionPath:'wiki',draft:{compositionVersion:3,items:[item]},coverage:{valid:true,issues:[],qualityReport:{status:'needs_review',statuses:{covered:5,partial:1,changed:0,uncertain:0,unreviewed:0},extractionIssues:[]}}};
  session.coverage.itemQuality={'wiki-1':session.coverage.qualityReport};
  const html=renderWikiWorkspace({esc,session,item,busy:false,error:'',wikiView:'edit',qualityOpen:true});
  assert(html.includes('내용 검수'));assert(html.includes('일부 누락'));assert(html.includes('통계적 유의성'));
  assert(/data-rich-action="apply"[^>]*>Wiki 저장/.test(html),'quality warning must not disable save');
  const stale=renderWikiWorkspace({esc,item,session:{...session,coverage:{...session.coverage,itemQuality:{'wiki-1':{status:'unreviewed',statuses:{unreviewed:6}}}}}});
  assert(stale.includes('편집 후 재검수 필요'));
  const hostile=renderWikiWorkspace({esc,session,item:{...item,qualityReport:{...item.qualityReport,coverage:[{status:'partial',reason:'<img src=x onerror=alert(1)>'}]}},busy:false,qualityOpen:true});
  assert(!hostile.includes('<img src=x'));
  const separated=renderWikiWorkspace({esc,session,item:{...item,qualityReport:{...item.qualityReport,sourceChecklist:[{review:{status:'incomplete',reason:'누락된 원문 내용',missing:[{statement:'<b>검사 목록 누락</b>'}],facts:[]}}],editorial:{status:'issues',issues:[{field:'title',reason:'제목 오타',quote:'<img src=x onerror=alert(1)>'}]}}},busy:false,qualityOpen:true});
  assert(separated.includes('검사 목록 확인'));assert(separated.includes('편집 품질 확인'));assert(!separated.includes('<img src=x'));assert(!separated.includes('<b>검사 목록'));
  const simple=renderWikiWorkspace({esc,session:{...session,draft:{...session.draft,compositionVersion:4}},
    item:{...item,qualityReport:{version:4,limited:true,issues:[{kind:'distortion',reason:'A number changed <img src=x>',sourceQuote:'120',wikiQuote:'성인 120명'}]}},busy:false,qualityOpen:true});
  assert(simple.includes('의미·수치 변경') && simple.includes('검수 범위 확인') && simple.includes('이 Wiki 다시 검수'));
  assert(!simple.includes('<img src=x>'),'review findings are escaped');
  const evidence=renderWikiWorkspace({esc,session,item:{...item,qualityReport:{version:4,issues:[
    {kind:'duplication',reason:'범위 중복',sourceEvidence:{status:'normalized'},wikiEvidence:{status:'exact'},sourceQuote:'원문\r\n위치',wikiQuote:'성인 120명'},
    {kind:'uncertain',reason:'확인 불가',sourceEvidence:{status:'not_found'},wikiEvidence:{status:'ambiguous'}}
  ]}},busy:false,qualityOpen:true});
  assert(evidence.includes('내용 중복') && evidence.includes('공백·줄바꿈 차이만 있음') && evidence.includes('해당 인용을 찾지 못함'));
  assert(evidence.includes('여러 위치에 있어 특정할 수 없음') && evidence.includes('오류가 없다는 보장이 아닙니다'));
  const {renderQualityPanel,qualityLabel}=loadRendererModule(repo,'renderer/features/knowledge/quality-view.ts');
  const failedItem={...item,qualityReport:{version:4,complete:false,issues:[{kind:'uncertain',reason:'원문 대조 미완료: knowledge_llm_timeout'}]}};
  const failedPanel=renderQualityPanel({item:failedItem,quality:{version:4,status:'unreviewed',statuses:{unreviewed:1}}});
  assert(failedPanel.includes('원문 대조 미완료') && !failedPanel.includes('편집 후') && !failedPanel.includes('이전 검수 결과'));
  assert.equal(qualityLabel(null,null),'미검수');
  const noFindings=renderQualityPanel({item:{...item,qualityReport:{version:4,complete:true,issues:[]}},quality:{version:4,status:'reviewed',statuses:{covered:1}}});
  assert(noFindings.includes('지적 없음 1') && !noFindings.includes('반영됨 1'),'absence of findings does not prove full preservation');
  const writing=renderWikiWorkspace({esc,busy:true,session:{...session,generationProgress:{stage:'writing',completedUnits:3,totalPlanned:7},completedCount:3}});
  assert(writing.includes('작성 범위 3/7개 완료') && !writing.includes('완료한 초안 3개'),'writing progress reports source units, not saved pages');
  const packed=renderWikiWorkspace({esc,busy:true,session:{...session,generationProgress:{stage:'packed',completedUnits:7,totalPlanned:7,finalWikiCount:1},completedCount:1}});
  assert(packed.includes('완료한 초안 1개 보관') && !packed.includes('작성 범위 1/7'),'packed progress reports final pages rather than units');
  for (const [included,nextIncluded] of [[false,true],[true,false],[true,true]]) {
    const current={...item,included},next={...item,id:'wiki-2',included:nextIncluded};
    const metadata=renderWikiWorkspace({esc,item:current,session:{...session,draft:{...session.draft,items:[current,next]}},metadataOpen:true});
    assert.equal(/data-rich-action="merge"[^>]*disabled/.test(metadata),!included || !nextIncluded,'merging requires two included adjacent Wikis');
  }
  if (process.argv.includes('--chrome')) {
    const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((f) => fs.existsSync(f));
    assert(chrome,'Chrome is required; do not fall back to another browser.');
    const output=path.join(repo,'output','knowledge-composition-v3');fs.mkdirSync(output,{recursive:true});
    const css=fs.readdirSync(path.join(repo,'renderer/styles-v3')).filter((f) => f.endsWith('.css')).map((f) => fs.readFileSync(path.join(repo,'renderer/styles-v3',f),'utf8')).join('\n');
    const file=path.join(output,'quality-review.html');
    fs.writeFileSync(file,'<!doctype html><html lang="ko" data-theme="dark"><meta charset="utf-8"><title>Wiki 내용 검수</title><style>'+css+'\nbody{margin:0;padding:24px;background:var(--background)}main.wiki-composer-dialog{height:800px;width:100%;max-width:1000px;margin:auto;background:var(--background);color:var(--foreground)}.wiki-composer-notice blockquote{white-space:pre-wrap}</style><main class="wiki-composer-dialog">'+evidence.replace('data-wiki-quality>','data-wiki-quality open>')+'</main>');
    const profile=fs.mkdtempSync(path.join(os.tmpdir(),'wiki-quality-chrome-'));
    try {
      await new Promise<void>((resolve,reject) => {
        const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--virtual-time-budget=1000','--run-all-compositor-stages-before-draw','--user-data-dir='+profile,'--window-size=1100,900','--screenshot='+path.join(output,'quality-review.png'),pathToFileURL(file).href],{windowsHide:true,stdio:'ignore'});
        const timer=setTimeout(() => {child.kill();reject(new Error('Chrome screenshot timeout'));},30000);
        child.once('error',(error) => {clearTimeout(timer);reject(error);});child.once('exit',(code) => {clearTimeout(timer);code===0 ? resolve() : reject(new Error('Chrome exit '+code));});
      });
      assert(fs.existsSync(path.join(output,'quality-review.png')));
      const pixels=await require('sharp')(path.join(output,'quality-review.png')).stats();
      assert(pixels.channels.some((channel) => channel.stdev>15),'Chrome must render visible content, not an empty background');
    } finally {
      assert(path.resolve(profile).startsWith(path.resolve(os.tmpdir())+path.sep+'wiki-quality-chrome-'));
      fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  }
  console.log(JSON.stringify({ok:true,suite:'knowledge-quality-ui',chrome:process.argv.includes('--chrome')}));
}
main().catch((error) => {console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
