const crypto = require('node:crypto');
const path = require('node:path');
const { shQuote: q } = require('./sshWorkspaceBackend');
const { packageInfo, install, checked } = require('./remoteMcpInstaller');
const { connectRemoteMcp } = require('./remoteMcpTransport');

const allowed = {
  crowbett: ['codegraph_find', 'codegraph_def', 'codegraph_refs', 'codegraph_callers', 'codegraph_callees',
    'codegraph_outline', 'codegraph_impact', 'codegraph_status'],
  serena: ['get_symbols_overview', 'find_symbol', 'find_referencing_symbols']
};
const connections = new WeakMap();
const directory = process.versions.electron && !process.defaultApp
  ? path.join(path.dirname(process.execPath), 'ssh-mcp') : path.resolve(__dirname, '../../../..', 'dist', 'ssh-mcp');

function eligible(policy) {
  return policy.readRoots.includes('.') && !policy.denyPatterns.length && !policy.secrets.denyPatterns.length
    && policy.executeMode !== 'deny' && policy.writeMode !== 'deny';
}

async function launch(handle, root, id, pkg, signal) {
  const { base, target } = await install(handle, id, pkg, signal);
  const key = crypto.createHash('sha256').update(root).digest('hex').slice(0, 32);
  const state = base + '/workspaces/' + key + '/' + id;
  const setup = `set -e; umask 077; mkdir -p ${q(state)}; cd ${q(root)}; `;
  let command;
  if (id === 'crowbett') {
    const env = setup + `export KIT_CONFIG_DIR=${q(state)} KIT_DATA_DIR=${q(state)} RAYON_NUM_THREADS=2; `;
    const config = 'roots = [' + JSON.stringify(root) + ']\nthreads = 2\n';
    const bin = q(target + '/codegraph');
    const output = await checked(handle, env + `printf %s ${q(config)} > ${q(state + '/codegraph.toml')}; `
      + `${bin} index --json ${q(root)}`, signal, 'ssh_mcp_index_failed');
    if (JSON.parse(output).ok !== true) throw new Error('ssh_mcp_index_failed');
    command = env + 'exec ' + bin + ' mcp';
  } else {
    command = setup + `export SERENA_HOME=${q(state)}; exec ${q(target + '/python/bin/python3')} -I -B `
      + q(target + '/run_serena.py') + ' start-mcp-server --context=codex --enable-web-dashboard=false '
      + '--open-web-dashboard=false --enable-gui-log-window=false --project ' + q(root);
  }
  const entry = await connectRemoteMcp(handle, command, signal);
  return Object.assign(entry, { root, id, version: pkg.version, target, digest: pkg.expected });
}

