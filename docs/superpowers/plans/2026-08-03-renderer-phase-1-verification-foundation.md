# Renderer Modularization Phase 1 Verification Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make renderer source and architecture checks module-aware before any production declaration leaves the current 19,135-line `renderer/app.ts` monolith.

**Architecture:** Add a non-concatenating renderer source map, TypeScript-AST declaration and CommonJS API locators, and one static architecture analyzer for unresolved identifiers and dependency direction. Migrate every smoke that reads `renderer/app.ts` so positive implementation assertions are tied to one exact expected module, one exact declaration, or an explicit list of declarations, while renderer-wide prohibitions scan each file independently.

**Tech Stack:** Electron 41, TypeScript 5.9 compiler API, CommonJS, Node.js smoke scripts, esbuild browser IIFE build, PowerShell verification commands.

## Global Constraints

- This phase must not modify `renderer/app.ts` or move any production renderer declaration.
- This phase must not create `renderer/state.ts`, `renderer/shared/*`, or `renderer/features/*`; those begin in later phase-specific plans.
- Preserve every existing smoke assertion. The migration may strengthen source ownership and duplicate detection, but it must not weaken or delete a behavior contract.
- Never expose an API that concatenates every renderer source file. Renderer-wide searches iterate a `Map<relativePath, sourceText>` and report the matching path.
- A positive implementation assertion must use an exact expected module, an exact declaration, or an explicit named declaration list. In Phase 1, broad cross-cutting assertions may use `rendererSourceText(sources, 'renderer/app.ts')`; the owning feature phase must change that expected path or narrow it to declarations as code moves. `rendererContains()` is reserved for renderer-wide absence rules, encoding checks, and truly renderer-wide diagnostics.
- Declaration lookup must fail when a requested declaration is missing or duplicated, including declarations nested inside a future feature factory.
- Keep `renderer/app.ts` as the sole esbuild entry and preserve CommonJS plus browser IIFE output.
- Add no dependency. Use the already installed `typescript` package and Node built-ins.
- Keep CommonJS, two-space indentation, semicolons, and single quotes.
- Preserve UTF-8 source bytes. Do not rewrite Korean strings through a shell encoding conversion.
- Do not modify CSS, HTML, `renderer/chat-markdown-viewer.tsx`, preload, IPC, main-process, or generated `build/` output.
- Do not push, release, or version-bump as part of this plan.
- Each implementation task ends with its targeted checks passing and a scoped commit.

## Locked Verification Interfaces

`scripts/renderer-source-index.ts` exports:

```ts
type RendererSources = Map<string, string>;

function rendererSourceFiles(repoRoot: string): string[];
function readRendererSources(repoRoot: string): RendererSources;
function rendererSourceText(sources: RendererSources, relativePath: string): string;
function rendererFilesContaining(sources: RendererSources, needle: string | RegExp): string[];
function rendererContains(sources: RendererSources, needle: string | RegExp): boolean;
```

Map keys are normalized POSIX-style paths such as `renderer/app.ts`. There is deliberately no `readRendererSourceTree()` or equivalent aggregate-text function.

`scripts/renderer-ast.ts` exports:

```ts
type RendererDeclaration = {
  relativePath: string;
  startLine: number;
  endLine: number;
  kind: 'function' | 'class' | 'interface' | 'type' | 'enum' | 'variable';
  text: string;
};

function rendererDeclarations(sources: RendererSources, name: string): RendererDeclaration[];
function rendererDeclaration(sources: RendererSources, name: string): RendererDeclaration;
function rendererDeclarationSource(sources: RendererSources, name: string): string;
function rendererFunctionSource(sources: RendererSources, name: string): string;
function rendererDeclarationSources(sources: RendererSources, names: string[]): string;
function commonJsExportNames(sources: RendererSources, relativePath: string): string[];
function rendererFactoryMemberNames(
  sources: RendererSources,
  relativePath: string,
  factoryName: string
): string[];
```

`rendererDeclarationSources()` concatenates only the declarations explicitly named by its caller. It is not a renderer-wide aggregate and every name still has exact-one enforcement.

`scripts/renderer-architecture.ts` exports:

```ts
type RendererIdentifierIssue = {
  relativePath: string;
  line: number;
  column: number;
  name: string;
};

type RendererDependencyViolation = {
  kind:
    | 'unresolved-relative-require'
    | 'forbidden-renderer-layer'
    | 'external-renderer-require';
  sourcePath: string;
  request: string;
  targetPath: string;
};

function unresolvedRendererIdentifiers(repoRoot: string): RendererIdentifierIssue[];
function rendererDependencyViolations(repoRoot: string): RendererDependencyViolation[];
function assertSoleRendererEntry(repoRoot: string): void;
function assertRendererModuleApi(
  sources: RendererSources,
  contract: {
    relativePath: string;
    factoryName: string;
    members: string[];
  }
): void;
```

The Phase 1 real-repository API contract list is empty because no feature facade exists yet. Fixture tests lock the API checker now; later phase plans add real feature contracts without redesigning the helper.

---

### Task 1: Add the non-concatenating renderer source index

