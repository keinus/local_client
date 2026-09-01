function asObject(input): any {
  return input && typeof input === 'object' && !Array.isArray(input) ? input : {};
}

function asBoolean(input, key, defaultValue = false) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null || raw === '') return defaultValue;
  if (typeof raw === 'boolean') return raw;
  const value = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  return defaultValue;
}

function hasPayloadKey(input, key) {
  return Object.prototype.hasOwnProperty.call(asObject(input), key);
}

function asString(input, key, defaultValue = '', maxLen = 4096) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null) return defaultValue;
  const value = String(raw);
  if (value.length > maxLen) throw new Error(`invalid_payload:${key}_too_long`);
  return value;
}

function asPositiveInt(input, key, defaultValue, maxValue = 10000) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null || raw === '') return defaultValue;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`invalid_payload:${key}`);
  return Math.min(Math.floor(n), maxValue);
}

function asNonNegativeInt(input, key, defaultValue = 0, maxValue = 10000) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null || raw === '') return defaultValue;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`invalid_payload:${key}`);
  return Math.min(Math.floor(n), maxValue);
}

function asStringArray(input, key, maxItems = 64, maxLen = 256) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null) return undefined;
  if (!Array.isArray(raw)) throw new Error(`invalid_payload:${key}`);
  return raw
    .slice(0, maxItems)
    .map((value) => String(value || ''))
    .map((value) => value.slice(0, maxLen));
}

function asObjectArray(input, key, maxItems = 1000, maxJsonChars = 2 * 1024 * 1024) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null) return undefined;
  if (!Array.isArray(raw)) throw new Error(`invalid_payload:${key}`);
  const rows = raw.slice(0, maxItems).map((row) => asObject(row));
  const json = JSON.stringify(rows);
  if (json.length > maxJsonChars) throw new Error(`invalid_payload:${key}_too_large`);
  return JSON.parse(json);
}

module.exports = {
  asBoolean,
  asNonNegativeInt,
  asObject,
  asObjectArray,
  asPositiveInt,
  asString,
  asStringArray,
  hasPayloadKey
};
