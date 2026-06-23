const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const EXTRACTABLE_DOCUMENT_EXTENSIONS = new Set(['.ipynb', '.docx', '.xlsx']);
const MAX_XLSX_BYTES = 50 * 1024 * 1024;
const MAX_XLSX_ROWS_PER_SHEET = 5000;
const MAX_XLSX_COLS = 256;

function isExtractableDocument(filePath) {
  return EXTRACTABLE_DOCUMENT_EXTENSIONS.has(path.extname(String(filePath || '')).toLowerCase());
}

function xmlDecode(value) {
  return String(value || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function stripTags(value) {
  return xmlDecode(String(value || '').replace(/<[^>]+>/g, ''));
}

function parseZipEntries(filePath) {
  const buf = fs.readFileSync(filePath);
  let eocd = -1;
  for (let index = buf.length - 22; index >= Math.max(0, buf.length - 65558); index -= 1) {
    if (buf.readUInt32LE(index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip_eocd_not_found');
  const totalEntries = buf.readUInt16LE(eocd + 10);
  let cursor = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < totalEntries; i += 1) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) throw new Error('zip_central_directory_invalid');
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const fileNameLength = buf.readUInt16LE(cursor + 28);
    const extraLength = buf.readUInt16LE(cursor + 30);
    const commentLength = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + fileNameLength).toString('utf8');
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('zip_local_header_invalid');
    const localNameLength = buf.readUInt16LE(localOffset + 26);
    const localExtraLength = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = buf.subarray(dataStart, dataStart + compressedSize);
    entries.set(name.replaceAll('\\', '/'), () => {
      if (method === 0) return data;
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error(`zip_method_unsupported:${method}`);
    });
    cursor += 46 + fileNameLength + extraLength + commentLength;
  }
  return entries;
}

function zipText(entries, name) {
  const read = entries.get(name);
  if (!read) throw new Error(`zip_entry_missing:${name}`);
  return read().toString('utf8');
}

function extractNotebook(filePath) {
  let nb;
  try {
    nb = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(`notebook_extract_failed:${err?.message || err}`);
  }
  const cells = Array.isArray(nb?.cells)
    ? nb.cells
    : Array.isArray(nb?.worksheets)
      ? nb.worksheets.flatMap((sheet) => Array.isArray(sheet?.cells) ? sheet.cells : [])
      : [];
  const counts = { markdown: 0, code: 0, raw: 0 };
  const labels = { markdown: 'Markdown', code: 'Code', raw: 'Raw' };
  const out = [];
  for (const cell of cells) {
    const type = String(cell?.cell_type || '');
    if (!Object.prototype.hasOwnProperty.call(labels, type)) continue;
    counts[type] += 1;
    const source = Array.isArray(cell.source) ? cell.source.join('') : String(cell.source || '');
    out.push(`# -- ${labels[type]} cell ${counts[type]} --`, source.trimEnd(), '');
  }
  if (!out.length) throw new Error('notebook_no_readable_cells');
  return out.join('\n').trimEnd() + '\n';
}

function extractDocx(filePath) {
  const entries = parseZipEntries(filePath);
  const xml = zipText(entries, 'word/document.xml');
  const paragraphs = xml.split(/<\/w:p>/);
  const lines = [];
  for (const para of paragraphs) {
    const parts = [];
    const re = /<w:(t|tab|br|cr)\b[^>]*>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g;
    let match;
    while ((match = re.exec(para))) {
      const kind = match[1] || match[3] || '';
      if (kind === 't') parts.push(xmlDecode(match[2] || ''));
      else if (kind === 'tab') parts.push('\t');
      else if (kind === 'br' || kind === 'cr') parts.push('\n');
    }
    lines.push(...parts.join('').split('\n'));
  }
  if (!lines.some((line) => line.trim())) throw new Error('docx_no_extractable_text');
  return lines.join('\n').trimEnd() + '\n';
}

function sharedStrings(entries) {
  if (!entries.has('xl/sharedStrings.xml')) return [];
  const xml = zipText(entries, 'xl/sharedStrings.xml');
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)]
    .map((match) => [...String(match[1] || '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
      .map((row) => xmlDecode(row[1] || ''))
      .join(''));
}

function workbookRels(entries) {
  if (!entries.has('xl/_rels/workbook.xml.rels')) return {};
  const xml = zipText(entries, 'xl/_rels/workbook.xml.rels');
  const rels = {};
  for (const match of xml.matchAll(/<Relationship\b([^>]+?)\/>/g)) {
    const attrs = match[1] || '';
    const id = attrs.match(/\bId="([^"]+)"/)?.[1] || '';
    const target = attrs.match(/\bTarget="([^"]+)"/)?.[1] || '';
    if (id && target) rels[id] = target.startsWith('xl/') ? target : `xl/${target.replace(/^\/+/, '')}`;
  }
  return rels;
}

