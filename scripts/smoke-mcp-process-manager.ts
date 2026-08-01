/* eslint-disable no-console */
const { createMcpConnectionRegistry } = require('../src/agentic/mcpConnectionRegistry');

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
      async discoverServer() {
        discoveries.set(id, (discoveries.get(id) || 0) + 1);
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

  await registry.configure(agenticConfig({ ...docsA, args: ['changed.js'] }, docsB));
  assert(fake.closes.get('docs_a') === 1, 'changed server should close exactly once');
  assert((fake.closes.get('docs_b') || 0) === 0, 'unchanged server should remain connected');
  await registry.warm();
  assert(fake.starts.get('docs_a') === 2, 'changed server should create one replacement manager');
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
  assert(fake.starts.get('docs_a') === 4, 'later recovery should create one replacement manager');
  assert((fake.calls.get('docs_a') || 0) === 4, 'later recovery should dispatch exactly once on the replacement');
  assert(fake.starts.get('docs_b') === 1, 'docs_a failure must not restart unrelated docs_b');

  const status = await registry.status();
  const renderedStatus = JSON.stringify(status);
  assert(!renderedStatus.includes('SECRET_FIXTURE_VALUE'), 'registry status should not expose configuration secrets');
  assert(status.servers.every((row) => /^[a-f0-9]{64}$/.test(row.fingerprint)), 'status should expose only opaque fingerprints');

  await registry.configure(agenticConfig({ ...docsA, enabled: false }, docsB));
  assert(fake.closes.get('docs_a') === 4, 'disabling a server should close the active replacement');
  await registry.close();
  assert(fake.closes.get('docs_b') === 1, 'registry close should close retained servers');

  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(String(err?.stack || err));
  process.exit(1);
});
