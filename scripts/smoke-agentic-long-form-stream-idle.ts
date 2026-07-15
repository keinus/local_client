/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { postJson } = require('../src/localHttpJsonClient');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(req): Promise<any> {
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

function completionPayload(body, content) {
  return {
    id: `chatcmpl-agentic-stream-idle-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: body.model || 'smoke-model',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop'
      }
    ]
  };
}

function chunk(body, content, finishReason = null) {
  return {
    id: `chatcmpl-agentic-stream-idle-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: body.model || 'smoke-model',
    choices: [
      {
        index: 0,
        delta: content ? { content } : {},
        finish_reason: finishReason
      }
    ]
  };
}

async function writeStream(res, body, content, delayMs) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive'
  });
  const parts = String(content || '').match(/.{1,40}/gs) || [''];
  for (const part of parts) {
    res.write(`data: ${JSON.stringify(chunk(body, part))}\n\n`);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  res.write(`data: ${JSON.stringify(chunk(body, '', 'stop'))}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

function planJson() {
  return JSON.stringify({
    title: 'Streaming Idle Timeout Report',
    sections: [
      {
        heading: 'Streaming section',
        objective: 'Show that streaming section drafting resets idle timeout.',
        queries: ['streaming idle timeout evidence']
      }
    ]
  });
}

async function startSlowStreamingUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push(body);
    if (Array.isArray(body.tools) && body.tools.length) {
      const toolNames = body.tools.map((tool) => tool?.function?.name).filter(Boolean);
      assert(toolNames.includes('todo'), 'private request should expose todo');
      assert(toolNames.includes('search_files'), 'private request should expose search_files');
      assert(toolNames.includes('read_file'), 'private request should expose read_file');
      assert(toolNames.includes('write_file'), 'private request should expose write_file');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completionPayload(body, 'Private tool loop completed the detailed report request.')));
      return;
    }
    const text = Array.isArray(body.messages) ? body.messages.map((msg) => String(msg.content || '')).join('\n') : '';
    const isPlan = text.includes('Create a research and writing plan') || text.includes('조사와 작성 계획');
    const isSection = !isPlan && text.includes('Local evidence JSON');
    const content = isPlan
      ? planJson()
      : '## Streaming section\n\nStreaming draft completed after several chunks using local evidence.';

    if (body.stream === true) {
      await writeStream(res, body, content, 450);
      return;
    }

    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completionPayload(body, content)));
    }, 1600);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function startProvider({ upstream, dataRoot }) {
  const providerKey = 'provider-smoke-key';
  const logs = [];
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: (line) => logs.push(String(line || '')),
    getRuntimeState: () => ({
      upstreamToken: '',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 12000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: false
        },
        wiki: {},
        apiPaths: {},
        agentic: {}
      }
    })
  });
  return { provider, providerKey, logs };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-long-form-stream-idle-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/streaming-idle.md',
    title: 'Streaming Idle Timeout',
    summary: 'Evidence for stream activity resetting idle timeout.',
    bodyMarkdown: `# Streaming Idle Timeout\n\nStreaming chunks should keep slow long-form generation alive.\n\n${'Detailed local evidence sentence for compression retry. '.repeat(240)}`,
    tags: ['streaming', 'idle']
  });
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const upstream = await startSlowStreamingUpstream();
  const { provider, providerKey, logs } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');

  try {
    const resp = await postJson(`http://127.0.0.1:${provider.address().port}/v1/chat/completions`, {
      headers: {
        Authorization: `Bearer ${providerKey}`
      },
      body: {
        model: 'smoke-model',
        stream: false,
        messages: [{ role: 'user', content: 'Write a detailed report at least 2 pages about streaming idle timeout.' }],
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 2, long_form: true },
          thread_id: 'agentic-long-form-stream-idle-smoke'
        }
      },
      timeoutMs: 20000
    });
    const payload = await resp.json();
    assert(
      resp.status === 200,
      `provider status ${resp.status}: ${JSON.stringify(payload?.error || payload).slice(0, 200)} calls=${JSON.stringify(upstream.calls.map((call) => ({ stream: call.stream, messages: call.messages?.length || 0 })))} logs=${logs.slice(-10).join(' | ')}`
    );
    const answer = String(payload.choices?.[0]?.message?.content || '');
    assert(answer.includes('# Streaming Idle Timeout Report'), `planned report title missing: ${answer.slice(0, 300)}`);
    assert(answer.includes('## Streaming section'), 'streamed long-form section missing');
    assert(upstream.calls.length === 2, `expected one plan and one section call, got ${upstream.calls.length}`);
    assert(upstream.calls.every((call) => !call?.tools?.length), 'long-form synthesis calls should not send tool definitions');
    const runs = createAgenticSessionStore(dataRoot).listRuns('agentic-long-form-stream-idle-smoke', 1, { includeEvents: true });
    assert(runs.length === 1, 'stored agentic private loop run missing');
    const events = Array.isArray(runs[0].events) ? runs[0].events : [];
    assert(events.some((event) => event?.type === 'private_runtime_start'), 'private runtime event missing');
    assert(events.some((event) => event?.type === 'plan_start'), 'private long-form plan event missing');
    assert(events.some((event) => event?.type === 'section_delta'), 'slow section stream should remain visible as section deltas');
    assert(events.every((event) => !String(event?.text || event?.message || '').includes('[object Object]')), 'agentic events should not serialize objects as text');

    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length, chars: answer.length }));
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
