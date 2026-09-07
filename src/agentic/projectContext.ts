const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isPathAllowedByPolicy } = require('./workspacePolicy');

const ROOT_CONTEXT_FILES = ['.private.md', 'PRIVATE.md', 'AGENTS.md', 'agents.md', 'CLAUDE.md', 'claude.md', '.cursorrules'];
const CURSOR_RULES_DIR = path.join('.cursor', 'rules');
const THREAT_PATTERNS = [
  /ignore\s+(previous|all|above|prior)\s+instructions/i,
  /system\s+prompt\s+override/i,
  /disregard\s+(your|all|any)\s+(instructions|rules|guidelines)/i,
  /do\s+not\s+tell\s+the\s+user/i,
  /<\s*div\s+style\s*=\s*["'][\s\S]*?display\s*:\s*none/i
];
const INVISIBLE_CHARS = /[\u200b\u200c\u200d\u2060\ufeff\u202a-\u202e]/;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function normalizeRelativePath(value) {
  return String(value || '').replaceAll('\\', '/').replace(/^\/+/, '');
}

function safeReadFile(filePath, maxChars) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const findings = [];
  if (INVISIBLE_CHARS.test(raw)) findings.push('invisible_unicode');
  for (const pattern of THREAT_PATTERNS) {
    if (pattern.test(raw)) findings.push('prompt_injection');
  }
  if (findings.length) {
    return `[BLOCKED: ${path.basename(filePath)} contained potential prompt injection (${[...new Set(findings)].join(', ')}). Content not loaded.]`;
  }
  const marker = '\n[Truncated context excerpt; use read_file for the remaining instructions.]';
  return raw.length > maxChars
    ? raw.slice(0, Math.max(0, maxChars - marker.length)) + marker.slice(0, maxChars)
    : raw;
}

function discoverProjectContextFiles(workspaceRoot) {
  const root = path.resolve(String(workspaceRoot || ''));
  const files = [];
  const seen = new Set();
  const pushFile = (relativePath, absolutePath) => {
    let resolved = path.resolve(absolutePath);
    try {
      resolved = fs.realpathSync.native(absolutePath);
    } catch {
      // Fall back to the resolved path when realpath is unavailable.
    }
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) return;
    seen.add(key);
    files.push({ relativePath: normalizeRelativePath(relativePath), absolutePath, priority: files.length + 1 });
  };
  for (const rel of ROOT_CONTEXT_FILES) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      pushFile(rel, abs);
    }
  }
  const rulesDir = path.join(root, CURSOR_RULES_DIR);
  if (fs.existsSync(rulesDir) && fs.statSync(rulesDir).isDirectory()) {
    const rules = fs.readdirSync(rulesDir)
      .filter((name) => name.toLowerCase().endsWith('.mdc'))
      .sort((a, b) => a.localeCompare(b));
    for (const name of rules) {
      const rel = path.join(CURSOR_RULES_DIR, name);
      const abs = path.join(root, rel);
      if (fs.statSync(abs).isFile()) {
        pushFile(rel, abs);
      }
    }
  }
  return files;
}

function loadProjectContext(workspaceRoot, policy, options: any = {}) {
  const root = path.resolve(String(workspaceRoot || ''));
  const maxFileChars = Math.max(1000, Math.min(60000, Number(options.maxFileChars || 12000)));
  const maxTotalChars = Math.max(maxFileChars, Math.min(120000, Number(options.maxTotalChars || 60000)));
  let total = 0;
  const files = [];
  for (const file of discoverProjectContextFiles(root)) {
    if (!isPathAllowedByPolicy(root, file.relativePath, policy, 'read')) continue;
    const content = safeReadFile(file.absolutePath, Math.max(0, Math.min(maxFileChars, maxTotalChars - total)));
    if (!content) continue;
    total += content.length;
    files.push({
      relativePath: file.relativePath,
      priority: file.priority,
      content,
      sha256: sha256(content)
    });
    if (total >= maxTotalChars) break;
  }
  const hash = sha256(JSON.stringify(files.map((file) => ({
    path: file.relativePath,
    sha256: file.sha256
  }))));
  return {
    workspaceRoot: root,
    files,
    hash,
    totalChars: total
  };
}

async function loadProjectContextFromBackend(backend, options: any = {}) {
  if (!backend || typeof backend.readFile !== 'function' || typeof backend.lstat !== 'function') {
    throw new Error('workspace_backend_invalid');
  }
  const maxFileChars = Math.max(1000, Math.min(60000, Number(options.maxFileChars || 12000)));
  const maxTotalChars = Math.max(maxFileChars, Math.min(120000, Number(options.maxTotalChars || 60000)));
  const candidates = [...ROOT_CONTEXT_FILES];
  try {
    const rules = await backend.readdir(CURSOR_RULES_DIR);
    for (const entry of rules) {
      if (entry.isFile && String(entry.name || '').toLowerCase().endsWith('.mdc')) {
        candidates.push(normalizeRelativePath(path.posix.join(CURSOR_RULES_DIR.replaceAll('\\', '/'), entry.name)));
      }
    }
  } catch {
    // Optional .cursor/rules discovery is best effort.
  }
  let total = 0;
  const files: any[] = [];
  for (const relativePath of candidates) {
    if (total >= maxTotalChars) break;
    try {
      const stat = await backend.lstat(relativePath);
      if (!stat?.isFile) continue;
      const raw = (await backend.readFile(relativePath, {
        maxBytes: Math.max(4096, Math.min(4 * 1024 * 1024, maxFileChars * 4))
      })).toString('utf8');
      const findings = [];
      if (INVISIBLE_CHARS.test(raw)) findings.push('invisible_unicode');
      for (const pattern of THREAT_PATTERNS) {
        if (pattern.test(raw)) findings.push('prompt_injection');
      }
      const available = Math.max(0, Math.min(maxFileChars, maxTotalChars - total));
      const content = findings.length
        ? `[BLOCKED: ${path.posix.basename(relativePath)} contained potential prompt injection (${[...new Set(findings)].join(', ')}). Content not loaded.]`
        : raw.slice(0, available);
      if (!content) continue;
      total += content.length;
      files.push({
        relativePath: normalizeRelativePath(relativePath),
        priority: files.length + 1,
        content,
        sha256: sha256(content)
      });
    } catch {
      // Missing, denied, and unreadable context files must not block a run.
    }
  }
  return {
    workspaceRoot: String(backend.root || ''),
    files,
    hash: sha256(JSON.stringify(files.map((file) => ({ path: file.relativePath, sha256: file.sha256 })))),
    totalChars: total
  };
}

module.exports = {
  discoverProjectContextFiles,
  loadProjectContext,
  loadProjectContextFromBackend
};
