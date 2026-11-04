const DEFAULT_FILE_WRITE_CHUNK_CHARS = 4000;

function fileWritePolicy(runtime: any = {}) {
  const raw = Number(runtime.fileWriteChunkMaxChars ?? DEFAULT_FILE_WRITE_CHUNK_CHARS);
  return {
    enabled: runtime.fileWriteChunkingEnabled === true,
    maxChars: Number.isSafeInteger(raw) ? Math.max(256, Math.min(64000, raw)) : DEFAULT_FILE_WRITE_CHUNK_CHARS
  };
}

function hasFileWriteAttempt(response: any = {}) {
  const writes = new Set(['write_file', 'patch', 'patch_file']);
  if ([...(response.toolCalls || []), ...(response.payload?.choices?.[0]?.message?.tool_calls || [])]
    .some(call => writes.has(call.name || call.function?.name))) return true;
  return /"(?:name|tool)"\s*:\s*"(?:write_file|patch|patch_file)"|<function=(?:write_file|patch|patch_file)>/.test(String(response.rawContent || response.content || ''));
}

function chunkedWriteSchema(maxChars) {
  return {
    type: 'object',
    properties: {
      path: { type: 'string' },
      content: { type: 'string', maxLength: maxChars, description: `Required on every call, including final=true. Only this chunk, at most ${maxChars} characters. Preserve exact whitespace; never repeat earlier chunks. Use an explicit empty string only when no text remains to append.` },
      write_id: { type: 'string', minLength: 1, maxLength: 80, pattern: '^[A-Za-z0-9_-]+$', description: 'Choose a unique ID for this file write; reuse it for all chunks and retries.' },
      chunk_index: { type: 'integer', minimum: 0, maximum: 16383, description: 'Start at 0. Use nextChunkIndex from the last tool result.' },
      final: { type: 'boolean', description: 'True only on the last chunk. The target file is committed only then.' }
    },
    required: ['path', 'content', 'write_id', 'chunk_index', 'final'],
    additionalProperties: false
  };
}

function fileWriteInstruction(maxChars) {
  return [
    'FILE WRITE RESPONSE LIMIT: this connection can close oversized model responses.',
    `Generate at most ${maxChars} characters of file content in each write_file call.`,
    'This is a per-call transport limit, not a document length limit. For whole-document rewriting or substantial expansion, read the source and existing file, then use ordered write_file chunks preserving all required content. Use patch for small localized edits.',
    'When calling write_file, patch or patch_file, return exactly one tool call per response, then end the response and wait for its result. Never batch chunks or edits into one response. Independent read/search calls may be returned together.',
    'For write_file, supply path, content, write_id, chunk_index and final. Reuse write_id and increment chunk_index only after acknowledgement.',
    'content is required even when final=true. Put the actual file text in arguments.content, not in assistant commentary. If all intended text has already been acknowledged as staged, send content="" with final=true at nextChunkIndex; never omit content or resend earlier chunks.',
    'Use final=false until the last chunk; staged chunks have NOT modified the target file. Finish every started write before claiming completion.',
    'Continue the exact remaining file content without repeating earlier chunks, adding separators, or regenerating the entire file.',
    `Keep patch arguments under ${maxChars} characters in total; split edits into separate requests. Do not bypass this limit using terminal, execute_code, or another tool with a large file payload.`,
    'Keep accompanying commentary short. If retrying after a disconnected or truncated response, regenerate only the unacknowledged chunk at the current smaller limit.'
  ].join('\n');
}

function applyFileWritePolicy(options: any = {}) {
  const policy = fileWritePolicy(options.runtime);
  const tools = Array.isArray(options.tools) ? options.tools : [];
  if (!policy.enabled || options.toolChoice === 'none' || !tools.some(tool => ['write_file', 'patch', 'patch_file'].includes(tool.function?.name || tool.name))) return options;
  const instruction = fileWriteInstruction(policy.maxChars);
  const messages = [...(options.messages || [])];
  // A fresh copy is used for each request so history and prompt snapshots stay intact.
  messages.unshift({ role: 'system', content: instruction });
  return { ...options, messages, tools: tools.map(tool => {
    const spec = tool.function || tool;
    if (spec.name !== 'write_file') return tool;
    const updated = { ...spec, parameters: chunkedWriteSchema(policy.maxChars) };
    return tool.function ? { ...tool, function: updated } : updated;
  }) };
}

module.exports = { DEFAULT_FILE_WRITE_CHUNK_CHARS, fileWritePolicy, hasFileWriteAttempt, chunkedWriteSchema, fileWriteInstruction, applyFileWritePolicy };
