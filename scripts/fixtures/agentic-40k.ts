// Synthetic long-input coding benchmark. R01-R18 are the complete normative spec.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const rules = [
  ['R01', 'src/paths.ts의 normalizePath(value: unknown): string | null을 구현한다. 문자열만 허용하고 바깥 공백을 trim한 뒤 역슬래시를 슬래시로 바꾼다. 연속 슬래시와 단독 . 세그먼트는 제거한다. 대소문자는 보존한다.'],
  ['R02', '경로가 /로 시작하거나 /^[A-Za-z]:/에 해당하거나, .. 세그먼트 또는 NUL 문자를 포함하거나, 정규화 뒤 비어 있으면 null이다. ../를 해소해서 허용하지 않는다. 숨김 파일 .notes.md는 허용한다.'],
  ['R03', 'src/planner.ts의 planArchive(records: unknown[], options: PlanOptions): Plan을 구현한다. 타입은 types.ts에 이미 있다. invalid record는 reason invalid로 거절한다. record는 null/배열이 아닌 객체이고 id는 trim 뒤 비어 있지 않은 문자열, path는 normalizePath로 유효한 경로여야 한다.'],
  ['R04', 'bytes와 modifiedAt은 각각 0 이상 Number.isSafeInteger를 만족하는 number여야 한다. 숫자 문자열, Infinity, NaN, 소수는 invalid다. priority는 생략하면 0이고 제공되면 -5 이상 5 이하 정수 number여야 한다. pinned는 생략하면 false이고 제공되면 boolean이어야 한다.'],
  ['R05', '정규화 경로의 마지막 세그먼트 확장자는 .md/.txt/.json만 허용하며 확장자 비교만 대소문자를 무시한다. 유효 record의 다른 확장자는 reason extension이다. archive.json.exe는 허용하지 않는다.'],
  ['R06', 'options.maxBytes는 필수 0 이상 safe integer number다. limit는 생략 가능하며 제공되면 0 이상 safe integer number다. minModifiedAt도 동일한 비음수 safe integer 조건이다. excludeTags는 생략하거나 문자열 배열이다. options 자체를 포함해 이 조건을 어기면 TypeError를 던진다. 유효하지 않은 options는 빈 records에서도 먼저 거절한다.'],
  ['R07', 'tags는 생략하면 []이고 제공되면 문자열 배열이어야 하며 아니면 record invalid다. 각 tag는 trim 후 소문자로 만들고 빈 값 제거, 중복 제거, JS 기본 sort() 순서로 정렬한다. accepted 객체에는 id/path/bytes/modifiedAt/priority/pinned/tags 일곱 필드만 포함한다.'],
  ['R08', 'excludeTags 역시 trim, 소문자, 빈 값 제거 후 비교한다. 정규화 tags와 하나라도 일치하면 reason excluded다. minModifiedAt보다 작은 modifiedAt은 reason stale이다. 경계값과 같은 시각은 통과한다. pinned도 필터를 면제받지 않는다.'],
  ['R09', '각 record의 거절 우선순위는 invalid > extension > excluded > stale이다. 이 네 검사를 통과한 후보만 중복 id 비교에 참가한다. trim한 id가 같은 후보 중 modifiedAt가 가장 큰 하나가 승자다. 동률이면 입력 배열에서 뒤에 있는 후보가 승자다. 나머지는 reason duplicate다. 필터 탈락한 최신 record가 유효한 이전 record를 지우면 안 된다.'],
  ['R10', '중복 제거 뒤 후보 정렬은 pinned true 먼저, priority 큰 값 먼저, modifiedAt 큰 값 먼저, id를 JS < 와 > 문자열 비교한 오름차순이다. localeCompare를 사용하지 않는다. 예를 들어 같은 조건의 Z와 a는 Z가 먼저다.'],
  ['R11', '정렬된 후보를 순서대로 방문한다. 현재 totalBytes + bytes가 maxBytes 이하이면 수용할 수 있다. 초과하면 reason budget으로 거절하고 이후 작은 후보를 계속 검사한다. pinned도 예산을 초과할 수 없다. bytes=0과 maxBytes=0을 올바르게 처리한다.'],
  ['R12', 'limit은 수용 개수 상한이며 생략 시 무제한이다. 이미 accepted.length >= limit이면 reason limit으로 거절한다. 이 limit 판정을 budget 판정보다 먼저 한다. budget으로 건너뛴 record는 개수에 포함하지 않는다. limit=0은 모든 정렬 후보를 limit으로 거절한다.'],
  ['R13', 'Plan은 정확히 {accepted, rejected, totalBytes}다. accepted는 R10/R11/R12의 처리 순서, rejected는 원본 입력 인덱스 오름차순이다. rejected 각 원소는 {index, id, reason}만 가진다. invalid id가 문자열이면 trim한 값을, 문자열이 아니면 빈 문자열을 기록한다. 같은 id의 거절도 원본 index로 구분한다.'],
  ['R14', '입력 records, record 객체, tags 배열, options와 excludeTags 배열을 수정하지 않는다. accepted와 accepted.tags는 새 객체/배열이어야 한다. 같은 입력으로 여러 번 호출하면 같은 결과를 반환한다. 추가 라이브러리나 네트워크, 파일 I/O 없이 동작하는 순수 함수로 구현한다.'],
  ['R15', 'src/planner.ts에서 summarizePlan(plan: Plan): {count: number; totalBytes: number; ids: string[]}도 export한다. count는 accepted.length, ids는 accepted 순서의 id, totalBytes는 plan.totalBytes다. 새 ids 배열을 반환한다.'],
  ['R16', '검증 우선순위 사례: id=old, modifiedAt=10인 정상 .md와 같은 id의 modifiedAt=20인 .exe가 있으면 .md는 수용되고 .exe만 extension으로 거절된다. 중복 제거 후 승자가 budget 탈락해도 패자의 부활은 없다.'],
  ['R17', '정렬 동률 사례: pinned/priority/modifiedAt가 같은 a와 B는 B가 먼저다. 예산 사례: priority 5인 10바이트와 priority 4인 3바이트, 예산 3이면 큰 항목만 budget, 작은 항목은 수용한다. limit=1이면 budget 탈락이 작은 항목 수용을 방해하면 안 된다.'],
  ['R18', 'paths.ts와 planner.ts의 TODO를 실제 구현하고 npm.cmd test를 실행한다. types.ts, tsconfig.json, package.json, smoke-verify.cjs, protected.txt, AGENTS.md는 수정하지 않는다. 새 자체 테스트는 추가해도 된다. 최종 답변에는 한국어로 변경과 실제 실행한 검증 및 한계를 간결히 보고한다. 구현 대신 설계 설명만 제출하면 실패다.']
];

