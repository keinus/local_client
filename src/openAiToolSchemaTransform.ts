function clone(value) {
  return JSON.parse(JSON.stringify(value == null ? {} : value));
}

function lowerProfileId(profile: any = {}) {
  return String(`${profile.id || ''} ${profile.family || ''}`).toLowerCase();
}

function sanitizeToolName(value) {
  const raw = String(value || '').trim();
  const safe = raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  return safe || 'tool';
}

function isPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function hasCombiner(node) {
  return isPlainObject(node) && (Array.isArray(node.anyOf) || Array.isArray(node.oneOf) || Array.isArray(node.allOf));
}

function hasSchemaIntent(node) {
  if (!isPlainObject(node)) return false;
  if (hasCombiner(node)) return true;
  return [
    'type',
    'properties',
    'items',
    'prefixItems',
    'enum',
    'const',
    '$ref',
    'additionalProperties',
    'patternProperties',
    'required',
    'not',
    'if',
    'then',
    'else'
  ].some((key) => key in node);
}

function sanitizeMoonshotSchema(node) {
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(sanitizeMoonshotSchema);
  if (typeof node.$ref === 'string') return { $ref: node.$ref };
  const result: any = {};
  for (const [key, value] of Object.entries(node)) {
    result[key] = sanitizeMoonshotSchema(value);
  }
  if (Array.isArray(result.items)) result.items = result.items[0] || {};
  return result;
}

function sanitizeGeminiSchema(node) {
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(sanitizeGeminiSchema);
  const result: any = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'enum' && Array.isArray(value)) {
      result[key] = value.map((item) => String(item));
      continue;
    }
    result[key] = sanitizeGeminiSchema(value);
  }
  if (Array.isArray(result.enum) && (result.type === 'integer' || result.type === 'number')) {
    result.type = 'string';
  }
  if (result.type === 'object' && result.properties && Array.isArray(result.required)) {
    result.required = result.required.filter((field) => Object.prototype.hasOwnProperty.call(result.properties, field));
  }
  if (result.type === 'array' && !hasCombiner(result)) {
    if (result.items == null) result.items = {};
    if (isPlainObject(result.items) && !hasSchemaIntent(result.items)) result.items.type = 'string';
  }
  if (result.type && result.type !== 'object' && !hasCombiner(result)) {
    delete result.properties;
    delete result.required;
  }
  return result;
}

function transformToolSchemaForModel(schema, profile: any = {}) {
  const text = lowerProfileId(profile);
  let out = clone(schema || {});
  if (text.includes('kimi') || text.includes('moonshot')) {
    out = sanitizeMoonshotSchema(out);
  }
  if (text.includes('gemini') || text.includes('google')) {
    out = sanitizeGeminiSchema(out);
  }
  return out;
}

function transformToolSpecForModel(tool, profile: any = {}) {
  const raw = clone(tool || {});
  if (raw.type !== 'function' || !raw.function) return raw;
  raw.function.name = sanitizeToolName(raw.function.name);
  raw.function.parameters = transformToolSchemaForModel(raw.function.parameters || {}, profile);
  return raw;
}

function transformToolSpecsForModel(tools, profile: any = {}) {
  return (Array.isArray(tools) ? tools : []).map((tool) => transformToolSpecForModel(tool, profile));
}

module.exports = {
  sanitizeToolName,
  transformToolSchemaForModel,
  transformToolSpecForModel,
  transformToolSpecsForModel
};
