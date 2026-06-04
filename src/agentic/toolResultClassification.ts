const FILE_MUTATING_TOOL_NAMES = Object.freeze(['write_file', 'patch', 'patch_file']);

function normalizeToolName(name) {
  return String(name || '').trim();
}

function isFileMutatingTool(name) {
  return FILE_MUTATING_TOOL_NAMES.includes(normalizeToolName(name));
}

function unwrapToolOutput(output) {
  const raw = output && typeof output === 'object' ? output : {};
  if (raw.result && typeof raw.result === 'object' && raw.ok === true && !raw.path) return raw.result;
  return raw;
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value || {}, key);
}

function fileMutationResultLanded(toolName, output) {
  const name = normalizeToolName(toolName);
  if (!isFileMutatingTool(name)) return false;
  const raw = unwrapToolOutput(output);
  if (!raw || typeof raw !== 'object') return false;
  if (raw.approval_required === true || raw.error) return false;
  if (raw.ok !== true) return false;
  if (!String(raw.path || '').trim()) return false;
  if (name === 'write_file') return hasOwn(raw, 'bytes') && Number(raw.bytes) >= 0;
  if (name === 'patch' || name === 'patch_file') return hasOwn(raw, 'replacements') && Number(raw.replacements) >= 0;
  return false;
}

function fileMutationApprovalRequired(toolName, output) {
  if (!isFileMutatingTool(toolName)) return false;
  const raw = unwrapToolOutput(output);
  return raw && typeof raw === 'object' && raw.approval_required === true;
}

function normalizeResultPath(value) {
  const text = String(value || '').replaceAll('\\', '/').trim();
  return text.replace(/^\.\/+/, '');
}

function fileMutationTargetPath(toolName, args: any = {}, output: any = {}) {
  if (!isFileMutatingTool(toolName)) return '';
  const raw = unwrapToolOutput(output);
  return normalizeResultPath(raw?.path || args?.path || args?.file || args?.target || '');
}

function pathKey(value) {
  return normalizeResultPath(value).toLowerCase();
}

module.exports = {
  FILE_MUTATING_TOOL_NAMES,
  isFileMutatingTool,
  fileMutationResultLanded,
  fileMutationApprovalRequired,
  fileMutationTargetPath,
  pathKey
};
