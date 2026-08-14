/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMcpConnectionRegistry } = require('../src/agentic/mcpConnectionRegistry');
const { createMcpProcessHost } = require('../src/mcpProcessHost');
const { startUtilityProcess } = require('../src/utilityProcessLauncher');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: ${message}`);
}

function server(id, overrides: any = {}) {
  return {
    id,
    title: id,
    enabled: true,
    type: 'stdio',
    command: 'node',
    args: [`${id}.js`],
    env: {},
    envFromHost: [],
    allowTools: [],
    denyTools: [],
    autoApproveReadOnly: true,
    ...overrides
  };
}

function agenticConfig(...servers) {
  return {
    mcp: {
      enabled: true,
      discoveryTimeoutMs: 5000,
      callTimeoutMs: 10000,
      cacheTtlMs: 30000,
      servers
    }
  };
}

function nodeCommand() {
  return process.env.npm_node_execpath || (process.platform === 'win32' ? 'node.exe' : 'node');
}

function writeIdentityMcpServer(dir) {
  const filePath = path.join(dir, 'identity-mcp-server.js');
  const source = `
const fs = require('node:fs');
const { McpServer } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/mcp.js'))});
const { StdioServerTransport } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/stdio.js'))});
const { z } = require(${JSON.stringify(require.resolve('zod'))});
if (process.env.MCP_START_LOG) fs.appendFileSync(process.env.MCP_START_LOG, process.pid + '\\n');
let callCount = 0;
const server = new McpServer({ name: 'persistent-mcp-smoke', version: '1.0.0' });
server.registerTool('server_identity', {
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async () => {
  callCount += 1;
  console.error('scope-event:' + callCount);
  const identity = { pid: process.pid, callCount };
  return { content: [{ type: 'text', text: JSON.stringify(identity) }], structuredContent: identity };
});
server.registerTool('delayed_identity', {
  inputSchema: { delayMs: z.number().int().min(0).max(10000) },
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async ({ delayMs }) => {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  callCount += 1;
  const identity = { pid: process.pid, callCount };
  return { content: [{ type: 'text', text: JSON.stringify(identity) }], structuredContent: identity };
});
server.connect(new StdioServerTransport()).catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
`;
  fs.writeFileSync(filePath, source, 'utf8');
  return filePath;
}

function createProcessRpc(child) {
  const pending = new Map();
  const messages = [];
  child.on('message', (rawMessage) => {
    const message = rawMessage?.data && typeof rawMessage.data === 'object' ? rawMessage.data : rawMessage;
    messages.push(message);
    const requestId = String(message?.requestId || '');
    const row = pending.get(requestId);
    if (!row) return;
    if (message.type === row.expectedType) {
      pending.delete(requestId);
      row.resolve(message);
    } else if (message.type === 'error') {
      pending.delete(requestId);
      row.reject(new Error(`${message.error?.code || 'mcp_process_failed'}:${message.error?.message || ''}`));
    }
  });

  function waitFor(requestId, expectedType, timeoutMs = 5000) {
    const existing = messages.find((message) => (
      String(message?.requestId || '') === requestId && message?.type === expectedType
    ));
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error(`SMOKE FAIL: timed out waiting for ${expectedType}:${requestId}`));
      }, timeoutMs);
      pending.set(requestId, {
        expectedType,
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  return {
    waitReady: () => new Promise((resolve, reject) => {
      const existing = messages.find((message) => message?.type === 'ready');
      if (existing) return resolve(existing);
      const timer = setTimeout(() => reject(new Error('SMOKE FAIL: MCP utility process ready timeout')), 5000);
      const onMessage = (rawMessage) => {
        const message = rawMessage?.data && typeof rawMessage.data === 'object' ? rawMessage.data : rawMessage;
        if (message?.type !== 'ready') return;
        clearTimeout(timer);
        child.off('message', onMessage);
        resolve(message);
      };
      child.on('message', onMessage);
    }),
    async configure(config) {
      const requestId = 'configure_1';
      const waiting = waitFor(requestId, 'configured');
      child.postMessage({ type: 'configure', requestId, agenticConfig: config });
      return waiting;
    },
    request(requestId, operation, payload, scopeId = 'scope_1', deadlineMs = Date.now() + 5000) {
      const waiting = waitFor(requestId, 'result');
      child.postMessage({ type: 'request', requestId, scopeId, operation, deadlineMs, payload });
      return waiting.then((message) => message.result);
    },
    cancel(requestId) {
      child.postMessage({ type: 'cancel', requestId, reason: 'smoke_cancel' });
    },
    async shutdown() {
      const requestId = 'shutdown_1';
      const waiting = waitFor(requestId, 'shutdown-complete');
      child.postMessage({ type: 'shutdown', requestId });
      return waiting;
    }
  };
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForProcessExit(pid, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!pidAlive(pid)) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`SMOKE FAIL: MCP server process remained alive: ${pid}`);
}

async function waitUntil(condition, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('SMOKE FAIL: timed out waiting for condition');
}

async function rejectionMessage(promise) {
  try {
    await promise;
    return '';
  } catch (err) {
    return String(err?.message || err || '');
  }
}

function createFakeManagerFactory() {
  const starts = new Map();
  const discoveries = new Map();
  const calls = new Map();
  const closes = new Map();
  const managers = [];
  const factory = (options: any = {}) => {
    const configuredServer = options.agenticConfig.mcp.servers[0];
    const id = configuredServer.id;
    starts.set(id, (starts.get(id) || 0) + 1);
    const manager = {
      server: configuredServer,
      closed: false,
      failed: false,
      probeBlocked: false,
      async discoverServer(_serverId, discoverOptions: any = {}) {
        discoveries.set(id, (discoveries.get(id) || 0) + 1);
        if (this.probeBlocked) {
          await new Promise((resolve) => {
            if (discoverOptions.signal?.aborted) return resolve(undefined);
            discoverOptions.signal?.addEventListener?.('abort', resolve, { once: true });
          });
          return {
            ok: false,
            available: false,
            server: { id, title: configuredServer.title, enabled: true, type: 'stdio' },
            capabilities: {},
            serverVersion: null,
            instructions: '',
            tools: [],
            resources: [],
            resourceTemplates: [],
            prompts: [],
            stderr: '',
            durationMs: 0,
            error: 'probe aborted'
          };
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
        return {
          ok: true,
          available: true,
          server: { id, title: configuredServer.title, enabled: true, type: 'stdio' },
          capabilities: { tools: {} },
          serverVersion: { name: 'fake', version: '1.0.0' },
          instructions: '',
          tools: [{ name: 'search_docs', annotations: { readOnlyHint: true } }],
          resources: [],
          resourceTemplates: [],
          prompts: [],
          stderr: '',
          durationMs: 20,
          error: ''
        };
      },
      async callTool(serverId, toolName, args) {
        calls.set(id, (calls.get(id) || 0) + 1);
        if (this.failed) throw new Error('transport closed');
        if (args?.failAfterDispatch) {
          this.failed = true;
          throw new Error(`dispatched token=${args.secret || 'none'}`);
        }
        return { ok: true, serverId, toolName, content: [{ type: 'text', text: String(args?.query || '') }] };
      },
      async readResource(serverId, uri) {
        return { ok: true, serverId, uri, contents: [] };
      },
      async getPrompt(serverId, name) {
        return { ok: true, serverId, name, messages: [] };
      },
      async close() {
        if (this.closed) return;
        this.closed = true;
        closes.set(id, (closes.get(id) || 0) + 1);
      }
    };
    managers.push(manager);
    return manager;
  };
  return { factory, starts, discoveries, calls, closes, managers };
}

async function main() {
  const fake = createFakeManagerFactory();
  const registry = createMcpConnectionRegistry({ managerFactory: fake.factory });
  const docsA = server('docs_a', { env: { API_TOKEN: 'SECRET_FIXTURE_VALUE' } });
  const docsB = server('docs_b');

  await registry.configure(agenticConfig(docsA, docsB));
  await Promise.all([registry.warm(), registry.warm()]);
  await registry.callTool('docs_a', 'search_docs', { query: 'one' });
  await registry.callTool('docs_a', 'search_docs', { query: 'two' });
  assert(fake.starts.get('docs_a') === 1, 'two calls should reuse one docs_a manager');
  assert(fake.discoveries.get('docs_a') === 1, 'concurrent warmup should deduplicate docs_a discovery');
  assert(fake.starts.get('docs_b') === 1, 'warmup should start every enabled server');
  assert(fake.discoveries.get('docs_b') === 1, 'concurrent warmup should deduplicate docs_b discovery');

  const startsBeforeRecovery = fake.starts.get('docs_a') || 0;
  const docsBStartsBeforeRecovery = fake.starts.get('docs_b') || 0;
  const activeDocsA = fake.managers.filter((row) => row.server.id === 'docs_a').at(-1);
  activeDocsA.probeBlocked = true;
  const scheduled = await registry.scheduleServerRecovery('docs_a', {
    graceMs: 20,
    probeTimeoutMs: 20,
    warm: true
  });
  assert(
    scheduled.ok === true
      && scheduled.scheduled === true
      && scheduled.serverId === 'docs_a'
      && scheduled.graceMs === 20
      && scheduled.probeTimeoutMs === 20,
    'server recovery should return its normalized scheduling contract'
  );
  await waitUntil(() => (fake.starts.get('docs_a') || 0) === startsBeforeRecovery + 1);
  assert((fake.starts.get('docs_b') || 0) === docsBStartsBeforeRecovery, 'docs_a recovery must not restart docs_b');
  assert(activeDocsA.closed === true, 'failed legacy connection should close after replacement');

  const healthyStartsBefore = fake.starts.get('docs_a') || 0;
  const healthyEntry = fake.managers.filter((row) => row.server.id === 'docs_a').at(-1);
  await registry.scheduleServerRecovery('docs_a', { graceMs: 0, probeTimeoutMs: 20, warm: true });
  await waitUntil(() => (fake.discoveries.get('docs_a') || 0) >= 3);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert((fake.starts.get('docs_a') || 0) === healthyStartsBefore, 'healthy recovery probe must retain the active manager');
  assert(healthyEntry.closed === false, 'healthy recovery probe must not close the active manager');

  const staleStartsBefore = fake.starts.get('docs_a') || 0;
  const staleScheduled = await registry.scheduleServerRecovery('docs_a', { graceMs: 50, probeTimeoutMs: 20, warm: true });
  assert(staleScheduled.scheduled === true, 'stale recovery check should schedule before configuration replacement');
  await registry.configure(agenticConfig({ ...docsA, args: ['changed.js'] }, docsB));
  const configuredReplacement = fake.managers.filter((row) => row.server.id === 'docs_a').at(-1);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert((fake.starts.get('docs_a') || 0) === staleStartsBefore + 1, 'stale recovery timer must not replace a newer configuration entry');
  assert(configuredReplacement.closed === false, 'stale recovery timer must not close a newer configuration entry');

  assert(fake.closes.get('docs_a') === 2, 'changed server should close exactly once');
  assert((fake.closes.get('docs_b') || 0) === 0, 'unchanged server should remain connected');
  await registry.warm();
  assert(fake.starts.get('docs_a') === 3, 'changed server should create one replacement manager');
  assert(fake.starts.get('docs_b') === 1, 'unchanged server should keep its original manager');

  await registry.configure(agenticConfig(
    { ...docsA, args: ['changed.js'], denyTools: ['blocked_tool'] },
    docsB
  ));
  let denied = '';
  try {
    await registry.callTool('docs_a', 'blocked_tool', {});
  } catch (err) {
    denied = String(err?.message || err || '');
  }
  assert(denied === 'mcp_tool_not_allowed:docs_a:blocked_tool', 'registry should recheck denyTools before dispatch');

  let dispatchedFailure = '';
  try {
    await registry.callTool('docs_a', 'search_docs', {
      failAfterDispatch: true,
      secret: 'SECRET_FIXTURE_VALUE'
    });
  } catch (err) {
    dispatchedFailure = String(err?.message || err || '');
  }
  assert((fake.calls.get('docs_a') || 0) === 3, 'a dispatched failure must not be retried');
  assert(!dispatchedFailure.includes('SECRET_FIXTURE_VALUE'), 'registry errors should redact secrets');
  const recovered = await registry.callTool('docs_a', 'search_docs', { query: 'later request' });
  assert(recovered.ok === true, 'a later request should reconnect after a server transport failure');
  assert(fake.starts.get('docs_a') === 5, 'later recovery should create one replacement manager');
  assert((fake.calls.get('docs_a') || 0) === 4, 'later recovery should dispatch exactly once on the replacement');
  assert(fake.starts.get('docs_b') === 1, 'docs_a failure must not restart unrelated docs_b');

  const status = await registry.status();
  const renderedStatus = JSON.stringify(status);
  assert(!renderedStatus.includes('SECRET_FIXTURE_VALUE'), 'registry status should not expose configuration secrets');
  assert(status.servers.every((row) => /^[a-f0-9]{64}$/.test(row.fingerprint)), 'status should expose only opaque fingerprints');

  await registry.configure(agenticConfig({ ...docsA, enabled: false }, docsB));
  assert(fake.closes.get('docs_a') === 5, 'disabling a server should close the active replacement');
  await registry.close();
  assert(fake.closes.get('docs_b') === 1, 'registry close should close retained servers');

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-process-manager-smoke-'));
  const identityServerPath = writeIdentityMcpServer(dataRoot);
  const startLog = path.join(dataRoot, 'identity-starts.log');
  const modulePath = path.resolve(__dirname, '..', 'src', 'workers', 'mcpProcess.js');
  const child = startUtilityProcess({
    modulePath,
    utilityProcess: {},
    serviceName: 'MCP Process Manager Smoke'
  });
  const rpc = createProcessRpc(child);
  await rpc.waitReady();
  await rpc.configure(agenticConfig(server('persistent_docs', {
    command: nodeCommand(),
    args: [identityServerPath],
    env: { MCP_START_LOG: startLog },
    allowTools: ['server_identity', 'delayed_identity']
  })));
  const first = await rpc.request('identity_1', 'callTool', {
    serverId: 'persistent_docs',
    toolName: 'server_identity',
    args: {}
  });
  const second = await rpc.request('identity_2', 'callTool', {
    serverId: 'persistent_docs',
    toolName: 'server_identity',
    args: {}
  });
  assert(first.structuredContent.pid === second.structuredContent.pid, 'two utility requests should reuse the same MCP server PID');
  assert(second.structuredContent.callCount === first.structuredContent.callCount + 1, 'two utility requests should reach one live MCP server');

  const delayed = rpc.request('identity_delayed', 'callTool', {
    serverId: 'persistent_docs',
    toolName: 'delayed_identity',
    args: { delayMs: 2000 }
  }, 'cancel_scope');
  setTimeout(() => rpc.cancel('identity_delayed'), 50);
  const canceled = await delayed;
  assert(canceled.ok === false && /timeout|abort|cancel/i.test(String(canceled.error || '')), 'utility cancellation should abort only the matching request');
  const afterCancel = await rpc.request('identity_3', 'callTool', {
    serverId: 'persistent_docs',
    toolName: 'server_identity',
    args: {}
  });
  assert(afterCancel.structuredContent.pid === first.structuredContent.pid, 'request cancellation must keep the MCP server process alive');

  await rpc.shutdown();
  await waitForProcessExit(first.structuredContent.pid);

  const hostChildren = [];
  const host = createMcpProcessHost({
    startProcess: () => {
      const hostChild = startUtilityProcess({
        modulePath,
        utilityProcess: {},
        serviceName: 'MCP Process Host Smoke'
      });
      hostChildren.push(hostChild);
      return hostChild;
    },
    readyTimeoutMs: 5000,
    requestTimeoutMs: 5000,
    shutdownTimeoutMs: 3000
  });
  await host.configure(agenticConfig(server('persistent_docs', {
    command: nodeCommand(),
    args: [identityServerPath],
    env: { MCP_START_LOG: startLog },
    allowTools: ['server_identity', 'delayed_identity']
  })));
  const firstEvents = [];
  const secondEvents = [];
  const firstClient = host.createClient({ purpose: 'smoke_first', onEvent: (event) => firstEvents.push(event) });
  const secondClient = host.createClient({ purpose: 'smoke_second', onEvent: (event) => secondEvents.push(event) });
  const hostFirst = await firstClient.callTool('persistent_docs', 'server_identity', {});
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert(firstEvents.some((event) => String(event?.output?.text || '').includes('scope-event:')), 'requesting facade should receive its MCP process events');
  assert(secondEvents.length === 0, 'MCP process events must not leak into an unrelated facade');
  const scopedPending = firstClient.callTool('persistent_docs', 'delayed_identity', { delayMs: 2000 });
  await firstClient.close();
  const scopedError = await rejectionMessage(scopedPending);
  assert(/scope.*closed|cancel/i.test(scopedError), 'closing one facade should reject only its active requests');
  assert(host.getStatus().processRunning === true, 'closing one facade must not stop the utility process');
  const hostSecond = await secondClient.callTool('persistent_docs', 'server_identity', {});
  assert(hostSecond.structuredContent.pid === hostFirst.structuredContent.pid, 'another facade should retain the warm MCP server after scope close');

  const hostRecovery = await secondClient.scheduleServerRecovery('persistent_docs', {
    graceMs: 0,
    probeTimeoutMs: 100,
    warm: true
  });
  assert(hostRecovery.scheduled === true, 'host facade should schedule server-scoped recovery');
  await secondClient.close();
  await new Promise((resolve) => setTimeout(resolve, 200));
  const thirdClient = host.createClient({ purpose: 'smoke_third' });
  const afterHealthyRecovery = await thirdClient.callTool('persistent_docs', 'server_identity', {});
  assert(afterHealthyRecovery.structuredContent.pid === hostFirst.structuredContent.pid, 'healthy recovery after facade close must retain the MCP server PID');

  const exitedPending = thirdClient.callTool('persistent_docs', 'delayed_identity', { delayMs: 2000 });
  setTimeout(() => hostChildren[0].kill(), 50);
  const exitError = await rejectionMessage(exitedPending);
  assert(/exited|disconnect|closed/i.test(exitError), 'utility exit should reject every active facade request');
  const restarted = await thirdClient.callTool('persistent_docs', 'server_identity', {});
  assert(hostChildren.length === 2, 'the next request should start exactly one replacement utility process');
  assert(restarted.structuredContent.pid !== hostFirst.structuredContent.pid, 'replacement utility process should create a new MCP server process');
  assert(host.getStatus().restartCount === 1, 'host status should count one utility-process restart');
  await thirdClient.close();
  const hostClose = await host.close();
  assert(hostClose.exited === true, 'host close should wait for graceful utility-process exit');
  await waitForProcessExit(restarted.structuredContent.pid);

  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(String(err?.stack || err));
  process.exit(1);
});
