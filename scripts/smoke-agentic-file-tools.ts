/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { executeToolCalls } = require('../src/agentic/runtime/toolExecutor');
const { decideApproval, listPendingApprovals } = require('../src/agentic/approvalStore');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

async function expectReject(promise, code) {
  try {
    await promise;
  } catch (err) {
    assert(String(err.message || '').includes(code), `expected ${code}, got ${err.message}`);
    return;
  }
  throw new Error(`expected rejection ${code}`);
}

function writeZip(filePath, entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const nameBuf = Buffer.from(String(name), 'utf8');
    const data = Buffer.from(String(text), 'utf8');
    const local = Buffer.alloc(30 + nameBuf.length + data.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    data.copy(local, 30 + nameBuf.length);
    locals.push(local);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralOffset = offset;
  const centralSize = centrals.reduce((sum, chunk) => sum + chunk.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(centrals.length, 8);
  eocd.writeUInt16LE(centrals.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  eocd.writeUInt16LE(0, 20);
  fs.writeFileSync(filePath, Buffer.concat([...locals, ...centrals, eocd]));
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-file-tools-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'note.txt'), 'alpha file tool target\nsecond line context\nthird line context\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'src', '구역.md'), '## 운영 구역 01\n첫 설명\n## 운영 구역 02\n둘째 설명\n## 운영 구역 03\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'large.txt'), Array.from({ length: 40 }, (_row, index) => `line-${index + 1}`).join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'notebook.ipynb'), JSON.stringify({
    cells: [
      { cell_type: 'markdown', source: ['# Notebook Report\n', 'Important extracted notebook evidence.\n'] },
      { cell_type: 'code', source: ['print("hello")\n'] }
    ]
  }), 'utf8');
  writeZip(path.join(workspaceRoot, 'src', 'sample.docx'), {
    'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Docx Evidence Text</w:t></w:r></w:p></w:body></w:document>'
  });
  writeZip(path.join(workspaceRoot, 'src', 'sample.xlsx'), {
    'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Xlsx Evidence Text</t></is></c></row></sheetData></worksheet>'
  });
  fs.writeFileSync(path.join(workspaceRoot, '.env'), 'TOKEN=secret\n', 'utf8');
  fs.mkdirSync(path.join(workspaceRoot, 'build'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'build', 'search-secret.txt'), 'DENIED_SEARCH_SENTINEL\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'binary.bin'), Buffer.from([0, 1, 2, 0, 255]));
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const baseContext = {
    workspaceId: workspace.id,
    workspaceRoot: workspace.root,
    policy: workspace.policy,
    policyHash: workspace.policyHash
  };

  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'file-tools-smoke',
    workspaceContext: baseContext,
    toolsets: ['files']
  });
  assert(registry.names().includes('read_file'), 'files toolset should expose read_file');
  assert(registry.names().includes('read_tool_result'), 'files toolset should expose read_tool_result');
  const read = await registry.execute('read_file', { path: 'src/note.txt' });
  assert(read.content.includes('alpha file tool target'), 'read_file should read workspace file');
  const notebook = await registry.execute('read_file', { path: 'src/notebook.ipynb', offset: 1, limit: 20 });
  assert(notebook.extracted === true && notebook.content.includes('Notebook Report'), 'read_file should extract readable notebook text');
  const docx = await registry.execute('read_file', { path: 'src/sample.docx', offset: 1, limit: 20 });
  assert(docx.extracted === true && docx.content.includes('Docx Evidence Text'), 'read_file should extract readable DOCX text');
  const xlsx = await registry.execute('read_file', { path: 'src/sample.xlsx', offset: 1, limit: 20 });
  assert(xlsx.extracted === true && xlsx.content.includes('Xlsx Evidence Text'), 'read_file should extract readable XLSX text');
  const paged = await registry.execute('read_file', { path: 'src/large.txt', offset: 10, limit: 15 });
  assert(paged.content.includes('10|line-10') && paged.content.includes('24|line-24'), 'read_file line offset/limit pagination mismatch');
  assert(paged.truncated === true && paged.nextOffset === 25, 'read_file should report next line offset when truncated');
  await registry.execute('read_file', { path: 'src/large.txt', offset: 1, limit: 5 });
  await registry.execute('read_file', { path: 'src/large.txt', offset: 1, limit: 5 });
  const blockedRepeat = await registry.execute('read_file', { path: 'src/large.txt', offset: 1, limit: 5 });
  assert(blockedRepeat.ok === true && blockedRepeat.sourceEvidence, 'read_file must allow exact restoration after history eviction; the runtime guards active-context repetition');
  const search = await registry.execute('search_files', { query: 'file tool', glob: 'src/*.txt', contextLines: 1, limit: 5 });
  assert(search.results.some((row) => row.path === 'src/note.txt'), 'search_files should find workspace file');
  assert(search.results[0].line >= 1, 'search_files should include line numbers');
  const singleFileSearch = await registry.execute('search_files', { query: 'file tool', path: 'src/note.txt', limit: 5 });
  assert(singleFileSearch.results.some(row => row.path === 'src/note.txt' && row.line === 1), 'search_files must search a file path, not treat it as a directory');
  const firstMatches = await registry.execute('search_files', { query: '## 운영 구역', path: 'src/구역.md', context: 1, limit: 2 });
  assert(firstMatches.results.length === 2 && firstMatches.results[1].line === 3 && firstMatches.results[1].snippet.includes('둘째 설명'), 'single-file search must return each matching line with context');
  assert(firstMatches.truncated && firstMatches.nextOffset === 2, 'single-file search must expose the next match page');
  const lastMatches = await registry.execute('search_files', { query: '## 운영 구역', path: 'src/구역.md', offset: firstMatches.nextOffset, limit: 2 });
  assert(lastMatches.results.length === 1 && lastMatches.results[0].line === 5 && !lastMatches.truncated && lastMatches.nextOffset === null, 'match paging must not duplicate or omit lines');
  const excludedFile = await registry.execute('search_files', { query: '운영', path: 'src/구역.md', glob: '*.txt' });
  assert(!excludedFile.results.length, 'single-file search must respect a nonmatching glob');
  const patternOnlySearch = await executeToolCalls(registry, [
    { id: 'call_pattern_search', name: 'search_files', arguments: { pattern: 'file tool', fileGlob: 'src/*.txt', context_lines: 1, limit: 5 } }
  ], { dataRoot });
  assert(patternOnlySearch.results[0].ok === true, `search_files pattern alias should pass preflight: ${patternOnlySearch.results[0].error}`);
  assert(patternOnlySearch.results[0].output.results.some((row) => row.path === 'src/note.txt'), 'search_files pattern alias should find workspace file');
  const deniedContentSearch = await registry.execute('search_files', { query: 'DENIED_SEARCH_SENTINEL', limit: 20 });
  assert(deniedContentSearch.results.length === 0, 'search_files content search must filter policy-denied paths');
  const deniedFileSearch = await registry.execute('search_files', { query: 'search-secret', target: 'files', limit: 20 });
  assert(deniedFileSearch.results.length === 0, 'search_files filename search must filter policy-denied paths');
  const rawReadCall = await executeToolCalls(registry, [
    { id: 'call_raw_read', function: { name: 'read_file', arguments: '{"path":"src/note.txt","offset":1,"limit":2}' } }
  ], { dataRoot });
  assert(rawReadCall.results[0].ok === true, `raw read_file JSON arguments should pass preflight: ${rawReadCall.results[0].error}`);
  assert(rawReadCall.results[0].output.content.includes('1|alpha file tool target'), 'raw read_file JSON arguments should execute');
  await expectReject(registry.execute('read_file', { path: '../outside.txt' }), 'workspace_path_escape');
  await expectReject(registry.execute('read_file', { path: '.env' }), 'path_not_allowed:read');
  await expectReject(registry.execute('read_file', { path: 'binary.bin' }), 'binary_file_not_readable');

  const pending = await registry.execute('write_file', { path: 'src/new.txt', content: 'new content\n' });
  assert(pending.approval_required === true, 'write_file should request approval by default');
  assert(!fs.existsSync(path.join(workspaceRoot, 'src', 'new.txt')), 'approval-gated write should not modify file');
  assert(listPendingApprovals(dataRoot, workspace.id).some((row) => row.id === pending.approvalId), 'pending approval should be stored');
  const approved = await decideApproval(dataRoot, pending.approvalId, { approved: true, decidedBy: 'smoke' });
  assert(approved.decision?.execution?.ok === true, 'approved write should execute stored replay operation');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'new.txt'), 'utf8') === 'new content\n', 'approved write content mismatch');

  fs.writeFileSync(path.join(workspaceRoot, 'src', 'approval-jsx.tsx'), 'export function ApprovalPanel() {\n  return <button aria-label={`Open ${label}`}>{label ?? \"Untitled\"}</button>;\n}\n', 'utf8');
  const approvalJsxRead = await registry.execute('read_file', { path: 'src/approval-jsx.tsx', offset: 1, limit: 20 });
  const pendingPatch = await registry.execute('patch', {
    path: 'src/approval-jsx.tsx',
    old_string: `\`\`\`tsx\n${approvalJsxRead.content}\n\`\`\``,
    new_string: 'export function ApprovalPanel() {\n  return <button data-fixed="approval">Approved</button>;\n}\n'
  });
  assert(pendingPatch.approval_required === true, 'patch should request approval by default');
  const approvedPatch = await decideApproval(dataRoot, pendingPatch.approvalId, { approved: true, decidedBy: 'smoke' });
  assert(approvedPatch.decision?.execution?.ok === true, 'approved patch should execute stored replay operation');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'approval-jsx.tsx'), 'utf8').includes('data-fixed="approval"'), 'approved JSX patch content mismatch');

  fs.writeFileSync(path.join(workspaceRoot, 'src', 'approval-camel.txt'), 'camel approval target\n', 'utf8');
  const pendingCamelPatch = await registry.execute('patch', {
    path: 'src/approval-camel.txt',
    oldString: 'camel approval target',
    newString: 'camel approval fixed'
  });
  assert(pendingCamelPatch.approval_required === true, 'camelCase patch should request approval by default');
  const approvedCamelPatch = await decideApproval(dataRoot, pendingCamelPatch.approvalId, { approved: true, decidedBy: 'smoke' });
  assert(approvedCamelPatch.decision?.execution?.ok === true, 'approved camelCase patch should execute stored replay operation');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'approval-camel.txt'), 'utf8').includes('camel approval fixed'), 'approved camelCase patch content mismatch');

  const adminAllowRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'file-tools-smoke',
    workspaceContext: baseContext,
    toolsets: ['files'],
    agenticConfig: {
      approvals: { alwaysAllow: true }
    }
  });
  const adminAllowed = await adminAllowRegistry.execute('write_file', { path: 'src/admin-allow.txt', content: 'admin allow\n' });
  assert(adminAllowed.ok === true, 'admin alwaysAllow should execute write_file even when workspace writeMode is ask');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'admin-allow.txt'), 'utf8') === 'admin allow\n', 'admin alwaysAllow write content mismatch');

  const allowRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'file-tools-smoke',
    workspaceContext: {
      ...baseContext,
      policy: { ...workspace.policy, writeMode: 'allow' }
    },
    toolsets: ['files']
  });
  const written = await allowRegistry.execute('write_file', { path: 'src/new.txt', content: 'new content\n' });
  assert(written.ok === true, 'write_file should write when policy allows');
  const patched = await allowRegistry.execute('patch', { path: 'src/new.txt', find: 'new', replace: 'patched' });
  assert(patched.ok === true, 'patch should patch when policy allows');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'new.txt'), 'utf8').includes('patched content'), 'patched file content mismatch');
  const multiPatched = await allowRegistry.execute('patch', {
    path: 'src/new.txt',
    patches: [{ find: 'patched', replace: 'multi' }]
  });
  assert(multiPatched.ok === true && multiPatched.replacements === 1, 'patch should support patches array');

  fs.writeFileSync(path.join(workspaceRoot, 'src', 'camel.txt'), 'camel direct target\n', 'utf8');
  const camelHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(workspaceRoot, 'src', 'camel.txt'))).digest('hex');
  const camelPatched = await executeToolCalls(allowRegistry, [
    {
      id: 'call_camel_patch',
      name: 'patch',
      arguments: {
        path: 'src/camel.txt',
        expected_hash: camelHash,
        oldString: 'camel direct target',
        newString: 'camel direct fixed'
      }
    }
  ], { dataRoot });
  assert(camelPatched.results[0].ok === true, `camelCase patch aliases should pass preflight: ${camelPatched.results[0].error}`);
  assert(camelPatched.results[0].output.verified === true, 'camelCase patch should verify written content');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'camel.txt'), 'utf8').includes('camel direct fixed'), 'camelCase patch alias content mismatch');

  fs.writeFileSync(path.join(workspaceRoot, 'src', 'numbered.txt'), 'first numbered line\nsecond numbered line\nthird numbered line\n', 'utf8');
  const numberedRead = await allowRegistry.execute('read_file', { path: 'src/numbered.txt', offset: 1, limit: 3 });
  const numberedPatched = await allowRegistry.execute('patch', {
    path: 'src/numbered.txt',
    old_string: numberedRead.content,
    new_string: 'numbered replacement'
  });
  assert(numberedPatched.ok === true && numberedPatched.strategies.some((row) => String(row).startsWith('line_numbers:')), 'patch should tolerate read_file line-numbered old_string');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'numbered.txt'), 'utf8') === 'numbered replacement\n', 'line-numbered patch content mismatch');

  const longLines = Array.from({ length: 120 }, (_row, index) => `  long multiline item ${index + 1}`);
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'long-multiline.txt'), `${longLines.join('\n')}\n`, 'utf8');
  const longPatched = await allowRegistry.execute('patch', {
    path: 'src/long-multiline.txt',
    old_string: longLines.map((line) => line.trim()).join('\n'),
    new_string: 'long multiline replacement'
  });
  assert(longPatched.ok === true && longPatched.strategies.includes('indentation'), 'patch should fuzzy-match long multiline old_string beyond 80 lines');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'long-multiline.txt'), 'utf8') === 'long multiline replacement\n', 'long multiline patch content mismatch');

  const jsxBlock = [
    'export function ComplexPanel({ item, onOpen }) {',
    '  const label = item.title ?? "Untitled";',
    '  return (',
    '    <section className="panel" data-kind={item.enabled ? `kind-${item.kind}` : \'empty\'}>',
    '      <button',
    '        type="button"',
    '        aria-label={`Open ${label}`}',
    '        onClick={() => onOpen?.({ id: item.id, title: label, path: item.path ?? "" })}',
    '      >',
    '        <span>{label.includes("|") ? label : `${label} | ${item.id}`}</span>',
    '        <span>{`$${item.price?.toFixed(2) ?? \'0.00\'}`}</span>',
    '      </button>',
    '    </section>',
    '  );',
    '}',
    ''
  ].join('\n');
  const jsxPath = path.join(workspaceRoot, 'src', 'complex-panel.tsx');
  fs.writeFileSync(jsxPath, jsxBlock, 'utf8');
  const jsxRead = await allowRegistry.execute('read_file', { path: 'src/complex-panel.tsx', offset: 1, limit: 80 });
  const fencedNumberedPatch = await allowRegistry.execute('patch', {
    path: 'src/complex-panel.tsx',
    old_string: `\`\`\`tsx title="ComplexPanel"\n${jsxRead.content}\n\`\`\``,
    new_string: 'export function ComplexPanel() {\n  return <section data-fixed="fenced-numbered" />;\n}\n'
  });
  assert(fencedNumberedPatch.ok === true && fencedNumberedPatch.strategies.some((row) => String(row).startsWith('code_fence_line_numbers:')), 'patch should tolerate fenced read_file JSX old_string');
  assert(fs.readFileSync(jsxPath, 'utf8').includes('data-fixed="fenced-numbered"'), 'fenced numbered JSX patch mismatch');

  fs.writeFileSync(jsxPath, jsxBlock, 'utf8');
  const htmlEntityOldString = jsxBlock
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('`', '&#96;');
  const htmlPatched = await allowRegistry.execute('patch', {
    path: 'src/complex-panel.tsx',
    old_string: htmlEntityOldString,
    new_string: 'export function ComplexPanel() {\n  return <section data-fixed="html-entities" />;\n}\n'
  });
  assert(htmlPatched.ok === true && htmlPatched.strategies.includes('html_entities:exact'), 'patch should decode HTML-entity JSX old_string fallback');
  assert(fs.readFileSync(jsxPath, 'utf8').includes('data-fixed="html-entities"'), 'HTML entity JSX patch mismatch');

  fs.writeFileSync(jsxPath, jsxBlock, 'utf8');
  const jsonStringPatched = await allowRegistry.execute('patch', {
    path: 'src/complex-panel.tsx',
    old_string: JSON.stringify(jsxRead.content),
    new_string: 'export function ComplexPanel() {\n  return <section data-fixed="json-string" />;\n}\n'
  });
  assert(jsonStringPatched.ok === true && jsonStringPatched.strategies.some((row) => String(row).startsWith('json_string_line_numbers:')), 'patch should tolerate JSON string read_file JSX old_string');
  assert(fs.readFileSync(jsxPath, 'utf8').includes('data-fixed="json-string"'), 'JSON string JSX patch mismatch');

  fs.writeFileSync(jsxPath, jsxBlock, 'utf8');
  const jsonContentPatched = await allowRegistry.execute('patch', {
    path: 'src/complex-panel.tsx',
    old_string: JSON.stringify({ ok: true, content: jsxRead.content }),
    new_string: 'export function ComplexPanel() {\n  return <section data-fixed="json-content" />;\n}\n'
  });
  assert(jsonContentPatched.ok === true && jsonContentPatched.strategies.some((row) => String(row).startsWith('json_content_line_numbers:')), 'patch should tolerate JSON content read_file JSX old_string');
  assert(fs.readFileSync(jsxPath, 'utf8').includes('data-fixed="json-content"'), 'JSON content JSX patch mismatch');

  const repeatedJsxLine = '        <span>{label.includes("|") ? label : `${label} | ${item.id}`}</span>';
  fs.writeFileSync(jsxPath, `${repeatedJsxLine}\n${repeatedJsxLine}\n`, 'utf8');
  const replaceAllPatched = await allowRegistry.execute('patch', {
    path: 'src/complex-panel.tsx',
    old_string: `77|${repeatedJsxLine}`,
    new_string: '        <span data-fixed="replace-all">{label}</span>',
    replace_all: true
  });
  assert(replaceAllPatched.ok === true && replaceAllPatched.replacements === 2 && replaceAllPatched.strategies.includes('line_numbers:exact_all'), 'replace_all should use normalized JSX old_string candidates');
  assert((fs.readFileSync(jsxPath, 'utf8').match(/data-fixed="replace-all"/g) || []).length === 2, 'replace_all JSX patch mismatch');

  let diagnosticMessage = '';
  try {
    await allowRegistry.execute('patch', {
      path: 'src/complex-panel.tsx',
      old_string: '```tsx\n77|<missing>...\n```',
      new_string: 'missing'
    });
  } catch (err) {
    diagnosticMessage = String(err.message || '');
  }
  assert(diagnosticMessage.includes('patch_old_string_not_found'), 'patch miss should keep stable not_found code');
  assert(diagnosticMessage.includes('code_fence') && diagnosticMessage.includes('read_file_line_numbers') && diagnosticMessage.includes('possibly_truncated'), 'patch miss should include actionable old_string shape hints');

  console.log(JSON.stringify({ ok: true, approvals: listPendingApprovals(dataRoot, workspace.id).length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
