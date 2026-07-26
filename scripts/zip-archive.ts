const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_ENTRY_BYTES = 256 * 1024 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
const MAX_ENTRIES = 60000;
const MAX_COMPRESSION_RATIO = 200;
const UTF8_FLAG = 0x0800;
const DOS_TIME = 0;
const DOS_DATE = (1 << 5) | 1;

type ZipEntry = {
  name: string;
  directory: boolean;
  compressedSize: number;
  uncompressedSize: number;
  data: Buffer;
};

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) ? (0xEDB88320 ^ (value >>> 1)) : (value >>> 1);
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let value = 0xFFFFFFFF;
  for (const byte of buffer) {
    value = crcTable[(value ^ byte) & 0xFF] ^ (value >>> 8);
  }
  return (value ^ 0xFFFFFFFF) >>> 0;
}

function safeEntryName(value) {
  const raw = String(value || '').replaceAll('\\', '/');
  if (!raw || raw.includes('\0') || raw.startsWith('/')) {
    throw new Error(`zip_entry_unsafe:${raw}`);
  }
  if (/^[A-Za-z]:/.test(raw)) throw new Error(`zip_entry_unsafe:${raw}`);
  const normalized = path.posix.normalize(raw);
  if (
    !normalized
    || normalized === '.'
    || normalized === '..'
    || normalized.startsWith('../')
  ) {
    throw new Error(`zip_entry_unsafe:${raw}`);
  }
  return normalized;
}

function ensureInside(root, target) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  if (
    resolvedTarget !== resolvedRoot
    && !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error(`zip_entry_unsafe:${resolvedTarget}`);
  }
  return resolvedTarget;
}

function readZipEntries(input): ZipEntry[] {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  if (!buffer.length) throw new Error('zip_empty');
  if (buffer.length > MAX_ARCHIVE_BYTES) throw new Error('zip_too_large');

  let eocdOffset = -1;
  const minimumOffset = Math.max(0, buffer.length - 65558);
  for (let index = buffer.length - 22; index >= minimumOffset; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      eocdOffset = index;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('zip_invalid:missing_eocd');

  const diskNumber = buffer.readUInt16LE(eocdOffset + 4);
  const centralDisk = buffer.readUInt16LE(eocdOffset + 6);
  const diskEntries = buffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  if (diskNumber !== 0 || centralDisk !== 0 || diskEntries !== totalEntries) {
    throw new Error('zip_multidisk_unsupported');
  }
  if (totalEntries > MAX_ENTRIES) throw new Error('zip_too_many_entries');

  const centralSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (
    centralOffset + centralSize > eocdOffset
    || centralOffset + centralSize > buffer.length
  ) {
    throw new Error('zip_invalid:central_range');
  }

  const entries = [];
  const seen = new Set();
  let totalUncompressed = 0;
  let cursor = centralOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (
      cursor + 46 > buffer.length
      || buffer.readUInt32LE(cursor) !== 0x02014b50
    ) {
      throw new Error('zip_invalid:central_header');
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const headerEnd = cursor + 46 + nameLength + extraLength + commentLength;
    if (headerEnd > buffer.length) throw new Error('zip_invalid:central_entry_range');
    if (flags & 0x0001) throw new Error('zip_encryption_unsupported');
    if (method !== 0 && method !== 8) {
      throw new Error(`zip_method_unsupported:${method}`);
    }

    const rawName = buffer
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString((flags & UTF8_FLAG) ? 'utf8' : 'utf8');
    const name = safeEntryName(rawName);
    const identity = name.toLowerCase();
    if (seen.has(identity)) throw new Error(`zip_entry_duplicate:${name}`);
    seen.add(identity);
    if (uncompressedSize > MAX_ENTRY_BYTES) {
      throw new Error(`zip_entry_too_large:${name}`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_BYTES) throw new Error('zip_total_too_large');
    if (
      compressedSize > 0
      && uncompressedSize / compressedSize > MAX_COMPRESSION_RATIO
    ) {
      throw new Error(`zip_compression_ratio_too_high:${name}`);
    }

    if (
      localOffset + 30 > buffer.length
      || buffer.readUInt32LE(localOffset) !== 0x04034b50
    ) {
      throw new Error(`zip_invalid:local_header:${name}`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) throw new Error(`zip_invalid:data_range:${name}`);
    const compressed = buffer.subarray(dataStart, dataEnd);
    const data = method === 0
      ? Buffer.from(compressed)
      : zlib.inflateRawSync(compressed, {
        maxOutputLength: MAX_ENTRY_BYTES + 1
      });
    if (data.length !== uncompressedSize) {
      throw new Error(`zip_size_mismatch:${name}`);
    }
    if (crc32(data) !== expectedCrc) throw new Error(`zip_crc_mismatch:${name}`);

    entries.push({
      name,
      directory: rawName.endsWith('/'),
      compressedSize,
      uncompressedSize,
      data
    });
    cursor = headerEnd;
  }
  if (cursor !== centralOffset + centralSize) {
    throw new Error('zip_invalid:central_size');
  }
  return entries;
}

function extractZipBuffer(input, targetRoot) {
  const root = path.resolve(targetRoot);
  fs.mkdirSync(root, { recursive: true });
  const written = [];
  for (const entry of readZipEntries(input)) {
    const target = ensureInside(root, path.join(root, ...entry.name.split('/')));
    if (entry.directory || entry.name.endsWith('/')) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entry.data);
    written.push(target);
  }
  return written;
}

function ordinalCompare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function listFiles(root, current = root) {
  const files = [];
  const entries = fs.readdirSync(current, { withFileTypes: true })
    .sort((left, right) => ordinalCompare(left.name, right.name));
  for (const entry of entries) {
    const fullPath = path.join(current, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`zip_symlink_unsupported:${fullPath}`);
    if (entry.isDirectory()) files.push(...listFiles(root, fullPath));
    else if (entry.isFile()) files.push(fullPath);
    else throw new Error(`zip_file_type_unsupported:${fullPath}`);
  }
  return files;
}

function writeZipFromDirectory(sourceRoot, zipPath, topLevel) {
  const root = path.resolve(sourceRoot);
  if (!fs.statSync(root).isDirectory()) throw new Error('zip_source_directory_required');
  const prefix = String(topLevel || '').trim();
  if (!/^[A-Za-z0-9._-]+$/.test(prefix)) {
    throw new Error(`zip_top_level_unsafe:${prefix}`);
  }

  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let totalBytes = 0;
  const files = listFiles(root);
  if (files.length > MAX_ENTRIES) throw new Error('zip_too_many_entries');

  for (const filePath of files) {
    const relative = path.relative(root, filePath).split(path.sep).join('/');
    const nameText = safeEntryName(`${prefix}/${relative}`);
    const name = Buffer.from(nameText, 'utf8');
    const data = fs.readFileSync(filePath);
    if (data.length > MAX_ENTRY_BYTES || data.length > 0xFFFFFFFF) {
      throw new Error(`zip_entry_too_large:${nameText}`);
    }
    totalBytes += data.length;
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error('zip_total_too_large');
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }

  const central = Buffer.concat(centralParts);
  if (offset > 0xFFFFFFFF || central.length > 0xFFFFFFFF) {
    throw new Error('zip32_limit_exceeded');
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);
  fs.mkdirSync(path.dirname(path.resolve(zipPath)), { recursive: true });
  fs.writeFileSync(zipPath, Buffer.concat([...localParts, central, eocd]));
}

module.exports = {
  extractZipBuffer,
  readZipEntries,
  writeZipFromDirectory,
  __test: {
    crc32,
    safeEntryName
  }
};