**Files:**
- Create: `scripts/renderer-source-index.ts`
- Create: `scripts/smoke-renderer-source-index.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Produces the five source-index functions in the Locked Verification Interfaces section.
- Produces `npm.cmd run smoke:renderer-source-index`.

- [ ] **Step 1: Write the failing recursive source-index fixture**

Create `scripts/smoke-renderer-source-index.ts`. The fixture must create an exact temporary root, include a nested renderer module and a `.d.ts` file, and import the not-yet-created helper:

```ts
/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  rendererSourceFiles,
  readRendererSources,
  rendererSourceText,
  rendererFilesContaining,
  rendererContains
} = require('./renderer-source-index');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-source-index-'));
  try {
    const nestedDir = path.join(fixtureRoot, 'renderer', 'features', 'chat');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.writeFileSync(path.join(fixtureRoot, 'renderer', 'app.ts'), 'const entryMarker = true;\n', 'utf8');
    fs.writeFileSync(path.join(nestedDir, 'view.ts'), 'const nestedMarker = true;\n', 'utf8');
    fs.writeFileSync(path.join(nestedDir, 'types.d.ts'), 'declare const ignoredMarker: true;\n', 'utf8');

    const files = rendererSourceFiles(fixtureRoot);
    const sources = readRendererSources(fixtureRoot);
    assert(files.length === 2, `expected 2 renderer sources, got ${files.length}`);
    assert([...sources.keys()].join(',') === 'renderer/app.ts,renderer/features/chat/view.ts', 'renderer source order mismatch');
    assert(rendererSourceText(sources, 'renderer/app.ts').includes('entryMarker'), 'exact source lookup failed');
    assert(rendererFilesContaining(sources, /nestedMarker/g).join(',') === 'renderer/features/chat/view.ts', 'regex search failed');
    assert(rendererContains(sources, 'entryMarker'), 'string search failed');
    assert(!rendererContains(sources, 'ignoredMarker'), '.d.ts files must be excluded');
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
  console.log(JSON.stringify({ ok: true }));
}
```

- [ ] **Step 2: Add the command and verify RED**

Add to `package.json`:

```json
"smoke:renderer-source-index": "npm run build:node && node build/scripts/smoke-renderer-source-index.js"
```

Run: `npm.cmd run smoke:renderer-source-index`

Expected: FAIL because `./renderer-source-index` cannot be loaded.

- [ ] **Step 3: Implement stable recursive discovery and exact source reads**

Create `scripts/renderer-source-index.ts`. Use `Dirent.isDirectory()` and `Dirent.isFile()` so symlinks are not traversed. Normalize and sort before constructing the map:

```ts
const fs = require('node:fs');
const path = require('node:path');

function normalizeRelativePath(repoRoot, absolutePath) {
  return path.relative(repoRoot, absolutePath).replace(/\\/g, '/');
}

function collectRendererFiles(directory, output) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) collectRendererFiles(absolutePath, output);
    if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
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
```

For regular expressions, create a fresh expression with `g` and `y` removed before testing each file. This prevents `lastIndex` state from skipping later files:

```ts
function sourceHasNeedle(source, needle) {
  if (typeof needle === 'string') return source.includes(needle);
  const flags = needle.flags.replace(/[gy]/g, '');
  return new RegExp(needle.source, flags).test(source);
}
```

`rendererSourceText()` must throw `renderer_source_missing:<relativePath>` rather than return an empty string.

- [ ] **Step 4: Register the source-index fixture in the full suite**

Insert this immediately after `nodeScript('smoke-renderer-bootstrap-resilience')` in `scripts/smoke-all.ts`:

```ts
nodeScript('smoke-renderer-source-index'),
```

- [ ] **Step 5: Verify GREEN and commit**

Run:

```powershell
npm.cmd run smoke:renderer-source-index
git diff --check
```

Expected: the smoke prints `{"ok":true}` and `git diff --check` is silent.

Commit:

```powershell
git add -- scripts/renderer-source-index.ts scripts/smoke-renderer-source-index.ts scripts/smoke-all.ts package.json
git commit -m "test(renderer): add source index"
```

### Task 2: Add exact AST declaration and CommonJS API locators

**Files:**
- Create: `scripts/renderer-ast.ts`
- Modify: `scripts/smoke-renderer-source-index.ts`

**Interfaces:**
- Produces all declaration, export, and factory-member functions in `scripts/renderer-ast.ts`.
- Every exact lookup reports both missing and duplicate declarations as a test failure.

- [ ] **Step 1: Add failing AST fixture assertions**

Extend the Task 1 fixture with `renderer/features/chat/index.ts`:

```ts
function createChatFeature() {
  function mount() {}
  const render = () => {};
  return { mount, render };
}
module.exports = { createChatFeature };
```

Import the Locked Verification Interface functions from `./renderer-ast` and assert:

```ts
const createDeclaration = rendererDeclaration(sources, 'createChatFeature');
assert(createDeclaration.relativePath === 'renderer/features/chat/index.ts', 'factory path mismatch');
assert(createDeclaration.startLine === 1, 'factory line mismatch');
assert(rendererFunctionSource(sources, 'mount').includes('function mount()'), 'nested function lookup failed');
assert(rendererDeclarationSource(sources, 'render').includes('const render'), 'variable lookup failed');
assert(commonJsExportNames(sources, 'renderer/features/chat/index.ts').join(',') === 'createChatFeature', 'CommonJS export mismatch');
assert(rendererFactoryMemberNames(sources, 'renderer/features/chat/index.ts', 'createChatFeature').join(',') === 'mount,render', 'factory API mismatch');
```

Create a second file containing `function mount() {}` and assert `rendererFunctionSource(sources, 'mount')` throws a message containing `renderer_declaration_duplicate:mount:2`. Also assert a missing name throws `renderer_declaration_missing:missingDeclaration`.

- [ ] **Step 2: Run the source-index smoke to verify RED**

Run: `npm.cmd run smoke:renderer-source-index`

Expected: FAIL because `./renderer-ast` cannot be loaded.

- [ ] **Step 3: Implement recursive declaration discovery**

Create `scripts/renderer-ast.ts` using `typescript.createSourceFile`. Walk every node recursively so future function declarations nested in feature factories are still found:

```ts
const ts = require('typescript');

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
```

For a variable, return the containing `VariableStatement` text so VM-based smokes receive `const`/`let` plus its initializer. For all other supported declarations, return the declaration node text. Lines are one-based and inclusive.

Exact lookup behavior is fixed:

```ts
function rendererDeclaration(sources, name) {
  const matches = rendererDeclarations(sources, name);
  if (matches.length === 0) throw new Error(`renderer_declaration_missing:${name}`);
  if (matches.length !== 1) throw new Error(`renderer_declaration_duplicate:${name}:${matches.length}`);
  return matches[0];
}

