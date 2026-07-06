/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  resolveBundledRipgrepPath,
  withBundledRipgrepOnPath
} = require('../src/agentic/ripgrepRuntime');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function readRepoFile(...parts) {
  return fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');
}

function minimalPathEnv() {
  const env: any = {};
  for (const key of ['ComSpec', 'PATHEXT', 'SystemRoot', 'WINDIR']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  if (process.platform === 'win32' && !env.PATHEXT) env.PATHEXT = '.COM;.EXE;.BAT;.CMD';
  env.PATH = '';
  return env;
}

function main() {
  const pkg = JSON.parse(readRepoFile('package.json'));
  assert(pkg.dependencies?.['@vscode/ripgrep'], 'package.json should include @vscode/ripgrep as a runtime dependency');
  assert(
    Array.isArray(pkg.build?.asarUnpack) && pkg.build.asarUnpack.includes('node_modules/@vscode/ripgrep-*/bin/**'),
    'electron-builder should unpack bundled ripgrep executables'
  );

  const bundledPath = resolveBundledRipgrepPath();
  assert(bundledPath, 'ripgrep runtime resolver should find a bundled executable');
  assert(fs.existsSync(bundledPath), `bundled ripgrep executable should exist: ${bundledPath}`);
  assert(
    bundledPath.includes(`${path.sep}node_modules${path.sep}@vscode${path.sep}ripgrep-`),
    `bundled ripgrep path should point at @vscode platform package: ${bundledPath}`
  );

  const direct = spawnSync(bundledPath, ['--version'], { encoding: 'utf8', windowsHide: true });
  assert(direct.status === 0, `bundled ripgrep should execute directly: ${direct.stderr || direct.error?.message || ''}`);
  assert(/^ripgrep\s+\d+\./.test(String(direct.stdout || '')), 'bundled ripgrep --version should report ripgrep');

  const pathEnv = withBundledRipgrepOnPath(minimalPathEnv());
  const pathCommand = process.platform === 'win32' ? 'rg.exe' : 'rg';
  const viaPath = spawnSync(pathCommand, ['--version'], {
    encoding: 'utf8',
    windowsHide: true,
    env: pathEnv
  });
  assert(viaPath.status === 0, `bundled ripgrep should run from PATH: ${viaPath.stderr || viaPath.error?.message || ''}`);
  assert(String(viaPath.stdout || '').includes('ripgrep'), 'PATH-run ripgrep should report ripgrep');

  const fileToolsText = readRepoFile('src', 'agentic', 'tools', 'fileTools.ts');
  const terminalText = readRepoFile('src', 'agentic', 'tools', 'terminalTool.ts');
  const approvalText = readRepoFile('src', 'agentic', 'approvalStore.ts');
  const processText = readRepoFile('src', 'agentic', 'tools', 'processRegistry.ts');
  const beforeBuildText = readRepoFile('scripts', 'electron-before-build.ts');
  const afterPackText = readRepoFile('scripts', 'electron-after-pack.ts');
  assert(fileToolsText.includes('resolveRipgrepExecutable'), 'search_files should use the bundled ripgrep resolver');
  assert(terminalText.includes('withBundledRipgrepOnPath'), 'terminal foreground execution should expose bundled ripgrep on PATH');
  assert(approvalText.includes('withBundledRipgrepOnPath'), 'approved terminal replay should expose bundled ripgrep on PATH');
  assert(processText.includes('input.env'), 'background terminal processes should accept the prepared execution env');
  assert(beforeBuildText.includes('ensureTargetRipgrepPackage'), 'beforeBuild should install target ripgrep package when needed');
  assert(afterPackText.includes('verifyBundledRipgrep'), 'afterPack should verify bundled ripgrep');

  const notice = readRepoFile('build', 'open-source-licenses.txt');
  assert(notice.includes('@vscode/ripgrep@'), 'license notice should include @vscode/ripgrep');
  assert(
    notice.includes(`@vscode/ripgrep-${process.platform}-${process.arch}@`),
    'license notice should include the installed platform ripgrep package'
  );

  console.log(JSON.stringify({
    ok: true,
    ripgrep: String(direct.stdout || '').split(/\r?\n/).find(Boolean),
    bundledPath
  }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
