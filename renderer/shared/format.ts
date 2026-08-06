function esc(value) {
  return String(value == null ? '' : value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value == null ? null : value));
}

function formatTime(ms) {
  if (!ms) return '-';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('ko-KR');
}

function formatNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';
  return num.toLocaleString('ko-KR');
}

function formatCharsCompact(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '-';
  if (num >= 1000000) {
    const scaled = num / 1000000;
    const digits = scaled >= 10 ? 0 : 1;
    return `${scaled.toFixed(digits)}M chars`;
  }
  if (num >= 1000) {
    const scaled = num / 1000;
    const digits = scaled >= 10 ? 0 : 1;
    return `${scaled.toFixed(digits)}k chars`;
  }
  return `${formatNumber(num)} chars`;
}

function formatBytesCompact(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB'];
  let scaled = num;
  let index = 0;
  while (scaled >= 1024 && index < units.length - 1) {
    scaled /= 1024;
    index += 1;
  }
  const digits = scaled >= 10 || index === 0 ? 0 : 1;
  return `${scaled.toFixed(digits)} ${units[index]}`;
}

function parseStructuredText(value) {
  if (value && typeof value === 'object') return { ok: true, value };
  const raw = String(value || '').trim();
  if (!raw) return { ok: false, value: null };
  const fenced = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = (fenced ? fenced[1] : raw).trim();
  if (!/^[{[]/.test(candidate)) return { ok: false, value: null };
  try {
    const parsed = JSON.parse(candidate);
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, value: null };
  }
}

function compactJsonPreview(value, maxChars = 1200) {
  let raw = '';
  try {
    raw = JSON.stringify(value, null, 2);
  } catch {
    raw = String(value || '');
  }
  if (raw.length <= maxChars) return raw;
  return `${raw.slice(0, Math.max(0, maxChars - 20)).trimEnd()}\n... truncated ...`;
}

function parseTags(value) {
  return parseDelimitedValues(value, 32);
}

function parseDelimitedValues(value, limit = 32) {
  const max = Math.max(1, Number(limit || 0) || 32);
  const raw = Array.isArray(value) ? value.join(',') : String(value || '');
  return [...new Set(
    raw
      .split(/[,\n]/)
      .map((part) => part.trim())
      .filter(Boolean)
  )].slice(0, max);
}

function serializeDelimitedValues(values, limit = 32) {
  return parseDelimitedValues(values, limit).join(', ');
}

function isoToMs(value) {
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function safeDateLabel(value) {
  return formatTime(isoToMs(value));
}

function escAttr(value) {
  return esc(value).replaceAll('`', '&#96;');
}

function slugifyClient(text, fallback = 'source') {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || fallback;
}

module.exports = {
  esc,
  escAttr,
  deepClone,
  formatTime,
  formatNumber,
  formatCharsCompact,
  formatBytesCompact,
  isoToMs,
  safeDateLabel,
  parseStructuredText,
  compactJsonPreview,
  parseTags,
  parseDelimitedValues,
  serializeDelimitedValues,
  slugifyClient
};