function rendererFunctionSource(sources, name) {
  const declaration = rendererDeclaration(sources, name);
  if (declaration.kind !== 'function') throw new Error(`renderer_declaration_not_function:${name}`);
  return declaration.text;
}
```

`rendererDeclarationSources()` maps the caller's ordered name list through exact lookup and joins those declaration texts with two newlines.

- [ ] **Step 4: Implement CommonJS export and factory return inspection**

`commonJsExportNames()` must recognize:

```ts
module.exports = { createChatFeature, createKnowledgeFeature: createKnowledgeFeatureImpl };
exports.createAdminFeature = createAdminFeature;
module.exports.createAgenticFeature = createAgenticFeature;
```

For object literals, collect property assignment, shorthand property, and method names. Return sorted unique names.

`rendererFactoryMemberNames()` first exact-locates `factoryName` in the requested file, then walks its body while skipping nested function/class bodies. Collect keys from every object-literal `return { ... }` belonging directly to the factory. Return sorted unique names. If the factory is absent, duplicated, in another file, or never returns an object literal, throw a path-specific error.

- [ ] **Step 5: Verify the fixture and real monolith lookup**

Add these real-repository assertions to `smoke-renderer-source-index.ts` after recreating `sources` from the actual repo root:

```ts
const repoRoot = path.resolve(__dirname, '..', '..');
const rendererSources = readRendererSources(repoRoot);
assert(rendererFunctionSource(rendererSources, 'bootstrap').includes('Promise.allSettled'), 'real bootstrap lookup failed');
assert(rendererDeclaration(rendererSources, 'state').relativePath === 'renderer/app.ts', 'real state lookup failed');
```

Run: `npm.cmd run smoke:renderer-source-index`

Expected: PASS, including missing/duplicate fixture coverage.

- [ ] **Step 6: Commit the AST locator**

```powershell
git add -- scripts/renderer-ast.ts scripts/smoke-renderer-source-index.ts
git commit -m "test(renderer): locate declarations by AST"
```

### Task 3: Add the unresolved renderer identifier gate

**Files:**
- Create: `scripts/renderer-architecture.ts`
- Create: `scripts/smoke-renderer-architecture.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Produces `unresolvedRendererIdentifiers(repoRoot)`.
- Produces `npm.cmd run smoke:renderer-architecture`.

- [ ] **Step 1: Write the failing compiler fixture**

Create `scripts/smoke-renderer-architecture.ts` with a temporary renderer containing:

```ts
const row = { label: 'ready' };
function run() {
  console.log(window.location.href, row.label);
  missingRendererName();
}
run();
```

Import `unresolvedRendererIdentifiers` and assert the fixture returns exactly:

```ts
[{ relativePath: 'renderer/app.ts', line: 4, column: 3, name: 'missingRendererName' }]
```

The exact column may be calculated from the source rather than duplicated in the assertion, but the issue count, path, line, and name must be exact. `window`, `console`, object-literal keys, and property-access names must not be reported.

- [ ] **Step 2: Add the command and verify RED**

Add:

```json
"smoke:renderer-architecture": "npm run build:node && node build/scripts/smoke-renderer-architecture.js"
```

Run: `npm.cmd run smoke:renderer-architecture`

Expected: FAIL because `./renderer-architecture` cannot be loaded.

- [ ] **Step 3: Implement TypeScript semantic unresolved-name diagnostics**

Use a separate TypeScript program over all files returned by `rendererSourceFiles(repoRoot)`:

```ts
const UNRESOLVED_IDENTIFIER_CODES = new Set([2304, 2503, 2552, 18004]);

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
```

Filter `program.getSemanticDiagnostics()` to the fixed code set. For each diagnostic with a renderer source file and a start position, use `getLineAndCharacterOfPosition()` and the diagnostic span to build the locked issue shape. Sort by `relativePath`, line, column, then name. Do not suppress names through an ad-hoc allowlist; browser and Node globals come from the configured libraries.

- [ ] **Step 4: Assert the current monolith has no unresolved lexical names**

After the fixture passes, add:

```ts
const repoRoot = path.resolve(__dirname, '..', '..');
const realIssues = unresolvedRendererIdentifiers(repoRoot);
assert(realIssues.length === 0, `unresolved renderer identifiers:\n${JSON.stringify(realIssues, null, 2)}`);
```

- [ ] **Step 5: Register the architecture smoke in `smoke:all` and verify GREEN**

Insert immediately after `nodeScript('smoke-renderer-source-index')`:

```ts
nodeScript('smoke-renderer-architecture'),
```

Run:

```powershell
npm.cmd run smoke:renderer-architecture
npm.cmd run build:node
```

Expected: the architecture fixture and real monolith pass; TypeScript compilation exits 0.

- [ ] **Step 6: Commit the unresolved-name gate**

