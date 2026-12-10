const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');

function loadRendererModule(repoRoot, relativePath, globals = {}) {
  const result = esbuild.buildSync({
    absWorkingDir: repoRoot,
    entryPoints: [relativePath],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    loader: { '.css': 'text' },
    write: false,
    logLevel: 'silent'
  });
  const output = result.outputFiles?.[0]?.text || '';
  if (!output) throw new Error(`renderer_module_output_missing:${relativePath}`);
  const moduleRecord = { exports: {} };
  const context = {
    module: moduleRecord,
    exports: moduleRecord.exports,
    require,
    __filename: path.join(repoRoot, relativePath),
    __dirname: path.dirname(path.join(repoRoot, relativePath)),
    console,
    Buffer,
    TextDecoder,
    TextEncoder,
    ArrayBuffer,
    Uint8Array,
    URL,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    ...globals
  };
  vm.runInNewContext(output, context, { filename: relativePath });
  return moduleRecord.exports;
}

module.exports = { loadRendererModule };
