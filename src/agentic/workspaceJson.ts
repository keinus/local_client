const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function readWorkspaceJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeWorkspaceJson(filePath, value, mode = 0o666) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${crypto.randomUUID()}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode, flag: 'wx' });
    fs.renameSync(tmp, filePath);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

module.exports = { readWorkspaceJson, writeWorkspaceJson };
