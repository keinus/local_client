const crypto = require('node:crypto');
const { persistTextResult } = require('../toolOutput');
const { parseQwenToolCallContent } = require('../../qwenAgenticSupport');
const { fallbackToolCallFromContent } = require('../openAiToolClient');

function textResult(message) {
  try {
    const text = String(message.content || '');
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch { return null; }
}

// Project only completed exchanges. Do not invent shortened executable arguments:
// replace the whole exchange with a receipt pointing at the immutable originals.
function projectCompletedToolHistory(messages, dataRoot) {
  if (!dataRoot) return { messages, compacted: 0 };
  const rows = messages.slice();
  const total = rows.reduce((sum, row, index) => sum + Buffer.byteLength(JSON.stringify(row.tool_calls || []))
    + (row.role === 'assistant' && rows[index + 1]?.agenticInternal === 'tool_result' ? Buffer.byteLength(row.content || '') : 0), 0);
  let compacted = 0;
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const textReplay = row.role === 'assistant' && !row.tool_calls?.length && rows[i + 1]?.agenticInternal === 'tool_result';
    let calls = row.role === 'assistant' ? row.tool_calls : null;
    if (textReplay && Buffer.byteLength(row.content || '') >= (total > 64 * 1024 ? 2048 : 16 * 1024)) {
      const parsed = /<tool_call\b/.test(row.content) ? parseQwenToolCallContent(row.content).calls : fallbackToolCallFromContent(row.content);
      calls = parsed.map(call => call.raw);
    }
    if (!calls?.length || Buffer.byteLength(JSON.stringify(calls)) < (total > 64 * 1024 ? 2048 : 16 * 1024)) {
      out.push(row); continue;
    }
    let end = i + 1;
    while (textReplay ? rows[end]?.agenticInternal === 'tool_result' : rows[end]?.role === 'tool') end += 1;
    const results = rows.slice(i + 1, end).map(result => {
      if (!textReplay) return result;
      const value = textResult(result);
      return { ...result, tool_call_id: value?.call_id, tool: value?.tool, content: JSON.stringify(value) };
    });
    if (textReplay) {
      if (calls.length !== results.length || calls.some((call, index) => call.function?.name !== results[index]?.tool)) { out.push(row); continue; }
      calls = calls.map((call, index) => ({ ...call, id: results[index].tool_call_id }));
    }
    const complete = calls.every(call => results.some(result => result.tool_call_id === call.id));
    const consumed = rows.slice(end).some(message => message.role === 'assistant' || (message.role === 'user' && !message.agenticInternal));
    const approvalPending = results.some(result => /"approval_required"\s*:\s*true/.test(result.content));
    const acknowledgedWrite = calls.every(call => call.function?.name === 'write_file') && results.every(result => {
      try { const envelope = JSON.parse(result.content); const value = envelope?.result || envelope;
        return envelope?.ok !== false && value?.ok === true && !value.approval_required && String(result.content).length <= 8000; }
      catch { return false; }
    });
    if (!complete || approvalPending || (!consumed && !acknowledgedWrite)) { out.push(row); continue; }
    const source = JSON.stringify(rows.slice(i, end));
    const reference = row.id ? { message_id: row.id, tool: 'session_read', field: textReplay ? 'content' : 'tool_calls' }
      : { resultId: persistTextResult(dataRoot, source, { tool: 'completed_tool_exchange' }).id, tool: 'read_tool_result' };
    const receipts = calls.map(call => {
      let args: any = {};
      try { args = JSON.parse(call.function.arguments); } catch { /* Keep the exact input in the local record. */ }
      return { call_id: call.id, tool: call.function?.name, path: String(args.path || '').slice(0, 1000),
        write_id: args.write_id, chunk_index: args.chunk_index, final: args.final,
        argument_bytes: Buffer.byteLength(String(call.function?.arguments || '')),
        sha256: crypto.createHash('sha256').update(String(call.function?.arguments || '')).digest('hex'),
        result: String(results.find(result => result.tool_call_id === call.id)?.content || '').slice(0, acknowledgedWrite ? 8000 : 2000) };
    });
    out.push({ role: 'assistant', ...(row.id ? { id: row.id } : {}), agenticInternal: 'tool_receipt', content:
      '[Completed tool exchange; reference only. Check the recorded outcome; do not assume success or repeat successful mutations.]\n' + JSON.stringify({ reference, receipts }) });
    i = end - 1;
    compacted += 1;
  }
  return { messages: out, compacted };
}

module.exports = { projectCompletedToolHistory };
