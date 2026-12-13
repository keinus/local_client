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
  const shouldWrite = options.write !== false;
  if (shouldWrite) {
    await fs.mkdir(path.dirname(outfile), { recursive: true });
  }

  const result = await esbuild.build({
    entryPoints: [path.join(rootDir, 'renderer', 'chat-markdown-viewer.tsx')],
    outfile,
    write: shouldWrite,
    metafile: Boolean(options.onInputs),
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
    logLevel: shouldWrite ? 'info' : 'silent'
  });

  if (options.onInputs) options.onInputs(Object.keys(result.metafile.inputs));
  if (!shouldWrite) {
    const output = result.outputFiles?.[0];
    return String(output?.text || Buffer.from(output?.contents || '').toString('utf8')).replace(/[ \t]+$/gm, '');
  }

  const bundled = await fs.readFile(outfile, 'utf8');
  const trimmed = bundled.replace(/[ \t]+$/gm, '');
  await fs.writeFile(outfile, trimmed);
  return trimmed;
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
