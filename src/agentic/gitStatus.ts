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

module.exports = { parseShortStatus };
