/* eslint-disable no-console */
const { transformToolSchemaForModel } = require('../src/openAiToolSchemaTransform');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const gemini = resolveOpenAiModelProfile('gemini-2.5-pro');
  const geminiSchema = transformToolSchemaForModel({
    type: 'object',
    properties: {
      mode: { enum: [1, 2], type: 'integer' },
      items: { type: 'array' },
      label: { type: 'string', properties: { bad: { type: 'string' } }, required: ['bad'] },
      state: { type: 'string', enum: ['ready', 'done'] }
    },
    required: ['mode', 'missing']
  }, gemini);
  assert(geminiSchema.properties.mode.type === 'string', 'gemini integer enum should become string enum');
  assert(geminiSchema.properties.mode.enum[0] === '1', 'gemini enum values should become strings');
  assert(geminiSchema.properties.state.type === 'string' && geminiSchema.properties.state.enum[0] === 'ready', 'gemini string enum control should remain unchanged');
  assert(geminiSchema.required.length === 1 && geminiSchema.required[0] === 'mode', 'gemini required should be filtered');
  assert(geminiSchema.properties.items.items.type === 'string', 'gemini array items should default');
  assert(!geminiSchema.properties.label.properties, 'gemini non-object properties should be removed');

  const kimi = resolveOpenAiModelProfile('moonshotai/kimi-k2');
  const kimiSchema = transformToolSchemaForModel({
    type: 'object',
    properties: {
      ref: {
        $ref: '#/$defs/Target',
        description: 'should be stripped'
      },
      tuple: {
        type: 'array',
        items: [{ type: 'string' }, { type: 'number' }]
      }
    }
  }, kimi);
  assert(kimiSchema.properties.ref.$ref === '#/$defs/Target', 'kimi $ref should be preserved');
  assert(!kimiSchema.properties.ref.description, 'kimi $ref sibling should be stripped');
  assert(kimiSchema.properties.tuple.items.type === 'string', 'kimi tuple items should collapse to first schema');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
