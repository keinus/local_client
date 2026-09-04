const yauzl = require('yauzl');
const { fail, checkAbort } = require('./contracts');
const CRC_TABLE = Array.from({length: 256}, (_, value) => {
  for (let n = 0; n < 8; n++) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : value >>> 1;
  return value >>> 0;
});
function crcChunk(crc, buffer) {
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return crc;
}
async function walkZip(file, limits, visit, signal?) {
  const zip: any = await new Promise((resolve, reject) => yauzl.open(file, {
    lazyEntries: true, validateEntrySizes: true, strictFileNames: true, autoClose: false
  }, (err, value) => err ? reject(err) : resolve(value)));
  let entries = 0;
  let expanded = 0;
  const names = new Set();
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const abort = () => finish(new Error('knowledge_canceled'));
      const finish = (error?) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', abort);
        if (error) { zip.close(); reject(error); } else resolve();
      };
      signal?.addEventListener('abort', abort, { once: true });
      zip.on('error', finish);
      zip.on('end', () => finish());
      zip.on('entry', async (entry) => {
        try {
          checkAbort(signal);
          const name = entry.fileName;
          if (++entries > limits.entries || names.has(name) || !name || name.includes('\\') ||
              /(^\/|^[A-Za-z]:|[\x00-\x1f])/.test(name) || name.split('/').some((p) => p === '..' || p === '.') ||
              ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000 || (entry.generalPurposeBitFlag & 1)) fail('knowledge_unsafe_archive');
          names.add(name);
          if (entry.uncompressedSize > limits.bytes || expanded + entry.uncompressedSize > limits.bytes) fail('knowledge_archive_limit');
          if (name.endsWith('/')) { zip.readEntry(); return; }
          const stream: any = await new Promise((res, rej) => zip.openReadStream(entry, (err, value) => err ? rej(err) : res(value)));
          let size = 0;
          let crc = 0xffffffff;
          async function* checked() {
            for await (const bytes of stream) {
              checkAbort(signal);
              size += bytes.length;
              expanded += bytes.length;
              if (expanded > limits.bytes || size > entry.uncompressedSize) fail('knowledge_archive_limit');
              crc = crcChunk(crc, bytes);
              yield bytes;
            }
            if (size !== entry.uncompressedSize || ((crc ^ 0xffffffff) >>> 0) !== entry.crc32) fail('knowledge_archive_crc');
          }
          await visit(name, checked(), entry);
          if (!settled) zip.readEntry();
        } catch (error) { finish(error); }
      });
      if (signal?.aborted) abort(); else zip.readEntry();
    });
    return { entries, expanded };
  } finally { zip.close(); }
}
module.exports = { walkZip };
