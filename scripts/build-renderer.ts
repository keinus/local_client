const path = require('node:path');
const fs = require('node:fs/promises');
const esbuild = require('esbuild');
const { buildChatMarkdown } = require('./build-chat-markdown');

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

async function buildRendererApp(rootDir) {
  const outfile = path.join(rootDir, 'build', 'renderer', 'app.js');
  await fs.mkdir(path.dirname(outfile), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(rootDir, 'renderer', 'app.ts')],
    outfile,
    bundle: false,
    format: 'iife',
    platform: 'browser',
    target: ['chrome130'],
    legalComments: 'none',
    logLevel: 'info'
  });
}

async function copyRendererStatic(rootDir) {
  const rendererDir = path.join(rootDir, 'renderer');
  const outDir = path.join(rootDir, 'build', 'renderer');
  await copyFile(path.join(rendererDir, 'index.html'), path.join(outDir, 'index.html'));
  await copyFile(path.join(rendererDir, 'styles.css'), path.join(outDir, 'styles.css'));
  await copyDir(path.join(rendererDir, 'assets'), path.join(outDir, 'assets'));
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
  await copyDir(path.join(rootDir, 'resources', 'skills'), path.join(rootDir, 'build', 'resources', 'skills'));
}

async function build() {
  const rootDir = await findRepoRoot(__dirname);
  await copyRendererStatic(rootDir);
  await copyScriptFixtures(rootDir);
  await copyPromptResources(rootDir);
  await copySkillResources(rootDir);
  await buildRendererApp(rootDir);
  await buildChatMarkdown({ rootDir });
}

build().catch((err) => {
  process.stderr.write(`${err && err.stack ? err.stack : String(err)}\n`);
  process.exit(1);
});