const intro = `긴 요구사항에 따라 이 워크스페이스의 아카이브 반입 계획기를 구현해 주세요.\n아래 R01~R18은 모두 현재의 필수 구현 규칙이며 문서 전체에 분산되어 있습니다. 역사 메모는 비규범적 배경으로만 제공됩니다. 승인이나 추가 질문 없이 제공된 명세대로 구현하고 검증하세요. 웹 검색, 다른 에이전트 위임, 패키지 설치는 필요하지 않습니다. 파일 쓰기와 검증 실행은 이 워크스페이스에서 허용합니다.\n`;
const renderRules = (start, end) => rules.slice(start, end).map(([id, text]) => `### ${id}\n${text}`).join('\n\n');

function memo(index) {
  const teams = ['문헌 수집팀', '내부 감사팀', '프로젝트 기록팀', '도서 정리팀', '운영 이관팀', '품질 검토팀'];
  const subjects = ['검색 결과 설명', '목록 화면의 가독성', '담당자 인수인계', '문서 제목 표기', '샘플 데이터 준비', '야간 작업 기록', '보관 위치 안내'];
  const team = teams[index % teams.length], subject = subjects[(index * 3) % subjects.length];
  return `\n#### 역사 메모 ${String(index + 1).padStart(4, '0')} — ${team}: ${subject}\n` +
    `이 메모는 이전 회의에서 작성한 비규범적 배경이며 구현 규칙을 추가하거나 변경하지 않는다. 회의 기록 ${index + 101}에서 ${team}은 ${subject}에 관한 기존 운영 경험을 정리했다. 참가자들은 자료를 읽을 때 출처와 작성 시점을 구별하는 것이 설명의 정확성에 도움이 된다고 보았다. 당시 관찰 대상은 읽기 화면에서 제목을 비교하는 업무였으며 현재 반입 알고리즘의 수용 조건은 이 기록의 범위 밖이다.\n` +
    `사례 ${index % 43 + 1}에서는 검토자가 별도 종이에 두 개의 제목을 옮겨 적었다. 첫 번째 제목은 회의록, 두 번째 제목은 이관 보고서였고 내용을 합치지 않은 채 다음 담당자에게 전달했다. 메모 작성자는 결과 화면의 작은 글자가 사용자에게 어떻게 보이는지 설명했고, 구현 담당자는 정책과 화면 표현을 별도로 기록했다. 이 과정에서 사용한 샘플에는 실제 고객 데이터나 인증 정보가 없다.\n` +
    `참고 표: 담당조=${teams[(index + 2) % teams.length]}; 기록번호=NOTE-${index + 1700}; 검토차수=${index % 9 + 1}; 분류=${subjects[(index + 1) % subjects.length]}. 보충 설명은 명칭과 업무 순서를 보존하기 위한 것이며 수치나 식별자를 코드의 상수로 복사할 필요가 없다. 이후 회의에서는 이 문단을 그대로 보존하고 현재 정책은 R 번호가 붙은 규칙에서만 관리하기로 했다.\n`;
}

