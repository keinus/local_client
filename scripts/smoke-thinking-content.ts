const { parseThinkTaggedContent, messageReasoningText, textFromContentValue, textFromTextPartsOnly } = require('../src/thinkingContent');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const qwenTagged = parseThinkTaggedContent('<think>\nplan step\n</think>\n\nfinal answer');
  assert(qwenTagged.thinkCount === 1, `expected one qwen think block, got ${qwenTagged.thinkCount}`);
  assert(qwenTagged.thinking === 'plan step', `qwen think content mismatch: ${JSON.stringify(qwenTagged.thinking)}`);
  assert(qwenTagged.visibleContent.trim() === 'final answer', `qwen visible content mismatch: ${JSON.stringify(qwenTagged.visibleContent)}`);
  assert(qwenTagged.sections[0]?.type === 'think', 'qwen think block should be the first section');
  assert(qwenTagged.sections[0]?.closed === true, 'closed qwen think block should be marked closed');

  const inlineTagged = parseThinkTaggedContent('prefix <think>hidden</think> suffix');
  assert(inlineTagged.thinkCount === 1, 'inline think tag should be detected');
  assert(inlineTagged.thinking === 'hidden', `inline think content mismatch: ${JSON.stringify(inlineTagged.thinking)}`);
  assert(inlineTagged.visibleContent.includes('prefix'), 'inline visible content should keep prefix');
  assert(inlineTagged.visibleContent.includes('suffix'), 'inline visible content should keep suffix');

  const streamingTagged = parseThinkTaggedContent('<thinking>\nstill streaming');
  assert(streamingTagged.thinkCount === 1, 'open streaming think tag should be detected');
  assert(streamingTagged.sections[0]?.closed === false, 'open streaming think tag should be marked unclosed');
  assert(streamingTagged.thinking === 'still streaming', 'open streaming think content mismatch');

  assert(messageReasoningText({ reasoning_content: 'A' }) === 'A', 'reasoning_content should be extracted');
  assert(messageReasoningText({ reasoning: 'B' }) === 'B', 'reasoning should be extracted');
  assert(messageReasoningText({ thinking_content: 'C' }) === 'C', 'thinking_content should be extracted');
  assert(messageReasoningText({ thinking: 'D' }) === 'D', 'thinking should be extracted');

  const mixedContent = [
    { type: 'text', text: 'visible' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } },
    { text: { value: 'nested' } },
    { output_text: 'output' }
  ];
  assert(textFromContentValue(mixedContent) === 'visible\nnested\noutput', 'generic content text should include supported text forms');
  assert(textFromTextPartsOnly(mixedContent) === 'visible', 'text-only content extraction should ignore non-text parts');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
