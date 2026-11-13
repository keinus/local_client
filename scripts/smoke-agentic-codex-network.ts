import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { createCodexClient } = require('../src/agentic/codexClient');
const { spawnCodexProcess } = require('../src/agentic/codexProcess');
const { startCodexResponseServer, replyCodexText, replyCodexCall } = require('./fixtures/codex-responses');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-network-'));
  const workspaceRoot = path.join(root, 'workspace');
  fs.mkdirSync(workspaceRoot);
  let receivedRequests = 0;
  const target = http.createServer((_req, res) => { receivedRequests++; res.end('NETWORK_FIXTURE_OK'); });
  target.listen(0, '0.0.0.0');
  await once(target, 'listening');
  const port = (target.address() as any).port;
  const lanAddress = Object.values(os.networkInterfaces()).flat()
    .find(row => row.family === 'IPv4' && !row.internal && !row.address.startsWith('169.254.'))?.address;
  const urls = [`http://127.0.0.1:${port}/`, `http://localhost:${port}/`,
    ...(lanAddress ? [`http://${lanAddress}:${port}/`] : [])];
  const outsideFile = path.join(root, 'outside-workspace.txt');
  const probe = path.join(workspaceRoot, 'network.cjs');
  fs.writeFileSync(probe, `const http = require('node:http');
const fs = require('node:fs');
async function get(url) {
  return await new Promise((resolve, reject) => {
    const req = http.get(url, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', chunk => body += chunk);
      res.on('end', () => res.statusCode === 200 ? resolve(body) : reject(new Error('HTTP ' + res.statusCode)));
    });
    req.setTimeout(5000, () => req.destroy(new Error('timeout'))); req.on('error', reject);
  });
}
(async () => {
  for (const url of ${JSON.stringify(urls)}) {
    if (await get(url) !== 'NETWORK_FIXTURE_OK') throw new Error('Unexpected HTTP body');
  }
  ${process.env.SMOKE_AGENTIC_LAN_URL ? `await get(${JSON.stringify(process.env.SMOKE_AGENTIC_LAN_URL)});` : ''}
  fs.writeFileSync(${JSON.stringify(outsideFile)}, 'FULL_ACCESS_OK');
  console.log('NETWORK_AND_FULL_ACCESS_OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
`);
  const quote = value => `'${String(value).replaceAll("'", process.platform === 'win32' ? "''" : "'\\''")}'`;
  let command = process.platform === 'win32'
    ? `$ErrorActionPreference = 'Stop'; $ips = @(Get-NetIPAddress -AddressFamily IPv4); if (!$ips.Count) { throw 'No interfaces' }; $env:ELECTRON_RUN_AS_NODE = '1'; & ${quote(process.execPath)} ${quote(probe)}; exit $LASTEXITCODE`
    : `ELECTRON_RUN_AS_NODE=1 ${quote(process.execPath)} ${quote(probe)}`;
  let callId = '';
  let seedOnly = false;
  let commandSent = false;
  const upstream = await startCodexResponseServer(({ body, res }) => {
    if (seedOnly) { replyCodexText(res); return; }
    const namespaceIndex = (body.tools || []).findIndex(tool => tool.type === 'namespace');
    if (namespaceIndex !== -1) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Tool type namespace not supported', type: 'invalid_request_error', param: `tools[${namespaceIndex}].type` } }));
      return;
    }
    if (commandSent) { replyCodexText(res); return; }
    const shell = body.tools.find(tool => ['exec_command', 'shell_command'].includes(tool.name));
    assert(shell, 'the local Agentic runtime must expose command execution');
    commandSent = true;
    replyCodexCall(res, shell.name, shell.name === 'exec_command'
      ? { cmd: command, max_output_tokens: 1500, yield_time_ms: 10000 }
      : { command, timeout_ms: 15000 }, callId);
  });
  try {
    const service = createCodexRunService();
    const options = { dataRoot: root, runtime: { model: 'oss-test', baseUrl: upstream.baseUrl },
      workspaceContext: { workspaceId: 'network', workspaceRoot }, ragEnabled: false,
      messages: [{ role: 'user', content: 'Run the local network probe.' }] };
    seedOnly = true;
    await service.execute({ ...options, threadId: 'resumed', runId: 'seed',
      agenticConfig: { approvals: { executionMode: 'manual' } }, signal: AbortSignal.timeout(30000) });
    const legacy = createCodexRunService({ createClient(processOptions, handlers) {
      const client = createCodexClient(spawnCodexProcess(processOptions), handlers);
      const request = client.request.bind(client);
      client.request = (method, params, ...rest) => request(method, method === 'thread/start'
        ? { ...params, config: { ...params.config, default_permissions: ':workspace' } } : params, ...rest);
      return client;
    } });
    await legacy.execute({ ...options, threadId: 'legacy', runId: 'legacy-seed', signal: AbortSignal.timeout(30000) });
    // The legacy fixture represents an earlier app session, whose process has
    // stopped before the current service resumes its durable thread.
    await shutdownCodexRuns();
    seedOnly = false;
    for (const [threadId, executionMode] of [['default', undefined], ['explicit', 'always'], ['resumed', 'always'], ['legacy', 'always']]) {
      callId = `network-${threadId}`;
      commandSent = false;
      receivedRequests = 0;
      fs.rmSync(outsideFile, { force: true });
      const result = await service.execute({ ...options, threadId, runId: callId,
        agenticConfig: executionMode ? { approvals: { executionMode } } : {}, signal: AbortSignal.timeout(30000) });
      assert(!result.events.some(event => event.output?.approval_required), 'automatic mode must not request approval');
      const output = result.events.find(event => event.type === 'tool_result' && event.tool === 'terminal')?.output;
      assert.equal(output?.exitCode, 0, `${threadId}: ${output?.stdout || JSON.stringify(output)}`);
      assert.equal(receivedRequests, urls.length, `${threadId}: every loopback/LAN endpoint must receive the actual request`);
      assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'FULL_ACCESS_OK');
      console.log(`PASS: ${threadId} automatic run reaches loopback${lanAddress ? ' and LAN' : ' (no LAN interface available)'} without approval`);
    }
    const blockedFile = path.join(workspaceRoot, 'must-stay-read-only.txt');
    command = process.platform === 'win32'
      ? `$ErrorActionPreference = 'Stop'; [System.IO.File]::WriteAllText(${quote(blockedFile)}, 'UNEXPECTED_WRITE')`
      : `printf UNEXPECTED_WRITE > ${quote(blockedFile)}`;
    callId = 'read-only-resume';
    commandSent = false;
    const restricted = await service.execute({ ...options, threadId: 'explicit', runId: callId,
      workspaceContext: { ...options.workspaceContext, policy: { writeMode: 'deny' } }, signal: AbortSignal.timeout(30000) });
    assert(!fs.existsSync(blockedFile), 'resuming full access with an explicit write denial must prevent writes');
    assert(restricted.events.some(event => event.tool === 'terminal' && event.type === 'tool_result' && event.output?.ok === false),
      'the denied write must be reported as a failed command');
    console.log('PASS: resuming a full-access thread applies the current read-only restriction');
  } finally {
    await shutdownCodexRuns();
    await upstream.close();
    target.closeAllConnections();
    await new Promise<void>(resolve => target.close(() => resolve()));
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

void main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
