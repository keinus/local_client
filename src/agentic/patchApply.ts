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

function ambiguousPatchError() {
  return new Error('patch_ambiguous_match: old_string matches multiple locations; read the relevant source and include unique surrounding context, or use replace_all only when every occurrence should change');
}

function findLineWindow(lines, normalizedTarget, normalizeCandidate, strategy) {
  let charStart = 0;
  let match = { index: -1, length: 0, strategy: '' };
  const lineCount = normalizedTarget.split('\n').length;
  for (let start = 0; start < lines.length; start += 1) {
    const candidate = lines.slice(start, start + lineCount).join('\n');
    if (normalizeCandidate(candidate) === normalizedTarget) {
      if (match.index >= 0) throw ambiguousPatchError();
      // Leave the last CR with its LF when replacing a window in a CRLF file.
      match = { index: charStart, length: candidate.length - (candidate.endsWith('\r') ? 1 : 0), strategy };
    }
    charStart += lines[start].length + 1;
  }
  return match;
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

function uniqueExactMatch(haystack, target) {
  const index = haystack.indexOf(target);
  if (index >= 0 && haystack.indexOf(target, index + 1) >= 0) throw ambiguousPatchError();
  return index;
}

function sourceOffset(value, normalizedOffset) {
  let source = 0;
  for (let normalized = 0; normalized < normalizedOffset; normalized += 1) {
    if (value[source] === '\r' && value[source + 1] === '\n') source += 1;
    source += 1;
  }
  return source;
}

function fuzzyFind(original, needle, allowIndentation = true) {
  const haystack = String(original || '');
  const target = String(needle || '');
  if (!target) return { index: -1, length: 0, strategy: '' };
  const exact = uniqueExactMatch(haystack, target);
  if (exact >= 0) return { index: exact, length: target.length, strategy: 'exact' };
  const normalized = normalizeLineEndings(haystack);
  const normalizedTarget = normalizeLineEndings(target);
  const eolIndex = uniqueExactMatch(normalized, normalizedTarget);
  if (eolIndex >= 0) {
    const index = sourceOffset(haystack, eolIndex);
    return { index, length: sourceOffset(haystack, eolIndex + normalizedTarget.length) - index, strategy: 'line_endings' };
  }
  // Internal spaces can be string data. Multiline literals also make indentation
  // significant; require exact context rather than guessing their contents.
  if (!allowIndentation || /`|"""|'''/.test(target)) return { index: -1, length: 0, strategy: '' };
  const lines = haystack.split('\n');
  const trimmedTargetLines = target.split(/\r?\n/).map((line) => line.trim()).join('\n').trim();
  const indentationMatch = findLineWindow(
    lines,
    trimmedTargetLines,
    (candidate) => candidate.split(/\r?\n/).map((line) => line.trim()).join('\n').trim(),
    'indentation'
  );
  if (indentationMatch.index >= 0) {
    return indentationMatch;
  }
  return { index: -1, length: 0, strategy: '' };
}

function findPatchMatch(original, oldString) {
  const candidates = createPatchCandidates(oldString);
  // Prefer exact context across all representation repairs before indentation.
  for (const allowIndentation of [false, true]) for (const candidate of candidates) {
    const match = fuzzyFind(original, candidate.value, allowIndentation);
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
    const parts = String(original || '').split(candidate.value);
    const replacements = parts.length - 1;
    if (replacements) {
      return {
        next: parts.join(newString),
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
  // Keep uniform Windows line endings, including replacement strings from JSON.
  const newString = original.includes('\r\n') && !/(?<!\r)\n/.test(original)
    ? normalizeLineEndings(patch.newString).replace(/\n/g, '\r\n') : patch.newString;
  if (patch.replaceAll) {
    const result = findExactAllPatch(original, patch.oldString, newString);
    if (!result) throw createPatchNotFoundError(original, patch.oldString);
    return result;
  }
  const match = findPatchMatch(original, patch.oldString);
  if (match.index < 0) throw createPatchNotFoundError(original, patch.oldString);
  return {
    next: `${original.slice(0, match.index)}${newString}${original.slice(match.index + match.length)}`,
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
