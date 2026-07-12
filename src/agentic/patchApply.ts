function normalizePatchList(input: any = {}) {
  const oldString = input.old_string != null ? input.old_string : input.oldString != null ? input.oldString : input.find;
  const newString = input.new_string != null ? input.new_string : input.newString != null ? input.newString : input.replace;
  const replaceAll = input.replace_all === true || input.replaceAll === true;
  const patches = Array.isArray(input.patches) && input.patches.length
    ? input.patches
    : [{ old_string: oldString, new_string: newString, replace_all: replaceAll }];
  return patches.map((patch) => ({
    oldString: String(patch?.old_string != null ? patch.old_string : patch?.oldString != null ? patch.oldString : patch?.find || ''),
    newString: String(patch?.new_string != null ? patch.new_string : patch?.newString != null ? patch.newString : patch?.replace || ''),
    replaceAll: patch?.replace_all === true || patch?.replaceAll === true
  }));
}

function normalizeWhitespace(value) {
  return String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/[ \t]+/g, ' ').trim();
}

function normalizeLineEndings(value) {
  return String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function countLines(value) {
  return normalizeLineEndings(value).split('\n').length;
}

function stripReadFileLineNumbers(value) {
  const lines = normalizeLineEndings(value).split('\n');
  const stripped = [];
  let expected = null;
  let matched = 0;
  for (const line of lines) {
    if (line === '') {
      stripped.push(line);
      continue;
    }
    const match = line.match(/^(\d+)\|(.*)$/);
    if (!match) return '';
    const lineNumber = Number(match[1]);
    if (!Number.isSafeInteger(lineNumber)) return '';
    if (expected != null && lineNumber !== expected) return '';
    expected = lineNumber + 1;
    matched += 1;
    stripped.push(match[2]);
  }
  return matched ? stripped.join('\n') : '';
}

function stripMarkdownCodeFence(value) {
  const text = normalizeLineEndings(value).trim();
  const lines = text.split('\n');
  if (lines.length < 3) return '';
  if (!/^```[^`]*$/.test(lines[0] || '')) return '';
  if (!/^```[ \t]*$/.test(lines[lines.length - 1] || '')) return '';
  return lines.slice(1, -1).join('\n');
}

function decodeEscapedLineBreaks(value) {
  const text = String(value || '');
  if (text.includes('\n') || !/\\[rn]/.test(text)) return '';
  return text.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\\r/g, '\n');
}

function decodeJsonString(value) {
  const text = String(value || '').trim();
  if (!/^"(?:[\s\S]*)"$/.test(text)) return '';
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === 'string' ? parsed : '';
  } catch {
    return '';
  }
}

function extractJsonContentString(value) {
  const text = String(value || '').trim();
  if (!text.startsWith('{') || !text.endsWith('}')) return '';
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed.content === 'string' ? parsed.content : '';
  } catch {
    return '';
  }
}

function decodeHtmlEntities(value) {
  const text = String(value || '');
  if (!/&(?:amp|lt|gt|quot|apos|#39|#x27|#96|#x60);/i.test(text)) return '';
  return text
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&#96;|&#x60;/gi, '`')
    .replace(/&amp;/gi, '&');
}

function findLineWindow(lines, normalizedTarget, maxCandidateLines, normalizeCandidate, strategy) {
  let charStart = 0;
  for (let start = 0; start < lines.length; start += 1) {
    let candidate = '';
    const maxEnd = Math.min(lines.length, start + maxCandidateLines);
    for (let end = start; end < maxEnd; end += 1) {
      candidate = candidate ? `${candidate}\n${lines[end]}` : lines[end];
      if (normalizeCandidate(candidate) === normalizedTarget) {
        return { index: charStart, length: candidate.length, strategy };
      }
    }
    charStart += lines[start].length + 1;
  }
  return { index: -1, length: 0, strategy: '' };
}

function createPatchCandidates(oldString) {
  const transforms = [
    { name: 'json_string', fn: decodeJsonString },
    { name: 'json_content', fn: extractJsonContentString },
    { name: 'escaped_newlines', fn: decodeEscapedLineBreaks },
    { name: 'code_fence', fn: stripMarkdownCodeFence },
    { name: 'line_numbers', fn: stripReadFileLineNumbers },
    { name: 'html_entities', fn: decodeHtmlEntities }
  ];
  const candidates = [];
  const seen = new Set();
  const queue = [{ value: String(oldString || ''), strategies: [] }];

  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    const key = current.value;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      value: current.value,
      strategyPrefix: current.strategies.join('_')
    });
    if (current.strategies.length >= 4) continue;
    for (const transform of transforms) {
      if (current.strategies.includes(transform.name)) continue;
      const next = transform.fn(current.value);
      if (next && next !== current.value && !seen.has(next)) {
        queue.push({
          value: next,
          strategies: [...current.strategies, transform.name]
        });
      }
    }
  }
  return candidates;
}

