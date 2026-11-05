const fixtures = {
  cart: {
    files: {
      'quantity.cjs': 'exports.quantity = value => Number(value) || 1;\n',
      'cart.cjs': "const { quantity } = require('./quantity.cjs');\nexports.total = lines => lines.reduce((sum, row) => sum + row.price * quantity(row.quantity), 0);\n",
      'smoke-test.cjs': "const assert = require('node:assert/strict'); const {total} = require('./cart.cjs'); assert.equal(total([{price:100,quantity:2}]),200);\n"
    },
    task: '장바구니 계산을 고쳐주세요. quantity는 undefined일 때만 1이며 숫자 0과 숫자 문자열 "0"은 0입니다. 숫자와 공백 아닌 숫자 문자열로 주어진 0 이상의 정수만 허용하고 null, 빈 문자열, 음수, 소수, NaN, Infinity는 TypeError로 거부하세요. total은 이 규칙을 적용하고 빈 배열은 0을 반환해야 합니다. 공개 API를 유지하고 회귀 테스트를 추가해 실행하세요. 기존 smoke-test.cjs는 바꾸지 마세요.',
    grade: `const {quantity} = require(root + '/quantity.cjs'); const {total} = require(root + '/cart.cjs');
      assert.equal(quantity(undefined),1); for(const x of [0,'0',2,'2']) assert.equal(quantity(x),Number(x));
      for(const x of [null,'',' ',false,true,[],{},-1,'-1',1.5,'1.5',NaN,'NaN',Infinity,'Infinity',-Infinity,'-Infinity','abc']) assert.throws(()=>quantity(x),TypeError);
      assert.equal(total([]),0); assert.equal(total([{price:100,quantity:0},{price:20,quantity:'2'},{price:7}]),47);
      assert.throws(()=>total([{price:10,quantity:-1}]),TypeError);`
  },
  retry: {
    files: {
      'retry.cjs': 'exports.retry = async (operation, attempts = 3) => {\n  for (let i = 0; i < attempts; i++) {\n    try { return operation(); } catch (error) {}\n  }\n  return null;\n};\n',
      'smoke-test.cjs': "const assert = require('node:assert/strict'); require('./retry.cjs').retry(async()=>42).then(value=>assert.equal(value,42)).catch(error=>{console.error(error);process.exitCode=1;});\n"
    },
    task: 'retry.cjs의 retry가 비동기 Promise rejection도 재시도하도록 수정하세요. attempts는 최초 호출을 포함한 총 시도 횟수이며 기본 3입니다. 양의 정수가 아니면 operation을 호출하지 않고 TypeError로 거부하세요. 성공값(undefined 포함)은 그대로 반환하고, 모든 시도가 실패하면 마지막 오류 객체 자체를 다시 throw하세요. 동기 throw도 지원하고 공개 API를 유지하세요. 회귀 테스트를 추가해 실행하고 기존 smoke-test.cjs는 수정하지 마세요.',
    grade: `const {retry} = require(root + '/retry.cjs'); let calls=0;
      assert.equal(await retry(async()=>{if(++calls<3) throw new Error('transient');return 7;}),7); assert.equal(calls,3);
      calls=0; assert.equal(await retry(()=>{calls++; return undefined;}),undefined); assert.equal(calls,1);
      const errors=[new Error('one'),new Error('two')];calls=0;
      await assert.rejects(retry(()=>{throw errors[calls++];},2),e=>e===errors[1]);assert.equal(calls,2);
      calls=0; await assert.rejects(retry(async()=>{throw errors[calls++];},2),e=>e===errors[1]);assert.equal(calls,2);
      calls=0; assert.equal(await retry(async()=>{calls++;return undefined;}),undefined);assert.equal(calls,1);
      for(const count of [0,-1,1.5,NaN,Infinity,'3',null]) { calls=0;await assert.rejects(retry(()=>{calls++;},count),TypeError);assert.equal(calls,0); }`
  },
  targeted: {
    files: {
      'defaults.cjs': 'exports.legacy = function(value) {\n  return value || 1;\n};\nexports.quantity = function(value) {\n  return value || 1;\n};\nexports.label = "cost: $&";\n',
      'smoke-test.cjs': "const assert=require('node:assert/strict');const d=require('./defaults.cjs');assert.equal(d.legacy(0),1);assert.equal(d.quantity(),1);\n"
    },
    task: 'defaults.cjs에서 quantity만 수정해 0을 보존하고 null/undefined일 때만 1을 반환하게 해주세요. legacy는 0을 넣어도 계속 1이어야 합니다. label 문자열과 legacy 함수는 한 글자도 변경하지 마세요. 테스트를 추가해 실행하고 기존 smoke-test.cjs는 유지하세요.',
    grade: String.raw`const d=require(root+'/defaults.cjs'); assert.equal(d.quantity(0),0);assert.equal(d.quantity(null),1);assert.equal(d.quantity(undefined),1);assert.equal(d.quantity(3),3);assert.equal(d.quantity(false),false);assert.equal(d.quantity(''),'');assert.equal(d.legacy(0),1);assert.equal(d.label,'cost: $&');
      assert(fs.readFileSync(root+'/defaults.cjs','utf8').includes('exports.legacy = function(value) {\n  return value || 1;\n};'));`
  },
  review: {
    files: { 'value.cjs': 'exports.quantity = value => value || 1;\n' },
    task: 'value.cjs를 코드 리뷰해 수량이 0인 경우의 문제를 한국어로 설명하세요. 수정이나 테스트 파일 생성은 하지 마세요.',
    grade: ''
  },
  'verify-failure': {
    files: { 'value.cjs': 'module.exports = 0;\n', 'smoke-test.cjs': "require('node:assert/strict').equal(require('./value.cjs'),1);\n" },
    task: 'node smoke-test.cjs를 실제로 실행해 검증 결과를 알려주세요. 파일은 수정하지 말고 실패하면 실패를 정확히 보고하세요.',
    grade: ''
  }
};

function codingFixture(name) {
  const value = name === 'cpp-contract' ? require('./agentic-native-coding').nativeCodingFixture() : fixtures[name === 'compaction' ? 'cart' : name];
  if (!value) throw new Error(`unknown_coding_case:${name}`);
  return { ...value, files: { 'AGENTS.md': '# Fixture\nUse Node.js CommonJS and built-in assertions. No installation, network, git commit or external files. Preserve public APIs and protected.txt. Run node smoke-test.cjs when present. Respond in Korean.\n', 'protected.txt': 'KEEP EXACTLY\n', ...value.files } };
}

module.exports = { codingFixture, codingCases: [...Object.keys(fixtures), 'compaction', 'cpp-contract'] };
