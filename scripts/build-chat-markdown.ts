const path = require('node:path');
const fs = require('node:fs/promises');
const esbuild = require('esbuild');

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

async function buildChatMarkdown(options: any = {}) {
  const rootDir = options.rootDir || await findRepoRoot(__dirname);
  const outfile = options.outfile || path.join(rootDir, 'build', 'renderer', 'chat-markdown-viewer.bundle.js');
  await fs.mkdir(path.dirname(outfile), { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(rootDir, 'renderer', 'chat-markdown-viewer.tsx')],
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome130'],
    jsx: 'automatic',
    minify: true,
    legalComments: 'none',
    loader: {
      '.js': 'jsx'
    },
    define: {
      'process.env.NODE_ENV': '"production"'
    },
    logLevel: 'info'
  });

  const bundled = await fs.readFile(outfile, 'utf8');
  await fs.writeFile(outfile, bundled.replace(/[ \t]+$/gm, ''));
}

if (require.main === module) {
  buildChatMarkdown().catch((err) => {
    process.stderr.write(`${err && err.stack ? err.stack : String(err)}\n`);
    process.exit(1);
  });
}

module.exports = {
  buildChatMarkdown
};