```powershell
git add -- scripts/renderer-architecture.ts scripts/smoke-renderer-architecture.ts scripts/smoke-all.ts package.json
git commit -m "test(renderer): detect unresolved identifiers"
```

### Task 4: Enforce renderer dependency direction, module APIs, and the sole entry

**Files:**
- Modify: `scripts/renderer-architecture.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `docs/superpowers/specs/2026-08-03-renderer-app-modularization-master-design.md`

**Interfaces:**
- Produces `rendererDependencyViolations(repoRoot)`.
- Produces `assertRendererModuleApi(sources, contract)`.
- Produces `assertSoleRendererEntry(repoRoot)`.
- Documents one exact browser-safe external dependency and its transition path.

- [ ] **Step 1: Add failing dependency fixtures for every forbidden edge**

Build independent temporary fixtures and assert these exact violation kinds:

| Source | Require | Expected |
|---|---|---|
| `renderer/features/chat/view.ts` | `../knowledge/view` | `forbidden-renderer-layer` |
| `renderer/features/chat/view.ts` | `../../state` | `forbidden-renderer-layer` |
| `renderer/features/chat/view.ts` | `../../app` | `forbidden-renderer-layer` |
| `renderer/shared/dom.ts` | `../features/chat/view` | `forbidden-renderer-layer` |
| `renderer/shared/dom.ts` | `../state` | `forbidden-renderer-layer` |
| `renderer/state.ts` | `./features/chat/view` | `forbidden-renderer-layer` |
| `renderer/features/chat/view.ts` | `./missing` | `unresolved-relative-require` |
| `renderer/features/chat/view.ts` | `../../../src/ipc` | `external-renderer-require` |

Also assert these edges produce no violation: App to feature/state/shared, state to shared, a feature to its own files, a feature to shared, and shared to shared.

- [ ] **Step 2: Implement literal relative CommonJS dependency resolution**

Extract only literal calls matching the AST shape `require('<relative-request>')`. Resolve candidates in this order:

```ts
[
  resolvedRequest,
  `${resolvedRequest}.ts`,
  `${resolvedRequest}.tsx`,
  path.join(resolvedRequest, 'index.ts'),
  path.join(resolvedRequest, 'index.tsx')
]
```

Classify paths as `app`, `state`, `shared`, or `feature:<name>`. Enforce:

```text
app             -> app/state/shared/any feature
state           -> shared only
shared          -> shared only
feature:<name>  -> shared or feature:<same name>
```

Any renderer `.ts` file outside the fixed layers is invalid once it participates in a relative dependency. Bare package requests are outside this checker; esbuild remains responsible for resolving them.

- [ ] **Step 3: Add the exact external dependency policy**

The current monolith imports `src/wikiChangeSetReviewState.ts`. Allow only these normalized source/target pairs:

```ts
const ALLOWED_EXTERNAL_RENDERER_DEPENDENCIES = [
  {
    sourcePath: 'renderer/app.ts',
    targetPath: 'src/wikiChangeSetReviewState.ts'
  },
  {
    sourcePrefix: 'renderer/features/knowledge/',
    targetPath: 'src/wikiChangeSetReviewState.ts'
  }
];
```

The first row is transitional and must be removed in Phase 5 after Knowledge owns the import. The second row is the final narrow exception for the existing browser-safe pure state helper. No other renderer-to-`src` relative import is allowed.

- [ ] **Step 4: Add CommonJS module API contract enforcement**

Implement:

```ts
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
      throw new Error(`renderer_factory_member_missing:${contract.relativePath}:${contract.factoryName}:${member}`);
    }
  }
}
```

Use a fixture whose `createChatFeature()` exports and returns `mount`, `render`, and `bindEvents`. Assert the valid contract passes, a missing exported factory fails, and a missing `bindEvents` member fails. Keep the real contract array explicit and empty in Phase 1:

```ts
const REQUIRED_RENDERER_MODULE_APIS = [];
```

- [ ] **Step 5: Assert `renderer/app.ts` is the only renderer app entry**

Read `scripts/build-renderer.ts` and require exactly one `entryPoints` property inside `buildRendererApp`, with this body:

```ts
[path.join(rootDir, 'renderer', 'app.ts')]
```

Also require `bundle: true`, `format: 'iife'`, and `platform: 'browser'` in the same function source. The fixture must first prove that adding a second entry makes `assertSoleRendererEntry()` fail.

- [ ] **Step 6: Correct the master design's external-dependency boundary wording**

In the master design, immediately after the boundary rules, add:

```md
The only browser-safe external source dependency is
`src/wikiChangeSetReviewState.ts`. During the monolith and pre-Knowledge phases,
`renderer/app.ts` may import it. Phase 5 transfers that import to
`renderer/features/knowledge/*` and removes the composition-root allowance.
The boundary smoke encodes both the exact target and the allowed source path;
all other renderer-to-`src` imports fail.
```

This is a boundary clarification discovered from the approved baseline, not a production-code change.

- [ ] **Step 7: Verify the fixture set and the real repository**

Run:

```powershell
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-source-index
git diff --check
```

Expected: all forbidden fixtures fail internally with the expected kind, allowed fixtures pass, the real repository has zero violations, and the entry/API checks pass.

- [ ] **Step 8: Commit the architecture policy**

```powershell
git add -- scripts/renderer-architecture.ts scripts/smoke-renderer-architecture.ts docs/superpowers/specs/2026-08-03-renderer-app-modularization-master-design.md
git commit -m "test(renderer): enforce architecture boundaries"
```

### Task 5: Migrate bootstrap, prompt, encoding, and broad repository smokes

**Files:**
- Modify: `scripts/smoke-prompt-resources.ts`
- Modify: `scripts/smoke-renderer-bootstrap-resilience.ts`
- Modify: `scripts/smoke-agentic-ui-encoding.ts`
- Modify: `scripts/smoke-reranker-bundled-model.ts`
- Modify: `scripts/smoke-wiki-replacement-plan.ts`

**Interfaces:**
- Consumes `readRendererSources`, `rendererFilesContaining`, `rendererContains`, and exact AST declaration helpers.
- Removes every direct `renderer/app.ts` read from these five smokes.

- [ ] **Step 1: Migrate the bootstrap smoke to exact functions**

Replace manual `indexOf()` slicing with:

```ts
const rendererSources = readRendererSources(repoRoot);
const bootstrap = rendererFunctionSource(rendererSources, 'bootstrap');
const loadPromptResources = rendererFunctionSource(rendererSources, 'loadPromptResources');
```

Keep the existing ordering assertions against `bootstrap`. Check the missing-preload diagnostic with `rendererContains(rendererSources, 'Electron preload bridge is unavailable')`, and check `window.appApi?.getPromptResource` only inside `loadPromptResources`.

Run: `npm.cmd run smoke:renderer-bootstrap-resilience`

Expected: PASS with every original assertion retained.

- [ ] **Step 2: Make prompt hardcoding checks path-aware without concatenation**

Replace the joined `sourceText` with path/text pairs:

```ts
const checkedSources = [
  ...readRendererSources(repoRoot).entries(),
  ...[
    'src/wikiStore.ts',
    'src/contextCompactor.ts',
    'src/agentic/agenticLoop.ts',
    'src/agentic/openAiToolClient.ts',
    'src/agentic/longFormPlanner.ts',
    'src/providerServer.ts',
    'src/llmClient.ts'
  ].map((relativePath) => [relativePath, readRepoText(repoRoot, relativePath)])
];

