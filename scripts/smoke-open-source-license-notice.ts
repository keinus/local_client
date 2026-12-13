/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function readRepoFile(...parts) {
  return fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');
}

function main() {
  const mainText = readRepoFile('main.ts');
  const packageText = readRepoFile('package.json');
  const generatorText = readRepoFile('scripts', 'generate-open-source-licenses.ts');

  assert(/function\s+showOpenSourceLicensesDialog\s*\(/.test(mainText), 'main process should define open source license dialog');
  assert(/function\s+readOpenSourceLicenseNotice\s*\(/.test(mainText), 'main process should read generated license notice');
  assert(mainText.includes('open-source-licenses.txt'), 'main process should read build/open-source-licenses.txt');
  assert(mainText.includes("label: 'Open Source Licenses'"), 'Help menu should include Open Source Licenses');
  assert(mainText.includes('showOpenSourceLicensesDialog'), 'Help menu item should open the license dialog');
  assert(mainText.includes('dialog.showMessageBox'), 'license notice should use a native dialog');
  assert(mainText.includes('License notice file was not found'), 'license dialog should handle a missing notice file');

  const pkg = JSON.parse(packageText);
  assert(pkg.scripts['build:licenses'], 'package scripts should define build:licenses');
  assert(pkg.scripts.build.includes('npm run build:licenses'), 'main build should generate license notices');

  assert(generatorText.includes('package-lock.json'), 'license generator should read package-lock.json');
  assert(generatorText.includes('open-source-licenses.txt'), 'license generator should write open-source-licenses.txt');
  assert(generatorText.includes('node_modules/'), 'license generator should enumerate installed package entries');
  assert(generatorText.includes('license'), 'license generator should include package license metadata');
  assert(generatorText.includes('dev === true'), 'license generator should exclude dev-only packages');
  const notice = readRepoFile('build', 'open-source-licenses.txt');
  const texts = readRepoFile('build', 'renderer-licenses.txt');
  for (const name of ['react', 'mermaid', 'dompurify', 'codemirror']) {
    assert(notice.includes(`\n${name}@`) && texts.includes(`${name}@`), `missing bundled license for ${name}`);
  }
  assert(!notice.includes('\nelectron-builder@'), 'build tooling must not appear in the runtime notice');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
