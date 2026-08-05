const ts = require('typescript');
const { rendererSourceText } = require('./renderer-source-index');

function sourceFileFor(relativePath, source) {
  return ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function declarationKind(node) {
  if (ts.isFunctionDeclaration(node)) return 'function';
  if (ts.isClassDeclaration(node)) return 'class';
  if (ts.isInterfaceDeclaration(node)) return 'interface';
  if (ts.isTypeAliasDeclaration(node)) return 'type';
  if (ts.isEnumDeclaration(node)) return 'enum';
  if (ts.isVariableDeclaration(node)) return 'variable';
  return '';
}

function declarationName(node) {
  if (ts.isVariableDeclaration(node)) return ts.isIdentifier(node.name) ? node.name.text : '';
  return node.name && ts.isIdentifier(node.name) ? node.name.text : '';
}

function declarationTextNode(node) {
  if (!ts.isVariableDeclaration(node)) return node;
  const declarationList = node.parent;
  const statement = declarationList?.parent;
  return ts.isVariableStatement(statement) ? statement : node;
}

function rendererDeclarations(sources, name) {
  const matches = [];
  for (const [relativePath, source] of sources.entries()) {
    const sourceFile = sourceFileFor(relativePath, source);
    function visit(node) {
      const kind = declarationKind(node);
      if (kind && declarationName(node) === name) {
        const textNode = declarationTextNode(node);
        const start = textNode.getStart(sourceFile);
        const end = Math.max(start, textNode.getEnd() - 1);
        matches.push({
          relativePath,
          startLine: sourceFile.getLineAndCharacterOfPosition(start).line + 1,
          endLine: sourceFile.getLineAndCharacterOfPosition(end).line + 1,
          kind,
          text: textNode.getText(sourceFile)
        });
      }
      ts.forEachChild(node, visit);
    }
    visit(sourceFile);
  }
  return matches;
}

function rendererDeclaration(sources, name) {
  const matches = rendererDeclarations(sources, name);
  if (matches.length === 0) throw new Error(`renderer_declaration_missing:${name}`);
  if (matches.length !== 1) throw new Error(`renderer_declaration_duplicate:${name}:${matches.length}`);
  return matches[0];
}

function rendererDeclarationSource(sources, name) {
  return rendererDeclaration(sources, name).text;
}

function rendererFunctionSource(sources, name) {
  const declaration = rendererDeclaration(sources, name);
  if (declaration.kind !== 'function') throw new Error(`renderer_declaration_not_function:${name}`);
  return declaration.text;
}

function rendererFunctionDeclarationNames(sources, relativePath) {
  const source = rendererSourceText(sources, relativePath);
  const sourceFile = sourceFileFor(relativePath, source);
  const names = [];
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text) {
      names.push(node.name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return [...new Set(names)].sort((left, right) => left.localeCompare(right, 'en'));
}

function directExecutableBindingRecords(statements) {
  const records = [];
  for (const statement of statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      records.push({ name: statement.name.text, body: statement.body || null });
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (
        !ts.isIdentifier(declaration.name)
        || !declaration.initializer
        || (!ts.isArrowFunction(declaration.initializer) && !ts.isFunctionExpression(declaration.initializer))
      ) {
        continue;
      }
      records.push({
        name: declaration.name.text,
        body: ts.isBlock(declaration.initializer.body) ? declaration.initializer.body : null
      });
    }
  }
  return records;
}

function rendererOwnedExecutableBindingNames(sources, relativePath, factoryName) {
  const source = rendererSourceText(sources, relativePath);
  const sourceFile = sourceFileFor(relativePath, source);
  const moduleRecords = directExecutableBindingRecords(sourceFile.statements);
  const factories = moduleRecords.filter((record) => record.name === factoryName);
  if (factories.length === 0) {
    throw new Error(`renderer_owner_factory_missing:${relativePath}:${factoryName}`);
  }
  if (factories.length !== 1) {
    throw new Error(`renderer_owner_factory_duplicate:${relativePath}:${factoryName}:${factories.length}`);
  }
  if (!factories[0].body) {
    throw new Error(`renderer_owner_factory_block_missing:${relativePath}:${factoryName}`);
  }
  const factoryRecords = directExecutableBindingRecords(factories[0].body.statements);
  return [...moduleRecords, ...factoryRecords]
    .map((record) => record.name)
    .sort((left, right) => left.localeCompare(right, 'en'));
}

function rendererDeclarationSources(sources, names) {
  return names.map((name) => rendererDeclarationSource(sources, name)).join('\n\n');
}

function propertyNameText(name) {
  if (!name) return '';
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) {
    return String(name.text);
  }
  return '';
}

