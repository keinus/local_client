function normalizePatchList(input: any = {}) {
  const oldString = input.old_string != null ? input.old_string : input.find;
  const newString = input.new_string != null ? input.new_string : input.replace;
  const patches = Array.isArray(input.patches) && input.patches.length
    ? input.patches
    : [{ old_string: oldString, new_string: newString, replace_all: input.replace_all }];
  return patches.map((patch) => ({
    oldString: String(patch?.old_string != null ? patch.old_string : patch?.find || ''),
    newString: String(patch?.new_string != null ? patch.new_string : patch?.replace || ''),
    replaceAll: patch?.replace_all === true || patch?.replaceAll === true
  }));
}

function normalizeWhitespace(value) {
  return String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/[ \t]+/g, ' ').trim();
}

function countLines(value) {
  return String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').length;
}

function stripReadFileLineNumbers(value) {
  const lines = String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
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

function decodeEscapedLineBreaks(value) {
  const text = String(value || '');
  if (text.includes('\n') || !/\\[rn]/.test(text)) return '';
  return text.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\\r/g, '\n');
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
  const candidates = [{ value: oldString, strategyPrefix: '' }];
  const stripped = stripReadFileLineNumbers(oldString);
  if (stripped && stripped !== oldString) {
    candidates.push({ value: stripped, strategyPrefix: 'line_numbers' });
  }
  const escaped = decodeEscapedLineBreaks(oldString);
  if (escaped && escaped !== oldString) {
    candidates.push({ value: escaped, strategyPrefix: 'escaped_newlines' });
    const escapedStripped = stripReadFileLineNumbers(escaped);
    if (escapedStripped && escapedStripped !== escaped) {
      candidates.push({ value: escapedStripped, strategyPrefix: 'escaped_newlines_line_numbers' });
    }
  }

  const seen = new Set();
  for (const candidate of candidates) {
    if (seen.has(candidate.value)) continue;
    seen.add(candidate.value);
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

function applyOnePatch(original, patch) {
  if (!patch.oldString) throw new Error('patch_old_string_required');
  if (patch.replaceAll) {
    let next = String(original || '');
    let replacements = 0;
    while (next.includes(patch.oldString)) {
      next = next.replace(patch.oldString, patch.newString);
      replacements += 1;
    }
    if (!replacements) throw new Error('patch_old_string_not_found');
    return { next, replacements, strategy: 'exact_all' };
  }
  const match = findPatchMatch(original, patch.oldString);
  if (match.index < 0) throw new Error('patch_old_string_not_found');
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
  const flush = () => {
    if (!current) return;
    const oldString = oldLines.join('\n');
    const newString = newLines.join('\n');
    if (!oldString && !newString) throw new Error('v4a_patch_hunk_required');
    files.push({
      path: current,
      old_string: oldString,
      new_string: newString
    });
    oldLines = [];
    newLines = [];
  };
  for (const line of lines) {
    const update = line.match(/^\*\*\* Update File:\s+(.+)$/);
    if (update) {
      flush();
      current = String(update[1] || '').trim();
      continue;
    }
    if (!current || line === '@@' || line.startsWith('@@ ')) continue;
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
  flush();
  if (!files.length) throw new Error('v4a_patch_file_required');
  return files;
}

module.exports = {
  normalizePatchList,
  applyPatches,
  parseV4aPatch
};
