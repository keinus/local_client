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
  assert(claudeMessages.length === 2, 'claude assistant tool call must survive empty text normalization');
  assert(claudeMessages[0].content === null, 'claude empty assistant text should normalize to null without dropping its tool call');
  assert(claudeMessages[0].tool_calls[0].id === 'call_bad_id', `claude tool call id should be scrubbed, got ${claudeMessages[0].tool_calls[0].id}`);
  assert(claudeMessages[1].tool_call_id === 'call_bad_id', `claude tool result id should be scrubbed, got ${claudeMessages[1].tool_call_id}`);

  const claudeReasoningMessages = transformMessagesForModel([
    { role: 'assistant', content: '', reasoning_content: 'retain provider reasoning metadata' }
  ], claude);
  assert(claudeReasoningMessages.length === 1, 'claude reasoning-only assistant message must survive empty text normalization');
  assert(claudeReasoningMessages[0].content === null, 'claude reasoning-only assistant content should normalize to null');
  assert(claudeReasoningMessages[0].reasoning_content === 'retain provider reasoning metadata', 'claude reasoning metadata should be preserved');
  const claudePlainEmptyMessages = transformMessagesForModel([
    { role: 'assistant', content: '' }
  ], claude);
  assert(claudePlainEmptyMessages.length === 0, 'claude assistant message with no text, tool call, or reasoning should still be removed');

  const mistral = resolveOpenAiModelProfile('mistral-large');
  const mistralMessages = transformMessagesForModel([
    {
      role: 'assistant',
      content: 'calling',
      tool_calls: [
        { id: 'call-long.bad/id-A', type: 'function', function: { name: 'x', arguments: '{}' } },
        { id: 'call-long.bad/id-B', type: 'function', function: { name: 'y', arguments: '{}' } }
      ]
    },
    { role: 'tool', tool_call_id: 'call-long.bad/id-A', content: '{}' },
    { role: 'tool', tool_call_id: 'call-long.bad/id-B', content: '{}' },
    { role: 'user', content: 'continue' }
  ], mistral);
  const mistralCallIds = mistralMessages[0].tool_calls.map((call) => call.id);
  assert(mistralCallIds.every((id) => /^[A-Za-z0-9]{9}$/.test(id)), `mistral ids should be stable 9-char alphanumeric values, got ${mistralCallIds.join(',')}`);
  assert(new Set(mistralCallIds).size === 2, 'mistral ids with a shared prefix must not collide');
  assert(mistralMessages[1].tool_call_id === mistralCallIds[0], 'first mistral tool result id should match its call id');
  assert(mistralMessages[2].tool_call_id === mistralCallIds[1], 'second mistral tool result id should match its call id');
  assert(mistralMessages[3].role === 'assistant' && mistralMessages[3].content === 'Done.', 'mistral tool/user bridge should be inserted');
  const repeatedMistralMessages = transformMessagesForModel([
    {
      role: 'assistant',
      content: 'calling',
      tool_calls: [
        { id: 'call-long.bad/id-B', type: 'function', function: { name: 'y', arguments: '{}' } },
        { id: 'call-long.bad/id-A', type: 'function', function: { name: 'x', arguments: '{}' } }
      ]
    },
    { role: 'tool', tool_call_id: 'call-long.bad/id-B', content: '{}' },
    { role: 'tool', tool_call_id: 'call-long.bad/id-A', content: '{}' }
  ], mistral);
  assert(
    JSON.stringify(repeatedMistralMessages[0].tool_calls.map((call) => call.id)) === JSON.stringify([...mistralCallIds].reverse()),
    'mistral tool id remapping should remain stable when call order changes'
  );

  const qwen = resolveOpenAiModelProfile('Qwen/Qwen3.6-35B-A3B');
  const qwenMessages = transformMessagesForModel([
    { role: 'user', content: 'start this turn' },
    { role: 'assistant', content: null, reasoning_content: 'qwen hidden reasoning' }
  ], qwen);
  assert(qwenMessages[1].content === '', 'qwen reasoning-only assistant content should be empty string');
  assert(qwenMessages[1].reasoning === undefined, 'Qwen reasoning should use one canonical wire field');
  assert(qwenMessages[1].reasoning_content === 'qwen hidden reasoning', 'current-turn qwen reasoning_content should be preserved');
  const nextTurn = transformMessagesForModel([
    ...qwenMessages, { role: 'user', content: 'new user turn' }
  ], qwen);
  assert(nextTurn[1].reasoning_content === undefined, 'current-user-turn policy should remove prior-turn reasoning');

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
