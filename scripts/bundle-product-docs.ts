const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { buffer } = require('node:stream/consumers');
const { ZipFile } = require('yazl');

const productDocs = [
  'README.md', 'manual.md', 'prd.md', 'spec.md', 'rag.md', 'mcp_prd.md',
  'docs/README.md', 'docs/runtime-reference.md', 'docs/testing.md',
  'docs/agentic-codex-runtime.md', 'docs/agentic-context-policy.md', 'docs/agentic-local-verification.md',
  'docs/agentic-qwen-runtime.md', 'docs/knowledge-composition-simple.md',
  'docs/knowledge-composition-v3.md', 'docs/search-benchmark.md'
];
const productDocsArchive = 'build/resources/private-archive-docs.zip';

async function beforePack({ packager }: { packager: { projectDir: string } }) {
  const rootDir = packager.projectDir;
  const documents = await Promise.all(productDocs.map((file) => fs.readFile(path.join(rootDir, file))));
  const zip = new ZipFile();
  zip.on('error', (error) => zip.outputStream.destroy(error));
  const mtime = new Date('2000-01-01T00:00:00Z');
  for (const [index, file] of productDocs.entries()) {
    zip.addBuffer(documents[index], file, { mtime, compressionLevel: 9 });
  }
  zip.end();
  const contents = await buffer(zip.outputStream);

  const target = path.join(rootDir, productDocsArchive);
  const temp = `${target}.${randomUUID()}.tmp`;
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.writeFile(temp, contents, { flag: 'wx' });
    await fs.rename(temp, target);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

module.exports = { beforePack, productDocs, productDocsArchive };
