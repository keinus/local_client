const DANGEROUS_PATTERNS = [
  { re: /\brm\s+(-[a-z]*r|-[a-z]*f|-[a-z]*rf|-[a-z]*fr)\b/i, key: 'recursive_rm', description: 'recursive or forced remove command' },
  { re: /\bdel\s+\/[sq]\b/i, key: 'windows_recursive_delete', description: 'Windows recursive delete command' },
  { re: /\brmdir\s+\/s\b/i, key: 'windows_recursive_rmdir', description: 'Windows recursive directory removal' },
  { re: /\b(format|diskpart|mkfs|fdisk)\b/i, key: 'disk_destruction', description: 'disk formatting or partition command' },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/i, key: 'system_shutdown', description: 'system shutdown or reboot command' },
  { re: /\bcurl\b.*\|\s*(ba)?sh\b/i, key: 'remote_script_pipe', description: 'remote content piped to shell' },
  { re: /\bwget\b.*\|\s*(ba)?sh\b/i, key: 'remote_script_pipe', description: 'remote content piped to shell' },
  { re: /\b(bash|sh|zsh|ksh|pwsh|powershell)\s+-[^\s]*c\b/i, key: 'shell_exec_flag', description: 'shell command via -c style flag' },
  { re: /\bsudo\b[^;&|\n]*\s(-s|--stdin|-a|--askpass)\b/i, key: 'sudo_privilege_flag', description: 'sudo privilege flag that can expose credentials' },
  { re: /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, key: 'fork_bomb', description: 'fork bomb pattern' },
  { re: />>?\s*["']?\.env(?:\.[^"'\s]+)?["']?(?:\s|$)/i, key: 'env_overwrite', description: 'write redirection to environment secret file' },
  { re: /\b(tee|cp|mv|install)\b.*["']?\.env(?:\.[^"'\s]+)?["']?/i, key: 'env_overwrite', description: 'overwrite or copy into environment secret file' },
  { re: /\bgit(?:\.exe)?\s+init\b/i, key: 'git_init', description: 'Git repository initialization requires an explicit user command' },
  { re: /python(?:3|\.exe)?\s+<<\s*['"]?\w+['"]?/i, key: 'heredoc_python', description: 'inline Python heredoc execution' },
  { re: /node(?:\.exe)?\s+<<\s*['"]?\w+['"]?/i, key: 'heredoc_node', description: 'inline Node heredoc execution' }
];

function normalizeCommand(command, args: any[] = []) {
  const base = String(command || '').trim();
  const parts = Array.isArray(args) ? args.map((arg) => String(arg || '')) : [];
  return [base, ...parts].join(' ').replace(/\s+/g, ' ').trim();
}

function detectDangerousCommand(command, args: any[] = []) {
  const text = normalizeCommand(command, args);
  if (!text) return { dangerous: false, key: '', description: '' };
  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.re.test(text)) {
      return { dangerous: true, key: pattern.key, description: pattern.description };
    }
  }
  return { dangerous: false, key: '', description: '' };
}

function isCommandAllowlisted(command, args, allowlist) {
  const text = normalizeCommand(command, args);
  return (Array.isArray(allowlist) ? allowlist : []).some((entry) => {
    const prefix = String(entry || '').trim();
    return prefix && text.startsWith(prefix);
  });
}

module.exports = {
  detectDangerousCommand,
  isCommandAllowlisted,
  normalizeCommand
};