async function prepareRemoteMcp({ context, policy, mcp, signal, approve, report, packageDir = directory }) {
  const specs = [];
  const calls = new Map();
  const session = context.backend.session;
  const root = context.backend.canonicalRoot || context.workspaceRoot;
  for (const server of mcp?.enabled ? mcp.servers || [] : []) {
    const id = server.id;
    if (!server.enabled || !server.sshEnabled || !Object.hasOwn(allowed, id)) continue;
    if (!eligible(policy)) { report(id, 'ssh_mcp_policy_restricted'); continue; }
    try {
      const pkg = await packageInfo(id, packageDir);
      const handle = await session.ensureConnected(signal);
      if (!connections.has(handle)) connections.set(handle, new Map());
      const entries = connections.get(handle);
      const key = JSON.stringify([root, id, pkg.expected]);
      let entry = entries.get(key);
      if (!entry || entry.closed) {
        if (!await approve(id, pkg.version)) { report(id, 'ssh_mcp_declined'); continue; }
        signal.throwIfAborted();
        if (context.backend.currentPolicy && !eligible(context.backend.currentPolicy())) throw new Error('ssh_mcp_policy_restricted');
        if (handle !== session.handle) throw new Error('ssh_mcp_disconnected');
        entry = await session.withOperation(async current => {
          if (current !== handle) throw new Error('ssh_mcp_disconnected');
          return launch(handle, root, id, pkg, signal);
        }, signal);
        const existing = entries.get(key);
        if (existing && !existing.closed) {
          await entry.client.close();
          entry = existing;
        } else {
          for (const [oldKey, previous] of entries) {
            if (previous.root !== root || previous.id !== id) continue;
            await previous.client.close();
            entries.delete(oldKey);
          }
          entries.set(key, entry);
        }
      }
      for (const tool of entry.tools) {
        if (!allowed[id].includes(tool.name) || server.denyTools?.includes(tool.name)
          || (server.allowTools?.length && !server.allowTools.includes(tool.name))) continue;
        const name = 'ssh_' + id + '_' + tool.name;
        specs.push({ type: 'function', name, description: String(tool.description || tool.name).slice(0, 1500),
          inputSchema: tool.inputSchema });
        calls.set(name, async (args, confirm) => {
          if (!server.autoApproveReadOnly && !await confirm('mcp', { serverName: id,
            command: name + ' ' + JSON.stringify(args) }, name)) throw new Error('approval_declined');
          if (handle !== session.handle || entry.closed) throw new Error('ssh_mcp_disconnected');
          if (context.backend.currentPolicy && !eligible(context.backend.currentPolicy())) throw new Error('ssh_mcp_policy_restricted');
          for (const [field, value] of Object.entries(args)) {
            if (typeof value !== 'string' || !/path|file|root|repo/.test(field) || field.startsWith('name_path')) continue;
            if (/[\0\r\n]/.test(value) || value.split('/').includes('..')) throw new Error('ssh_mcp_path_invalid');
            const relative = path.posix.isAbsolute(value) ? path.posix.relative(root, value) : value;
            if (relative === '..' || relative.startsWith('../')) throw new Error('ssh_mcp_path_invalid');
            if (value) await context.backend.resolvePath(relative || '.', 'read', { signal });
          }
          return entry.client.callTool({ name: tool.name, arguments: args }, undefined,
            { signal, timeout: mcp.callTimeoutMs || 300000 });
        });
      }
      report(id, 'ready', pkg.version);
    } catch (error) {
      signal.throwIfAborted();
      report(id, error.code === 'ENOENT' ? 'ssh_mcp_package_missing' : String(error.message).slice(0, 180));
    }
  }
  return { specs, calls };
}

async function manageRemoteMcp(backend, action, id, confirm) {
  const handle = backend.session.handle;
  const entries = connections.get(handle) || new Map();
  const rows = [...entries.values()].filter(row => row.root === backend.canonicalRoot);
  if (action !== 'status') {
    const entry = rows.find(row => row.id === id);
    if (!entry || !['stop', 'remove'].includes(action)) throw new Error('ssh_mcp_unknown');
    if (action === 'remove') {
      if (!eligible(backend.policy)) throw new Error('ssh_mcp_policy_restricted');
      if (!await confirm(entry.version)) return manageRemoteMcp(backend, 'status', id, confirm);
    }
    if (handle !== backend.session.handle) throw new Error('ssh_mcp_disconnected');
    if (!entry.closed) await entry.client.close();
    if (action === 'remove') {
      const target = q(entry.target);
      await checked(handle, `test "$(realpath -- ${target})" = ${target} && test "$(cat ${target}/.digest)" = ${entry.digest} && rm -rf -- ${target}`,
        AbortSignal.timeout(30000), 'ssh_mcp_remove_failed');
      entries.delete(JSON.stringify([entry.root, entry.id, entry.digest]));
    }
  }
  return [...entries.values()].filter(row => row.root === backend.canonicalRoot)
    .map(row => ({ id: row.id, version: row.version, running: !row.closed }));
}

module.exports = { prepareRemoteMcp, eligible, manageRemoteMcp };
