/* eslint-disable no-console */
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { initWiki } = require('../src/wikiStore');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function writeStreamChunk(res, model, delta, finishReason = null) {
  res.write(`data: ${JSON.stringify({
    id: `chatcmpl-agentic-100k-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  })}\n\n`);
}

function writeStreamToolCalls(res, model, calls, content = '') {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  if (content) writeStreamChunk(res, model, { content }, null);
  writeStreamChunk(res, model, {
    tool_calls: calls.map((call, index) => ({
      index,
      id: call.id,
      type: 'function',
      function: {
        name: call.name,
        arguments: JSON.stringify(call.arguments || {})
      }
    }))
  }, null);
  writeStreamChunk(res, model, {}, 'tool_calls');
  res.end('data: [DONE]\n\n');
}

function writeStreamText(res, model, content) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  for (let index = 0; index < content.length; index += 420) {
    writeStreamChunk(res, model, { content: content.slice(index, index + 420) }, null);
  }
  writeStreamChunk(res, model, {}, 'stop');
  res.end('data: [DONE]\n\n');
}

function parseToolMessage(message: any = {}) {
  try {
    return JSON.parse(String(message.content || '{}'));
  } catch {
    return {};
  }
}

function toolResultText(message: any = {}) {
  const parsed = parseToolMessage(message);
  return JSON.stringify(parsed?.result || parsed || {});
}

function makeSourceLines(totalLines, facts) {
  const lines = Array.from({ length: totalLines }, (_row, index) => {
    const lineNo = index + 1;
    return `${String(lineNo).padStart(6, '0')} filler telemetry row for long-summary pagination validation.`;
  });
  for (const [lineNo, text] of Object.entries(facts)) {
    lines[Number(lineNo) - 1] = String(text);
  }
  return lines;
}

async function startSummaryUpstream(expected) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    try {
      const body: any = await readJson(req);
      if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
      calls.push(body);
      const model = String(body.model || 'smoke-model');
      const tools = Array.isArray(body.tools) ? body.tools.map((tool) => String(tool?.function?.name || '')) : [];
      const toolMessages = (Array.isArray(body.messages) ? body.messages : []).filter((message) => message?.role === 'tool');
      assert(body.stream === true, 'agentic summary smoke should use streamed private-runtime requests');

      if (!toolMessages.length) {
        assert(tools.includes('search_files'), 'initial request should expose search_files');
        assert(tools.includes('read_file'), 'initial request should expose read_file');
        writeStreamToolCalls(res, model, [
          {
            id: 'call_search_fact_markers',
            name: 'search_files',
            arguments: { query: 'FACT_', glob: 'reports/*.txt', limit: 20, context: 0 }
          }
        ], 'I will locate the source facts before summarizing the 100k-line document.');
        return;
      }

      if (toolMessages.length === 1 && String(toolMessages[0].tool_call_id || '') === 'call_search_fact_markers') {
        const searchText = toolResultText(toolMessages[0]);
        for (const fact of expected.searchFactValues) {
          assert(searchText.includes(fact), `search_files result missing source fact: ${fact}`);
        }
        for (const lineNo of expected.factLines) {
          assert(searchText.includes(`"line":${lineNo}`) || searchText.includes(`:${lineNo}:`), `search_files result missing fact line ${lineNo}`);
        }
        writeStreamToolCalls(res, model, expected.readWindows.map((window) => ({
          id: `call_read_${window.offset}`,
          name: 'read_file',
          arguments: { path: expected.relativePath, offset: window.offset, limit: window.limit }
        })), 'I found the marker lines and will read the surrounding source windows.');
        return;
      }

      const allToolText = toolMessages.map(toolResultText).join('\n');
      for (const fact of expected.factValues) {
        assert(allToolText.includes(fact), `read_file evidence missing source fact: ${fact}`);
      }
      assert(allToolText.includes(`totalLines":${expected.totalLines}`), 'read_file evidence should report the full 100k+ line count');
      assert(!allToolText.includes('Wrong Owner'), 'tool evidence should not require a false distractor claim');

      const final = [
        '100k-line source summary validation result:',
        '',
        `Source: ${expected.relativePath} (${expected.totalLines} lines, sha256 ${expected.sha256.slice(0, 16)}...)`,
        '',
        `1. Title: ${expected.facts[1]}`,
        `2. Intake fact: ${expected.facts[12000]}`,
        `3. Ownership fact: ${expected.facts[37500]}`,
        `4. Deadline fact: ${expected.facts[64000]}`,
        `5. Checksum fact: ${expected.facts[88888]}`,
        `6. Tail action: ${expected.facts[100128]}`,
        '',
        'Coverage notes:',
        '- The agent searched for FACT_ markers before drafting the summary.',
        '- The agent read the opening, all fact neighborhoods, and the tail of the 100,128-line source with line-numbered read_file pages.',
        '- Every claim above is copied from a matching line-numbered source window, and no unsupported owner, deadline, checksum, or tail action was introduced.',
        '- The source file remained read-only during the run, so summarization did not delete or overwrite the original body.',
        '',
        'Original-alignment check: PASS. The summary preserves the title, intake count, owner, deadline, checksum phrase, and final tail action from the source.'
      ].join('\n');
      writeStreamText(res, model, final);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: err?.message || String(err || 'upstream_failed') } }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-100k-summary-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  const relativePath = 'reports/hundred-thousand-line-source.txt';
  const sourcePath = path.join(workspaceRoot, relativePath);
  const totalLines = 100128;
  const facts = {
    1: 'SOURCE_TITLE: Kestrel Archive Incident Review',
    12000: 'FACT_ALPHA: intake count is 42 units',
    37500: 'FACT_BRAVO: owner is Mira Han',
    64000: 'FACT_CHARLIE: deadline is 2026-06-30 KST',
    88888: 'FACT_DELTA: checksum phrase is cobalt-orchid-771',
    100128: 'FACT_ECHO: final tail action is archive escalation'
  };
  const lines = makeSourceLines(totalLines, facts);
  fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
  fs.writeFileSync(sourcePath, `${lines.join('\n')}\n`, 'utf8');
  const sourceBefore = fs.readFileSync(sourcePath, 'utf8');
  const sha256 = crypto.createHash('sha256').update(sourceBefore).digest('hex');

  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const expected = {
    relativePath,
    totalLines,
    facts,
    factValues: Object.values(facts),
    searchFactValues: Object.entries(facts)
      .filter(([lineNo]) => Number(lineNo) !== 1)
      .map(([, value]) => String(value)),
    factLines: Object.keys(facts).map((value) => Number(value)).filter((value) => value !== 1),
    readWindows: [
      { offset: 1, limit: 5 },
      { offset: 11998, limit: 5 },
      { offset: 37498, limit: 5 },
      { offset: 63998, limit: 5 },
      { offset: 88886, limit: 5 },
      { offset: 100124, limit: 5 }
    ],
    sha256
  };
  const upstream = await startSummaryUpstream(expected);
  const events = [];

  try {
    const runtime = new PrivateAgentRuntime({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      sessionId: 'agentic-100k-summary-session',
      threadId: 'agentic-100k-summary-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{
        role: 'user',
        content: [
          `Summarize ${relativePath}, which has more than 100,000 lines.`,
          'Use local tools, verify the result against the original source, and do not delete or overwrite the body.'
        ].join('\n')
      }],
      maxSteps: 5,
      toolsets: ['private_agent'],
      agenticConfig: {
        approvals: { alwaysAllow: true },
        toolOutput: { maxBytes: 24000, maxLines: 2000 }
      },
      onEvent: (event) => events.push(event)
    });
    const out = await runtime.runConversation();
    const finalText = String(out.finalText || '');
    assert(out.finishReason === 'stop', `summary run should finish normally, got ${out.finishReason}`);
    assert(upstream.calls.length === 3, `expected search, read, final model calls, got ${upstream.calls.length}`);
    for (const fact of Object.values(facts)) {
      assert(finalText.includes(fact), `final summary missing source fact: ${fact}`);
    }
    assert(finalText.includes('Original-alignment check: PASS'), 'final summary should include source-alignment pass');
    assert(!finalText.includes('Wrong Owner'), 'final summary should not invent distractor owner');

    const readEvents = events.filter((event) => event.type === 'tool_result' && event.tool === 'read_file');
    assert(readEvents.length === expected.readWindows.length, `expected ${expected.readWindows.length} read_file results, got ${readEvents.length}`);
    assert(readEvents.every((event) => Number(event.output?.totalLines || 0) === totalLines), 'every read_file page should report the full line count');
    const searchEvents = events.filter((event) => event.type === 'tool_result' && event.tool === 'search_files');
    assert(searchEvents.length === 1, 'search_files should run once before page reads');

    const sourceAfter = fs.readFileSync(sourcePath, 'utf8');
    const shaAfter = crypto.createHash('sha256').update(sourceAfter).digest('hex');
    assert(shaAfter === sha256, 'source file should remain unchanged after agentic summarization');

    console.log(JSON.stringify({
      ok: true,
      totalLines,
      upstreamCalls: upstream.calls.length,
      readWindows: readEvents.length,
      finalChars: finalText.length,
      sha256: sha256.slice(0, 16)
    }));
  } finally {
    upstream.server.close();
    await once(upstream.server, 'close');
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
