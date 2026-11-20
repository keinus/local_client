import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

async function main() {
  const appRoot = path.resolve(process.argv[2] || 'dist/win-unpacked/resources/app.asar');
  const packagedRequire = createRequire(path.join(appRoot, 'package.json'));
  const { resolveCodexExecutable, spawnCodexProcess } = packagedRequire('./build/src/agentic/codexProcess.js');
  const { createCodexClient } = packagedRequire('./build/src/agentic/codexClient.js');
  const executable = resolveCodexExecutable();
  let expectedCodex: string;
  if (process.platform === 'win32' && process.arch === 'x64') {
    const bundle = path.join(path.dirname(appRoot), 'codex-oss', 'x64');
    assert.equal(executable, path.join(bundle, 'bin', 'codex.exe'));
    assert(!fs.existsSync(path.join(`${appRoot}.unpacked`, 'node_modules', '@openai', 'codex-win32-x64')));
    expectedCodex = JSON.parse(fs.readFileSync(path.join(bundle, 'provenance.json'), 'utf8')).cliVersion;
  } else {
    const { version: codexVersion } = require('@openai/codex/package.json');
    assert.equal(packagedRequire('@openai/codex/package.json').version, codexVersion);
    assert(executable.startsWith(`${appRoot}.unpacked${path.sep}`), 'Codex must resolve inside this application package');
    expectedCodex = `codex-cli ${codexVersion}`;
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-package-'));
  let client;
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CODEX_|OPENAI_|CHATGPT_|ELECTRON_)/i.test(key)));
    client = createCodexClient(spawnCodexProcess({ cwd: home, env: { ...env, CODEX_HOME: home } }));
    const initialized = await client.request('initialize', { clientInfo: { name: 'privatearchive_package_smoke', version: '1.0.0' } });
    const reportedVersion = /^\S+\/(\S+)/.exec(initialized.userAgent)?.[1];
    assert.equal(`codex-cli ${reportedVersion}`, expectedCodex);
    client.notify('initialized');
  } finally {
    if (client) await client.close();
    await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  console.log(`PASS: packaged ${expectedCodex} resolves inside the application and initializes over stdio`);
}

void main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
