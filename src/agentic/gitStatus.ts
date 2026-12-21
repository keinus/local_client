// Porcelain v1 -z emits raw paths and puts the destination before the source
// for renames/copies. Only consume complete NUL-terminated records.
function parseShortStatus(stdout) {
  const records = String(stdout || '').split('\0');
  const files = [];
  for (let index = 0; index < records.length - 1; index += 1) {
    const record = records[index];
    if (record.startsWith('## ') || record.length < 4) continue;
    const xy = record.slice(0, 2);
    const file = record.slice(3);
    let originalPath = '';
    if (/[RC]/.test(xy)) {
      if (index + 1 >= records.length - 1) break;
      originalPath = records[++index];
    }
    const untracked = xy === '??';
    const staged = !untracked && xy[0] !== ' ' && xy[0] !== '?';
    const unstaged = !untracked && xy[1] !== ' ';
    files.push({
      path: file,
      originalPath,
      xy,
      staged,
      unstaged,
      untracked,
      status: untracked ? 'untracked' : `${staged ? 'staged' : ''}${staged && unstaged ? '+' : ''}${unstaged ? 'unstaged' : ''}` || 'clean'
    });
  }
  return files;
}

// Keep the UI preview small while validating the full set locally or over SSH.
const RECORD_LIMIT = 16 * 1024 * 1024;
const isConflict = file => /^(DD|AU|UD|UA|DU|AA|UU)$/.test(file.xy);
const statusDigest = text => require('node:crypto').createHash('sha256').update(text).digest('hex');

function statusPreview(result, limit) {
  const text = result.stdout.replace(/^## [^\0]*\0/, '');
  const truncated = !!result.truncated || result.stdout.length > limit;
  const files = parseShortStatus(result.stdout.slice(0, limit));
  if (!truncated || result.truncated) return { files, truncated, statusDigest: '', hasConflicts: false };
  const all = parseShortStatus(text);
  return { files, truncated, statusDigest: statusDigest(text), hasConflicts: all.some(isConflict) };
}

module.exports = { parseShortStatus, RECORD_LIMIT, statusPreview, statusDigest, isConflict };
