const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { normalizeWorkspacePolicy } = require('./workspacePolicy');
const { signalError, waitWithSignal } = require('./mcpSignal');
const { resolveMcpServerPaths } = require('./mcpPaths');

const CROWBETT_MCP_ID = 'crowbett';
const runIndex = promisify(execFile);
const indexing = new Map<string, { command: string; work: Promise<void> }>();
const windowsEnv = ['SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP'];

async function readIfPresent(file) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function prepareIndex(server, cacheRoot) {
  const workspaceRoot = server.cwd.replaceAll('\\', '/');
  const configFile = path.join(cacheRoot, 'codegraph.toml');
  const config = 'roots = [' + JSON.stringify(workspaceRoot) + ']\nthreads = 2\n';
  const database = path.join(cacheRoot, 'codegraph', 'graph.db');
  const readyFile = path.join(cacheRoot, 'indexed-executable');
  await fs.mkdir(cacheRoot, { recursive: true });
  if (await readIfPresent(configFile) !== config) await fs.writeFile(configFile, config, 'utf8');
  const executable = await fs.stat(server.command);
  const indexKey = JSON.stringify([server.command, executable.size, executable.mtimeMs]);
  if (await readIfPresent(readyFile) === indexKey) {
    const cached = await fs.stat(database).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (cached?.isFile()) return;
  }

  const env = Object.fromEntries(windowsEnv.filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const { stdout } = await runIndex(server.command, ['index', '--json', server.cwd], {
    cwd: server.cwd, env: { ...env, ...server.env }, windowsHide: true,
    encoding: 'utf8', timeout: 300000, maxBuffer: 4 * 1024 * 1024
  });
  const outcome = JSON.parse(String(stdout));
  if (outcome.ok !== true) throw new Error('crowbett_index_failed');
  // An empty folder can gain its first source file between Agentic executions.
  if (outcome.data?.repos > 0) await fs.writeFile(readyFile, indexKey, 'utf8');
}

async function prepareCrowbettMcp(options: any, signal?: AbortSignal) {
  const context = options.workspaceContext;
  const mcp = options.agenticConfig?.mcp;
  const installed = mcp?.enabled && mcp.servers?.find(server => server.id === CROWBETT_MCP_ID && server.enabled);
  if (!installed || process.platform !== 'win32' || process.arch !== 'x64' || options.noLocalTools
    || options.workspaceMemoryGeneration || (context?.kind && context.kind !== 'local')
    || !path.isAbsolute(context?.workspaceRoot || '') || !path.isAbsolute(options.dataRoot || '')) return null;
  const resolved = resolveMcpServerPaths(installed);
  if (!path.isAbsolute(resolved.command)) throw new Error('crowbett_package_command_required');

  const policy = normalizeWorkspacePolicy(context.policy);
  // Crowbett walks the full root and cannot apply arbitrary workspace read filters.
  if (!policy.readRoots.some(root => path.relative(context.workspaceRoot, path.resolve(context.workspaceRoot, root)) === '')
    || policy.denyPatterns.length || policy.secrets.denyPatterns.length) return null;
  if (signal?.aborted) throw signalError(signal);

  const workspaceRoot = await fs.realpath(context.workspaceRoot);
  if (signal?.aborted) throw signalError(signal);
  // Keep the database path within the Windows SQLite limit in typical app data folders.
  const key = crypto.createHash('sha256').update(workspaceRoot).digest('hex').slice(0, 32);
  const cacheRoot = path.join(options.dataRoot, 'mcp-workspaces', CROWBETT_MCP_ID, key);
  const server = {
    ...resolved,
    args: ['mcp'],
    cwd: workspaceRoot,
    envFromHost: windowsEnv,
    env: { KIT_CONFIG_DIR: cacheRoot, KIT_DATA_DIR: cacheRoot, RAYON_NUM_THREADS: '2' }
  };
  const current = indexing.get(cacheRoot);
  if (current?.command === server.command) {
    await waitWithSignal(current.work, signal);
  } else {
    const work = Promise.resolve(current?.work.catch(() => {})).then(() => prepareIndex(server, cacheRoot));
    const entry = { command: server.command, work };
    indexing.set(cacheRoot, entry);
    work.finally(() => { if (indexing.get(cacheRoot) === entry) indexing.delete(cacheRoot); }).catch(() => {});
    await waitWithSignal(work, signal);
  }
  return server;
}

module.exports = { CROWBETT_MCP_ID, prepareCrowbettMcp };