for (const oldPromptLine of oldPromptLines) {
  for (const [relativePath, source] of checkedSources) {
    assert(!source.includes(oldPromptLine), `hardcoded prompt text remains in ${relativePath}: ${oldPromptLine}`);
  }
}
```

Run: `npm.cmd run smoke:prompt-resources`

Expected: PASS and failures now name the owning file.

- [ ] **Step 3: Make the encoding smoke scan each renderer module independently**

Use `rendererFilesContaining(rendererSources, '\uFFFD')` for the replacement character and include the returned paths in the error. Use `rendererFilesContaining()` for each required Korean banner string and require at least one path. Do not join source text.

Run: `npm.cmd run smoke:agentic-ui-encoding`

Expected: PASS.

- [ ] **Step 4: Migrate remaining expected-module renderer checks**

In `smoke-reranker-bundled-model.ts`, retain all non-renderer file reads and check `cfg.wiki.rerankAllowRemoteModels = false;` against `rendererFunctionSource(rendererSources, 'readConfigForm')`.

In `smoke-wiki-replacement-plan.ts`, retain all non-renderer reads and replace the filesystem read with:

```ts
const rendererSources = readRendererSources(root);
const appText = rendererSourceText(rendererSources, 'renderer/app.ts');
```

Its broad Wiki integration assertions remain assigned to the current expected module. Phase 5 changes those assertions to the Knowledge declarations after the implementation moves.

Run:

```powershell
npm.cmd run smoke:reranker-bundled-model
npm.cmd run smoke:wiki-replacement-plan
```

Expected: both pass.

- [ ] **Step 5: Verify direct monolith reads are gone from this group and commit**

Run:

```powershell
rg -n "readFileSync\([^\r\n]*app\.ts|read\('renderer/app\.ts'|readRepoText\([^\r\n]*renderer[^\r\n]*app\.ts" scripts/smoke-prompt-resources.ts scripts/smoke-renderer-bootstrap-resilience.ts scripts/smoke-agentic-ui-encoding.ts scripts/smoke-reranker-bundled-model.ts scripts/smoke-wiki-replacement-plan.ts
npm.cmd run build:node
```

Expected: `rg` returns no matches and `build:node` passes.

Commit:

```powershell
git add -- scripts/smoke-prompt-resources.ts scripts/smoke-renderer-bootstrap-resilience.ts scripts/smoke-agentic-ui-encoding.ts scripts/smoke-reranker-bundled-model.ts scripts/smoke-wiki-replacement-plan.ts
git commit -m "test(renderer): migrate global source smokes"
```

### Task 6: Migrate Chat model, attachment, and workspace source contracts

**Files:**
- Modify: `scripts/smoke-chat-model-sync.ts`
- Modify: `scripts/smoke-chat-text-attachments.ts`
- Modify: `scripts/smoke-workspace-ui.ts`

**Interfaces:**
- Executes VM behavior from one exact `saveAdminConfig` declaration.
- Ties attachment helpers and event assertions to exact declarations.
- Removes direct monolith reads from the three Chat/workspace smokes.

- [ ] **Step 1: Replace Chat model source ranges with exact functions**

Use:

```ts
const rendererSources = readRendererSources(repoRoot);
const saveAdminConfigSource = rendererFunctionSource(rendererSources, 'saveAdminConfig');
const refreshAdminModelCatalogSource = rendererFunctionSource(rendererSources, 'refreshAdminModelCatalog');
```

Run the overwrite prohibition only against `refreshAdminModelCatalogSource`. Feed only `saveAdminConfigSource` plus the global assignment into `vm.runInContext()`:

```ts
vm.runInContext(
  `${saveAdminConfigSource}\nglobalThis.runSaveAdminConfig = saveAdminConfig;`,
  context
);
```

Run: `npm.cmd run smoke:chat-model-sync`

Expected: PASS with the same call order JSON.

- [ ] **Step 2: Tie attachment constants and helpers to exact declarations**

Build these exact sources:

```ts
const attachmentDefinitions = rendererDeclarationSources(rendererSources, [
  'CHAT_TEXT_MIME_TYPES',
  'CHAT_ATTACHMENT_ACCEPT',
  'prepareChatTextAttachment',
  'formatTextAttachmentForPrompt',
  'buildPromptWithTextAttachments',
  'addChatAttachmentFiles',
  'chatAttachmentFilesFromClipboard',
  'isChatTextFile'
]);
const bindEventsSource = rendererFunctionSource(rendererSources, 'bindEvents');
```

Run definition assertions against `attachmentDefinitions`; run clipboard event-order assertions against `bindEventsSource`. Keep negative removed-helper checks renderer-wide with `rendererContains()` so a stale duplicate anywhere still fails.

Run: `npm.cmd run smoke:chat-attachments`

Expected: PASS.

- [ ] **Step 3: Tie the workspace scroll policy to `renderMessages`**

Inside `assertWorkspaceStreamScrollPolicy()`, read the source map and use:

```ts
const source = rendererFunctionSource(rendererSources, 'renderMessages');
```

Keep both existing regular expressions unchanged. No other CDP logic changes.

Run `npm.cmd run build:node`, then run the existing `npm.cmd run smoke:workspace-ui` with its normal CDP-enabled app fixture.

Expected: TypeScript compilation passes and the workspace smoke exits 0.

- [ ] **Step 4: Verify no direct Chat/workspace monolith read remains and commit**

Run:

```powershell
rg -n "renderer[/\\]app\.ts|renderer',\s*'app\.ts|readRepoText\('renderer',\s*'app\.ts'" scripts/smoke-chat-model-sync.ts scripts/smoke-chat-text-attachments.ts scripts/smoke-workspace-ui.ts
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:chat-attachments
```

Expected: `rg` returns no matches and both static smokes pass.

Commit:

```powershell
git add -- scripts/smoke-chat-model-sync.ts scripts/smoke-chat-text-attachments.ts scripts/smoke-workspace-ui.ts
git commit -m "test(renderer): migrate chat source contracts"
```

### Task 7: Migrate the Admin diagnostics source contract

**Files:**
- Modify: `scripts/smoke-admin-diagnostics-ui.ts`

**Interfaces:**
- Uses exact declaration ownership for Admin HTML and navigation metadata.
- Removes all adjacency-based slices from the smoke.

- [ ] **Step 1: Replace Admin function range extraction**

Read the renderer map once. Replace the current start/end searches with:

```ts
const ragSettingsBlock = rendererFunctionSource(rendererSources, 'adminRagSettingsHtml');
const vectorSettingsBlock = rendererFunctionSource(rendererSources, 'adminVectorSettingsHtml');
```

Retain every ordering assertion inside each returned function.

- [ ] **Step 2: Replace constant range extraction**

Use:

```ts
const menuBlock = rendererDeclarationSource(rendererSources, 'MENU');
const sectionsBlock = rendererDeclarationSource(rendererSources, 'ADMIN_SECTIONS');
```

Keep the existing key and ordering assertions unchanged.

- [ ] **Step 3: Classify the remaining Admin assertions by ownership**

Create explicit declaration groups for the remaining positive Admin implementation checks:

```ts
const adminPresentationSource = rendererDeclarationSources(rendererSources, [
  'normalizeAdminSection',
  'adminSubnavHtml',
  'adminCommandBarHtml',
  'adminConnectionSettingsHtml',
  'adminEndpointSettingsHtml',
  'adminTokenSettingsHtml',
  'adminSettingsFolderChevronHtml',
  'adminRagSettingsHtml',
  'adminVectorSettingsHtml',
  'adminHistoryReviewHtml',
  'adminSkillsHtml',
  'adminAgenticMcpSecretWarning',
  'adminAgenticMcpStatusHtml',
  'adminMcpMetricLine',
  'adminMcpInstalledRowHtml',
  'adminMcpManualFormHtml',
  'adminMcpManifestFormHtml',
  'adminMcpDetailsHtml',
  'adminMcpManagementHtml',
  'adminAgenticToolsHtml',
  'adminAdvancedSettingsHtml',
  'renderAdminOverview',
  'renderAdminVectorStatus',
  'renderAdminVectorProgress',
  'renderAdminHistoryReview',
  'renderViews',
  'setView'
]);

