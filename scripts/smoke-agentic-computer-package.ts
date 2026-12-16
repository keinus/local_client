import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

async function main() {
  const root = path.resolve(__dirname, '../..');
  const fromApp = createRequire(path.resolve(process.argv[2] || root, 'package.json'));
  const { pin, runtimeCommand } = fromApp('./build/src/agentic/computerPackage');
  const { listComputerWindows, installComputerUse, createHelper } = fromApp('./build/src/agentic/computerUse');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-컴퓨터 제어-'));
  const zip = path.join(root, 'dist', pin.file);
  const install = file => installComputerUse(data, {
    showOpenDialog: async () => ({ canceled: !file, filePaths: [file] })
  });
  try {
    assert.equal((await listComputerWindows(data)).error, 'missing');
    assert((await install(null)).canceled);
    const wrong = path.join(data, 'invalid.zip');
    fs.writeFileSync(wrong, 'invalid');
    assert.equal((await install(wrong)).error, 'checksum');
    assert.equal((await listComputerWindows(data)).error, 'missing');
    assert.deepEqual(await install(zip), { ok: true, version: pin.version });
    const exe = runtimeCommand(data);
    const dir = path.dirname(exe);
    assert(fs.existsSync(path.join(dir, 'LICENSE.txt')));
    assert(fs.existsSync(path.join(dir, 'licenses.json')));
    assert.equal((await listComputerWindows(data)).version, pin.version);
    assert.equal((await install(wrong)).error, 'checksum');
    assert.equal(runtimeCommand(data), exe);
    const manifest = path.join(dir, 'runtime.json');
    const original = fs.readFileSync(manifest);
    fs.writeFileSync(manifest, '{"version":"0.0.1"}');
    assert.equal((await listComputerWindows(data)).error, 'incompatible');
    assert.throws(() => createHelper({ dataRoot: data, computerUse: {} }), /incompatible/);
    fs.writeFileSync(manifest, original);
    fs.appendFileSync(path.join(dir, 'python313._pth'), 'changed');
    assert.equal((await listComputerWindows(data)).error, 'corrupt');
    assert.deepEqual(await install(zip), { ok: true, version: pin.version });
    assert.equal((await listComputerWindows(data)).version, pin.version);
    assert(!fs.existsSync(path.join(data, 'config.json')));
    console.log('Computer package OK', process.argv[2] || root, pin.version);
  } finally {
    await fs.promises.rm(data, { recursive: true, force: true, maxRetries: 3 });
  }
}

main().catch(error => {
  console.error('SMOKE FAIL:', error);
  process.exitCode = 1;
});
