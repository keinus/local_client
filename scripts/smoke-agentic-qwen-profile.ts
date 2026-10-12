const assert = require('node:assert/strict');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { transformChatBodyForModel } = require('../src/openAiModelTransform');
const { buildToolRequest } = require('../src/agentic/openAiToolClient');

function main() {
  const model = 'Qwen/Qwen3.8-27B@q4_k_s';
  const profile = resolveOpenAiModelProfile(model, { provider: 'vllm' });
  assert.equal(profile.capabilities.qwenAgentic, true, '3.8 must use the Qwen streaming and history paths');
  assert.equal(profile.qwen.serverKind, 'chat-template');
  assert.deepEqual(profile.qwen.reasoning.supportedEfforts, ['low', 'medium', 'xhigh']);
  const wire = transformChatBodyForModel({ model, messages: [], reasoning_effort: 'medium', chat_template_kwargs: { preserve_thinking: true } }, { profile }).body;
  assert.equal(wire.reasoning_effort, 'medium');
  assert.equal(wire.chat_template_kwargs.preserve_thinking, true);
  assert.equal(wire.think, undefined);
  assert.equal(wire.temperature, undefined);
  assert.throws(() => transformChatBodyForModel({ model, messages: [], reasoning_effort: 'high' }, { profile }), /unsupported_reasoning_effort/);
  const tools = [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } }];
  const native = buildToolRequest({ profile, model, tools, messages: [{ role: 'user', content: '파일을 읽어 줘' }] });
  assert.ok(native.body.tools);
  assert.ok(!JSON.stringify(native.body.messages).includes('Qwen Tool Calling Protocol'));
  const fallback = buildToolRequest({ profile, model, tools, strategy: 'json_fallback', messages: [] });
  assert.ok(JSON.stringify(fallback.body.messages).includes('<function=TOOL_NAME>'));
  const disabled = buildToolRequest({ profile, model, tools, strategy: 'json_fallback', messages: [], forceDisableThinking: true });
  assert.equal(disabled.body.chat_template_kwargs.enable_thinking, false);
  const max = resolveOpenAiModelProfile('qwen3.8-max', { provider: 'dashscope', thinkingMandatory: true });
  assert.deepEqual(max.qwen.reasoning.supportedEfforts, ['low', 'medium', 'xhigh']);
  assert.equal(max.qwen.reasoning.canDisable, false);
  const alias = resolveOpenAiModelProfile('private-model', {}, { 'private-model': { qwen: { familyVariant: 'qwen3.8-open', serverKind: 'chat-template' } } });
  assert.equal(alias.capabilities.qwenAgentic, true);
  assert.equal(alias.id, 'private-model');
  assert.equal(resolveOpenAiModelProfile('qwen3.6-35b').capabilities.qwenAgentic, true);
  console.log('SMOKE PASS: agentic Qwen profile and wire contract');
}

try { main(); } catch (error) {
  console.error('SMOKE FAIL:', error);
  process.exitCode = 1;
}
