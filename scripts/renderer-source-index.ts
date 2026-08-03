const fs = require('node:fs');
const path = require('node:path');

function normalizeRelativePath(repoRoot, absolutePath) {
  return path.relative(repoRoot, absolutePath).replace(/\\/g, '/');
}

function collectRendererFiles(directory, output) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      collectRendererFiles(absolutePath, output);
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      output.push(absolutePath);
    }
  }
}

function rendererSourceFiles(repoRoot) {
  const output = [];
  collectRendererFiles(path.join(repoRoot, 'renderer'), output);
  return output.sort((left, right) =>
    normalizeRelativePath(repoRoot, left).localeCompare(normalizeRelativePath(repoRoot, right), 'en')
  );
}

function readRendererSources(repoRoot) {
  return new Map(rendererSourceFiles(repoRoot).map((absolutePath) => [
    normalizeRelativePath(repoRoot, absolutePath),
    fs.readFileSync(absolutePath, 'utf8')
  ]));
}

function rendererSourceText(sources, relativePath) {
  const source = sources.get(String(relativePath || '').replace(/\\/g, '/'));
  if (typeof source !== 'string') throw new Error(`renderer_source_missing:${relativePath}`);
  return source;
}

function sourceHasNeedle(source, needle) {
  if (typeof needle === 'string') return source.includes(needle);
  const flags = needle.flags.replace(/[gy]/g, '');
  return new RegExp(needle.source, flags).test(source);
}

function rendererFilesContaining(sources, needle) {
  const matches = [];
  for (const [relativePath, source] of sources.entries()) {
    if (sourceHasNeedle(source, needle)) matches.push(relativePath);
  }
  return matches;
}

function rendererContains(sources, needle) {
  return rendererFilesContaining(sources, needle).length > 0;
}

module.exports = {
  rendererSourceFiles,
  readRendererSources,
  rendererSourceText,
  rendererFilesContaining,
  rendererContains
};
