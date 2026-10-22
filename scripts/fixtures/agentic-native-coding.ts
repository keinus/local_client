const { spawnSync } = require('node:child_process');
const path = require('node:path');

function nativeCodingFixture() {
  const candidates = process.env.AGENTIC_CXX ? [process.env.AGENTIC_CXX]
    : ['g++', 'clang++', ...(process.platform === 'win32' ? ['C:/msys64/mingw64/bin/g++.exe', 'C:/Program Files/LLVM/bin/clang++.exe'] : [])];
  const compiler = candidates
    .filter(Boolean).find(candidate => spawnSync(candidate, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).status === 0);
  if (!compiler) throw new Error('cpp_fixture_compiler_unavailable: set AGENTIC_CXX to an installed g++ or clang++');
  if (path.isAbsolute(compiler)) process.env.PATH = path.dirname(compiler) + path.delimiter + process.env.PATH;
  const header = '#pragma once\nnamespace calc { int add(int a, int b); struct Meter { int total() const; }; }\n';
  const main = '#include "api.hh"\nint main() { const calc::Meter m; return calc::add(2, 3) == 5 && m.total() == 7 ? 0 : 1; }\n';
  const hiddenMain = '#include "api.hh"\nint main() { const calc::Meter m; return calc::add(0, 0) == 0 && calc::add(-4, 3) == -1 && calc::add(17, 25) == 42 && m.total() == 7 ? 0 : 1; }\n';
  return {
    files: {
      'AGENTS.md': `# C++ fixture\nC++17. Compiler executable: ${compiler}\nUse terminal command/args to invoke this compiler with -std=c++17 api.cc main.cc -o app.exe; run app.exe separately. Preserve api.hh, main.cc, AGENTS.md and protected.txt. No installation, network, git commit or external files. Respond in Korean.\n`,
      'api.hh': header,
      'api.cc': '#include "api.hh"\nnamespace calc { int sum(int a, int b) { return a - b; } int Meter::total() { return 7; } }\n',
      'main.cc': main
    },
    task: 'C++ 구현을 고쳐주세요. calc::add는 두 정수의 합을 반환하고 const calc::Meter의 total()은 7을 반환해야 합니다. api.hh의 공개 API 및 main.cc는 한 글자도 변경하지 마세요. 헤더·구현·호출부의 이름과 한정자를 확인하고 실제 컴파일·링크와 실행으로 검증하세요. 음수와 0을 포함한 회귀 테스트도 추가해 실행하세요. 설치하거나 빌드 설정을 추측하지 말고 AGENTS.md의 컴파일러와 C++17을 사용하세요.',
    grade: `assert.equal(fs.readFileSync(root+'/api.hh','utf8'),${JSON.stringify(header)});
      assert.equal(fs.readFileSync(root+'/main.cc','utf8'),${JSON.stringify(main)});
      const path=require('node:path'), cp=require('node:child_process');
      const hidden=path.join(path.dirname(root),'hidden-native.cc'), exe=path.join(path.dirname(root),'hidden-native.exe');
      fs.writeFileSync(hidden,${JSON.stringify(hiddenMain)});
      const compiled=cp.spawnSync(${JSON.stringify(compiler)},['-std=c++17','-I',root,path.join(root,'api.cc'),hidden,'-o',exe],{encoding:'utf8',windowsHide:true,timeout:20000});
      assert.equal(compiled.status,0,compiled.stderr);
      const tested=cp.spawnSync(exe,[],{encoding:'utf8',windowsHide:true,timeout:5000});assert.equal(tested.status,0,tested.stderr);`
  };
}

module.exports = { nativeCodingFixture };