const adminActionSource = rendererDeclarationSources(rendererSources, [
  'buildAdminApiPathsFromForm',
  'readConfigForm',
  'buildModelCatalogRequestFromForm',
  'refreshAdminModelCatalog',
  'refreshAdminSkills',
  'removeAdminAgenticMcpServer',
  'buildHistoryReviewTurns',
  'bindEvents'
]);

const adminPrerequisiteSource = rendererDeclarationSources(rendererSources, [
  'mcpSearchStateLabel',
  'wikiStatCount',
  'WIKI_TAB_DEFS',
  'WIKI_TABS',
  'WIKI_DEFAULT_CATEGORIES',
  'wikiDocs',
  'wikiFolders'
]);
```

Route the function-body and ordering assertions covered by these lists to `adminPresentationSource`, `adminActionSource`, or `adminPrerequisiteSource`. Preserve the remaining cross-cutting Admin presence assertions against the exact current module:

```ts
const appModuleSource = rendererSourceText(rendererSources, 'renderer/app.ts');
```

Keep only renderer-wide removed-token prohibitions on `rendererContains()`. Phase 3 replaces `appModuleSource` for each moved assertion with its Admin declaration or final Admin module path.

- [ ] **Step 4: Run the Admin smoke and commit**

Run:

```powershell
npm.cmd run smoke:admin-diagnostics-ui
rg -n "readFileSync\([^\r\n]*renderer[^\r\n]*app\.ts|renderer',\s*'app\.ts'" scripts/smoke-admin-diagnostics-ui.ts
git diff --check
```

Expected: the smoke passes, `rg` returns no match, and the diff check is silent.

Commit:

```powershell
git add -- scripts/smoke-admin-diagnostics-ui.ts
git commit -m "test(renderer): migrate admin source contract"
```

### Task 8: Migrate the Knowledge/Wiki source contract

**Files:**
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`

