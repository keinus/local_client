/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function tokenHex(source, name, seen = new Set()) {
  assert(!seen.has(name), `Circular color token: ${name}`);
  seen.add(name);
  const match = source.match(new RegExp(`${name}\\s*:\\s*([^;]+);`, 'i'));
  assert(match, `Missing color token: ${name}`);
  const value = match[1].trim();
  const hexMatch = value.match(/^#[0-9a-f]{6}$/i);
  if (hexMatch) return hexMatch[0];
  const aliasMatch = value.match(/^var\((--[a-z0-9-]+)\)$/i);
  assert(aliasMatch, `Unsupported color token value: ${name}=${value}`);
  return tokenHex(source, aliasMatch[1], seen);
}

function relativeLuminance(hex) {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(first, second) {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  const lighter = Math.max(firstLuminance, secondLuminance);
  const darker = Math.min(firstLuminance, secondLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function main() {
  const tokens = read('renderer/styles-v3/00-tokens.css');
  const markdown = read('renderer/styles-v3/80-markdown.css');
  const selectionRule = /\.markdown-viewer::selection,\s*\.markdown-viewer\s+::selection\s*\{([^}]*)\}/;
  const ruleMatch = markdown.match(selectionRule);
  assert(ruleMatch, 'Markdown selection rule must cover the viewer and nested rendered content');
  assert(/color:\s*var\(--v3-bg\);/.test(ruleMatch[1]), 'Markdown selection must use dark foreground text');
  assert(/background:\s*var\(--v3-accent-strong\);/.test(ruleMatch[1]), 'Markdown selection must use a strong accent background');
  assert(/text-shadow:\s*none;/.test(ruleMatch[1]), 'Markdown selection must remove text shadows');

  const foreground = tokenHex(tokens, '--v3-bg');
  const background = tokenHex(tokens, '--v3-accent-strong');
  const ratio = contrastRatio(foreground, background);
  assert(ratio >= 7, `Markdown selection contrast is too low: ${ratio.toFixed(2)}:1`);

  const payload = JSON.parse(read('build/renderer/renderer.payload'));
  const builtStyles = zlib.gunzipSync(Buffer.from(payload.assets.styles.data, 'base64')).toString('utf8');
  assert(selectionRule.test(builtStyles), 'Built renderer payload is missing the Markdown selection rule');

  console.log(JSON.stringify({ ok: true, contrastRatio: Number(ratio.toFixed(2)) }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
