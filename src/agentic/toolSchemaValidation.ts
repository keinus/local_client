const { createHash } = require('node:crypto');
const Ajv = require('ajv');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');
const cache = new Map();
const ajvOptions = { allErrors: true, strictSchema: true, strictTypes: false, strictTuples: false, strictRequired: false, allowUnionTypes: true, coerceTypes: false, useDefaults: false, removeAdditional: false, logger: false };

function compileToolSchema(schema: any = {}) {
  let key;
  try {
    const json = JSON.stringify(schema);
    if (Buffer.byteLength(json) > 512000) throw new Error('schema_too_large');
    let nodes = 0;
    const inspect = (value, depth = 0) => {
      if (++nodes > 20000 || depth > 64) throw new Error('schema_too_complex');
      if (!value || typeof value !== 'object') return;
      if (typeof value.$ref === 'string' && !value.$ref.startsWith('#')) throw new Error('external_schema_ref_not_supported');
      for (const child of Object.values(value)) inspect(child, depth + 1);
    };
    inspect(schema);
    key = createHash('sha256').update(json).digest('hex');
    if (cache.has(key)) return cache.get(key);
    const draft = String(schema?.$schema || '').replace(/#$/, '');
    if (draft && !['http://json-schema.org/draft-07/schema', 'https://json-schema.org/draft-07/schema', 'https://json-schema.org/draft/2020-12/schema'].includes(draft)) throw new Error('unsupported_schema_draft');
    const validator = draft.includes('2020-12') ? new Ajv2020(ajvOptions) : new Ajv(ajvOptions);
    addFormats(validator);
    for (const name of ['uint32', 'uint64', 'int32', 'int64', 'float', 'double', 'binary']) validator.addFormat(name, true);
    const compiled = { validate: validator.compile(schema), error: null };
    cache.set(key, compiled);
    if (cache.size > 256) cache.delete(cache.keys().next().value);
    return compiled;
  } catch (error) {
    return { validate: null, error: String(error.message || error).slice(0, 500) };
  }
}

function validateToolArguments(name, schema, args) {
  const compiled = compileToolSchema(schema);
  if (compiled.error) return { ok: false, error: `invalid_tool_schema:${name}:${compiled.error}` };
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { ok: false, error: `invalid_argument_type:${name}:object` };
  if (compiled.validate(args)) return { ok: true };
  const issue = compiled.validate.errors[0];
  const location = `${name}${String(issue.instancePath || '').replaceAll('/', '.')}`;
  const error = issue.keyword === 'required' ? `missing_argument:${location}.${issue.params.missingProperty}`
    : issue.keyword === 'additionalProperties' ? `unexpected_argument:${location}.${issue.params.additionalProperty}`
      : issue.keyword === 'type' ? `invalid_argument_type:${location}:${issue.params.type}`
        : `invalid_argument:${location}:${issue.keyword}`;
  return { ok: false, error, issues: compiled.validate.errors.slice(0, 8).map(({ instancePath, keyword, message, params }) => ({ instancePath, keyword, message, params })) };
}

// Preserve explicit null/false/zero inputs so the validator can reject them.
function firstToolArguments(...values) {
  return values.find((value) => value !== undefined);
}

function decodeToolTextValue(text, schema: any = {}, root = schema, depth = 0) {
  if (depth > 16) return text;
  if (schema.$ref?.startsWith('#/')) {
    const target = schema.$ref.slice(2).split('/').reduce((value, key) => value?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], root);
    return target ? decodeToolTextValue(text, target, root, depth + 1) : text;
  }
  const types = new Set(Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []);
  for (const branch of schema.anyOf || schema.oneOf || []) for (const type of Array.isArray(branch.type) ? branch.type : [branch.type]) if (type) types.add(type);
  if (!types.size || types.has('string')) return text;
  try {
    const parsed = JSON.parse(text.trim());
    const kind = parsed === null ? 'null' : Array.isArray(parsed) ? 'array' : typeof parsed;
    if (types.has(kind) || (kind === 'number' && Number.isInteger(parsed) && types.has('integer'))) return parsed;
  } catch { /* Return the original parameter so validation can report its type. */ }
  return text;
}

module.exports = { compileToolSchema, validateToolArguments, decodeToolTextValue, firstToolArguments };
