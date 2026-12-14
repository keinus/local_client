const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createBrotliDecompress } = require('node:zlib');
const { pipeline } = require('node:stream/promises');

async function installWikiSeed(target, bundle, signal?: AbortSignal) {
  if (fs.existsSync(target)) return false;
  const metadata = path.join(bundle, 'wiki-seed.json');
  const archive = path.join(bundle, 'wiki-seed.sqlite.br');
  if (!fs.existsSync(metadata) || !fs.existsSync(archive)) throw new Error('wiki_seed_missing');
  const text = await fs.promises.readFile(metadata, 'utf8');
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    throw new Error('wiki_seed_invalid');
  }
  const { bytes, sha256 } = manifest || {};
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('wiki_seed_invalid');
  }
  const tmp = target + '.seed.tmp';
  const hash = crypto.createHash('sha256');
  let size = 0;
  // The single-instance lock owns this staging file. A prior interrupted install may have left it behind.
  await fs.promises.rm(tmp, { force: true });
  try {
    const decoder = createBrotliDecompress({ chunkSize: 256 * 1024 });
    decoder.on('data', chunk => {
      size += chunk.length;
      if (size > bytes) decoder.destroy(new Error('wiki_seed_size'));
      hash.update(chunk);
    });
    await pipeline(fs.createReadStream(archive), decoder, fs.createWriteStream(tmp, { flags: 'wx' }), { signal });
    if (size !== bytes || hash.digest('hex') !== sha256) throw new Error('wiki_seed_integrity');
    signal?.throwIfAborted();
    if (fs.existsSync(target)) return false;
    await fs.promises.rename(tmp, target);
    return true;
  } catch (error) {
    if (error.code?.startsWith('ERR_BROTLI') || error.code === 'Z_BUF_ERROR') {
      throw new Error('wiki_seed_invalid', { cause: error });
    }
    throw error;
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
}

module.exports = { installWikiSeed };
