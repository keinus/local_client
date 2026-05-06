const path = require('node:path');
const fs = require('node:fs/promises');
const esbuild = require('esbuild');

async function build() {
  const rootDir = path.resolve(__dirname, '..');
  const outfile = path.join(rootDir, 'renderer', 'chat-markdown-viewer.bundle.js');

  await esbuild.build({
    entryPoints: [path.join(rootDir, 'renderer', 'chat-markdown-viewer.jsx')],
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

build().catch((err) => {
  process.stderr.write(`${err && err.stack ? err.stack : String(err)}\n`);
  process.exit(1);
});
