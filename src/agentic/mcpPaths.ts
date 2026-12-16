const path = require('node:path');
const { resolvePortableBaseDir } = require('../paths');

function resolveMcpServerPaths(server) {
  const base = resolvePortableBaseDir();
  const expand = (value) => typeof value === 'string' && /^\{exeDir\}([\\/]|$)/.test(value)
    ? path.join(base, value.slice(8)) : value;
  const command = String(server.command || '').trim();
  return {
    ...server,
    command: command.includes('/') || command.includes(path.sep) ? path.resolve(base, command) : command,
    cwd: path.resolve(base, String(server.cwd || '').trim()),
    args: Array.isArray(server.args) ? server.args.map(expand) : [],
    env: Object.fromEntries(Object.entries(server.env || {}).map(([key, value]) => [key, expand(value)]))
  };
}

function preparePersistedMcpPaths(config) {
  const base = resolvePortableBaseDir();
  const root = path.join(base, 'data', 'mcp');
  function portable(value, prefix = '{exeDir}') {
    if (typeof value !== 'string' || !path.isAbsolute(value)) return value;
    const relative = path.relative(root, value);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) return value;
    return prefix + '/' + path.relative(base, value).split(path.sep).join('/');
  }
  for (const server of config.agentic.mcp.servers) {
    if (server.bundled) {
      // The current Electron executable and bundled CLI are discovered again on load.
      delete server.command;
      delete server.args;
      delete server.cwd;
      continue;
    }
    server.command = portable(server.command, '.');
    server.cwd = portable(server.cwd, '.');
    server.args = server.args.map(arg => portable(arg));
    for (const key of Object.keys(server.env)) server.env[key] = portable(server.env[key]);
  }
}

module.exports = { resolveMcpServerPaths, preparePersistedMcpPaths };
