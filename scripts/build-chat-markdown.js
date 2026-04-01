const path = require('node:path');
const esbuild = require('esbuild');

async function build() {
  const rootDir = path.resolve(__dirname, '..');

  await esbuild.build({
    entryPoints: [path.join(rootDir, 'renderer', 'chat-markdown-viewer.jsx')],
    outfile: path.join(rootDir, 'renderer', 'chat-markdown-viewer.bundle.js'),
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
}

build().catch((err) => {
  process.stderr.write(`${err && err.stack ? err.stack : String(err)}\n`);
  process.exit(1);
});
