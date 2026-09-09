/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const yazl = require('yazl');
const { installMcpZipPackage } = require('../src/agentic/mcpInstallStore');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-zip-streaming-'));
  const zipPath = path.join(root, 'large.zip');
  const size = 1024 * 1024 * 1024 + 1;
  const chunk = Buffer.alloc(1024 * 1024, 0x5a);
  const compressed = crypto.randomBytes(2 * 1024 * 1024);
  const expectedHash = crypto.createHash('sha256');
  const originalRead = fs.readFileSync;
  let timer;
  try {
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify({
      id: 'large_stream', version: '1.0.0', server: { command: '{node}', args: [] }
    })), 'package/mcp-package.json');
    async function* content() {
      for (let remaining = size; remaining > 0; remaining -= chunk.length) {
        const bytes = chunk.subarray(0, Math.min(remaining, chunk.length));
        expectedHash.update(bytes);
        yield bytes;
      }
    }
    // Stored content makes the archive itself exceed 1 GiB too.
    zip.addReadStream(Readable.from(content()), 'package/large.bin', { compress: false, size });
    zip.addBuffer(compressed, 'package/deflated.bin', { compress: true });
    zip.end({ forceZip64Format: true });
    await pipeline(zip.outputStream, fs.createWriteStream(zipPath));
    assert.ok(fs.statSync(zipPath).size > 1024 * 1024 * 1024);
    fs.readFileSync = (file, ...args) => {
      assert.notEqual(String(file), zipPath, 'installer must never buffer the entire ZIP');
      return originalRead(file, ...args);
    };
    const baseline = process.memoryUsage().arrayBuffers;
    let peak = baseline;
    let ticks = 0;
    timer = setInterval(() => {
      ticks += 1;
      peak = Math.max(peak, process.memoryUsage().arrayBuffers);
    }, 10);
    const installed = await installMcpZipPackage(path.join(root, 'data'), {}, zipPath);
    clearInterval(timer);
    assert.ok(ticks > 10, 'large extraction must allow event-loop progress');
    assert.ok(peak - baseline < 256 * 1024 * 1024, `stream buffers grew by ${peak - baseline} bytes`);
    const output = path.join(installed.installation.dir, 'large.bin');
    assert.equal(fs.statSync(output).size, size);
    const actualHash = crypto.createHash('sha256');
    await pipeline(fs.createReadStream(output), actualHash);
    assert.equal(actualHash.digest('hex'), expectedHash.digest('hex'));
    assert.deepEqual(fs.readFileSync(path.join(installed.installation.dir, 'deflated.bin')), compressed);
    assert.equal(installed.installation.files, 3);
    console.log(JSON.stringify({ ok: true, size, peakBufferGrowth: peak - baseline, ticks }));
  } finally {
    clearInterval(timer);
    fs.readFileSync = originalRead;
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.stack || err}`);
  process.exitCode = 1;
});
