const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const esbuild = require('esbuild');
const { buildChatMarkdown } = require('./build-chat-markdown');

const { RENDERER_STYLE_FILES } = require('./renderer-style-sources');

async function findRepoRoot(startDir) {
  let dir = startDir;
  while (dir && dir !== path.dirname(dir)) {
    try {
      await fs.access(path.join(dir, 'package.json'));
      return dir;
    } catch {
      dir = path.dirname(dir);
    }
  }
  return path.resolve(__dirname, '..', '..');
}

async function copyFile(src, dest) {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(src, dest);
}

async function copyDir(src, dest, options: any = {}) {
  let entries;
  try {
    entries = await fs.readdir(src, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }

  await fs.mkdir(dest, { recursive: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (options.skip && options.skip(srcPath, entry)) continue;
    if (entry.isDirectory()) {
      await copyDir(srcPath, destPath, options);
    } else if (entry.isFile()) {
      await copyFile(srcPath, destPath);
    }
  }
}

async function buildRendererApp(rootDir, onInputs) {
  const outfile = path.join(rootDir, 'build', 'renderer', 'app.js');
  const shouldWrite = false;
  const result = await esbuild.build({
    entryPoints: [path.join(rootDir, 'renderer', 'app.ts')],
    outfile,
    write: shouldWrite,
    metafile: true,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    loader: { '.css': 'text' },
    target: ['chrome130'],
    legalComments: 'none',
    logLevel: shouldWrite ? 'info' : 'silent'
  });
  onInputs(Object.keys(result.metafile.inputs));
  const output = result.outputFiles?.[0];
  return String(output?.text || Buffer.from(output?.contents || '').toString('utf8')).replace(/[ \t]+$/gm, '');
}

async function copyRendererStatic(rootDir) {
  const rendererDir = path.join(rootDir, 'renderer');
  const outDir = path.join(rootDir, 'build', 'renderer');
  await copyFile(path.join(rendererDir, 'index.html'), path.join(outDir, 'index.html'));
  await copyDir(path.join(rendererDir, 'assets'), path.join(outDir, 'assets'));
}

async function readRendererStyles(rootDir) {
  const rendererDir = path.join(rootDir, 'renderer');
  const legacyStyles = await fs.readFile(path.join(rendererDir, 'styles.css'), 'utf8');
  const structuredStyles = await Promise.all(
    RENDERER_STYLE_FILES.map(async (fileName) => {
      const source = await fs.readFile(path.join(rendererDir, 'styles-v3', fileName), 'utf8');
      return `/* styles-v3/${fileName} */\n${source.trim()}`;
    })
  );
  return [legacyStyles.trim(), ...structuredStyles].join('\n\n');
}

function compressedTextPayload(name, text) {
  const source = String(text || '');
  const raw = Buffer.from(source, 'utf8');
  const gzip = zlib.gzipSync(raw, { level: 9 });
  return {
    name,
    encoding: 'gzip-base64',
    bytes: raw.length,
    gzipBytes: gzip.length,
    sha256: crypto.createHash('sha256').update(raw).digest('hex'),
    data: gzip.toString('base64')
  };
}

async function writeRendererPayload(rootDir, parts) {
  const payloadPath = path.join(rootDir, 'build', 'renderer', 'renderer.payload');
  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    assets: {
      styles: compressedTextPayload('styles', parts.styles),
      chatMarkdownViewer: compressedTextPayload('chat-markdown-viewer', parts.chatMarkdownViewer),
      app: compressedTextPayload('app', parts.app)
    }
  };
  await fs.writeFile(payloadPath, `${JSON.stringify(payload)}\n`, 'utf8');
  const totalBytes = Object.values(payload.assets).reduce((sum, row: any) => sum + Number(row.gzipBytes || 0), 0);
  console.log(JSON.stringify({ ok: true, rendererPayload: payloadPath, gzipBytes: totalBytes }));
}

async function cleanRendererOutput(rootDir) {
  await fs.rm(path.join(rootDir, 'build', 'renderer'), { recursive: true, force: true });
}

async function copyScriptFixtures(rootDir) {
  await copyDir(path.join(rootDir, 'scripts', 'fixtures'), path.join(rootDir, 'build', 'scripts', 'fixtures'), {
    skip: (srcPath, entry) => entry.isFile() && srcPath.endsWith('.ts')
  });
}

async function copyPromptResources(rootDir) {
  await copyDir(path.join(rootDir, 'resources', 'prompts'), path.join(rootDir, 'build', 'resources', 'prompts'));
}

async function copySkillResources(rootDir) {
  const target = path.join(rootDir, 'build', 'resources', 'skills');
  await fs.rm(target, { recursive: true, force: true });
  await copyDir(path.join(rootDir, 'resources', 'skills'), target);
}

async function copyDefaultKbResources(rootDir) {
  const source = path.join(rootDir, 'docs', 'default-kb');
  const target = path.join(rootDir, 'build', 'resources', 'default-kb');
  const entries = await fs.readdir(source, { withFileTypes: true });
  const archiveName = 'original-wiki.zip';
  const files = entries.filter((entry) => entry.isFile() && (entry.name === archiveName || /^[a-z0-9-]+\.md$/.test(entry.name)))
    .map((entry) => entry.name);
  if (!files.includes('index.md')) throw new Error('default_kb_index_missing');
  if (!files.includes(archiveName)) throw new Error('default_kb_original_archive_missing');
  await fs.rm(target, { recursive: true, force: true });
  await Promise.all(files.map((file) => copyFile(path.join(source, file), path.join(target, file))));
}

async function build() {
  const rootDir = await findRepoRoot(__dirname);
  await cleanRendererOutput(rootDir);
  await copyRendererStatic(rootDir);
  await copyScriptFixtures(rootDir);
  await copyPromptResources(rootDir);
  await copySkillResources(rootDir);
  await copyDefaultKbResources(rootDir);
  const styles = await readRendererStyles(rootDir);
  // Track bundled dependencies for license notices even when their npm trees stay out of the ASAR.
  const packages = new Set<string>();
  function onInputs(inputs: string[]) {
    for (const input of inputs) {
      const relative = path.relative(rootDir, path.resolve(input)).split(path.sep).join('/');
      const match = relative.match(/^(node_modules\/(?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+)\//);
      if (match) packages.add(match[1]);
    }
  }
  const app = await buildRendererApp(rootDir, onInputs);
  const chatMarkdownViewer = await buildChatMarkdown({ rootDir, write: false, onInputs });
  await fs.writeFile(path.join(rootDir, 'build', 'scripts', 'renderer-packages.json'), JSON.stringify([...packages].sort()));
  await writeRendererPayload(rootDir, { styles, app, chatMarkdownViewer });
}

build().catch((err) => {
  process.stderr.write(`${err && err.stack ? err.stack : String(err)}\n`);
  process.exit(1);
});