function workbookSheets(entries) {
  const xml = zipText(entries, 'xl/workbook.xml');
  const sheets = [];
  for (const match of xml.matchAll(/<sheet\b([^>]+?)\/>/g)) {
    const attrs = match[1] || '';
    sheets.push({
      name: xmlDecode(attrs.match(/\bname="([^"]+)"/)?.[1] || 'Sheet'),
      state: attrs.match(/\bstate="([^"]+)"/)?.[1] || 'visible',
      rid: attrs.match(/\br:id="([^"]+)"/)?.[1] || ''
    });
  }
  return sheets;
}

function colIndex(ref) {
  let out = 0;
  for (const ch of String(ref || '')) {
    if (!/[A-Za-z]/.test(ch)) break;
    out = out * 26 + ch.toUpperCase().charCodeAt(0) - 64;
  }
  return Math.max(0, out - 1);
}

function cellValue(cellXml, shared) {
  const type = cellXml.match(/\bt="([^"]+)"/)?.[1] || '';
  const value = stripTags(cellXml.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1] || '');
  if (type === 's') return shared[Number(value)] || '';
  if (type === 'inlineStr') return stripTags(cellXml.match(/<is\b[^>]*>([\s\S]*?)<\/is>/)?.[1] || '');
  if (type === 'b') return value === '1' || /^true$/i.test(value) ? 'TRUE' : 'FALSE';
  return value;
}

function sheetRows(xml, shared) {
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    if (rows.length >= MAX_XLSX_ROWS_PER_SHEET) break;
    const cells = {};
    let maxCol = -1;
    for (const cellMatch of String(rowMatch[1] || '').matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const ref = String(cellMatch[1] || '').match(/\br="([^"]+)"/)?.[1] || '';
      const col = ref ? colIndex(ref) : maxCol + 1;
      if (col >= MAX_XLSX_COLS) continue;
      cells[col] = cellValue(cellMatch[0], shared);
      maxCol = Math.max(maxCol, col);
    }
    rows.push(maxCol >= 0
      ? Array.from({ length: maxCol + 1 }, (_row, index) => cells[index] || '')
      : []);
  }
  while (rows.length && !rows[rows.length - 1].some((value) => String(value || '').trim())) rows.pop();
  return rows;
}

function extractXlsx(filePath) {
  const stat = fs.statSync(filePath);
  if (stat.size > MAX_XLSX_BYTES) throw new Error('xlsx_too_large');
  const entries = parseZipEntries(filePath);
  const shared = sharedStrings(entries);
  const rels = workbookRels(entries);
  const out = [];
  for (const sheet of workbookSheets(entries)) {
    if (sheet.state === 'hidden' || sheet.state === 'veryHidden') continue;
    const part = rels[sheet.rid];
    if (!part || !entries.has(part)) continue;
    const rows = sheetRows(zipText(entries, part), shared);
    out.push(`# -- Sheet: ${sheet.name} --`);
    out.push(...rows.map((row) => row.join('\t')));
    if (!rows.length) out.push('(empty)');
    out.push('');
  }
  if (!out.length) throw new Error('xlsx_no_visible_content');
  return out.join('\n').trimEnd() + '\n';
}

function extractDocumentText(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.ipynb') return extractNotebook(filePath);
  if (ext === '.docx') return extractDocx(filePath);
  if (ext === '.xlsx') return extractXlsx(filePath);
  throw new Error(`unsupported_extractable_document:${ext}`);
}

module.exports = {
  EXTRACTABLE_DOCUMENT_EXTENSIONS,
  extractDocumentText,
  isExtractableDocument
};
