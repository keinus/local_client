const THINK_TAGS = ['think', 'thinking', 'reasoning'];
const REASONING_FIELDS = ['reasoning_content', 'reasoning', 'thinking_content', 'thinking', 'reasoning_details'];

function trimBlockWhitespace(value) {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .replace(/(?:\n[ \t]*)+$/, '');
}

function normalizeText(value, preserveWhitespace = false) {
  const text = String(value || '');
  return preserveWhitespace ? text : text.trim();
}

function textFromContentValue(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return '';
  if (Array.isArray(value)) {
    return value
      .map((part) => textFromContentValue(part))
      .filter(Boolean)
      .join('\n');
  }
  if (typeof value !== 'object') return '';
  if (typeof value.text === 'string') return value.text;
  if (value.text && typeof value.text.value === 'string') return value.text.value;
  if (typeof value.content === 'string') return value.content;
  if (typeof value.output_text === 'string') return value.output_text;
  if (typeof value.reasoning_content === 'string') return value.reasoning_content;
  if (typeof value.reasoning === 'string') return value.reasoning;
  if (typeof value.thinking_content === 'string') return value.thinking_content;
  if (typeof value.thinking === 'string') return value.thinking;
  return '';
}

function textFromTextPartsOnly(value) {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function pushMessageSection(sections, nextSection) {
  if (!nextSection || !nextSection.content) return;
  const prevSection = sections[sections.length - 1];
  if (prevSection?.type === 'text' && nextSection.type === 'text') {
    prevSection.content += nextSection.content;
    return;
  }
  sections.push(nextSection);
}

function appendReasoningText(existing, next) {
  const left = String(existing || '').trim();
  const right = String(next || '').trim();
  if (!left) return right;
  if (!right) return left;
  if (left === right) return left;
  return `${left}\n${right}`;
}

function parseThinkTaggedContent(content) {
  const source = String(content || '').replace(/\r\n?/g, '\n');
  const sections = [];
  const thinkingBlocks = [];
  const thinkTagPattern = THINK_TAGS.join('|');
  const openPattern = new RegExp(`<(${thinkTagPattern})(?:\\s[^>]*)?>`, 'ig');
  let cursor = 0;
  let match;

  while ((match = openPattern.exec(source))) {
    const tagName = String(match[1] || 'think').toLowerCase();
    const blockStart = match.index;
    const blockOpenEnd = openPattern.lastIndex;

    if (blockStart > cursor) {
      pushMessageSection(sections, {
        type: 'text',
        content: source.slice(cursor, blockStart)
      });
    }

    const closePattern = new RegExp(`</${tagName}\\s*>`, 'ig');
    closePattern.lastIndex = blockOpenEnd;
    const closeMatch = closePattern.exec(source);
    const thinkContent = closeMatch ? source.slice(blockOpenEnd, closeMatch.index) : source.slice(blockOpenEnd);
    const normalizedThinkContent = trimBlockWhitespace(thinkContent);

    if (normalizedThinkContent.trim()) {
      thinkingBlocks.push(normalizedThinkContent);
      pushMessageSection(sections, {
        type: 'think',
        content: normalizedThinkContent,
        tagName,
        closed: Boolean(closeMatch)
      });
    }

    cursor = closeMatch ? closePattern.lastIndex : source.length;
    openPattern.lastIndex = cursor;
  }

  if (cursor < source.length) {
    pushMessageSection(sections, {
      type: 'text',
      content: source.slice(cursor)
    });
  }

  const filteredSections = sections.filter((section) => section.type === 'think' || section.content.trim());
  const visibleContent = filteredSections
    .filter((section) => section.type === 'text')
    .map((section) => section.content)
    .join('');

  return {
    sections: filteredSections,
    thinkCount: filteredSections.filter((section) => section.type === 'think').length,
    thinking: thinkingBlocks.join('\n'),
    visibleContent
  };
}

function messageReasoningText(message: any = {}, options: any = {}) {
  const preserveWhitespace = Boolean(options.preserveWhitespace);
  return REASONING_FIELDS
    .map((field) => textFromContentValue(message?.[field]))
    .filter(Boolean)
    .map((text) => normalizeText(text, preserveWhitespace))
    .filter(Boolean)
    .join('\n');
}

function assistantPartsFromMessage(message: any = {}, options: any = {}) {
  const preserveWhitespace = Boolean(options.preserveWhitespace);
  const rawContent = textFromContentValue(message?.content);
  const tagged = parseThinkTaggedContent(rawContent);
  const content = tagged.thinkCount ? trimBlockWhitespace(tagged.visibleContent) : rawContent;
  const explicitReasoning = messageReasoningText(message, { preserveWhitespace });
  const reasoning = tagged.thinking
    ? appendReasoningText(explicitReasoning, tagged.thinking)
    : explicitReasoning;
  return {
    content: normalizeText(content, preserveWhitespace),
    reasoning: normalizeText(reasoning, preserveWhitespace),
    tagged
  };
}

module.exports = {
  THINK_TAGS,
  REASONING_FIELDS,
  parseThinkTaggedContent,
  messageReasoningText,
  assistantPartsFromMessage,
  textFromContentValue,
  textFromTextPartsOnly
};
