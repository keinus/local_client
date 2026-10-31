// A file path is a search scope in its own right, not a directory to traverse.
function searchSingleFile(relativePath, text, input: any = {}) {
  const query = String(input.query || input.pattern || '').trim();
  if (!query) throw new Error('query_required');
  const file = String(relativePath).replaceAll('\\', '/');
  const target = String(input.target || 'content');
  const offset = Math.max(0, Math.floor(Number(input.offset) || 0));
  const limit = Math.max(1, Math.min(200, Math.floor(Number(input.limit) || 50)));
  const context = Math.max(0, Math.min(10, Math.floor(Number(input.context ?? input.contextLines ?? input.context_lines) || 0)));
  const glob = String(input.file_glob || input.fileGlob || input.glob || '').replaceAll('\\', '/');
  const pattern = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '__GLOBSTAR__')
    .replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/__GLOBSTAR__/g, '.*');
  const results = [];
  let matches = 0;
  if (!glob || new RegExp(`^${pattern}$`, 'i').test(file)) {
    if (target === 'files') {
      if (file.toLowerCase().includes(query.toLowerCase())) {
        matches = 1;
        if (!offset) results.push({ path: file });
      }
    } else {
      const lines = String(text).split(/\r?\n/);
      for (let index = 0; index < lines.length; index++) {
        const column = lines[index].toLowerCase().indexOf(query.toLowerCase());
        if (column < 0) continue;
        if (matches++ < offset) continue;
        if (results.length === limit) break;
        const startLine = Math.max(1, index + 1 - context), endLine = Math.min(lines.length, index + 1 + context);
        const snippet = lines.slice(startLine - 1, endLine).join('\n');
        results.push({ path: file, line: index + 1, column: column + 1, startLine, endLine,
          snippet: snippet.length > 1200 ? snippet.slice(0, 1197) + '...' : snippet });
      }
    }
  }
  const truncated = matches > offset + limit;
  return { ok: true, query, target, results, matches: results, truncated, nextOffset: truncated ? offset + limit : null };
}

module.exports = { searchSingleFile };
