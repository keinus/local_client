const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const SUPPORTED_KEYS = new Set([
  'hostname', 'user', 'port', 'identityfile', 'identitiesonly', 'identityagent',
  'proxyjump', 'proxycommand', 'preferredauthentications', 'passwordauthentication',
  'kbdinteractiveauthentication', 'connecttimeout', 'serveraliveinterval', 'serveralivecountmax'
]);

function stripComment(value) {
  let quote = '';
  let escaped = false;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '#') return value.slice(0, index).trimEnd();
  }
  return value;
}

function splitArguments(value) {
  const out = [];
  let current = '';
  let quote = '';
  let escaped = false;
  for (const char of String(value || '')) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = '';
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) {
        out.push(current);
        current = '';
      }
      continue;
    }
    current += char;
  }
  if (escaped) current += '\\';
  if (quote) throw new Error('ssh_config_unterminated_quote');
  if (current) out.push(current);
  return out;
}

function wildcardRegExp(pattern) {
  const escaped = String(pattern || '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

function hostPatternsMatch(patterns, alias) {
  let positive = false;
  for (const value of patterns || []) {
    const pattern = String(value || '');
    if (!pattern) continue;
    if (pattern.startsWith('!')) {
      if (wildcardRegExp(pattern.slice(1)).test(alias)) return false;
    } else if (wildcardRegExp(pattern).test(alias)) {
      positive = true;
    }
  }
  return positive;
}

function expandSimpleGlob(patternPath) {
  const resolved = path.resolve(patternPath);
  if (!/[?*]/.test(resolved)) return fs.existsSync(resolved) ? [resolved] : [];
  const directory = path.dirname(resolved);
  const pattern = path.basename(resolved);
  if (/[?*]/.test(directory)) return [];
  let names = [];
  try {
    names = fs.readdirSync(directory);
  } catch {
    return [];
  }
  const matcher = wildcardRegExp(pattern);
  return names.filter((name) => matcher.test(name)).sort().map((name) => path.join(directory, name));
}

function expandHome(value) {
  const text = String(value || '');
  if (text === '~') return os.homedir();
  if (text.startsWith('~/') || text.startsWith('~\\')) return path.join(os.homedir(), text.slice(2));
  return text;
}

function parseSshConfigFiles(configFiles, options: any = {}) {
  const maxDepth = Math.max(1, Math.min(20, Number(options.maxDepth || 10)));
  const maxFiles = Math.max(1, Math.min(500, Number(options.maxFiles || 100)));
  const events = [];
  const sources = [];
  const active = new Set();
  const visitedCount = { value: 0 };

  function parseFile(filePath, inheritedPatterns, depth) {
    const resolved = path.resolve(expandHome(filePath));
    if (depth > maxDepth || active.has(resolved) || visitedCount.value >= maxFiles) return inheritedPatterns;
    let text;
    try {
      text = fs.readFileSync(resolved, 'utf8');
    } catch {
      return inheritedPatterns;
    }
    active.add(resolved);
    visitedCount.value += 1;
    if (!sources.includes(resolved)) sources.push(resolved);
    let patterns = [...inheritedPatterns];
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = stripComment(lines[index]).trim();
      if (!line) continue;
      const match = line.match(/^([^\s=]+)(?:\s*=\s*|\s+)(.*)$/);
      if (!match) continue;
      const key = match[1].toLowerCase();
      const rawValue = match[2].trim();
      if (key === 'host') {
        patterns = splitArguments(rawValue);
        continue;
      }
      if (key === 'match') {
        events.push({ patterns: [...patterns], key, value: rawValue, source: resolved, line: index + 1 });
        // Match predicates depend on runtime state that v1 does not model. Do
        // not accidentally apply their directives as unconditional Host values.
        patterns = [];
        continue;
      }
      if (key === 'include') {
        for (const include of splitArguments(rawValue)) {
          const expanded = expandHome(include);
          const includePath = path.isAbsolute(expanded) ? expanded : path.resolve(path.dirname(resolved), expanded);
          for (const matched of expandSimpleGlob(includePath)) patterns = parseFile(matched, patterns, depth + 1);
        }
        continue;
      }
      events.push({ patterns: [...patterns], key, value: rawValue, source: resolved, line: index + 1 });
    }
    active.delete(resolved);
    return patterns;
  }

  for (const filePath of configFiles || []) parseFile(filePath, ['*'], 0);
  return { events, sources };
}

function concreteAliases(parsed) {
  const aliases = new Set<string>();
  for (const event of parsed.events || []) {
    for (const pattern of event.patterns || []) {
      if (!pattern.startsWith('!') && !/[?*]/.test(pattern)) aliases.add(pattern);
    }
  }
  return [...aliases].sort((left, right) => left.localeCompare(right));
}

function expandProxyCommand(command, values) {
  return String(command || '').replace(/%%|%[hnpr]/g, (token) => {
    if (token === '%%') return '%';
    if (token === '%h') return values.host;
    if (token === '%n') return values.alias;
    if (token === '%p') return String(values.port);
    if (token === '%r') return values.username;
    return token;
  }).replace(/%[A-Za-z]/g, () => {
    throw new Error('ssh_proxy_command_token_unsupported');
  });
}

function resolveSshConfigTarget(parsed, alias, overrides: any = {}) {
  const originalAlias = String(alias || '').trim();
  if (!originalAlias || /[\0\r\n]/.test(originalAlias)) throw new Error('ssh_alias_invalid');
  const values: any = { identityFiles: [], unsupportedDirectives: [], sources: [] };
  let proxySelected = false;
  for (const event of parsed.events || []) {
    if (!hostPatternsMatch(event.patterns, originalAlias)) continue;
    if (!values.sources.some((source) => source.path === event.source)) values.sources.push({ path: event.source, line: event.line });
    if (event.key === 'identityfile') {
      const expanded = expandHome(splitArguments(event.value)[0] || event.value);
      values.identityFiles.push(path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(os.homedir(), expanded));
      continue;
    }
    if (event.key === 'proxycommand' || event.key === 'proxyjump') {
      if (!proxySelected) {
        proxySelected = true;
        values[event.key] = event.value;
        values[`${event.key}Source`] = { path: event.source, line: event.line };
      }
      continue;
    }
    if (!SUPPORTED_KEYS.has(event.key)) {
      if (['match', 'localcommand', 'remotecommand', 'proxyusefdpass'].includes(event.key)) values.unsupportedDirectives.push(event.key);
      continue;
    }
    if (values[event.key] === undefined) values[event.key] = event.value;
  }
  const host = String(overrides.host || values.hostname || originalAlias).trim();
  const username = String(overrides.username || overrides.user || values.user || os.userInfo().username).trim();
  const port = Number(overrides.port || values.port || 22);
  if (!host || !username || /[\0\r\n]/.test(host) || /[\0\r\n]/.test(username) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('ssh_target_invalid');
  }
  let transport: any = { kind: 'direct' };
  if (values.proxycommand && String(values.proxycommand).trim().toLowerCase() !== 'none') {
    const command = expandProxyCommand(values.proxycommand, { host, alias: originalAlias, port, username });
    transport = { kind: 'proxy_command', command, source: values.proxycommandSource || null };
  } else if (values.proxyjump && String(values.proxyjump).trim().toLowerCase() !== 'none') {
    transport = { kind: 'proxy_jump', hops: splitArguments(values.proxyjump).flatMap((value) => value.split(',')).filter(Boolean) };
  }
  const authOrder = String(values.preferredauthentications || '').split(',').map((value) => value.trim()).filter(Boolean);
  const identity = JSON.stringify({ host, port, username, transport, identityFiles: values.identityFiles });
  return {
    id: `ssh_target_${crypto.createHash('sha256').update(identity).digest('hex').slice(0, 20)}`,
    alias: originalAlias,
    host,
    port,
    username,
    identityFiles: [...new Set(values.identityFiles)],
    identitiesOnly: String(values.identitiesonly || '').toLowerCase() === 'yes',
    identityAgent: values.identityagent ? expandHome(values.identityagent) : '',
    authOrder,
    passwordAuthentication: String(values.passwordauthentication || 'yes').toLowerCase() !== 'no',
    kbdInteractiveAuthentication: String(values.kbdinteractiveauthentication || 'yes').toLowerCase() !== 'no',
    transport,
    connectTimeoutMs: Number(values.connecttimeout || 20) * 1000,
    keepaliveIntervalMs: Number(values.serveraliveinterval || 15) * 1000,
    keepaliveCountMax: Number(values.serveralivecountmax || 3),
    sources: values.sources,
    unsupportedDirectives: [...new Set(values.unsupportedDirectives)]
  };
}

module.exports = {
  splitArguments,
  hostPatternsMatch,
  parseSshConfigFiles,
  concreteAliases,
  expandProxyCommand,
  resolveSshConfigTarget
};
