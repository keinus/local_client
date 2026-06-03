/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');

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

function completion(content) {
  return {
    id: `chatcmpl-agentic-long-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'smoke-model',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop'
      }
    ]
  };
}

async function startLongFormUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    if (Array.isArray(body.tools)) {
      const toolNames = body.tools.map((tool) => tool?.function?.name).filter(Boolean);
      assert(toolNames.includes('todo'), 'private long-form request should expose todo');
      assert(toolNames.includes('search_files'), 'private long-form request should expose search_files');
      assert(toolNames.includes('read_file'), 'private long-form request should expose read_file');
      assert(toolNames.includes('write_file'), 'private long-form request should expose write_file');
      res.end(JSON.stringify(completion('Private tool loop handled the long-form request.')));
      return;
    }
    const text = Array.isArray(body.messages) ? body.messages.map((msg) => String(msg.content || '')).join('\n') : '';
    if (text.includes('Create a research and writing plan')) {
      res.end(JSON.stringify(completion(JSON.stringify({
        title: 'ATT&CK Mitigation Agentic Chat Client 보고서',
        sections: [
          { heading: '목표와 범위', objective: '목표 정의', queries: ['ATT&CK mitigation agentic client goal'] },
          { heading: 'Mitigation 지식 모델', objective: '지식 모델', queries: ['ATT&CK mitigation knowledge model'] },
          { heading: 'Agentic RAG 아키텍처', objective: '아키텍처', queries: ['agentic RAG architecture mitigation'] },
          { heading: '플래닝과 도구 호출', objective: '플래닝', queries: ['agent planning tool calling RAG'] },
          { heading: '검증과 운영', objective: '검증', queries: ['mitigation validation operations'] }
        ]
      }))));
      return;
    }
    const sectionMatch = text.match(/Section \d+\/\d+: ([^\n]+)/);
    if (!sectionMatch) {
      res.end(JSON.stringify(completion('I can\'t provide such a long answer in one response.')));
      return;
    }
    const heading = sectionMatch ? sectionMatch[1] : `섹션 ${calls.length}`;
    assert(text.includes('Local evidence JSON'), 'section draft should include evidence');
    res.end(JSON.stringify(completion(`## ${heading}\n\n${heading} 본문입니다. wiki/concepts/attack-mitigation-agentic.md 근거를 사용해 한국어 보고서 섹션을 작성합니다.\n\n- 핵심 근거: ATT&CK mitigation과 agentic RAG를 연결합니다.`)));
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
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: () => {},
    getRuntimeState: () => ({
      upstreamToken: '',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 10000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: true
        },
        wiki: {}
      }
    })
  });
  return { provider, providerKey };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-long-'));
  const workspaceRoot = path.join(dataRoot, 'agentic-workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  initWiki(dataRoot);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/attack-mitigation-agentic.md',
    title: 'ATT&CK Mitigation Agentic Client',
    summary: 'ATT&CK mitigation agentic RAG client architecture and validation.',
    bodyMarkdown: '# ATT&CK Mitigation Agentic Client\n\nAgentic RAG uses planning, evidence retrieval, section drafting, and validation for ATT&CK mitigation reports.',
    tags: ['attack', 'mitigation', 'agentic']
  });

  const upstream = await startLongFormUpstream();
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'ATT&CK mitigation agentic chat client를 전체적으로 자세히 4페이지 이상 한국어로 작성해줘.' }],
        stream: false,
        metadata: {
          rag: { enabled: true },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 5 },
          thread_id: 'agentic-long-form-smoke'
        }
      })
    });
    assert(resp.status === 200, `long-form status ${resp.status}`);
    const payload = await resp.json();
    const answer = String(payload.choices?.[0]?.message?.content || '');
    assert(answer.includes('Private tool loop handled'), 'private tool loop final answer missing');
    assert(upstream.calls.length === 1, `long-form request should use one private loop call in this smoke, got ${upstream.calls.length}`);
    assert(Array.isArray(upstream.calls[0]?.tools), 'long-form request should send private-agent tools');

    const fallbackResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'Fallback Target에 대해 답해줘.' }],
        stream: false,
        metadata: {
          rag: { enabled: true },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 5 },
          thread_id: 'agentic-long-form-refusal-smoke'
        }
      })
    });
    assert(fallbackResp.status === 200, `fallback status ${fallbackResp.status}`);
    const fallbackPayload = await fallbackResp.json();
    const fallbackAnswer = String(fallbackPayload.choices?.[0]?.message?.content || '');
    assert(fallbackAnswer.includes('Private tool loop handled'), 'fallback private tool loop answer missing');
    assert(upstream.calls.length === 2, `expected two private loop calls, got ${upstream.calls.length}`);
    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length, chars: answer.length, fallback_chars: fallbackAnswer.length }));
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
