const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const KB_ZIP_MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const KB_ZIP_MAX_ENTRY_BYTES = 16 * 1024 * 1024;
const KB_ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;
const KB_ZIP_MAX_ENTRIES = 100000;

const zipCrcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xFFFFFFFF;
  for (const byte of buffer) c = zipCrcTable[(c ^ byte) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function kbZipError(code, detail = '') {
  const err: any = new Error(detail ? `${code}:${detail}` : String(code || 'kb_zip_error'));
  err.code = String(code || 'kb_zip_error');
  return err;
}

function assertSafeKbZipEntryName(value) {
  const entryName = String(value || '').trim().replaceAll('\\', '/');
  if (!entryName) throw kbZipError('kb_zip_entry_unsafe', 'empty');
  if (entryName.startsWith('/') || /^[A-Za-z]:/.test(entryName) || entryName.includes('\0')) {
    throw kbZipError('kb_zip_entry_unsafe', entryName);
  }
  const parts = entryName.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw kbZipError('kb_zip_entry_unsafe', entryName);
  }
  if (path.posix.normalize(entryName) !== entryName) {
    throw kbZipError('kb_zip_entry_unsafe', entryName);
  }
  return entryName;
}

function assertNotCanceled(shouldCancel) {
  if (typeof shouldCancel === 'function' && shouldCancel()) {
    const err: any = new Error('job_canceled');
    err.code = 'job_canceled';
    throw err;
  }
}

function writeZipArchive(zipPath, entries) {
  const targetPath = String(zipPath || '').trim();
  if (!targetPath) throw new Error('zip_path_required');
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const localParts = [];
  const centralParts = [];
  const seen = new Set();
  let offset = 0;
  for (const entry of entries) {
    const entryName = assertSafeKbZipEntryName(entry.name);
    if (seen.has(entryName)) throw kbZipError('kb_zip_entry_duplicate', entryName);
    seen.add(entryName);
    const nameBuffer = Buffer.from(entryName, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data || ''), 'utf8');
    const compressed = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuffer, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuffer);
    offset += local.length + nameBuffer.length + compressed.length;
  }
  const centralOffset = offset;
  const centralBuffer = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054B50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);
  fs.writeFileSync(targetPath, Buffer.concat([...localParts, centralBuffer, end]));
}

function findZipEndOfCentralDirectory(buffer) {
  const min = Math.max(0, buffer.length - 22 - 0xFFFF);
  for (let offset = buffer.length - 22; offset >= min; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054B50) return offset;
  }
  throw kbZipError('kb_zip_invalid', 'missing_eocd');
}

function readZipArchive(zipPath, options: any = {}) {
  const sourcePath = String(zipPath || '').trim();
  if (!sourcePath) throw new Error('zip_path_required');
  const shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : null;
  assertNotCanceled(shouldCancel);
  const archiveBytes = fs.statSync(sourcePath).size;
  const maxArchiveBytes = Math.max(1, Number(options.maxArchiveBytes || KB_ZIP_MAX_ARCHIVE_BYTES));
  if (archiveBytes > maxArchiveBytes) {
    throw kbZipError('kb_zip_archive_too_large', `${archiveBytes}:${maxArchiveBytes}`);
  }
  const buffer = fs.readFileSync(sourcePath);
  assertNotCanceled(shouldCancel);
  const eocd = findZipEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const maxEntries = Math.max(1, Number(options.maxEntries || KB_ZIP_MAX_ENTRIES));
  if (entryCount > maxEntries) throw kbZipError('kb_zip_too_many_entries', `${entryCount}:${maxEntries}`);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (centralOffset + centralSize > buffer.length) throw kbZipError('kb_zip_invalid', 'central_directory_out_of_range');
  const entries = new Map();
  let offset = centralOffset;
  let totalUncompressedBytes = 0;
  const maxEntryBytes = Math.max(1, Number(options.maxEntryBytes || KB_ZIP_MAX_ENTRY_BYTES));
  const maxTotalBytes = Math.max(1, Number(options.maxTotalBytes || KB_ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES));
  for (let index = 0; index < entryCount; index += 1) {
    assertNotCanceled(shouldCancel);
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014B50) {
      throw kbZipError('kb_zip_invalid', 'central_header_invalid');
    }
    const method = buffer.readUInt16LE(offset + 10);
    const expectedCrc = buffer.readUInt32LE(offset + 16);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    if (uncompressedSize > maxEntryBytes) {
      throw kbZipError('kb_zip_entry_too_large', `${index}:${uncompressedSize}:${maxEntryBytes}`);
    }
    if (totalUncompressedBytes + uncompressedSize > maxTotalBytes) {
      throw kbZipError('kb_zip_total_too_large', `${totalUncompressedBytes + uncompressedSize}:${maxTotalBytes}`);
    }
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const nameStart = offset + 46;
    const entryName = assertSafeKbZipEntryName(buffer.slice(nameStart, nameStart + nameLength).toString('utf8'));
    offset = nameStart + nameLength + extraLength + commentLength;
    if (entries.has(entryName)) throw kbZipError('kb_zip_entry_duplicate', entryName);
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034B50) {
      throw kbZipError('kb_zip_invalid', `local_header_invalid:${entryName}`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) throw kbZipError('kb_zip_invalid', `entry_out_of_range:${entryName}`);
    const compressed = buffer.slice(dataStart, dataEnd);
    let data;
    if (method === 0) {
      data = compressed;
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(compressed, { maxOutputLength: maxEntryBytes });
      } catch (err) {
        if (String(err?.code || '').includes('BUFFER_TOO_LARGE') || String(err?.message || '').includes('maxOutputLength')) {
          throw kbZipError('kb_zip_entry_too_large', `${entryName}:${maxEntryBytes}`);
        }
        throw err;
      }
    } else {
      throw kbZipError('kb_zip_compression_unsupported', `${entryName}:${method}`);
    }
    if (data.length !== uncompressedSize) throw kbZipError('kb_zip_invalid', `size_mismatch:${entryName}`);
    totalUncompressedBytes += data.length;
    if (totalUncompressedBytes > maxTotalBytes) {
      throw kbZipError('kb_zip_total_too_large', `${totalUncompressedBytes}:${maxTotalBytes}`);
    }
    if (crc32(data) !== expectedCrc) throw kbZipError('kb_zip_invalid', `crc_mismatch:${entryName}`);
    entries.set(entryName, data);
  }
  return entries;
}

module.exports = {
  assertSafeKbZipEntryName,
  kbZipError,
  readZipArchive,
  writeZipArchive
};
