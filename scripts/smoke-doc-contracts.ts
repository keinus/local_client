/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { checkRuntimeReference } = require('./sync-runtime-docs');
const { productDocs } = require('./bundle-product-docs');

const rootDir = path.resolve(__dirname, '..', '..');

function main() {
  checkRuntimeReference();
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const errors = [];
  for (const file of productDocs) {
    const text = fs.readFileSync(path.join(rootDir, file), 'utf8');
    for (const match of text.matchAll(/npm(?:\.cmd)? run ([a-z][\w-]*(?::[\w-]+)*)/g)) {
      if (!Object.hasOwn(pkg.scripts, match[1])) errors.push(`${file}: unknown npm script ${match[1]}`);
    }
    for (const match of text.matchAll(/\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
      const target = match[1].replace(/^<|>$/g, '').split('#')[0];
      if (!target || /^(?:https?:|mailto:|app:|codex:|plugin:)/i.test(target)) continue;
      if (/^(?:[A-Za-z]:|\/)/.test(target)) {
        errors.push(`${file}: use a repository-relative link: ${target}`);
        continue;
      }
      if (!fs.existsSync(path.resolve(rootDir, path.dirname(file), decodeURIComponent(target)))) {
        errors.push(`${file}: missing link ${target}`);
      }
    }
    // Literal source files only: directory globs, output artifacts and prose
    // placeholders are deliberately outside this contract.
    for (const match of text.matchAll(/`((?:src|renderer|scripts|resources\/prompts)\/[\w./-]+\.(?:ts|tsx|md))`/g)) {
      if (!fs.existsSync(path.join(rootDir, match[1]))) errors.push(`${file}: missing source ${match[1]}`);
    }
    for (const match of text.matchAll(/(?:현재 버전:|코드베이스 버전:)\s*`([^`]+)`/g)) {
      if (match[1] !== pkg.version) errors.push(`${file}: stale version ${match[1]} (package ${pkg.version})`);
    }
    if (file === 'spec.md' && !text.includes(`\`${pkg.version}\` 코드베이스`)) errors.push('spec.md: stale codebase version');
  }
  if (errors.length) throw new Error([...new Set(errors)].join('\n'));
  console.log(JSON.stringify({ ok: true, documents: productDocs.length, version: pkg.version }));
}

try { main(); } catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exitCode = 1;
}
