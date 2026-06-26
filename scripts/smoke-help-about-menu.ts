/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function main() {
  const mainText = fs.readFileSync(path.join(__dirname, '..', '..', 'main.ts'), 'utf8');

  assert(mainText.includes('Menu'), 'main process should import Electron Menu');
  assert(/function\s+showAboutDialog\s*\(/.test(mainText), 'main process should define showAboutDialog');
  assert(/function\s+installApplicationMenu\s*\(/.test(mainText), 'main process should define installApplicationMenu');
  assert(mainText.includes("label: 'Help'"), 'application menu should include a Help menu');
  assert(mainText.includes('label: `About ${APP_DISPLAY_NAME}`'), 'Help menu should include About app display name');
  assert(mainText.includes('dialog.showMessageBox'), 'About action should open a native dialog');
  assert(mainText.includes('app.getVersion()'), 'About dialog should include the packaged app version');
  assert(mainText.includes('process.versions.electron'), 'About dialog should include Electron version');
  assert(mainText.includes('process.versions.chrome'), 'About dialog should include Chrome version');
  assert(mainText.includes('process.versions.node'), 'About dialog should include Node.js version');
  assert(mainText.includes('process.platform'), 'About dialog should include platform');
  assert(mainText.includes('process.arch'), 'About dialog should include architecture');
  assert(mainText.includes('resolveDataRoot()'), 'About dialog should include the runtime data path');
  assert(mainText.includes('Menu.setApplicationMenu'), 'main process should install the application menu');
  assert(/installApplicationMenu\(\);\s*[\s\S]*createWindow\([^)]*\);/.test(mainText), 'application menu should be installed before creating the main window');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
