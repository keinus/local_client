const path = require('node:path');
const { parseSshQuickConnect } = require('./sshQuickConnect');

function vscodeRemoteUri(workspace, target) {
  const root = String(workspace?.canonicalRoot || '');
  if (!path.posix.isAbsolute(root) || /[\0\r\n]/.test(root)) throw new Error('ssh_workspace_root_invalid');
  const ref = workspace?.targetRef || {};
  let alias = ref.kind === 'ssh_config' ? String(ref.alias || '') : '';
  if (ref.kind === 'quick_connect') {
    const quick = parseSshQuickConnect(ref.value);
    if (quick.kind === 'alias') alias = quick.alias;
  }
  if (!ref.kind && target?.source !== 'app_profile') alias = String(target?.alias || '');

  const hostName = alias || String(target?.host || '').replace(/^\[(.*)\]$/, '$1');
  if (!hostName || /[\0\r\n]/.test(hostName)) throw new Error('ssh_target_invalid');
  const descriptor: any = { hostName };
  if (!alias) {
    descriptor.user = String(target?.username || '');
    descriptor.port = Number(target?.port || 22);
    if (!descriptor.user || /[\0\r\n]/.test(descriptor.user)
      || !Number.isInteger(descriptor.port) || descriptor.port < 1 || descriptor.port > 65535) {
      throw new Error('ssh_target_invalid');
    }
  }
  // Remote - SSH uses hex-encoded HostInfo for users, ports and case-sensitive
  // aliases. Plain aliases let VS Code reuse IdentityFile/ProxyJump/ProxyCommand.
  const authority = alias && /^[a-z0-9][a-z0-9._-]*$/.test(alias)
    ? alias
    : Buffer.from(JSON.stringify(descriptor), 'utf8').toString('hex');
  const encodedRoot = root.split('/').map((segment) => encodeURIComponent(segment)).join('/');
  // A trailing slash identifies a folder even when its name has an extension.
  return `vscode://vscode-remote/ssh-remote+${authority}${encodedRoot}${root.endsWith('/') ? '' : '/'}`;
}

module.exports = { vscodeRemoteUri };
