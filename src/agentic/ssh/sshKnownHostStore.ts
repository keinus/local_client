const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { resolveAgenticHome } = require('../privateHome');

function knownHostsPath(dataRoot) {
  return path.join(resolveAgenticHome(dataRoot), 'ssh', 'known-hosts.json');
}

function normalizeHost(value) {
  const host = String(value || '').trim().toLowerCase();
  if (!host || /[\0\r\n]/.test(host)) throw new Error('ssh_host_invalid');
  return host;
}

function normalizePort(value) {
  const port = Number(value || 22);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ssh_port_invalid');
  return port;
}

function normalizeFingerprint(value) {
  const fingerprint = String(value || '').trim();
  if (!/^SHA256:[A-Za-z0-9+/]{20,}$/.test(fingerprint)) throw new Error('ssh_fingerprint_invalid');
  return fingerprint;
}

function normalizeKeyType(value) {
  const keyType = String(value || '').trim().toLowerCase();
  if (!keyType || /[\0\r\n]/.test(keyType)) throw new Error('ssh_key_type_invalid');
  return keyType;
}

function normalizeRecord(record: any = {}) {
  try {
    return {
      host: normalizeHost(record.host),
      port: normalizePort(record.port),
      keyType: normalizeKeyType(record.keyType || record.key_type),
      fingerprint: normalizeFingerprint(record.fingerprint),
      trustedAt: String(record.trustedAt || record.trusted_at || new Date().toISOString())
    };
  } catch {
    return null;
  }
}

function readState(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const records = Array.isArray(parsed?.records) ? parsed.records.map(normalizeRecord).filter(Boolean) : [];
    return { version: 1, records };
  } catch (err) {
    if (err?.code === 'ENOENT') return { version: 1, records: [] };
    try {
      fs.renameSync(filePath, `${filePath}.corrupt-${Date.now()}`);
    } catch {
      // Start from an empty trust store if the corrupt file cannot be moved.
    }
    return { version: 1, records: [] };
  }
}

function writeState(filePath, state) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(5).toString('hex')}`;
  fs.writeFileSync(tempPath, JSON.stringify({ version: 1, records: state.records || [] }, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

class SshKnownHostStore {
  filePath: string;

  constructor(dataRoot) {
    this.filePath = knownHostsPath(dataRoot);
  }

  list() {
    return readState(this.filePath).records;
  }

  verify(input: any = {}) {
    const host = normalizeHost(input.host);
    const port = normalizePort(input.port);
    const keyType = normalizeKeyType(input.keyType || input.key_type);
    const fingerprint = normalizeFingerprint(input.fingerprint);
    const matches = this.list().filter((record) => record.host === host && record.port === port && record.keyType === keyType);
    if (!matches.length) return { status: 'unknown', host, port, keyType, fingerprint };
    if (matches.some((record) => record.fingerprint === fingerprint)) {
      return { status: 'match', host, port, keyType, fingerprint };
    }
    return {
      status: 'mismatch',
      host,
      port,
      keyType,
      fingerprint,
      trustedFingerprints: matches.map((record) => record.fingerprint)
    };
  }

  trust(input: any = {}) {
    const verification = this.verify(input);
    if (verification.status === 'match') return verification;
    if (verification.status === 'mismatch' && input.replace !== true) throw new Error('ssh_host_key_mismatch');
    const state = readState(this.filePath);
    state.records = state.records.filter((record) => !(
      record.host === verification.host
      && record.port === verification.port
      && record.keyType === verification.keyType
    ));
    state.records.push({
      host: verification.host,
      port: verification.port,
      keyType: verification.keyType,
      fingerprint: verification.fingerprint,
      trustedAt: new Date().toISOString()
    });
    writeState(this.filePath, state);
    return { ...verification, status: 'match' };
  }

  remove(input: any = {}) {
    const host = normalizeHost(input.host);
    const port = normalizePort(input.port);
    const keyType = input.keyType || input.key_type ? normalizeKeyType(input.keyType || input.key_type) : '';
    const state = readState(this.filePath);
    const previousLength = state.records.length;
    state.records = state.records.filter((record) => !(
      record.host === host
      && record.port === port
      && (!keyType || record.keyType === keyType)
    ));
    if (state.records.length !== previousLength) writeState(this.filePath, state);
    return previousLength - state.records.length;
  }
}

function createSshKnownHostStore(dataRoot) {
  return new SshKnownHostStore(dataRoot);
}

module.exports = {
  knownHostsPath,
  normalizeHost,
  normalizePort,
  normalizeFingerprint,
  normalizeKeyType,
  SshKnownHostStore,
  createSshKnownHostStore
};
