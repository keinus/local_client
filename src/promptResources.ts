const fs = require('node:fs');
const path = require('node:path');

const promptCache = new Map();

function normalizePromptId(id) {
  const value = String(id || '').trim().replaceAll('\\', '/').replace(/^\/+/, '');
  if (!value) throw new Error('prompt_resource_id_required');
  if (value.includes('\0') || value.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`prompt_resource_id_unsafe:${value}`);
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(value)) {
    throw new Error(`prompt_resource_id_invalid:${value}`);
  }
  return value.endsWith('.md') ? value : `${value}.md`;
}

function uniquePaths(rows) {
  return [...new Set(rows.filter(Boolean).map((row) => path.normalize(row)))];
}

function promptRootCandidates() {
  const resourcesPath = String((process as any).resourcesPath || '').trim();
  return uniquePaths([
    resourcesPath ? path.join(resourcesPath, 'prompts') : '',
    resourcesPath ? path.join(resourcesPath, 'resources', 'prompts') : '',
    path.join(__dirname, '..', 'resources', 'prompts'),
    path.join(process.cwd(), 'resources', 'prompts'),
    path.join(process.cwd(), 'build', 'resources', 'prompts')
  ]);
}

function resolvePromptPath(id) {
  const safeId = normalizePromptId(id);
  const roots = promptRootCandidates();
  for (const root of roots) {
    const candidate = path.join(root, safeId);
    if (!candidate.startsWith(path.normalize(root + path.sep))) continue;
    if (fs.existsSync(candidate)) return { path: candidate, id: safeId };
  }
  throw new Error(`prompt_resource_not_found:${safeId}:${roots.join('|')}`);
}

function loadPrompt(id) {
  const safeId = normalizePromptId(id);
  if (promptCache.has(safeId)) return promptCache.get(safeId);
  const resolved = resolvePromptPath(safeId);
  const text = fs.readFileSync(resolved.path, 'utf8').replace(/\r\n?/g, '\n').trimEnd();
  promptCache.set(safeId, text);
  return text;
}

function formatPrompt(id, variables: any = {}) {
  const values = variables && typeof variables === 'object' ? variables : {};
  return loadPrompt(id).replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_match, key) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) {
      throw new Error(`prompt_variable_missing:${normalizePromptId(id)}:${key}`);
    }
    const value = values[key];
    return value == null ? '' : String(value);
  });
}

function promptMessage(role, id, variables: any = {}) {
  return {
    role,
    content: formatPrompt(id, variables)
  };
}

function clearPromptCache() {
  promptCache.clear();
}

module.exports = {
  clearPromptCache,
  formatPrompt,
  loadPrompt,
  normalizePromptId,
  promptMessage,
  promptRootCandidates
};
