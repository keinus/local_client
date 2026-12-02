const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { rendererSourceFiles, readRendererSources } = require('./renderer-source-index');
const {
  commonJsExportNames,
  rendererFactoryMemberNames
} = require('./renderer-ast');

const UNRESOLVED_IDENTIFIER_CODES = new Set([2304, 2503, 2552, 18004]);
const ALLOWED_EXTERNAL_RENDERER_DEPENDENCIES: Array<{
  sourcePath: string;
  targetPath: string;
}> = [
  // These model controls share pure validation with the main process. Neither
  // dependency imports Node APIs or transport code.
  {
    sourcePath: 'renderer/features/admin/model-generation-form.ts',
    targetPath: 'src/modelGenerationSettings.ts'
  },
  {
    sourcePath: 'renderer/features/admin/model-generation-form.ts',
    targetPath: 'src/qwenModelProfile.ts'
  },
  {
    sourcePath: 'renderer/features/admin/config-form.ts',
    targetPath: 'src/urlUtils.ts'
  },
  {
    sourcePath: 'renderer/features/admin/pages/mcp.ts',
    targetPath: 'src/agentic/agenticConfig.ts'
  },
  {
    sourcePath: 'renderer/features/knowledge/review.ts',
    targetPath: 'src/wikiChangeSetReviewState.ts'
  },
  {
    sourcePath: 'renderer/features/chat/controller.ts',
    targetPath: 'src/chatRequestPolicy.ts'
  },
  {
    sourcePath: 'renderer/features/chat/view.ts',
    targetPath: 'src/chatRequestPolicy.ts'
  },
  {
    sourcePath: 'renderer/features/admin/pages/retrieval.ts',
    targetPath: 'src/chatRequestPolicy.ts'
  },
  {
    sourcePath: 'renderer/features/agentic/transcript.ts',
    targetPath: 'src/agentic/skillCommand.ts'
  },
  {
    sourcePath: 'renderer/features/agentic/slash-picker.ts',
    targetPath: 'src/agentic/skillCommand.ts'
  },
  {
    sourcePath: 'renderer/features/agentic/transcript.ts',
    targetPath: 'src/agentic/completionStatus.ts'
  },
  {
    sourcePath: 'renderer/features/agentic/view.ts',
    targetPath: 'src/agentic/completionStatus.ts'
  },
  {
    sourcePath: 'renderer/features/agentic/run-workspace-view.ts',
    targetPath: 'src/agentic/completionStatus.ts'
  },
  {
    sourcePath: 'renderer/features/agentic/run-workspace-view.ts',
    targetPath: 'src/agentic/codexCommandResults.ts'
  },
  {
    sourcePath: 'renderer/features/agentic/transcript.ts',
    targetPath: 'src/agentic/runStatus.ts'
  },
  {
    sourcePath: 'renderer/features/agentic/run-controller.ts',
    targetPath: 'src/agentic/runStatus.ts'
  },
  {
    sourcePath: 'renderer/features/agentic/workspace.ts',
    targetPath: 'src/agentic/runStatus.ts'
  }
];

function normalizeRelativePath(repoRoot, absolutePath) {
  return path.relative(repoRoot, absolutePath).replace(/\\/g, '/');
}

