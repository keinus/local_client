/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function has(text, snippet) {
  return text.includes(snippet);
}

function main() {
  const mainPath = path.join(__dirname, '..', '..', 'main.ts');
  const text = fs.readFileSync(mainPath, 'utf8');

  assert(has(text, 'contextIsolation: true'), 'contextIsolation must be true');
  assert(has(text, 'nodeIntegration: false'), 'nodeIntegration must be false');
  assert(has(text, 'sandbox: true'), 'sandbox must be true');
  assert(has(text, 'webSecurity: true'), 'webSecurity must be true');
  assert(has(text, "win.webContents.on('will-navigate'"), 'will-navigate guard missing');
  assert(has(text, 'event.preventDefault();'), 'will-navigate should prevent default');
  assert(has(text, 'setWindowOpenHandler'), 'window open handler missing');
  assert(has(text, 'ALLOWED_EXTERNAL_ORIGINS'), 'external origin allowlist missing');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
