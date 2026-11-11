/* eslint-disable no-console */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function listTypeScriptFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTypeScriptFiles(absolute));
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(absolute);
  }
  return out;
}

function main() {
  const upstreamClient = read('src/upstreamLlmClient.ts');
  const llmClient = read('src/llmClient.ts');
  const providerServer = read('src/chatService.ts');
  const longLivedFetch = read('src/longLivedFetch.ts');
  const ipc = read('src/ipc.ts');
  const mainSource = read('main.ts');
  const codexGeneration = read('src/codexGeneration.ts');

  assert.match(llmClient, /getUpstreamLlmClient/);
  assert.match(providerServer, /getUpstreamLlmClient/);
  assert.doesNotMatch(llmClient, /postJsonFetch|longLivedFetch/, 'llmClient must not own an upstream transport');
  assert.doesNotMatch(providerServer, /postJsonFetch|longLivedFetch/, 'providerServer must not own an upstream transport');
  assert.doesNotMatch(llmClient, /legacyCompletionStreamText/, 'legacy llmClient stream consumer must be removed');
  assert.doesNotMatch(providerServer, /relayUpstreamStream/, 'legacy provider stream consumer must be removed');
  assert.match(upstreamClient, /new dependencies\.AgentCtor\([\s\S]*pipelining:\s*0/);
  assert.match(upstreamClient, /stream:\s*true/);
  assert.match(upstreamClient, /Connection:\s*'close'/);
  assert.match(upstreamClient, /dispatcher\.close/);
  assert.match(upstreamClient, /dispatcher\.destroy/);
  assert.match(upstreamClient, /let upstreamLlmClient\s*=\s*createUpstreamLlmClient\(\)/);
  assert.match(mainSource, /installCodexGeneration\(dataRoot\)/, 'Electron must install the Codex generation transport');
  assert.match(codexGeneration, /installUpstreamLlmTransport\(/, 'Codex generation must use the shared queue');
  assert.match(longLivedFetch, /longLivedDispatcher/, 'loopback streaming transport should remain separate');
  assert.match(ipc, /chatService\.request/, 'IPC must call chat directly');
  assert.doesNotMatch(ipc, /longLivedFetch|localProviderChatUrl/, 'IPC must not use a loopback HTTP transport');

  const srcRoot = path.join(root, 'src');
  const directTransport = /\b(?:postJsonFetch|longLivedFetch|undiciFetch)\b/;
  const allowedTransportFiles = new Set([
    'lmStudioContext.ts', // GET-only model metadata; completion requests still use the singleton.
    'longLivedFetch.ts',
    'upstreamLlmClient.ts'
  ]);
  const violations = [];
  for (const absolute of listTypeScriptFiles(srcRoot)) {
    const relative = path.relative(srcRoot, absolute).replace(/\\/g, '/');
    const source = fs.readFileSync(absolute, 'utf8');
    if (directTransport.test(source) && !allowedTransportFiles.has(relative)) {
      violations.push(relative);
    }
    if (/buildChatCompletionUrls/.test(source)) {
      const allowedCompletionBoundary = [
        'llmClient.ts',
        'modelCatalog.ts',
        'chatService.ts'
      ].includes(relative);
      if (!allowedCompletionBoundary) violations.push(`${relative}:chat_completion_url`);
    }
  }
  assert.deepEqual(violations, [], `upstream completion transport bypasses: ${violations.join(', ')}`);

  console.log(JSON.stringify({ ok: true, sourceFiles: listTypeScriptFiles(srcRoot).length }));
}

try {
  main();
} catch (error) {
  console.error(`SMOKE FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exit(1);
}