function fuzzyFind(original, needle) {
  const haystack = String(original || '');
  const target = String(needle || '');
  if (!target) return { index: -1, length: 0, strategy: '' };
  const exact = haystack.indexOf(target);
  if (exact >= 0) return { index: exact, length: target.length, strategy: 'exact' };

  const normalizedTarget = normalizeWhitespace(target);
  const lines = haystack.split('\n');
  const maxCandidateLines = Math.max(80, countLines(target) + 8);
  const whitespaceMatch = findLineWindow(lines, normalizedTarget, maxCandidateLines, normalizeWhitespace, 'whitespace');
  if (whitespaceMatch.index >= 0) {
    return whitespaceMatch;
  }

  const trimmedTargetLines = target.split(/\r?\n/).map((line) => line.trim()).join('\n').trim();
  const indentationMatch = findLineWindow(
    lines,
    trimmedTargetLines,
    maxCandidateLines,
    (candidate) => candidate.split(/\r?\n/).map((line) => line.trim()).join('\n').trim(),
    'indentation'
  );
  if (indentationMatch.index >= 0) {
    return indentationMatch;
  }
  return { index: -1, length: 0, strategy: '' };
}

function findPatchMatch(original, oldString) {
  for (const candidate of createPatchCandidates(oldString)) {
    const match = fuzzyFind(original, candidate.value);
    if (match.index >= 0) {
      return {
        ...match,
        strategy: candidate.strategyPrefix ? `${candidate.strategyPrefix}:${match.strategy || 'exact'}` : match.strategy
      };
    }
  }
  return { index: -1, length: 0, strategy: '' };
}

function findExactAllPatch(original, oldString, newString) {
  for (const candidate of createPatchCandidates(oldString)) {
    let next = String(original || '');
    let replacements = 0;
    while (next.includes(candidate.value)) {
      next = next.replace(candidate.value, newString);
      replacements += 1;
    }
    if (replacements) {
      return {
        next,
        replacements,
        strategy: candidate.strategyPrefix ? `${candidate.strategyPrefix}:exact_all` : 'exact_all'
      };
    }
  }
  return null;
}

function createPatchNotFoundError(original, oldString) {
  const text = String(oldString || '');
  const hints = [];
  if (/```/.test(text)) hints.push('code_fence');
  if (/^\d+\|/m.test(text)) hints.push('read_file_line_numbers');
  if (/\\[rn]/.test(text)) hints.push('escaped_newlines');
  if (/&(?:amp|lt|gt|quot|apos|#39|#x27|#96|#x60);/i.test(text)) hints.push('html_entities');
  if (/\.\.\.|…/.test(text)) hints.push('possibly_truncated');
  const parts = [
    `old_lines=${countLines(text)}`,
    `file_lines=${countLines(original)}`,
    `candidates=${createPatchCandidates(text).length}`
  ];
  if (hints.length) parts.push(`hints=${hints.join(',')}`);
  return new Error(`patch_old_string_not_found:${parts.join(';')}`);
}

function applyOnePatch(original, patch) {
  if (!patch.oldString) throw new Error('patch_old_string_required');
  if (patch.replaceAll) {
    const result = findExactAllPatch(original, patch.oldString, patch.newString);
    if (!result) throw createPatchNotFoundError(original, patch.oldString);
    return result;
  }
  const match = findPatchMatch(original, patch.oldString);
  if (match.index < 0) throw createPatchNotFoundError(original, patch.oldString);
  return {
    next: `${original.slice(0, match.index)}${patch.newString}${original.slice(match.index + match.length)}`,
    replacements: 1,
    strategy: match.strategy || 'exact'
  };
}

function applyPatches(original, input: any = {}) {
  let next = String(original || '');
  let replacements = 0;
  const strategies = [];
  for (const patch of normalizePatchList(input)) {
    const result = applyOnePatch(next, patch);
    next = result.next;
    replacements += result.replacements;
    strategies.push(result.strategy);
  }
  return { next, replacements, strategies };
}

function parseV4aPatch(input) {
  const text = String(input || '');
  if (!text.includes('*** Begin Patch') || !text.includes('*** End Patch')) throw new Error('v4a_patch_invalid');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const files = [];
  let current = null;
  let oldLines = [];
  let newLines = [];
  let currentHunks = 0;
  const flushHunk = () => {
    if (!current || (!oldLines.length && !newLines.length)) return false;
    const oldString = oldLines.join('\n');
    const newString = newLines.join('\n');
    files.push({
      path: current,
      old_string: oldString,
      new_string: newString
    });
    oldLines = [];
    newLines = [];
    currentHunks += 1;
    return true;
  };
  const finishFile = () => {
    if (!current) return;
    flushHunk();
    if (!currentHunks) throw new Error('v4a_patch_hunk_required');
    currentHunks = 0;
  };
  for (const line of lines) {
    const update = line.match(/^\*\*\* Update File:\s+(.+)$/);
    if (update) {
      finishFile();
      current = String(update[1] || '').trim();
      continue;
    }
    if (!current) continue;
    if (line === '@@' || line.startsWith('@@ ')) {
      flushHunk();
      continue;
    }
    if (line.startsWith('-')) {
      oldLines.push(line.slice(1));
      continue;
    }
    if (line.startsWith('+')) {
      newLines.push(line.slice(1));
      continue;
    }
    if (line.startsWith(' ')) {
      oldLines.push(line.slice(1));
      newLines.push(line.slice(1));
    }
  }
  finishFile();
  if (!files.length) throw new Error('v4a_patch_file_required');
  return files;
}

module.exports = {
  normalizePatchList,
  applyPatches,
  parseV4aPatch
};