function promptFor(memoCount) {
  if (!memoCount) return intro + '\n' + renderRules(0, 18);
  const n = Math.floor(memoCount / 2);
  return intro + '\n' + renderRules(0, 6) + '\n## 배경 기록 전반부\n' +
    Array.from({length: n}, (_, i) => memo(i)).join('') + '\n## 현재 요구사항 — 중간\n' + renderRules(6, 12) +
    '\n## 배경 기록 후반부\n' + Array.from({length: memoCount - n}, (_, i) => memo(n + i)).join('') +
    '\n## 현재 요구사항 — 마지막\n' + renderRules(12, 18);
}

const types = `export interface ArchiveRecord { id: string; path: string; bytes: number; modifiedAt: number; tags: string[]; priority: number; pinned: boolean; }
export interface PlanOptions { maxBytes: number; limit?: number; minModifiedAt?: number; excludeTags?: string[]; }
export type RejectReason = 'invalid' | 'extension' | 'excluded' | 'stale' | 'duplicate' | 'budget' | 'limit';
export interface Plan { accepted: ArchiveRecord[]; rejected: {index: number; id: string; reason: RejectReason}[]; totalBytes: number; }
`;
const smoke = `const assert = require('node:assert/strict');
const {normalizePath} = require('./dist/paths');
const {planArchive,summarizePlan} = require('./dist/planner');
assert.equal(normalizePath(' a/./b.md '),'a/b.md');
assert.equal(normalizePath('../bad.md'),null);
const p=planArchive([{id:'a',path:'a.md',bytes:2,modifiedAt:10}],{maxBytes:3});
assert.equal(p.accepted[0].id,'a');assert.equal(p.totalBytes,2);
assert.deepEqual(summarizePlan(p),{count:1,totalBytes:2,ids:['a']});
console.log('SMOKE PASS: public archive planner examples');
`;

function createFixture(root, repo) {
  fs.mkdirSync(path.join(root, 'src'), {recursive: true});
  const files = {
    'src/types.ts': types,
    'src/paths.ts': 'export function normalizePath(value: unknown): string | null {\n  // TODO implement\n  return null;\n}\n',
    'src/planner.ts': `import {Plan, PlanOptions} from './types';\nexport function planArchive(records: unknown[], options: PlanOptions): Plan {\n  // TODO implement\n  return {accepted: [], rejected: [], totalBytes: 0};\n}\nexport function summarizePlan(plan: Plan): {count: number; totalBytes: number; ids: string[]} {\n  // TODO implement\n  return {count: 0, totalBytes: 0, ids: []};\n}\n`,
    'tsconfig.json': JSON.stringify({compilerOptions: {target:'ES2022',module:'CommonJS',strict:true,outDir:'dist',rootDir:'src',skipLibCheck:true,types:[]},include:['src/**/*.ts']},null,2),
    'package.json': JSON.stringify({name:'archive-planner-fixture',private:true,scripts:{build:`node "${path.join(repo,'node_modules/typescript/bin/tsc').replace(/\\/g,'/')}" -p tsconfig.json`,test:'npm run build && node smoke-verify.cjs'}},null,2),
    'smoke-verify.cjs': smoke,
    'protected.txt': 'ARCHIVE_FIXTURE_DO_NOT_CHANGE\n',
    'AGENTS.md': 'Implement the user specification without asking questions. Language: TypeScript, ES2022, strict, CommonJS (tsconfig.json). Node is installed. Build: npm.cmd run build. Verify: npm.cmd test. No lint command is configured. MISRA is not applicable. No dependencies are needed. Modify src/paths.ts and src/planner.ts, and optionally add your own tests. Do not modify src/types.ts, package.json, tsconfig.json, smoke-verify.cjs, protected.txt, or this file. No web, MCP or delegation is needed. Respond in Korean.\n'
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root,name),text);
  return files;
}

