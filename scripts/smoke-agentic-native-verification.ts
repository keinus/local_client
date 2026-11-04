const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { createExecutionEvidenceTracker } = require('../src/agentic/runtime/executionEvidence');
const { isVerificationCommand, nativeVerificationKind, verificationDiagnostics, isNativeCodePath } = require('../src/agentic/runtime/verificationPolicy');
const { completionFixture } = require('./fixtures/completion-runtime');

async function main() {
  for (const command of ['g++ -std=c++17 api.cc main.cc -o app', 'clang++-21 api.cpp main.cpp -o app',
    'aarch64-linux-gnu-g++ api.cpp main.cpp -o app', '& "C:\\Program Files\\LLVM\\bin\\clang++.exe" api.cpp main.cpp -o app',
    'cl.exe /std:c++17 api.cpp main.cpp /Fe:app.exe', 'clang-cl.exe api.cpp main.cpp',
    'cmake --build build --target app', 'cmake --build build --config Release', 'ninja -C build app',
    'make -j2 app', 'mingw32-make all', 'nmake /f Makefile', 'nmake /NOLOGO', 'MSBuild.exe app.sln /t:Rebuild']) {
    assert.equal(nativeVerificationKind(command), 'build', command);
    assert.equal(isVerificationCommand(command), true, command);
  }
  for (const command of ['g++ -std=c++17 -fsyntax-only api.cc main.cc', 'clang++ -c api.cpp', 'cl.exe /Zs api.cpp', 'cl /c api.cpp']) {
    assert.equal(nativeVerificationKind(command), 'compile', command);
    assert.equal(isVerificationCommand(command), true, command);
  }
  for (const command of ['g++ --version', 'g++ -E api.cpp', 'g++ -S api.cpp', 'g++ -MM api.cpp',
    'g++ -### api.cpp', 'g++ -dumpmachine api.cpp', 'g++ @args.rsp api.cpp', 'g++ -o output.cpp',
    'cl /P api.cpp', 'cl /? api.cpp', 'cmake -S . -B build', 'cmake --build build --target clean',
    'cmake --build build --target=help', 'cmake --build build -- -n', 'ninja -n', 'ninja -t targets',
    'make -qn app', 'make -v', 'ninja -h', 'make --just-print', 'nmake /?', 'nmake /N', 'nmake /Q', 'nmake /AN', 'MSBuild.exe app.sln /version', 'MSBuild.exe app.sln /t:Clean', 'MSBuild app.sln /pp:out.xml',
    'g++ api.cpp; echo PASS', 'g++ api.cpp && echo PASS', 'g++ api.cpp | echo PASS', 'node test.cjs', 'ctest']) {
    assert.equal(nativeVerificationKind(command), null, command);
  }
  for (const file of ['api.hh', 'api.hpp', 'api.H', 'api.cc', 'api.c++', 'api.ipp', 'api.tpp', 'api.cppm']) assert(isNativeCodePath(file), file);
  for (const file of ['api.ts', 'api.cpp.md', 'report.md']) assert(!isNativeCodePath(file), file);
  const diagnostics = verificationDiagnostics({ stderr: '\u001b[31mapi.cpp:2: error: no declaration matches\u001b[0m\n'.repeat(30) });
  assert.deepEqual(diagnostics, ['api.cpp:2: error: no declaration matches']);
  assert(verificationDiagnostics({ stderr: 'error: '.repeat(1000) })[0].length <= 500);

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-native-'));
  const root = path.join(dataRoot, 'workspace');
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(root, 'bin'));
  try {
    fs.writeFileSync(path.join(root, 'api.hh'), '#pragma once\nnamespace calc { int add(int a, int b); struct Meter { int total() const; }; }\n');
    fs.writeFileSync(path.join(root, 'api.cc'), '#include "api.hh"\nnamespace calc { int add(int a, int b) { return a + b; } int Meter::total() const { return 7; } }\n');
    fs.writeFileSync(path.join(root, 'main.cc'), '#include "api.hh"\nint main() { const calc::Meter m; return calc::add(2, 3) == 5 && calc::add(-2, 2) == 0 && m.total() == 7 ? 0 : 1; }\n');
    fs.writeFileSync(path.join(root, 'other.test.cjs'), 'console.log("PASS unrelated test");\n');
    const options = { dataRoot, workspaceContext: { workspaceRoot: root, workspaceId: 'native-check',
      policy: { writeMode: 'allow', executeMode: 'allow', readRoots: [root] } }, toolsets: ['file', 'terminal'], agenticConfig: { approvals: { mode: 'off' } } };
    const runtime = new PrivateAgentRuntime(options);
    runtime.registry = createAgenticToolRegistry(options);
    runtime.messages = [{ role: 'user', content: 'Fix the C++ implementation.' }];
    runtime.completionContract = { status: 'reviewed', requirements: [{ id: 'change', kind: 'change' }, { id: 'check', kind: 'check' }] };
    let sequence = 0;
    const run = async (name, args) => (await runtime.executeToolCalls([{ id: `native-${++sequence}`, name, arguments: args }], sequence, 'native')).results[0];
    const write = content => run('write_file', { path: 'api.cc', content });
    const broken = '#include "api.hh"\nnamespace calc { int sum(int a, int b) { return a - b; } int Meter::total() { return 7; } }\n';
    await run('read_file', { path: 'api.cc' });
    const edited = await write(broken);
    assert.match(edited.executionEvidence.verificationGuidance, /declarations.*definitions/);
    assert.match(runtime.actionFinalizationRecoveryInstruction('수정 완료했습니다.'), /linking/);
    assert.equal(runtime.completionEvidence.status, 'implemented_unverified');
    assert.equal(runtime.actionFinalizationRecoveryInstruction('수정했습니다. 빌드는 실행하지 못했습니다.'), '');
    assert.equal(runtime.completionEvidence.verified, false);
    await run('terminal', { command: 'node other.test.cjs' });
    assert(runtime.actionFinalizationRecoveryInstruction('구현했습니다. 테스트 통과했습니다.'), 'unrelated tests cannot verify native edits');
    assert.equal(runtime.completionEvidence.verified, false);

    const tracker = createExecutionEvidenceTracker(options.workspaceContext);
    const call = { name: 'terminal', arguments: { command: 'g++ api.cc main.cc -o app' } };
    const killed = tracker.after(call, { exitCode: 0, signal: 'SIGTERM' }, tracker.before(call));
    assert.equal(killed.verification.completed, false, 'signaled checks cannot establish success');
    const launch = { name: 'terminal', arguments: { ...call.arguments, background: true } };
    tracker.after(launch, { background: true, processId: 'test-process' }, tracker.before(launch));
    const wait = { name: 'process', arguments: { operation: 'wait' } };
    const failed = tracker.after(wait, { process: { id: 'test-process', status: 'exited', exitCode: 1,
      logs: [{ text: 'undefined reference to calc::add(int, int)' }] } }, tracker.before(wait));
    assert.match(failed.verification.diagnostics[0], /undefined reference/);
    fs.writeFileSync(path.join(root, 'tracked.exe'), 'fixture executable bytes');
    const fakeBuild = { name: 'terminal', arguments: { command: 'g++ main.cc -o tracked.exe' } };
    tracker.after(fakeBuild, { exitCode: 0 }, tracker.before(fakeBuild));
    const fakeRun = { name: 'terminal', arguments: { command: './tracked.exe' } };
    assert.equal(tracker.after(fakeRun, { exitCode: 1 }, tracker.before(fakeRun)).verification.kind, 'native-execution');
    for (const command of ['./tracked.exe --help', 'tracked.exe', './unbuilt.exe']) {
      const unknown = { name: 'terminal', arguments: { command } };
      assert.equal(tracker.after(unknown, { exitCode: 0 }, tracker.before(unknown)).verification.accepted, false, command);
    }
    fs.writeFileSync(path.join(root, 'tracked.exe'), 'different executable bytes');
    assert.equal(tracker.after(fakeRun, { exitCode: 0 }, tracker.before(fakeRun)).verification.accepted, false, 'changed binary cannot inherit an earlier build');

    const candidates = process.env.AGENTIC_CXX ? [process.env.AGENTIC_CXX]
      : ['g++', 'clang++', ...(process.platform === 'win32' ? ['C:/msys64/mingw64/bin/g++.exe', 'C:/Program Files/LLVM/bin/clang++.exe'] : [])];
    const compiler = candidates
      .filter(Boolean).find(candidate => spawnSync(candidate, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).status === 0);
    if (!compiler) {
      if (process.env.AGENTIC_CXX) throw new Error('AGENTIC_CXX is unavailable');
      console.log('SMOKE SKIP: real C++ compiler fixture (set AGENTIC_CXX); policy and runtime checks passed');
      return;
    }
    if (path.isAbsolute(compiler)) process.env.PATH = path.dirname(compiler) + path.delimiter + process.env.PATH;
    const gate = await completionFixture(['change', { kind: 'check', checkKind: 'link' }], {
      files: { 'api.cpp': 'int old_name() { return 0; }', 'main.cpp': 'int requested(); int main() { return requested(); }' }
    });
    require('./fixtures/verification-plan').registerFixtureCheck(gate.runtime, compiler, '.', ['api.cpp', 'main.cpp', '-o', 'app.exe']);
    await gate.run('write_file', { path: 'api.cpp', content: 'int other_name() { return 0; }' });
    await gate.run('terminal', { command: compiler, args: ['-fsyntax-only', 'api.cpp', 'main.cpp'] });
    assert.equal((await gate.assess('Build completed.')).taskStatus, 'incomplete', 'production gate must reject compile-only link evidence');
    await gate.run('terminal', { command: compiler, args: ['api.cpp', 'main.cpp', '-o', 'app.exe'] });
    await gate.run('terminal', { command: 'node unrelated.test.cjs' });
    assert.equal((await gate.assess('Build completed.')).taskStatus, 'incomplete', 'production gate must preserve actual link failure');
    await gate.run('write_file', { path: 'api.cpp', content: 'int requested() { return 0; }' });
    await gate.run('terminal', { command: compiler, args: ['api.cpp', 'main.cpp', '-o', 'app.exe'] });
    assert.equal((await gate.assess('Build completed.')).taskStatus, 'complete', 'successful real link rerun resolves the failure');
    const compile = () => run('terminal', { command: compiler, args: ['-std=c++17', '-fsyntax-only', 'api.cc', 'main.cc'] });
    const build = (background = false) => run('terminal', { command: compiler, args: ['-std=c++17', 'api.cc', 'main.cc', '-o', 'bin/app.exe'], background });
    const execute = () => run('terminal', { command: process.platform === 'win32' ? '.\\bin\\app.exe' : './bin/app.exe' });
    const mismatch = await compile();
    assert.equal(mismatch.ok, false, 'const mismatch must fail real compilation');
    assert.equal(mismatch.executionEvidence.verification.accepted, true);
    assert(mismatch.executionEvidence.verification.diagnostics.length, 'real compiler errors must survive as evidence');
    assert.match(runtime.actionFinalizationRecoveryInstruction('수정 완료했습니다.'), /Observed diagnostic data/);
    assert.match(runtime.formatWorkStateForInjection(), /observed_checks.*unregistered failures are report-only/);
    await write(broken.replace('total()', 'total() const'));
    assert.equal((await compile()).ok, true, 'free-function name mismatch can pass syntax-only checks');
    assert(runtime.actionFinalizationRecoveryInstruction('수정 완료했습니다.'), 'syntax success cannot prove declarations link');
    const linked = await build();
    assert.equal(linked.ok, false, 'missing add definition must fail real linking');
    assert.match(linked.executionEvidence.verification.diagnostics.join('\n'), /undefined reference|undefined symbol/i);
    await run('terminal', { command: 'node other.test.cjs' });
    assert(runtime.actionFinalizationRecoveryInstruction('수정 완료했습니다.'), 'unrelated pass must preserve link failure');
    const correct = '#include "api.hh"\nnamespace calc { int add(int a, int b) { return b + a; } int Meter::total() const { return 7; } }\n';
    await write(correct);
    assert.equal((await build()).ok, true);
    const executed = await execute();
    assert.equal(executed.ok, true, 'linked behavior must pass');
    assert.equal(executed.executionEvidence.verification.kind, 'native-execution');
    assert.equal(runtime.actionFinalizationRecoveryInstruction('수정했고 빌드 통과했습니다.'), '');
    assert.equal(runtime.completionEvidence.verified, true);
    await write(correct.replace('b + a', 'b - a'));
    assert.equal((await build()).ok, true, 'behavior bugs can compile and link successfully');
    assert.equal((await execute()).ok, false, 'the built executable must catch the wrong arithmetic');
    assert(runtime.actionFinalizationRecoveryInstruction('빌드와 테스트 통과했습니다.'), 'a real executable failure must block a success claim');
    await write(correct);
    assert.equal((await build()).ok, true);
    assert(runtime.actionFinalizationRecoveryInstruction('수정 완료했습니다.'), 'rebuilding alone cannot clear the failed executable check');
    assert.equal((await execute()).ok, true);
    assert.equal(runtime.actionFinalizationRecoveryInstruction('빌드와 테스트 통과했습니다.'), '');
    await run('read_file', { path: 'api.hh' });
    await run('write_file', { path: 'api.hh', content: fs.readFileSync(path.join(root, 'api.hh'), 'utf8') + '// updated public header\n' });
    assert(runtime.actionFinalizationRecoveryInstruction('빌드 통과했습니다.'), 'a later header edit must invalidate prior success');
    assert.equal(runtime.completionEvidence.verified, false);
    const launched = await build(true);
    const waited = await run('process', { operation: 'wait', processId: launched.output.processId, timeoutMs: 10000 });
    assert.equal(waited.executionEvidence.verification.exitCode, 0);
    assert.equal(runtime.actionFinalizationRecoveryInstruction('빌드 통과했습니다.'), '');
    const state = runtime.continuationStateSnapshot();
    const resumed = new PrivateAgentRuntime(options);
    resumed.restoreContinuationState(state);
    assert(resumed.workLedger.verifications.some(check => check.kind === 'build'), 'build classification must survive resume');
    const fixture = require('./fixtures/agentic-native-coding').nativeCodingFixture();
    const gradeRoot = path.join(dataRoot, 'grading-workspace');
    fs.mkdirSync(gradeRoot);
    for (const [file, content] of Object.entries(fixture.files)) fs.writeFileSync(path.join(gradeRoot, file), content);
    const grader = path.join(dataRoot, 'grader.cjs');
    fs.writeFileSync(grader, `const assert=require('node:assert/strict'),fs=require('node:fs'),root=${JSON.stringify(gradeRoot)};\n(async()=>{${fixture.grade}})().catch(error=>{console.error(error);process.exitCode=1;});`);
    const grade = () => spawnSync(process.execPath, [grader], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(grade().status, 1, 'independent grader must reject the initial C++ defects');
    fs.writeFileSync(path.join(gradeRoot, 'api.cc'), '#include "api.hh"\nnamespace calc { int add(int a,int b) { return a+b; } int Meter::total() const { return 7; } }\n');
    const graded = grade();
    assert.equal(graded.status, 0, `independent grader must accept repaired declarations and behavior: ${graded.stderr}`);
    console.log(`SMOKE PASS: native compile/link feedback, qualifiers, missing definitions, repair, stale checks, background and resume (${compiler})`);
  } finally {
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
