const fs = require('node:fs');
const path = require('node:path');
const { spawnProcessTree, terminateProcessTree, waitForChildExit } = require('./tools/processRegistry');
const startupLocks = new Map<string, Promise<any>>();

async function withCodexStartupLock(home, start) {
  const key = path.resolve(home);
  const task = (startupLocks.get(key) || Promise.resolve()).catch(() => {}).then(start);
  startupLocks.set(key, task);
  try { return await task; }
  finally { if (startupLocks.get(key) === task) startupLocks.delete(key); }
}

function resolveCodexExecutable(platform = process.platform, arch = process.arch) {
  const targets = {
    'win32-x64': 'x86_64-pc-windows-msvc',
    'win32-arm64': 'aarch64-pc-windows-msvc',
    'linux-x64': 'x86_64-unknown-linux-musl',
    'linux-arm64': 'aarch64-unknown-linux-musl',
    'darwin-x64': 'x86_64-apple-darwin',
    'darwin-arm64': 'aarch64-apple-darwin'
  };
  const target = targets[`${platform}-${arch}`];
  if (!target) throw new Error(`codex_platform_unsupported:${platform}-${arch}`);
  let packageFile;
  try { packageFile = require.resolve(`@openai/codex-${platform}-${arch}/package.json`); } catch {
    throw new Error('codex_binary_missing:reinstall_application');
  }
  const root = path.dirname(packageFile).replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
  const executable = path.join(root, 'vendor', target, 'bin', platform === 'win32' ? 'codex.exe' : 'codex');
  if (!fs.existsSync(executable)) throw new Error('codex_binary_missing:reinstall_application');
  return executable;
}

function spawnCodexProcess(options: any = {}) {
  const child = spawnProcessTree(resolveCodexExecutable(), ['app-server', '--listen', 'stdio://', ...(options.args || [])], {
    cwd: options.cwd,
    env: options.env,
    windowsHide: true,
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  child.stop = async () => {
    if (await waitForChildExit(child, 1500)) return;
    await terminateProcessTree(child);
  };
  return child;
}

module.exports = { resolveCodexExecutable, spawnCodexProcess, withCodexStartupLock };
