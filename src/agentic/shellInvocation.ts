const path = require('node:path');

function powershellCommandArgs(command) {
  const text = String(command || '');
  const utf8Preamble = [
    '$OutputEncoding = New-Object System.Text.UTF8Encoding $false',
    '[Console]::InputEncoding = $OutputEncoding',
    '[Console]::OutputEncoding = $OutputEncoding',
    'try { chcp.com 65001 > $null } catch {}'
  ].join('; ');
  return {
    command: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `${utf8Preamble}; ${text}`]
  };
}

function shellCommandArgs(command) {
  const text = String(command || '');
  if (process.platform === 'win32') return powershellCommandArgs(text);
  return {
    command: '/bin/sh',
    args: ['-lc', text]
  };
}

function shellCommandEnv(command, env) {
  if (process.platform !== 'win32' || path.basename(command).toLowerCase() !== 'powershell.exe') return env;
  // Let Windows PowerShell choose its own modules instead of inheriting PowerShell 7 modules through Electron.
  return Object.fromEntries(Object.entries(env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
}

function quoteArg(arg) {
  const text = String(arg || '');
  if (process.platform === 'win32') return `'${text.replace(/'/g, "''")}'`;
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

function commandTextFromInput(input: any = {}) {
  const command = String(input.command || '').trim();
  if (!command) throw new Error('command_required');
  const args = Array.isArray(input.args) ? input.args.map(String) : [];
  if (!args.length) return command;
  if (process.platform === 'win32') return `& ${quoteArg(command)} ${args.map(quoteArg).join(' ')}`;
  return [quoteArg(command), ...args.map(quoteArg)].join(' ');
}

function structuredProcessSpecFromInput(input: any = {}) {
  const args = Array.isArray(input.args) ? input.args.map(String) : [];
  if (!args.length) return null;
  const command = String(input.command || '').trim();
  if (!command) return null;
  if (process.platform === 'win32') {
    const normalized = command.replaceAll('\\', '/').split('/').pop()?.toLowerCase() || '';
    // PowerShell cmdlets and extensionless commands must stay inside PowerShell.
    // Direct spawning is reserved for explicit native executables so cmdlet + args
    // calls such as Get-ChildItem/-LiteralPath cannot fail with spawn ENOENT.
    if (!/\.(?:exe|com)$/.test(normalized)) return null;
  }
  return { command, args };
}

module.exports = {
  commandTextFromInput,
  shellCommandArgs,
  shellCommandEnv,
  structuredProcessSpecFromInput
};
