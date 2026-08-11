/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { getWorkspaceAgenticRun, listWorkspaceAgenticRuns } = require('../src/agentic/workspaceHistory');
const { postAgenticSse } = require('./agentic-smoke-http');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function startProvider({ dataRoot, baseUrl, model, apiKey }) {
  const providerKey = 'real-llm-agentic-provider-key';
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: () => {},
    getRuntimeState: () => ({
      upstreamToken: apiKey,
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 300000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl,
          model
        },
        rag: {
          enabledDefault: false
        },
        wiki: {},
        agentic: {
          approvals: { alwaysAllow: true },
          terminal: { backend: 'local' },
          toolOutput: {}
        }
      }
    })
  });
  return { provider, providerKey };
}

async function main() {
  const baseUrl = String(process.env.REAL_LLM_BASE_URL || '').trim();
  const model = String(process.env.REAL_LLM_MODEL || '').trim();
  const apiKey = String(process.env.REAL_LLM_API_KEY || '').trim();
  assert(baseUrl, 'REAL_LLM_BASE_URL is required');
  assert(model, 'REAL_LLM_MODEL is required');
  assert(apiKey, 'REAL_LLM_API_KEY is required');

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-real-llm-'));
  const workspaceRoot = path.join(dataRoot, 'workspace');
  const marker = `AGENTIC_REMOTE_${crypto.randomBytes(8).toString('hex')}`;
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(
    path.join(workspaceRoot, 'AGENTS.md'),
    'Use the available read_file tool when a request asks for exact file evidence.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(workspaceRoot, 'agentic-evidence.txt'),
    `REMOTE_AGENTIC_MARKER=${marker}\n`,
    'utf8'
  );
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const { provider, providerKey } = startProvider({ dataRoot, baseUrl, model, apiKey });
  await once(provider, 'listening');
  const localBaseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const response = await postAgenticSse(`${localBaseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model,
        messages: [{
          role: 'user',
          content: [
            'Use the read_file tool to open agentic-evidence.txt in the current workspace.',
            'Return the exact value after REMOTE_AGENTIC_MARKER=.',
            'Do not infer or invent the value.'
          ].join(' ')
        }],
        stream: false,
        temperature: 0,
        max_tokens: 4096,
        metadata: {
          rag: { enabled: false },
          agentic: {
            enabled: true,
            workspace_id: workspace.id,
            max_steps: 6
          },
          thread_id: 'real-llm-agentic-tool-smoke'
        }
      })
    });
    assert(response.status === 200, `provider status ${response.status}: ${response.raw.slice(0, 1600)}`);
    const answer = response.finalText;
    assert(answer.includes(marker), `Agentic answer missing file marker: ${answer.slice(0, 1200)}`);

    const latestRun = listWorkspaceAgenticRuns(workspaceRoot, { threadId: 'real-llm-agentic-tool-smoke', limit: 1 })[0];
    const runId = String(latestRun?.runId || '').trim();
    assert(runId, 'Agentic response run id missing');
    const storedRun = getWorkspaceAgenticRun(workspaceRoot, runId);
    assert(storedRun, 'Agentic workspace run missing');
    assert(storedRun.status === 'completed', `Agentic status ${storedRun.status || ''}`);
    const events = Array.isArray(storedRun.events) ? storedRun.events : [];
    assert(
      events.some((event) => event.type === 'tool_start' && event.tool === 'read_file'),
      `read_file tool call missing: ${JSON.stringify(events).slice(0, 1800)}`
    );
    assert(
      events.some((event) => (
        event.type === 'tool_result' &&
        event.tool === 'read_file' &&
        event.output?.ok === true &&
        String(event.output?.content || event.output?.text || '').includes(marker)
      )),
      `read_file tool result missing marker: ${JSON.stringify(events).slice(0, 1800)}`
    );

    console.log(JSON.stringify({
      ok: true,
      backend: baseUrl.replace(/\/\/.*@/, '//<redacted>@'),
      model,
      runId,
      events: events.length,
      readFileVerified: true
    }));
  } finally {
    if (typeof provider.closeAsync === 'function') await provider.closeAsync();
    else {
      provider.close();
      await once(provider, 'close');
    }
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
