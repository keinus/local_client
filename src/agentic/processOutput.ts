function nulCount(buffer, start, length) {
  let count = 0;
  for (let index = start; index < length; index += 2) {
    if (buffer[index] === 0) count += 1;
  }
  return count;
}

function looksUtf16Le(buffer) {
  const length = Math.min(buffer.length, 4096);
  if (length < 4) return false;
  const pairCount = Math.floor(length / 2);
  const evenNuls = nulCount(buffer, 0, length);
  const oddNuls = nulCount(buffer, 1, length);
  return oddNuls >= Math.max(2, Math.floor(pairCount * 0.25)) && oddNuls > evenNuls * 2;
}

function decodeProcessOutputChunk(chunk) {
  if (chunk == null) return '';
  const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
  if (!buffer.length) return '';
  const decoded = looksUtf16Le(buffer) ? buffer.toString('utf16le') : buffer.toString('utf8');
  return decoded.replace(/\u0000/g, '');
}

module.exports = {
  decodeProcessOutputChunk
};
