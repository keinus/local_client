const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { resolveAgenticHome } = require('../privateHome');

function profileStorePath(dataRoot) {
  return path.join(resolveAgenticHome(dataRoot), 'ssh', 'profiles.json');
}

function normalizeProfile(input: any = {}) {
  const host = String(input.host || '').trim();
  const username = String(input.username || input.user || '').trim();
  const port = Number(input.port || 22);
  if (!host || !username || /[\0\r\n]/.test(host) || /[\0\r\n]/.test(username)) throw new Error('ssh_profile_invalid');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ssh_profile_invalid');
  const identityFiles = (Array.isArray(input.identityFiles) ? input.identityFiles : [])
    .map((value) => path.resolve(String(value || '').trim()))
    .filter(Boolean)
    .slice(0, 20);
  const id = /^ssh_profile_[a-f0-9]{16,64}$/i.test(String(input.id || ''))
    ? String(input.id)
    : `ssh_profile_${crypto.randomBytes(10).toString('hex')}`;
  return {
    id,
    source: 'app_profile',
    label: String(input.label || `${username}@${host}`).trim().slice(0, 200),
    host,
    port,
    username,
    identityFiles,
    identityAgent: String(input.identityAgent || '').trim(),
    authOrder: (Array.isArray(input.authOrder) ? input.authOrder : []).map(String).slice(0, 10),
    transport: { kind: 'direct' },
    createdAt: String(input.createdAt || new Date().toISOString()),
    updatedAt: String(input.updatedAt || new Date().toISOString())
  };
}

function readProfiles(dataRoot) {
  try {
    const parsed = JSON.parse(fs.readFileSync(profileStorePath(dataRoot), 'utf8'));
    return (Array.isArray(parsed?.profiles) ? parsed.profiles : []).map((row) => {
      try {
        return normalizeProfile(row);
      } catch {
        return null;
      }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function writeProfiles(dataRoot, profiles) {
  const filePath = profileStorePath(dataRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(5).toString('hex')}`;
  fs.writeFileSync(tempPath, JSON.stringify({ version: 1, profiles }, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

function saveSshProfile(dataRoot, input: any = {}) {
  const profiles = readProfiles(dataRoot);
  const existing = profiles.find((row) => row.id === input.id);
  const profile = normalizeProfile({
    ...input,
    createdAt: existing?.createdAt || input.createdAt,
    updatedAt: new Date().toISOString()
  });
  writeProfiles(dataRoot, [...profiles.filter((row) => row.id !== profile.id), profile]);
  return profile;
}

function deleteSshProfile(dataRoot, profileId) {
  const id = String(profileId || '').trim();
  const profiles = readProfiles(dataRoot);
  const next = profiles.filter((row) => row.id !== id);
  if (next.length === profiles.length) return false;
  writeProfiles(dataRoot, next);
  return true;
}

module.exports = {
  profileStorePath,
  readProfiles,
  saveSshProfile,
  deleteSshProfile
};
