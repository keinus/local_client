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
  return String(value || '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
}

function fuzzyFind(original, needle) {
  const haystack = String(original || '');
  const target = String(needle || '');
  if (!target) return { index: -1, length: 0, strategy: '' };
  const exact = haystack.indexOf(target);
  if (exact >= 0) return { index: exact, length: target.length, strategy: 'exact' };

  const normalizedTarget = normalizeWhitespace(target);
  const lines = haystack.split('\n');
  for (let start = 0; start < lines.length; start += 1) {
    let candidate = '';
    let charStart = lines.slice(0, start).join('\n').length;
    if (start > 0) charStart += 1;
    for (let end = start; end < Math.min(lines.length, start + 80); end += 1) {
      candidate = candidate ? `${candidate}\n${lines[end]}` : lines[end];
      if (normalizeWhitespace(candidate) === normalizedTarget) {
        return { index: charStart, length: candidate.length, strategy: 'whitespace' };
      }
    }
  }

  const trimmedTargetLines = target.split(/\r?\n/).map((line) => line.trim()).join('\n').trim();
  for (let start = 0; start < lines.length; start += 1) {
    let candidate = '';
    let charStart = lines.slice(0, start).join('\n').length;
    if (start > 0) charStart += 1;
    for (let end = start; end < Math.min(lines.length, start + 80); end += 1) {
      candidate = candidate ? `${candidate}\n${lines[end]}` : lines[end];
      const candidateTrimmed = candidate.split(/\r?\n/).map((line) => line.trim()).join('\n').trim();
      if (candidateTrimmed === trimmedTargetLines) {
        return { index: charStart, length: candidate.length, strategy: 'indentation' };
      }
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
  const match = fuzzyFind(original, patch.oldString);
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

module.exports = {
  normalizePatchList,
  applyPatches
};
