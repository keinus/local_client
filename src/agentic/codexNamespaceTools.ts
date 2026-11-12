const crypto = require('node:crypto');
const { extractSseDataLines, shiftSseFrames } = require('../sse');

const callTypes = new Set(['function_call', 'function_call_output', 'custom_tool_call', 'custom_tool_call_output']);

function flattenCodexNamespaces(payload) {
  const input = Array.isArray(payload.input) ? payload.input : [];
  const tools = Array.isArray(payload.tools) ? payload.tools : [];
  const toolLists = [tools, ...input.filter(item => ['additional_tools', 'tool_search_output'].includes(item.type) &&
    Array.isArray(item.tools)).map(item => item.tools)];
  const calls = input.filter(item => callTypes.has(item.type) && typeof item.name === 'string');
  if (!toolLists.some(list => list.some(tool => tool.type === 'namespace')) && !calls.some(call => call.namespace)) return null;

  const usedNames = new Set([...toolLists.flat().filter(tool => tool.type !== 'namespace').map(tool => tool.name),
    ...calls.filter(call => !call.namespace).map(call => call.name)]);
  const aliases = new Map<string, string>();
  const identities = new Map<string, { namespace: string, name: string }>();
  const aliasFor = (namespace, name) => {
    const key = JSON.stringify([namespace, name]);
    if (aliases.has(key)) return aliases.get(key);
    const label = `${namespace}__${name}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    let alias = label;
    if (label.length > 64 || usedNames.has(label)) {
      const suffix = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
      alias = `${label.slice(0, 47)}_${suffix}`;
      for (let index = 1; usedNames.has(alias); index++) alias = `${label.slice(0, 38)}_${suffix}_${index}`;
    }
    usedNames.add(alias);
    aliases.set(key, alias);
    identities.set(alias, { namespace, name });
    return alias;
  };
  const flattenTools = (list) => list.flatMap(tool => tool.type === 'namespace'
    ? tool.tools.map(child => ({ ...child, name: aliasFor(tool.name, child.name) })) : [tool]);
  const body = { ...payload };
  if (Array.isArray(payload.tools)) body.tools = flattenTools(tools);
  if (Array.isArray(payload.input)) body.input = input.map(item => {
    if (['additional_tools', 'tool_search_output'].includes(item.type) && Array.isArray(item.tools)) {
      return { ...item, tools: flattenTools(item.tools) };
    }
    if (!callTypes.has(item.type) || typeof item.name !== 'string' || !item.namespace) return item;
    const { namespace, ...call } = item;
    return { ...call, name: aliasFor(namespace, call.name) };
  });
  return { body, identities };
}

function restoreCodexItem(item, identities) {
  if (!item || !callTypes.has(item.type) || item.namespace) return item;
  const identity = identities.get(item.name);
  return identity ? { ...item, ...identity } : item;
}

function restoreCodexOutput(response, identities) {
  if (!Array.isArray(response?.output)) return response;
  const output = response.output.map(item => restoreCodexItem(item, identities));
  return output.some((item, index) => item !== response.output[index]) ? { ...response, output } : response;
}

async function* restoreCodexNamespaceEvents(source, identities) {
  const decoder = new TextDecoder();
  let buffer = '';
  const restoreFrame = (frame) => {
    const data = extractSseDataLines(frame).join('\n');
    if (!data || data === '[DONE]') return frame;
    let event;
    try { event = JSON.parse(data); } catch { return frame; }
    if (!event || typeof event !== 'object') return frame;
    const item = restoreCodexItem(event.item, identities);
    const response = restoreCodexOutput(event.response, identities);
    if (item === event.item && response === event.response) return frame;
    const fields = frame.split(/\r?\n/).filter(line => !line.startsWith('data:'));
    return [...fields, `data: ${JSON.stringify({ ...event, item, response })}`].join('\n');
  };
  for await (const chunk of source) {
    const { frames, remaining } = shiftSseFrames(buffer + decoder.decode(chunk, { stream: true }));
    buffer = remaining;
    if (buffer.length > 64 * 1024 * 1024) throw new Error('codex_provider_event_too_large');
    for (const frame of frames) yield `${restoreFrame(frame)}\n\n`;
  }
  buffer += decoder.decode();
  if (buffer) yield `${restoreFrame(buffer)}\n\n`;
}

module.exports = { flattenCodexNamespaces, restoreCodexNamespaceEvents, restoreCodexOutput };
