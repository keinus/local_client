const { TextDecoder } = require('node:util');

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

function replacementCharCount(text) {
  return (String(text || '').match(/\uFFFD/g) || []).length;
}

function decodeWithTextDecoder(buffer, encoding) {
  try {
    return new TextDecoder(encoding).decode(buffer);
  } catch {
    return '';
  }
}

function decodeProcessOutputChunk(chunk) {
  if (chunk == null) return '';
  const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
  if (!buffer.length) return '';
  if (looksUtf16Le(buffer)) return buffer.toString('utf16le').replace(/\u0000/g, '');
  let decoded = buffer.toString('utf8');
  const utf8ReplacementCount = replacementCharCount(decoded);
  if (utf8ReplacementCount > 0) {
    const legacyKorean = decodeWithTextDecoder(buffer, 'euc-kr');
    if (legacyKorean && replacementCharCount(legacyKorean) < utf8ReplacementCount) {
      decoded = legacyKorean;
    }
  }
  return decoded.replace(/\u0000/g, '');
}

module.exports = {
  decodeProcessOutputChunk
};
