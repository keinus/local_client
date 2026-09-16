/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  imagePathCandidatesFromText,
  extractImageArtifactCandidates,
  inspectAgenticImageArtifact,
  publicAgenticImageArtifact,
  agenticImageArtifactDataUrl
} = require('../src/agentic/imageArtifacts');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { createFileTools } = require('../src/agentic/tools/fileTools');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function expectThrow(fn, expectedMessage) {
  let message = '';
  try {
    fn();
  } catch (err) {
    message = String(err?.message || err || '');
  }
  assert(message.includes(expectedMessage), `expected ${expectedMessage}, received ${message || 'no error'}`);
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-image-artifacts-'));
  const workspaceRoot = path.join(tempRoot, 'workspace');
  const outputDir = path.join(workspaceRoot, 'output');
  const imagePath = path.join(outputDir, 'capture.png');
  const outsidePath = path.join(tempRoot, 'outside.png');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const policy = {
    readRoots: ['.'],
    denyPatterns: [],
    allowSymlinks: false,
    secrets: { denyPatterns: [] }
  };
  try {
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(imagePath, png);
    fs.writeFileSync(outsidePath, png);

    const structured = extractImageArtifactCandidates({
      output: { ok: true, screenshotPaths: ['output/capture.png'] }
    });
    assert(structured.some((row) => row.path === 'output/capture.png' && row.confidence === 'high'), 'structured screenshot path was not detected');

    const terminalJson = imagePathCandidatesFromText(JSON.stringify({ path: 'output/capture.png' }));
    assert(terminalJson.some((row) => row.path === 'output/capture.png'), 'JSON console path was not detected');
    const terminalLine = imagePathCandidatesFromText('Screenshot saved to output/capture.png');
    assert(terminalLine.some((row) => row.path === 'output/capture.png'), 'labelled console path was not detected');

    const inspected = inspectAgenticImageArtifact({
      workspaceRoot,
      workspaceId: 'workspace-one',
      policy,
      path: 'output/capture.png'
    });
    assert(inspected.mimeType === 'image/png', 'PNG magic detection failed');
    assert(inspected.relativePath === 'output/capture.png', 'artifact path must be workspace-relative');
    assert(inspected.buffer.equals(png), 'artifact bytes changed while resolving');
    assert(agenticImageArtifactDataUrl(inspected).startsWith('data:image/png;base64,'), 'artifact data URL is invalid');
    const publicArtifact = publicAgenticImageArtifact(inspected);
    assert(!Object.hasOwn(publicArtifact, 'absolutePath') && !Object.hasOwn(publicArtifact, 'buffer'), 'public artifact leaked private file data');

    expectThrow(() => inspectAgenticImageArtifact({
      workspaceRoot,
      workspaceId: 'workspace-one',
      policy,
      path: outsidePath
    }), 'workspace_path_escape');
    fs.writeFileSync(path.join(outputDir, 'fake.png'), 'not an image', 'utf8');
    expectThrow(() => inspectAgenticImageArtifact({
      workspaceRoot,
      workspaceId: 'workspace-one',
      policy,
      path: 'output/fake.png'
    }), 'image_artifact_unsupported_format');
    expectThrow(() => inspectAgenticImageArtifact({
      workspaceRoot,
      workspaceId: 'workspace-one',
      policy,
      path: 'output/capture.png',
      maxBytes: 8
    }), 'image_artifact_size_not_allowed');

    const events = [];
    const runtime = new PrivateAgentRuntime({
      workspaceContext: {
        workspaceId: 'workspace-one',
        workspaceRoot,
        policy
      },
      onEvent: (event) => events.push(event)
    });
    const call = {
      id: 'terminal-image-one',
      name: 'terminal',
      arguments: { command: 'capture screenshot' }
    };
    const output = { ok: true, stdout: JSON.stringify({ path: 'output/capture.png' }) };
    const emitted = runtime.emitImageArtifactsForToolResult(call, output, 3, { startedAt: Date.now() - 1000 });
    assert(emitted.length === 1, 'runtime did not emit a verified image artifact');
    assert(events.length === 1 && events[0].type === 'artifact_created', 'runtime artifact event contract changed');
    assert(events[0].step === 3 && events[0].callId === 'terminal-image-one', 'runtime artifact event lost tool context');
    assert(events[0].output.artifact.relativePath === 'output/capture.png', 'runtime artifact event lost relative path');
    assert(!events[0].output.artifact.dataUrl && !events[0].output.artifact.absolutePath, 'runtime event must not persist image bytes or absolute paths');
    assert(runtime.emitImageArtifactsForToolResult(call, output, 3, { startedAt: Date.now() - 1000 }).length === 0, 'runtime artifact deduplication failed');

    const existingImagePath = path.join(outputDir, 'existing.png');
    fs.writeFileSync(existingImagePath, png);
    const oldTime = new Date(Date.now() - 24 * 60 * 60 * 1000);
    fs.utimesSync(existingImagePath, oldTime, oldTime);
    const markdown = '# Document\n\n![Existing diagram](output/existing.png)\n';
    fs.writeFileSync(path.join(workspaceRoot, 'document.md'), markdown, 'utf8');
    const workspaceContext = { workspaceId: 'workspace-one', workspaceRoot, policy };
    const fileTools = createFileTools(workspaceContext);
    const readOutput = await fileTools.read_file.execute({ path: 'document.md' });
    const searchOutput = await fileTools.search_files.execute({ query: 'Existing diagram', glob: '*.md' });
    assert(readOutput.ok === true && readOutput.content.includes('output/existing.png'), 'markdown read fixture did not return its image reference');
    assert(searchOutput.ok === true && JSON.stringify(searchOutput).includes('output/existing.png'), 'markdown search fixture did not return its image reference');

    function collect(tool, result, entry = null) {
      const collectedEvents = [];
      const collector = new PrivateAgentRuntime({ workspaceContext, onEvent: (event) => collectedEvents.push(event) });
      collector.registry = { getEntry: () => entry };
      const artifacts = collector.emitImageArtifactsForToolResult({ name: tool, id: `image-${tool}` }, result, 1, { startedAt: Date.now() });
      assert(collectedEvents.length === artifacts.length, 'artifact event and return counts diverged');
      return artifacts;
    }

    assert(collect('read_file', readOutput).length === 0, 'reading markdown must not publish its existing images');
    assert(collect('search_files', searchOutput).length === 0, 'searching markdown must not publish its existing images');
    assert(collect('terminal', { ok: true, stdout: markdown }).length === 0, 'terminal markdown references must not bypass image freshness checks');
    assert(collect('terminal', { ok: true, stdout: JSON.stringify({ content: markdown }) }).length === 0, 'JSON-wrapped markdown references must not bypass image freshness checks');
    assert(collect('terminal', { ok: true, stdout: '[Existing diagram](output/existing.png)' }).length === 0, 'ordinary markdown links must not publish old images');

    const freshTime = new Date();
    fs.utimesSync(existingImagePath, freshTime, freshTime);
    assert(collect('read_file', readOutput).length === 0, 'reading markdown must not publish recently modified image references either');
    assert(collect('search_files', searchOutput).length === 0, 'searching markdown must not publish recently modified image references either');
    assert(collect('session_search', { ok: true, content: markdown }, { readOnly: true }).length === 0, 'read-only tool results must not publish referenced images');
    const continuation = new PrivateAgentRuntime({ workspaceContext });
    const readCall = { name: 'read_file', id: 'read-markdown' };
    for (let turn = 0; turn < 2; turn += 1) {
      continuation.resetTurnLocalWorkState();
      assert(continuation.emitImageArtifactsForToolResult(readCall, readOutput, 1, { startedAt: Date.now() }).length === 0, 'follow-up markdown reads must not republish image references');
    }

    const captureTime = new Date();
    fs.utimesSync(imagePath, captureTime, captureTime);
    assert(collect('terminal', { ok: true, stdout: '![New capture](output/capture.png)' }).length === 1, 'new terminal-generated images reported as markdown must remain visible');
    assert(collect('terminal', { ok: true, stdout: 'Screenshot saved to output/capture.png' }).length === 1, 'new terminal-generated images reported as plain text must remain visible');
    fs.utimesSync(existingImagePath, oldTime, oldTime);
    assert(collect('mcp_capture', { ok: true, screenshotPaths: ['output/existing.png'] }, { readOnly: true, metadata: { mcp: { readOnly: true } } }).length === 1, 'explicit MCP screenshot artifacts must remain visible even for read-only tools');
    assert(collect('mcp_capture', { ok: false, screenshotPaths: ['output/capture.png'] }).length === 0, 'failed tools must not publish image artifacts');

    console.log('SMOKE PASS: generated image previews are preserved, document references are excluded across turns, and verified artifacts remain scoped without persisted image bytes');
  } finally {
    const resolvedTempRoot = path.resolve(tempRoot);
    const resolvedOsTemp = path.resolve(os.tmpdir());
    if (resolvedTempRoot.startsWith(`${resolvedOsTemp}${path.sep}`) && path.basename(resolvedTempRoot).startsWith('agentic-image-artifacts-')) {
      fs.rmSync(resolvedTempRoot, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.stack || err}`);
  process.exitCode = 1;
});
