/* eslint-disable no-console */
const { transformMessagesForModel } = require('../src/openAiMessageTransform');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const markdownMessages = transformMessagesForModel([
    { role: 'user', content: '# Heading\n\n- item\n\n```js\nconsole.log("ok");\n```' },
    { role: 'system', content: 'Late policy.' },
    { role: 'assistant', content: 'previous answer' },
    { role: 'system', content: 'Reference notes.' }
  ], {});
  assert(markdownMessages.length === 3, 'system messages should be merged into one leading message');
  assert(markdownMessages[0].role === 'system', 'merged system message should be first');
  assert(String(markdownMessages[0].content).includes('Late policy.'), 'first system content missing');
  assert(String(markdownMessages[0].content).includes('Reference notes.'), 'second system content missing');
  assert(markdownMessages.slice(1).every((message) => message.role !== 'system'), 'system message should not remain after user messages');
  assert(markdownMessages[1].role === 'user', 'user markdown message should remain after leading system');
  assert(String(markdownMessages[1].content).includes('```js'), 'markdown content should be preserved');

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

  const qwen = resolveOpenAiModelProfile('Qwen/Qwen3.6-35B-A3B');
  const qwenMessages = transformMessagesForModel([
    { role: 'assistant', content: null, reasoning_content: 'qwen hidden reasoning' },
    { role: 'user', content: 'continue' }
  ], qwen);
  assert(qwenMessages[0].content === '', 'qwen reasoning-only assistant content should be empty string');
  assert(qwenMessages[0].reasoning === 'qwen hidden reasoning', 'qwen reasoning_content should mirror to reasoning');
  assert(qwenMessages[0].reasoning_content === 'qwen hidden reasoning', 'qwen reasoning_content should be preserved');

  const nonQwen = resolveOpenAiModelProfile('gpt-4o');
  const nonQwenMessages = transformMessagesForModel([
    { role: 'assistant', content: null, reasoning_content: 'do not mirror' }
  ], nonQwen);
  assert(nonQwenMessages[0].content === null, 'non-qwen content should remain unchanged');
  assert(nonQwenMessages[0].reasoning == null, 'non-qwen reasoning should not be mirrored');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
