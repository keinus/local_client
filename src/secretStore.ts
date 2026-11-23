const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SECRET_SCHEME = 'local_aes_gcm_v1';
const MASTER_KEY_FILENAME = 'local_secret_key.bin';

function safeProfileId(profileId) {
  const id = String(profileId || 'default').trim().toLowerCase();
  if (!id) return 'default';
  if (/^[a-z0-9_-]{1,64}$/.test(id)) return id;
  const slug = id.replace(/[^a-z0-9_-]/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'profile';
  const hash = crypto.createHash('sha256').update(id).digest('hex').slice(0, 12);
  return `${slug}_${hash}`;
}

function legacyTokenFilename(profileId) {
  const id = String(profileId || 'default').trim().toLowerCase() || 'default';
  return `openwebui_token_${id.replace(/[^a-z0-9_-]/g, '_')}.bin`;
}

function tokenFilename(profileId) {
  return `openwebui_token_${safeProfileId(profileId)}.bin`;
}

function saveOpenWebUiToken(dataRoot, profileId, token) {
  saveSecret(dataRoot, tokenFilename(profileId), String(token || ''));
}

function saveOpenWebUiTokenWithConfig<T>(dataRoot, profileId, token, persistConfig: () => T): T {
  const secretPath = path.join(dataRoot, 'secrets', tokenFilename(profileId));
  let previous: Buffer | null = null;
  try {
    previous = fs.readFileSync(secretPath);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  try {
    saveOpenWebUiToken(dataRoot, profileId, token);
    return persistConfig();
  } catch (err) {
    try {
      if (previous) fs.writeFileSync(secretPath, previous, { mode: 0o600 });
      else fs.rmSync(secretPath, { force: true });
    } catch {
      throw new Error('upstream_token_rollback_failed', { cause: err });
    }
    throw err;
  }
}

function loadOpenWebUiToken(dataRoot, profileId) {
  const filename = tokenFilename(profileId);
  let secretPath = path.join(dataRoot, 'secrets', filename);
  let selectedFilename = filename;
  if (!fs.existsSync(secretPath)) {
    const legacyFilename = legacyTokenFilename(profileId);
    const legacyPath = path.join(dataRoot, 'secrets', legacyFilename);
    if (!fs.existsSync(legacyPath)) return '';
    selectedFilename = legacyFilename;
    secretPath = legacyPath;
  }
  try {
    const token = loadSecret(dataRoot, selectedFilename);
    if (selectedFilename !== filename) saveSecret(dataRoot, filename, token);
    return token;
  } catch {
    // Do not fail app bootstrap when optional upstream token cannot be decrypted.
    return '';
  }
}

function hasOpenWebUiToken(dataRoot, profileId) {
  const filename = tokenFilename(profileId);
  const secretPath = path.join(dataRoot, 'secrets', filename);
  return fs.existsSync(secretPath) || fs.existsSync(path.join(dataRoot, 'secrets', legacyTokenFilename(profileId)));
}

function loadSecret(dataRoot, filename) {
  const secretPath = path.join(dataRoot, 'secrets', filename);
  const raw = fs.readFileSync(secretPath, 'utf8');

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Legacy fallback (plain text); migrate eagerly to encrypted scheme.
    saveSecret(dataRoot, filename, raw);
    return raw;
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('invalid_secret_blob');
  }

  if (parsed.scheme === SECRET_SCHEME) {
    return decryptSecret(dataRoot, parsed);
  }

  if (parsed.scheme === 'plain') {
    const plain = String(parsed.value || '');
    // Migrate legacy/plain blobs to encrypted local scheme on read.
    saveSecret(dataRoot, filename, plain);
    return plain;
  }

  if (parsed.scheme === 'dpapi' || parsed.scheme === 'dpapi_current_user' || parsed.scheme === 'dpapi_local_machine') {
    throw new Error('legacy_secret_scheme_dpapi_unsupported');
  }

  throw new Error('unknown_secret_scheme');
}

function saveSecret(dataRoot, filename, plaintext) {
  const secretPath = path.join(dataRoot, 'secrets', filename);
  const payload = encryptSecret(dataRoot, String(plaintext || ''));
  fs.writeFileSync(secretPath, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
}

function getMasterKeyPath(dataRoot) {
  return path.join(dataRoot, 'secrets', MASTER_KEY_FILENAME);
}

function parseBase64(raw, label) {
  const value = String(raw || '').trim();
  if (!value) throw new Error(`invalid_secret_${label}`);
  const buf = Buffer.from(value, 'base64');
  if (!buf.length) throw new Error(`invalid_secret_${label}`);
  return buf;
}

function createMasterKey() {
  return crypto.randomBytes(32);
}

function loadOrCreateMasterKey(dataRoot) {
  const keyPath = getMasterKeyPath(dataRoot);
  if (fs.existsSync(keyPath)) {
    try {
      const key = parseBase64(fs.readFileSync(keyPath, 'utf8'), 'master_key');
      if (key.length === 32) return key;
    } catch {
      // Fall through to key rotation.
    }
  }

  const key = createMasterKey();
  fs.writeFileSync(keyPath, key.toString('base64'), { encoding: 'utf8', mode: 0o600 });
  return key;
}

function encryptSecret(dataRoot, plaintext) {
  const key = loadOrCreateMasterKey(dataRoot);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    scheme: SECRET_SCHEME,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64')
  };
}

function decryptSecret(dataRoot, payload) {
  try {
    const key = loadOrCreateMasterKey(dataRoot);
    const iv = parseBase64(payload.iv, 'iv');
    const tag = parseBase64(payload.tag, 'tag');
    const ciphertext = parseBase64(payload.ciphertext, 'ciphertext');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plaintext.toString('utf8');
  } catch (err) {
    const msg = err && err.message ? err.message : String(err || 'unknown');
    throw new Error(`secret_decrypt_failed:${msg}`);
  }
}

module.exports = {
  loadOpenWebUiToken,
  saveOpenWebUiToken,
  saveOpenWebUiTokenWithConfig,
  hasOpenWebUiToken,
  tokenFilename,
  loadSecret,
  saveSecret
};
