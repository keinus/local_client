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

function main() {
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

    console.log('SMOKE PASS: agentic image artifacts are detected, verified, scoped, and emitted without persisted image bytes');
  } finally {
    const resolvedTempRoot = path.resolve(tempRoot);
    const resolvedOsTemp = path.resolve(os.tmpdir());
    if (resolvedTempRoot.startsWith(`${resolvedOsTemp}${path.sep}`) && path.basename(resolvedTempRoot).startsWith('agentic-image-artifacts-')) {
      fs.rmSync(resolvedTempRoot, { recursive: true, force: true });
    }
  }
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.stack || err}`);
  process.exitCode = 1;
}