**Interfaces:**
- Removes every `appText.indexOf()`/`appText.slice()` source boundary.
- Leaves non-renderer reads and the `chat-markdown-viewer.tsx` source checks unchanged.
- Uses `bindEvents` only for currently anonymous delegated event-handler bodies.

- [ ] **Step 1: Create the exact declaration sources used by the smoke**

Replace the direct `app.ts` read with `readRendererSources(repoRoot)`. Create exact variables using this mapping:

| Existing block | Exact declaration source |
|---|---|
| `workspaceSummaryBlock` | `renderStatusSummary` |
| `workspaceSidebarBlock` | `renderWorkspaceSidebar` |
| `workspaceModeBlock` | `renderWorkspaceModeUi` |
| `wikiSearchSubmitBlock` | `bindEvents` |
| `treeNodeBlock` | `renderWikiTreeNode` |
| `pageTitleBlock` | `wikiPageDisplayTitle` |
| `sourceTitleBlock` | `wikiSourceDisplayTitle` |
| `treeTitleBlock` | `wikiTreeLeafTitle` |
| `strictTreeLeafBlock` and `treeLeafBlock` | `renderWikiTreeLeaf` |
| `directDraftBlock` | `wikiDirectCreateDraftFromSource` |
| `directActionBlock` | `bindEvents` |
| `readDetailBlock` | `renderWikiReadDetail` |
| `contextBlock` | `renderWikiDocContextPanel` |
| `ragTracePreludeBlock` | `ragTraceTimingParts` |
| `renderMessagesBlock` | `renderMessages` |
| `citationAuditPreludeBlock` | `citationAuditTimingParts` |
| `materializeReviewBlock` | `renderWikiMaterializeChangeSetReview` |
| `chatCitationFilterBlock` | `usedRagCitationIds` |
| `wikiCitationPathBlock` | `wikiPathFromCitation` |
| `docDetailBlock` | `renderWikiDocDetail` |
| `rawWorkbenchBlock` and `wikiWorkbenchBlock` | `renderWikiKnowledgeWorkbench` |
| `kbPanelBlock` | `renderKbZipPanel` |
| `refreshJobsBlock` | `refreshJobs` |
| `payloadTooLargeBlock` | `isPayloadTooLargeResponse` |
| `vectorProgressBlock` | `renderAdminVectorProgress` |
| `prewarmHandlerBlock` | `prewarmAdminEmbedding` |

Use `rendererFunctionSource()` for every function row. Reuse one `bindEventsSource` variable for both anonymous handler blocks; the assertions still isolate their marker order with local `indexOf()` inside that exact declaration.

- [ ] **Step 2: Replace the combined citation source with explicit declarations**

Replace the three adjacency slices with:

```ts
const citationHelpersSource = rendererDeclarationSources(rendererSources, [
  'normalizeRagCitationId',
  'wikiPathFromCitation',
  'buildRagCitationMap'
]);
```

Keep the existing assertions against this source. The duplicate-declaration fixture from Task 2 is the required proof that none of these helpers can pass through a second stale copy.

- [ ] **Step 3: Make the remaining broad checks expected-module or renderer-wide checks**

The smoke deliberately covers cross-cutting Chat, Admin, Knowledge, jobs, and citation integration. Preserve positive `appText.includes()` and regex assertions that are not one of the Step 1/2 structural blocks against the exact current module:

```ts
const appModuleSource = rendererSourceText(rendererSources, 'renderer/app.ts');
```

Rename those uses from `appText` to `appModuleSource`. This cannot pass from a duplicate placed in another renderer file. The owning phases must replace this expected monolith path with an exact declaration or feature path as they move the asserted code. Run renderer-wide negative checks, such as a removed legacy token that must exist nowhere, by iterating `rendererFilesContaining()` and requiring an empty path list.

- [ ] **Step 4: Preserve non-renderer and Markdown viewer checks**

Keep the existing `src/ipc.ts`, `preload.ts`, CSS, worker, JSON payload, and `renderer/chat-markdown-viewer.tsx` reads byte-for-byte. Keep its `MARKDOWN_HTML_SANITIZE_SCHEMA` and `MessageCardBase` range checks local to that unchanged TSX file because the file is built separately and is outside the `renderer/app.ts` modularization.

- [ ] **Step 5: Run the Knowledge smoke and commit**

Run:

```powershell
npm.cmd run smoke:knowledge-wiki-ui
rg -n "readFileSync\([^\r\n]*renderer[^\r\n]*app\.ts|appText\.(indexOf|slice|includes)" scripts/smoke-knowledge-wiki-ui.ts
git diff --check
```

Expected: the smoke passes; `rg` finds neither a direct monolith read nor an `appText` range/presence assumption; diff check is silent.