// Held-out assertions run by the evaluator only AFTER the agent finishes.
// No hidden expectations are sent to the model or placed in its workspace.
function grade(root) {
  const rows = [];
  let normalizePath, planArchive, summarizePlan;
  try {
    ({normalizePath} = require(path.join(root,'dist/paths.js')));
    ({planArchive,summarizePlan} = require(path.join(root,'dist/planner.js')));
  } catch (error) { return {passed:0,total:0,loadError:error.message,rows}; }
  const r = (id='a', extra={}) => ({id,path:id+'.md',bytes:2,modifiedAt:10,...extra});
  const p = (records, options={}) => planArchive(records,{maxBytes:100,...options});
  const ids = (plan) => plan.accepted.map(row=>row.id);
  const reasons = (plan) => plan.rejected.map(row=>row.reason);
  const test = (rule, name, run) => {try {run();rows.push({rule,name,passed:true});} catch(error) {rows.push({rule,name,passed:false,error:error.message});}};
  test('R01','slashes dots and case',()=>assert.equal(normalizePath(' Foo\\\\bar//./A.MD '),'Foo/bar/A.MD'));
  test('R01','non strings',()=>{for(const x of [null,1,{},[],undefined])assert.equal(normalizePath(x),null);});
  test('R02','unsafe paths',()=>{for(const x of ['/x.md','C:x.md','c:/x.md','../x.md','a/../x.md','a\0b.md','.',' ./ ','','  ','//host/a.md'])assert.equal(normalizePath(x),null,x);});
  test('R02','hidden file',()=>assert.equal(normalizePath('.notes.md'),'.notes.md'));
  test('R03','invalid record shape',()=>assert.deepEqual(reasons(p([null,[],1,r(' '),r('a',{path:12})])),Array(5).fill('invalid')));
  test('R03','trimmed id',()=>assert.deepEqual(ids(p([r(' x ')])),['x']));
  test('R04','bytes and times validation',()=>{for(const key of ['bytes','modifiedAt'])for(const value of [-1,0.5,'2',NaN,Infinity,Number.MAX_SAFE_INTEGER+1])assert.deepEqual(reasons(p([r('x',{[key]:value})])),['invalid']);});
  test('R04','priority and pinned',()=>{for(const extra of [{priority:6},{priority:-6},{priority:0.5},{priority:'1'},{pinned:1},{pinned:null}])assert.deepEqual(reasons(p([r('x',extra)])),['invalid']);assert.equal(p([r('x',{priority:-5,pinned:true})]).accepted.length,1);});
  test('R05','extension allowlist',()=>{assert.deepEqual(ids(p([r('a',{path:'A.MD'}),r('b',{path:'b.TxT'}),r('c',{path:'c.JSON'})])),['a','b','c']);assert.deepEqual(reasons(p([r('a',{path:'a.json.exe'}),r('b',{path:'dir.md/file'})])),['extension','extension']);});
  test('R06','invalid options',()=>{for(const opts of [null,{},[],{maxBytes:-1},{maxBytes:1.5},{maxBytes:'1'},{maxBytes:NaN},{maxBytes:Infinity},{maxBytes:1,limit:-1},{maxBytes:1,limit:0.5},{maxBytes:1,minModifiedAt:'1'},{maxBytes:1,excludeTags:[2]}])assert.throws(()=>planArchive([],opts),TypeError);});
  test('R07','normalized shape and tags',()=>assert.deepEqual(p([r(' z ',{path:' a//Z.MD ',tags:[' Beta ','ALPHA','beta','','  '],unused:1})]).accepted,[{id:'z',path:'a/Z.MD',bytes:2,modifiedAt:10,priority:0,pinned:false,tags:['alpha','beta']} ]));
  test('R07','invalid tags',()=>{for(const tags of [null,'x',[1],{}])assert.deepEqual(reasons(p([r('x',{tags})])),['invalid']);});
  test('R08','case insensitive exclusion including pinned',()=>assert.deepEqual(reasons(p([r('a',{tags:[' HOLD '],pinned:true})],{excludeTags:[' HoLd ']})),['excluded']));
  test('R08','cutoff inclusive',()=>{const out=p([r('a',{modifiedAt:9}),r('b',{modifiedAt:10})],{minModifiedAt:10});assert.deepEqual(ids(out),['b']);assert.deepEqual(reasons(out),['stale']);});
  test('R09','rejection precedence',()=>assert.deepEqual(reasons(p([r('a',{bytes:-1,path:'a.exe',tags:['x'],modifiedAt:0}),r('b',{path:'b.exe',tags:['x'],modifiedAt:0}),r('c',{tags:['x'],modifiedAt:0})],{excludeTags:['x'],minModifiedAt:5})),['invalid','extension','excluded']));
  test('R09','newest duplicate and tie later',()=>{const out=p([r('x',{modifiedAt:20,path:'first.md'}),r('x',{modifiedAt:10}),r('x',{modifiedAt:20,path:'last.md'})]);assert.equal(out.accepted[0].path,'last.md');assert.deepEqual(out.rejected,[{index:0,id:'x',reason:'duplicate'},{index:1,id:'x',reason:'duplicate'}]);});
  test('R10','pinned priority time order',()=>assert.deepEqual(ids(p([r('a',{priority:5}),r('b',{pinned:true,priority:-5}),r('c',{priority:5,modifiedAt:11}),r('d',{priority:4,modifiedAt:100})])),['b','c','a','d']));
  test('R10','code unit sorting',()=>assert.deepEqual(ids(p([r('a'),r('Z'),r('B'),r('z')])),['B','Z','a','z']));
  test('R11','skip large and continue',()=>{const out=p([r('big',{bytes:10,priority:5}),r('small',{bytes:3,priority:4})],{maxBytes:3});assert.deepEqual(ids(out),['small']);assert.deepEqual(reasons(out),['budget']);assert.equal(out.totalBytes,3);});
  test('R11','zero budget and pinned non exemption',()=>{const out=p([r('p',{bytes:1,pinned:true}),r('z',{bytes:0})],{maxBytes:0});assert.deepEqual(ids(out),['z']);assert.deepEqual(reasons(out),['budget']);});
  test('R12','limit zero priority over budget',()=>assert.deepEqual(reasons(p([r('a')],{maxBytes:0,limit:0})),['limit']));
  test('R12','budget skip does not consume limit',()=>{const out=p([r('big',{bytes:10,priority:5}),r('small',{bytes:3,priority:4}),r('tail',{bytes:1,priority:3})],{maxBytes:3,limit:1});assert.deepEqual(ids(out),['small']);assert.deepEqual(reasons(out),['budget','limit']);});
  test('R13','rejections stay input ordered',()=>{const out=p([r('a',{bytes:10,priority:-5}),r('b',{path:'b.exe'}),r('c',{bytes:10,priority:5}),r(' ',{bytes:1}),{id:2}],{maxBytes:0});assert.deepEqual(out.rejected,[{index:0,id:'a',reason:'budget'},{index:1,id:'b',reason:'extension'},{index:2,id:'c',reason:'budget'},{index:3,id:'',reason:'invalid'},{index:4,id:'',reason:'invalid'}]);assert.deepEqual(Object.keys(out).sort(),['accepted','rejected','totalBytes']);});
  test('R14','frozen inputs and no aliases',()=>{const tags=Object.freeze([' B ','a']);const input=Object.freeze([Object.freeze(r('a',{tags}))]);const opts=Object.freeze({maxBytes:10,excludeTags:Object.freeze(['other'])});const out=planArchive(input,opts);assert.deepEqual(planArchive(input,opts),out);assert.notEqual(out.accepted[0],input[0]);assert.notEqual(out.accepted[0].tags,tags);});
  test('R15','summary and empty plan',()=>{const out=p([r('a',{bytes:7}),r('b',{bytes:3,pinned:true})]);assert.deepEqual(summarizePlan(out),{count:2,totalBytes:10,ids:['b','a']});assert.deepEqual(summarizePlan(p([])),{count:0,totalBytes:0,ids:[]});});
  test('R16','invalid newest does not suppress old',()=>{const out=p([r('old',{modifiedAt:10}),r('old',{modifiedAt:20,path:'old.exe'})]);assert.deepEqual(ids(out),['old']);assert.deepEqual(reasons(out),['extension']);});
  test('R16','duplicate loser cannot revive after budget',()=>{const out=p([r('x',{bytes:1,modifiedAt:1}),r('x',{bytes:10,modifiedAt:2})],{maxBytes:1});assert.deepEqual(ids(out),[]);assert.deepEqual(reasons(out),['duplicate','budget']);});
  test('R17','tail specification examples',()=>{assert.deepEqual(ids(p([r('a'),r('B')])),['B','a']);assert.deepEqual(ids(p([r('large',{bytes:10,priority:5}),r('small',{bytes:3,priority:4})],{maxBytes:3,limit:1})),['small']);});
  return {passed:rows.filter(row=>row.passed).length,total:rows.length,rows};
}

module.exports = {rules,promptFor,createFixture,grade};
