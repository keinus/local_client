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
    const { createCodexEventProjection } = require('../src/agentic/codexEvents');
    const projection = createCodexEventProjection((event) => events.push(event), { workspaceRoot, workspaceId: 'workspace-one', policy });
    const item = { type: 'commandExecution', id: 'image-tool', status: 'completed', exitCode: 0,
      aggregatedOutput: 'Screenshot saved to output/capture.png' };
    projection.accept('item/completed', { item });
    projection.accept('item/completed', { item });
    const artifacts = events.filter((event) => event.type === 'artifact_created');
    assert(artifacts.length === 1, 'native output must project an image artifact once');
    assert(artifacts[0].output.artifact.relativePath === 'output/capture.png', 'native artifact must preserve the UI path');
    projection.accept('turn/plan/updated', { plan: [{ step: 'Inspect project', status: 'completed' }, { step: 'Implement change', status: 'inProgress' }] });
    const plan = events.find((event) => event.type === 'todo_snapshot');
    assert(plan?.output.todos[0].content === 'Inspect project', 'native plan must retain the UI todo content');
    assert(plan?.output.todos[1].status === 'in_progress', 'native plan must map Codex status names');
    console.log('PASS: native image artifact projection, deduplication, containment, byte loading and plan events');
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
