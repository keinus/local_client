const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { writeZipArchive } = require('../src/wiki/kbZipCodec');

const productDocs = [
  'README.md', 'manual.md', 'prd.md', 'spec.md', 'rag.md', 'mcp_prd.md',
  'docs/README.md', 'docs/runtime-reference.md', 'docs/testing.md',
  'docs/agentic-codex-runtime.md', 'docs/agentic-context-policy.md', 'docs/agentic-local-verification.md',
  'docs/agentic-qwen-runtime.md', 'docs/knowledge-composition-simple.md',
  'docs/knowledge-composition-v3.md', 'docs/search-benchmark.md'
];
const productDocsArchive = 'build/resources/private-archive-docs-kb.zip';

async function beforePack({ packager }: { packager: { projectDir: string } }) {
  const rootDir = packager.projectDir;
  const folderPath = 'wiki/private-archive';
  const entries = await Promise.all(productDocs.map(async (file) => ({
    name: `${folderPath}/${file}`,
    data: await fs.readFile(path.join(rootDir, file))
  })));
  const manifest = {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    docs: entries.map(({ name }) => ({ layer: 'wiki', path: name })),
    folders: [
      { layer: 'wiki', path: folderPath, name: 'Private Archive' },
      { layer: 'wiki', path: `${folderPath}/docs`, name: 'docs' }
    ],
    sourceLinks: [],
    claims: [],
    evidence: []
  };

  const target = path.join(rootDir, productDocsArchive);
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    writeZipArchive(temp, [{ name: 'kb-export.json', data: JSON.stringify(manifest, null, 2) }, ...entries]);
    await fs.rename(temp, target);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

module.exports = { beforePack, productDocs, productDocsArchive };
