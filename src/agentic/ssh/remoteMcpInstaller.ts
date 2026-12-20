const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { shQuote: q } = require('./sshWorkspaceBackend');

const versions = { crowbett: '0.1.2', serena: '1.6.1.dev0-063f872' };

async function packageInfo(id, directory) {
  if (!Object.hasOwn(versions, id)) throw new Error('ssh_mcp_unknown');
  const file = path.join(directory, id + '-linux-x64.tar.gz');
  const expected = (await fs.promises.readFile(file + '.sha256', 'utf8')).split(/\s/)[0];
  if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error('ssh_mcp_digest_invalid');
  return { file, expected, version: versions[id] + '-' + expected.slice(0, 16) };
}

async function checked(handle, command, signal, error) {
  const result = await handle.exec({ command, timeoutMs: 300000, maxOutputBytes: 4096 }, signal);
  if (!result.ok) throw new Error(error);
  return result.stdout.trim();
}

async function install(handle, id, pkg, signal) {
  const home = await checked(handle,
    'test "$(uname -sm)" = "Linux x86_64" && getconf GNU_LIBC_VERSION >/dev/null && cd "$HOME" && pwd -P',
    signal, 'ssh_mcp_linux_x64_glibc_required');
  if (!home.startsWith('/') || /[\r\n\0]/.test(home)) throw new Error('ssh_mcp_home_invalid');
  const base = home + '/.privatearchive';
  const parent = base + '/mcp/' + id;
  const target = parent + '/' + pkg.version;
  const binary = id === 'crowbett' ? '/codegraph' : '/python/bin/python3';
  const ready = `test -x ${q(target + binary)} && test "$(cat ${q(target + '/.digest')})" = ${pkg.expected}`;
  if ((await handle.exec({ command: ready }, signal)).ok) return { base, target };
  const tmp = parent + '/.stage-' + crypto.randomUUID();
  const archive = tmp + '/package.tar.gz';
  await checked(handle, `umask 077; mkdir -p ${q(parent)} && mkdir ${q(tmp)}`, signal, 'ssh_mcp_directory_failed');
  try {
    // Batch SFTP writes so high-latency links can keep multiple packets in flight.
    await pipeline(fs.createReadStream(pkg.file, { highWaterMark: 24000 }),
      handle.sftp.createWriteStream(archive, { flags: 'wx', mode: 0o600, highWaterMark: 768000 }),
      { signal: AbortSignal.any([signal, AbortSignal.timeout(300000)]) });
    const probe = id === 'crowbett' ? './codegraph --help' : './python/bin/python3 -I -B -c "import serena.cli"';
    await checked(handle, `set -e; umask 077; cd ${q(tmp)}
      echo '${pkg.expected}  package.tar.gz' | sha256sum -c -
      tar -xzf package.tar.gz --no-same-owner
      unlink package.tar.gz
      ${probe} >/dev/null
      echo ${pkg.expected} > .digest
      mv -Tn ${q(tmp)} ${q(target)}
      ${ready}`, signal, 'ssh_mcp_install_failed');
    return { base, target };
  } finally {
    await handle.exec({ command: 'rm -rf -- ' + q(tmp), timeoutMs: 5000 }).catch(() => {});
  }
}

module.exports = { packageInfo, install, checked };