function unresolvedRendererIdentifiers(repoRoot) {
  const files = rendererSourceFiles(repoRoot);
  const rendererRoot = path.resolve(repoRoot, 'renderer');
  const markdownViewer = path.join(rendererRoot, 'chat-markdown-viewer.tsx');
  if (fs.existsSync(markdownViewer)) files.push(markdownViewer);
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    moduleDetection: ts.ModuleDetectionKind.Force,
    jsx: ts.JsxEmit.ReactJSX,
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

function literalRelativeRequires(relativePath, source) {
  const sourceFile = ts.createSourceFile(
    relativePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const requests = [];
  function visit(node) {
    if (
      ts.isCallExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'require'
      && node.arguments.length === 1
      && ts.isStringLiteralLike(node.arguments[0])
      && node.arguments[0].text.startsWith('.')
    ) {
      requests.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return requests;
}

function existingFile(candidates) {
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Try the next CommonJS TypeScript resolution candidate.
    }
  }
  return '';
}

function resolveRelativeRequire(repoRoot, sourcePath, request) {
  const sourceAbsolutePath = path.resolve(repoRoot, sourcePath);
  const resolvedRequest = path.resolve(path.dirname(sourceAbsolutePath), request);
  return existingFile([
    resolvedRequest,
    `${resolvedRequest}.ts`,
    `${resolvedRequest}.tsx`,
    path.join(resolvedRequest, 'index.ts'),
    path.join(resolvedRequest, 'index.tsx')
  ]);
}

function rendererLayer(relativePath) {
  if (relativePath === 'renderer/app.ts') return { kind: 'app', feature: '' };
  if (relativePath === 'renderer/state.ts') return { kind: 'state', feature: '' };
  if (relativePath.startsWith('renderer/shared/')) return { kind: 'shared', feature: '' };
  const featureMatch = /^renderer\/features\/([^/]+)\//.exec(relativePath);
  if (featureMatch) return { kind: 'feature', feature: featureMatch[1] };
  return { kind: 'invalid', feature: '' };
}

function isAllowedRendererLayer(sourcePath, targetPath) {
  const source = rendererLayer(sourcePath);
  const target = rendererLayer(targetPath);
  if (source.kind === 'invalid' || target.kind === 'invalid') return false;
  if (source.kind === 'app') return true;
  if (source.kind === 'state') return target.kind === 'shared';
  if (source.kind === 'shared') return target.kind === 'shared';
  return target.kind === 'shared'
    || (target.kind === 'feature' && target.feature === source.feature);
}

function isAllowedExternalRendererDependency(sourcePath, targetPath) {
  return ALLOWED_EXTERNAL_RENDERER_DEPENDENCIES.some((rule) =>
    rule.targetPath === targetPath
    && rule.sourcePath === sourcePath
  );
}

function rendererDependencyViolations(repoRoot) {
  const sources = readRendererSources(repoRoot);
  const rendererRoot = path.resolve(repoRoot, 'renderer');
  const violations = [];
  for (const [sourcePath, source] of sources.entries()) {
    for (const request of literalRelativeRequires(sourcePath, source)) {
      const targetAbsolutePath = resolveRelativeRequire(repoRoot, sourcePath, request);
      if (!targetAbsolutePath) {
        violations.push({
          kind: 'unresolved-relative-require',
          sourcePath,
          request,
          targetPath: normalizeRelativePath(
            repoRoot,
            path.resolve(path.dirname(path.resolve(repoRoot, sourcePath)), request)
          )
        });
        continue;
      }
      const targetPath = normalizeRelativePath(repoRoot, targetAbsolutePath);
      const targetInsideRenderer = targetAbsolutePath === rendererRoot
        || targetAbsolutePath.startsWith(`${rendererRoot}${path.sep}`);
      if (!targetInsideRenderer) {
        if (!isAllowedExternalRendererDependency(sourcePath, targetPath)) {
          violations.push({
            kind: 'external-renderer-require',
            sourcePath,
            request,
            targetPath
          });
        }
        continue;
      }
      if (!isAllowedRendererLayer(sourcePath, targetPath)) {
        violations.push({
          kind: 'forbidden-renderer-layer',
          sourcePath,
          request,
          targetPath
        });
      }
    }
  }
  return violations.sort((left, right) =>
    left.sourcePath.localeCompare(right.sourcePath, 'en')
    || left.request.localeCompare(right.request, 'en')
    || left.kind.localeCompare(right.kind, 'en')
  );
}

function assertRendererModuleApi(sources, contract) {
  const exportNames = commonJsExportNames(sources, contract.relativePath);
  if (!exportNames.includes(contract.factoryName)) {
    throw new Error(`renderer_factory_not_exported:${contract.relativePath}:${contract.factoryName}`);
  }
  const actualMembers = new Set(rendererFactoryMemberNames(
    sources,
    contract.relativePath,
    contract.factoryName
  ));
  for (const member of contract.members) {
    if (!actualMembers.has(member)) {
      throw new Error(
        `renderer_factory_member_missing:${contract.relativePath}:${contract.factoryName}:${member}`
      );
    }
  }
}

function propertyNameText(name) {
  if (!name) return '';
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return '';
}

function assertSoleRendererEntry(repoRoot) {
  const relativePath = 'scripts/build-renderer.ts';
  const source = fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
  const sourceFile = ts.createSourceFile(
    relativePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  let buildFunction = null;
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === 'buildRendererApp') {
      buildFunction = statement;
      break;
    }
  }
  if (!buildFunction) throw new Error('renderer_build_function_missing');

  const properties = new Map();
  function visit(node) {
    if (ts.isPropertyAssignment(node)) {
      const name = propertyNameText(node.name);
      if (name) {
        const rows = properties.get(name) || [];
        rows.push(node.initializer);
        properties.set(name, rows);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(buildFunction);

  const entryPoints = properties.get('entryPoints') || [];
  const entryText = entryPoints.length === 1
    ? entryPoints[0].getText(sourceFile).replace(/\s+/g, '')
    : '';
  if (entryText !== "[path.join(rootDir,'renderer','app.ts')]") {
    throw new Error(`renderer_entry_points_invalid:${entryText || entryPoints.length}`);
  }

  const bundle = properties.get('bundle') || [];
  const format = properties.get('format') || [];
  const platform = properties.get('platform') || [];
  if (bundle.length !== 1 || bundle[0].kind !== ts.SyntaxKind.TrueKeyword) {
    throw new Error('renderer_bundle_contract_invalid');
  }
  if (format.length !== 1 || !ts.isStringLiteralLike(format[0]) || format[0].text !== 'iife') {
    throw new Error('renderer_format_contract_invalid');
  }
  if (platform.length !== 1 || !ts.isStringLiteralLike(platform[0]) || platform[0].text !== 'browser') {
    throw new Error('renderer_platform_contract_invalid');
  }
}

module.exports = {
  literalRelativeRequires,
  unresolvedRendererIdentifiers,
  rendererDependencyViolations,
  assertSoleRendererEntry,
  assertRendererModuleApi
};
