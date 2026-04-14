const crypto = require('node:crypto');

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function compactWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function detectBoundaries(lines, language) {
  const out = new Set([0]);
  const patterns = [
    /^\s*(export\s+)?(async\s+)?function\s+[A-Za-z_][A-Za-z0-9_]*/,
    /^\s*(export\s+)?class\s+[A-Za-z_][A-Za-z0-9_]*/,
    /^\s*(export\s+)?const\s+[A-Za-z_][A-Za-z0-9_]*\s*=\s*(async\s*)?\(/,
    /^\s*(export\s+)?const\s+[A-Za-z_][A-Za-z0-9_]*\s*=\s*[A-Za-z_][A-Za-z0-9_]*\s*=>/,
    /^\s*(def|class)\s+[A-Za-z_][A-Za-z0-9_]*/,
    /^\s*(pub\s+)?(async\s+)?fn\s+[A-Za-z_][A-Za-z0-9_]*/,
    /^\s*(pub\s+)?struct\s+[A-Za-z_][A-Za-z0-9_]*/,
    /^\s*(func|type)\s+[A-Za-z_][A-Za-z0-9_]*/,
    /^\s*(interface|enum|record)\s+[A-Za-z_][A-Za-z0-9_]*/
  ];

  lines.forEach((line, index) => {
    if (index === 0) return;
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    if (/^#{1,6}\s+/.test(trimmed)) {
      out.add(index);
      return;
    }
    if (/^```/.test(trimmed)) {
      out.add(index);
      return;
    }
    if (trimmed.startsWith('import ') || trimmed.startsWith('from ')) {
      out.add(index);
      return;
    }
    if (patterns.some((re) => re.test(line))) {
      out.add(index);
      return;
    }
    if (language === 'python' && /^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(trimmed)) {
      out.add(index);
    }
  });

  return [...out].sort((a, b) => a - b);
}

function extractSymbols(text) {
  const m = String(text || '').match(/[A-Za-z_][A-Za-z0-9_]{1,63}/g);
  if (!m) return '';
  const seen = new Set();
  const out = [];
  for (const token of m) {
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= 120) break;
  }
  return out.join(' ');
}

function buildFileSummary(text, language) {
  const src = String(text || '');
  const firstLines = src
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 8);
  const symbols = extractSymbols(src)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 12)
    .join(', ');
  const intro = compactWhitespace(firstLines.join(' ')).slice(0, 220);
  return compactWhitespace([language ? `Language ${language}.` : '', symbols ? `Primary symbols: ${symbols}.` : '', intro].join(' '));
}

function buildSemanticCodeChunks(text, options = {}) {
  const lines = String(text || '').split('\n');
  const targetLines = Math.max(40, Math.min(120, Number(options.targetLines || 80)));
  const maxLines = Math.max(targetLines, Math.min(220, Number(options.maxLines || 140)));
  const overlapLines = Math.max(5, Math.min(40, Number(options.overlapLines || 12)));
  const boundaries = detectBoundaries(lines, options.language);
  if (boundaries[boundaries.length - 1] !== lines.length) {
    boundaries.push(lines.length);
  }

  const chunks = [];
  let cursor = 0;
  while (cursor < lines.length) {
    let start = cursor;
    let end = Math.min(lines.length, start + maxLines);

    const preferred = boundaries.filter((value) => value > start && value <= Math.min(lines.length, start + targetLines));
    if (preferred.length > 0) {
      end = preferred[preferred.length - 1];
    } else {
      const withinMax = boundaries.filter((value) => value > start && value <= Math.min(lines.length, start + maxLines));
      if (withinMax.length > 0) {
        end = withinMax[withinMax.length - 1];
      }
    }

    if (end <= start) {
      end = Math.min(lines.length, start + targetLines);
    }

    const rawText = lines.slice(start, end).join('\n').trimEnd();
    if (rawText.trim()) {
      chunks.push({
        start_line: start + 1,
        end_line: end,
        raw_body_text: rawText,
        snippet: rawText.slice(0, 12000),
        symbols: extractSymbols(rawText),
        content_sha256: sha256(rawText)
      });
    }

    if (end >= lines.length) break;
    cursor = Math.max(start + 1, end - overlapLines);
  }

  return {
    fileSummary: buildFileSummary(text, options.language),
    rows: chunks
  };
}

module.exports = {
  extractSymbols,
  buildFileSummary,
  buildSemanticCodeChunks
};