function objectLiteralMemberNames(objectLiteral) {
  const names = [];
  for (const property of objectLiteral.properties) {
    if (
      ts.isPropertyAssignment(property)
      || ts.isShorthandPropertyAssignment(property)
      || ts.isMethodDeclaration(property)
      || ts.isGetAccessorDeclaration(property)
      || ts.isSetAccessorDeclaration(property)
    ) {
      const name = propertyNameText(property.name);
      if (name) names.push(name);
    }
  }
  return names;
}

function isModuleExports(node) {
  return ts.isPropertyAccessExpression(node)
    && ts.isIdentifier(node.expression)
    && node.expression.text === 'module'
    && node.name.text === 'exports';
}

function assignedExportName(node) {
  if (!ts.isPropertyAccessExpression(node)) return '';
  if (ts.isIdentifier(node.expression) && node.expression.text === 'exports') return node.name.text;
  if (isModuleExports(node.expression)) return node.name.text;
  return '';
}

function commonJsExportNames(sources, relativePath) {
  const source = rendererSourceText(sources, relativePath);
  const sourceFile = sourceFileFor(relativePath, source);
  const names = [];
  function visit(node) {
    if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      if (isModuleExports(node.left) && ts.isObjectLiteralExpression(node.right)) {
        names.push(...objectLiteralMemberNames(node.right));
      } else {
        const exportName = assignedExportName(node.left);
        if (exportName) names.push(exportName);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return [...new Set(names)].sort((left, right) => left.localeCompare(right, 'en'));
}

function rendererFactoryMemberNames(sources, relativePath, factoryName) {
  const matches = rendererDeclarations(sources, factoryName)
    .filter((declaration) => declaration.relativePath === relativePath);
  if (matches.length === 0) {
    throw new Error(`renderer_factory_missing:${relativePath}:${factoryName}`);
  }
  if (matches.length !== 1) {
    throw new Error(`renderer_factory_duplicate:${relativePath}:${factoryName}:${matches.length}`);
  }
  if (matches[0].kind !== 'function') {
    throw new Error(`renderer_factory_not_function:${relativePath}:${factoryName}`);
  }

  const source = rendererSourceText(sources, relativePath);
  const sourceFile = sourceFileFor(relativePath, source);
  let factory = null;
  function findFactory(node) {
    if (factory) return;
    if (ts.isFunctionDeclaration(node) && node.name?.text === factoryName) {
      factory = node;
      return;
    }
    ts.forEachChild(node, findFactory);
  }
  findFactory(sourceFile);

  const names = [];
  function visitFactory(node) {
    if (node !== factory && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    if (ts.isReturnStatement(node) && ts.isObjectLiteralExpression(node.expression)) {
      names.push(...objectLiteralMemberNames(node.expression));
      return;
    }
    ts.forEachChild(node, visitFactory);
  }
  visitFactory(factory);
  if (names.length === 0) {
    throw new Error(`renderer_factory_object_return_missing:${relativePath}:${factoryName}`);
  }
  return [...new Set(names)].sort((left, right) => left.localeCompare(right, 'en'));
}

module.exports = {
  rendererDeclarations,
  rendererDeclaration,
  rendererDeclarationSource,
  rendererFunctionSource,
  rendererFunctionDeclarationNames,
  rendererOwnedExecutableBindingNames,
  rendererDeclarationSources,
  commonJsExportNames,
  rendererFactoryMemberNames
};
