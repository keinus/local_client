function parseJsonSafe(text) {
  try {
    return JSON.parse(String(text || ''));
  } catch {
    return null;
  }
}

function extractJsonFromText(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const direct = parseJsonSafe(raw);
  if (direct != null) return direct;

  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const parsed = parseJsonSafe(fenced[1].trim());
    if (parsed != null) return parsed;
  }

  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return parseJsonSafe(raw.slice(start, end + 1));
  }
  return null;
}

function extractJsonObjectFromText(text) {
  const parsed = extractJsonFromText(text);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
}

module.exports = {
  parseJsonSafe,
  extractJsonFromText,
  extractJsonObjectFromText
};
