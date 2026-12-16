import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const { extractZipTo } = require('./mcpInstallStore');
const resources = path.resolve(__dirname, '../../../resources/computer-use');
const pin = JSON.parse(fs.readFileSync(path.join(resources, 'runtime.json'), 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const rootFor = dataRoot => path.join(dataRoot, 'mcp', 'computer-use');

function inspectRuntime(dir) {
  const raw = fs.readFileSync(path.join(dir, 'runtime.json'));
  if (digest(raw) !== pin.manifest) throw new Error('computer_use_incompatible');
  const manifest = JSON.parse(raw.toString());
  for (const file of ['python.exe', 'python313.dll', 'python313._pth', 'python313.zip']) {
    if (digest(fs.readFileSync(path.join(dir, file))) !== manifest.files[file]) throw new Error('computer_use_corrupt');
  }
  return path.join(dir, 'python.exe');
}

function runtimeCommand(dataRoot) {
  const dir = path.join(rootFor(dataRoot), 'runtime');
  if (!fs.existsSync(dir)) throw new Error('computer_use_package_missing');
  try {
    return inspectRuntime(dir);
  } catch (error) {
    if (error.message === 'computer_use_incompatible') throw error;
    throw new Error('computer_use_corrupt');
  }
}

async function installComputerPackage(dataRoot, zipPath) {
  const root = rootFor(dataRoot);
  await fs.promises.mkdir(root, { recursive: true });
  const stage = await fs.promises.mkdtemp(path.join(root, '.install-'));
  const archive = path.join(stage, 'package.zip');
  const next = path.join(stage, 'runtime');
  const current = path.join(root, 'runtime');
  const backup = path.join(root, 'previous-' + randomUUID());
  try {
    await fs.promises.copyFile(zipPath, archive);
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(archive)) hash.update(chunk);
    if (hash.digest('hex') !== pin.sha256) throw new Error('computer_use_checksum');
    await extractZipTo(archive, next);
    const exe = inspectRuntime(next);
    const source = fs.readFileSync(path.join(resources, 'server.py'), 'utf8');
    const { stdout } = await promisify(execFile)(exe, ['-I', '-B', '-X', 'utf8', '-c', source, '--check'],
      { windowsHide: true, timeout: 60000, encoding: 'utf8' });
    if (stdout.trim() !== pin.python) throw new Error('computer_use_incompatible');
    const replacing = fs.existsSync(current);
    if (replacing) await fs.promises.rename(current, backup);
    try {
      await fs.promises.rename(next, current);
    } catch (error) {
      if (replacing) await fs.promises.rename(backup, current);
      throw error;
    }
    return { ok: true, version: pin.version };
  } finally {
    await fs.promises.rm(stage, { recursive: true, force: true });
  }
}

module.exports = { pin, runtimeCommand, installComputerPackage };
