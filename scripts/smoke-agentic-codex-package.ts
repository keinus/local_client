import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

async function main() {
  const appRoot = path.resolve(process.argv[2] || 'dist/win-unpacked/resources/app.asar');
  const packagedRequire = createRequire(path.join(appRoot, 'package.json'));
  const { resolveCodexExecutable, spawnCodexProcess } = packagedRequire('./build/src/agentic/codexProcess.js');
  const { createCodexClient } = packagedRequire('./build/src/agentic/codexClient.js');
  const executable = resolveCodexExecutable();
  assert(executable.startsWith(`${appRoot}.unpacked${path.sep}`), 'Codex must resolve inside this application package');
  const version = spawnSync(executable, ['--version'], { windowsHide: true, encoding: 'utf8' });
  assert.equal(version.status, 0, version.stderr);
  assert.match(version.stdout, /\b0\.167\.0\b/);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-package-'));
  let client;
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CODEX_|OPENAI_|CHATGPT_|ELECTRON_)/i.test(key)));
    client = createCodexClient(spawnCodexProcess({ cwd: home, env: { ...env, CODEX_HOME: home } }));
    const initialized = await client.request('initialize', { clientInfo: { name: 'privatearchive_package_smoke', version: '1.0.0' } });
    assert(initialized.userAgent);
    client.notify('initialized');
  } finally {
    if (client) await client.close();
    await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  console.log('PASS: packaged Codex 0.167.0 resolves without a global install and initializes over stdio');
}

void main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
