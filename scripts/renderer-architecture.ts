const path = require('node:path');
const ts = require('typescript');
const { rendererSourceFiles } = require('./renderer-source-index');

const UNRESOLVED_IDENTIFIER_CODES = new Set([2304, 2503, 2552, 18004]);

function normalizeRelativePath(repoRoot, absolutePath) {
  return path.relative(repoRoot, absolutePath).replace(/\\/g, '/');
}

function unresolvedRendererIdentifiers(repoRoot) {
  const files = rendererSourceFiles(repoRoot);
  const rendererRoot = path.resolve(repoRoot, 'renderer');
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    moduleDetection: ts.ModuleDetectionKind.Force,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    types: ['node'],
    skipLibCheck: true,
    noEmit: true,
    strict: false
  });

  const issues = [];
  for (const diagnostic of program.getSemanticDiagnostics()) {
    if (!UNRESOLVED_IDENTIFIER_CODES.has(diagnostic.code)) continue;
    if (!diagnostic.file || typeof diagnostic.start !== 'number') continue;
    const absolutePath = path.resolve(diagnostic.file.fileName);
    if (absolutePath !== rendererRoot && !absolutePath.startsWith(`${rendererRoot}${path.sep}`)) continue;
    const location = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    const length = Math.max(1, Number(diagnostic.length || 0));
    const name = diagnostic.file.text.slice(diagnostic.start, diagnostic.start + length).trim();
    issues.push({
      relativePath: normalizeRelativePath(repoRoot, absolutePath),
      line: location.line + 1,
      column: location.character + 1,
      name
    });
  }

  return issues.sort((left, right) =>
    left.relativePath.localeCompare(right.relativePath, 'en')
    || left.line - right.line
    || left.column - right.column
    || left.name.localeCompare(right.name, 'en')
  );
}

module.exports = {
  unresolvedRendererIdentifiers
};
