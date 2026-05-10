/* eslint-disable no-console */
const { transformMessagesForModel } = require('../src/openAiMessageTransform');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const claude = resolveOpenAiModelProfile('anthropic/claude-sonnet-4');
  const claudeMessages = transformMessagesForModel([
    { role: 'assistant', content: '', tool_calls: [{ id: 'call.bad/id', type: 'function', function: { name: 'x', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call.bad/id', content: '{}' }
  ], claude);
  assert(claudeMessages.length === 1, 'empty claude assistant message should be removed');
  assert(claudeMessages[0].tool_call_id === 'call_bad_id', `claude tool id should be scrubbed, got ${claudeMessages[0].tool_call_id}`);

  const mistral = resolveOpenAiModelProfile('mistral-large');
  const mistralMessages = transformMessagesForModel([
    { role: 'assistant', content: 'calling', tool_calls: [{ id: 'call-long.bad/id', type: 'function', function: { name: 'x', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call-long.bad/id', content: '{}' },
    { role: 'user', content: 'continue' }
  ], mistral);
  assert(mistralMessages[0].tool_calls[0].id === 'calllongb', `mistral id should be 9 alnum chars, got ${mistralMessages[0].tool_calls[0].id}`);
  assert(mistralMessages[1].tool_call_id === 'calllongb', 'mistral tool result id should match scrubbed call id');
  assert(mistralMessages[2].role === 'assistant' && mistralMessages[2].content === 'Done.', 'mistral tool/user bridge should be inserted');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