Commit:

```powershell
git add -- scripts/smoke-knowledge-wiki-ui.ts
git commit -m "test(renderer): migrate knowledge source contract"
```

### Task 9: Migrate Agentic source contracts and close the Phase 1 gate

**Files:**
- Modify: `scripts/smoke-agentic-entry-contract.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`

**Interfaces:**
- Replaces every Agentic adjacency slice with exact declaration lookup.
- Leaves `src/agentic/*`, preload, IPC, and HTML reads unchanged.
- Completes the no-direct-monolith-read gate for source smokes.

- [ ] **Step 1: Make the Agentic entry contract declaration-aware**

Replace its renderer aggregate with:

```ts
const rendererSources = readRendererSources(rootDir);
const renderer = rendererDeclarationSources(rendererSources, [
  'VIEW_META',
  'MENU',
  'state',
  'renderAgenticView',
  'mergeAgenticFinalEventList',
  'startAgenticRun',
  'decideAgenticApproval'
]);
```

Retain every existing renderer regex against this explicit source. Keep preload, IPC, and HTML checks on their current files.

- [ ] **Step 2: Replace single-function workspace slices**

Use `rendererFunctionSource()` for these existing source variables:

```text
answerViewerSource                    renderAgenticAnswerViewer
renderMessagesSource                  renderAgenticMessages
liveMessagesSource                    renderAgenticLiveMessages
conversationRunSource                 renderAgenticConversationRun
streamHandlerSource                   handleAgenticStream
chatStreamHandlerSource               handleChatStream
appendRunEventSource                  appendAgenticRunEvent
transcriptSegmentsSource              agenticRunTranscriptSegments
agenticEventNeedsTranscriptRenderSource agenticEventNeedsTranscriptRender
decideApprovalSource                  decideAgenticApproval
approvalRowsSource                    agenticApprovalRowsForRun
viewSource                            renderAgenticView
runListSource                         renderAgenticRunList
startRunSource                        startAgenticRun
cancelRunSource                       cancelAgenticRun
refreshRunsSource                     refreshAgenticRuns
startNewConversationSource            startNewAgenticConversation
conversationRunsSource               agenticConversationRuns
bindEventsSource                      bindEvents
```

The assertions may still use `indexOf()` inside one exact function to verify operation order. Remove only the cross-declaration boundary searches.

Replace the existing regex count over the whole `app` string for `agenticEventLabel` with `rendererFunctionSource(rendererSources, 'agenticEventLabel')`; exact lookup already fails on zero or multiple implementations. After this step there is no aggregate `app` variable.

- [ ] **Step 3: Replace the two intentional multi-helper ranges with named declaration lists**

Use:

```ts
const liveAppendSource = rendererDeclarationSources(rendererSources, [
  'prepareAgenticLivePlainHost',
  'agenticLiveTextNode',
  'agenticTrailingNewlineCount',
  'appendAgenticLiveAssistantText',
  'appendAgenticLiveReasoningText',
  'scheduleAgenticLivePostMutation',
  'appendAgenticLiveOutput',
  'appendAgenticLiveThinking'
]);

const finalReplayBufferSource = rendererDeclarationSources(rendererSources, [
  'appendAgenticFinalReplayChunk',
  'takeAgenticFinalReplayText',
  'clearAgenticFinalReplay'
]);
```

Do not add adjacent helpers implicitly; the two lists above are the complete multi-declaration inputs for this smoke.

- [ ] **Step 4: Run all affected Agentic static contracts**

Run:

```powershell
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-ui-encoding
```

Expected: all three pass with their existing check counts and behavior assertions.

- [ ] **Step 5: Prove no source smoke reads the monolith directly**

Run:

```powershell
rg -n "readFileSync\([^\r\n]*app\.ts|read\('renderer/app\.ts'|readRepoText\([^\r\n]*renderer[^\r\n]*app\.ts" scripts/smoke-*.ts
```

Expected: no result. References to the path in `scripts/build-renderer.ts`, fixture strings, architecture allowlists, or sole-entry assertions are permitted; direct smoke reads are not.

- [ ] **Step 6: Run the complete targeted Phase 1 matrix**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:prompt-resources
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-ui-encoding
npm.cmd run smoke:reranker-bundled-model
npm.cmd run smoke:wiki-replacement-plan
```

Expected: every command exits 0. Run `npm.cmd run smoke:workspace-ui` separately against the normal CDP-enabled app fixture because it is not part of `smoke:all`.

- [ ] **Step 7: Run the full phase gate and verify scope**

Run:

```powershell
npm.cmd run smoke:all
git diff --check
git diff --name-only 1090e70 -- renderer
git status --short
```

Expected:

- `smoke:all` prints its final success JSON.
- `git diff --check` is silent.
- `git diff --name-only 1090e70 -- renderer` prints nothing, proving Phase 1 moved no production renderer code.
- Status contains only the approved scripts/docs/package changes and no generated `build/`, `dist/`, or unrelated files.

- [ ] **Step 8: Commit the Agentic migration and verified Phase 1 gate**

```powershell
git add -- scripts/smoke-agentic-entry-contract.ts scripts/smoke-agentic-workspace-ui.ts
git commit -m "test(renderer): migrate agentic source contracts"
```

After the commit, rerun:

```powershell
git status --short --branch
npm.cmd run smoke:renderer-architecture
```

Expected: clean worktree, branch ahead only by the intentional Phase 1 commits, and the architecture smoke passes. Stop here. Do not begin Phase 2 until its current-state spec and implementation plan are separately approved.
