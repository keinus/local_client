const os = require('node:os');
const path = require('node:path');
const { parseSshQuickConnect } = require('./sshQuickConnect');
const { parseSshConfigFiles, concreteAliases, resolveSshConfigTarget } = require('./sshConfig');

function defaultSshConfigPath() {
  return path.join(os.homedir(), '.ssh', 'config');
}

class SshTargetResolver {
  configFiles: string[];
  parsed: any;

  constructor(options: any = {}) {
    const defaults = options.includeDefaultConfig === false ? [] : [defaultSshConfigPath()];
    this.configFiles = [...defaults, ...(Array.isArray(options.configFiles) ? options.configFiles : [])]
      .map((file) => path.resolve(String(file || '')))
      .filter((file, index, all) => file && all.indexOf(file) === index);
    this.parsed = null;
  }

  refresh() {
    this.parsed = parseSshConfigFiles(this.configFiles);
    return this.listTargets();
  }

  ensureParsed() {
    if (!this.parsed) this.refresh();
    return this.parsed;
  }

  listTargets() {
    const parsed = this.ensureParsed();
    return concreteAliases(parsed).map((alias) => {
      try {
        const target = resolveSshConfigTarget(parsed, alias);
        return {
          id: target.id,
          alias,
          label: alias,
          hostLabel: target.host,
          username: target.username,
          port: target.port,
          transport: target.transport.kind,
          source: 'ssh_config',
          unsupportedDirectives: target.unsupportedDirectives
        };
      } catch (err) {
        return { id: `invalid:${alias}`, alias, label: alias, source: 'ssh_config', error: String(err?.message || err) };
      }
    });
  }

  resolve(input) {
    const quick = typeof input === 'string' ? parseSshQuickConnect(input) : input;
    const parsed = this.ensureParsed();
    if (quick.kind === 'alias') return resolveSshConfigTarget(parsed, quick.alias);
    if (quick.kind === 'direct') {
      return resolveSshConfigTarget(parsed, quick.host, {
        host: quick.host,
        username: quick.username,
        port: quick.port
      });
    }
    throw new Error('ssh_target_invalid');
  }

  resolveById(targetId) {
    const id = String(targetId || '').trim();
    for (const row of this.listTargets()) {
      if (row.id === id && !row.error) return this.resolve(row.alias);
    }
    return null;
  }
}

function createSshTargetResolver(options: any = {}) {
  return new SshTargetResolver(options);
}

module.exports = {
  defaultSshConfigPath,
  SshTargetResolver,
  createSshTargetResolver
};
