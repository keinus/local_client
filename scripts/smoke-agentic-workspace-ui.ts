/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..', '..');

function read(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function main() {
  const app = read('renderer/app.ts');
  const css = read('renderer/styles.css');
  assert(/id="view-agentic"/.test(read('renderer/index.html')), 'Agentic view host missing');
  assert(/function\s+renderAgenticView/.test(app), 'renderAgenticView missing');
  assert(/agenticWorkspacePolicy:\s*null/.test(app), 'agenticWorkspacePolicy state missing');
  assert(/workspace\.policy/.test(app), 'workspace policy should be captured from IPC response');
  assert(/read roots:/.test(app), 'scope panel should show read roots');
  assert(/write mode:/.test(app), 'scope panel should show write mode');
  assert(/execute mode:/.test(app), 'scope panel should show execute mode');
  assert(/deny paths:/.test(app), 'scope panel should show deny paths');
  assert(/agenticRunTimeline/.test(app), 'run timeline host missing');
  assert(/agenticApprovalPanel/.test(app), 'approval panel host missing');
  assert(/agentic-runtime-grid/.test(css), 'Agentic runtime grid style missing');
  assert(/agentic-scope-list/.test(css), 'Agentic scope style missing');
  console.log(JSON.stringify({ ok: true, checks: 12 }));
}

main();
