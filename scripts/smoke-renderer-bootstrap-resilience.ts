/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const repoRoot = path.join(__dirname, '..', '..');
  const appText = fs.readFileSync(path.join(repoRoot, 'renderer', 'app.ts'), 'utf8');
  const bootstrapStart = appText.indexOf('async function bootstrap()');
  const bootstrapEnd = appText.indexOf('bootstrap().catch', bootstrapStart);
  assert(bootstrapStart >= 0 && bootstrapEnd > bootstrapStart, 'renderer bootstrap block missing');
  const bootstrap = appText.slice(bootstrapStart, bootstrapEnd);

  const renderIndex = bootstrap.indexOf('renderViews();');
  const promptIndex = bootstrap.indexOf('await loadPromptResources();');
  const configIndex = bootstrap.indexOf('getRuntimeConfig');
  assert(renderIndex >= 0, 'bootstrap should render the static UI shell');
  assert(promptIndex >= 0, 'bootstrap should still load prompt resources');
  assert(configIndex >= 0, 'bootstrap should still load runtime config');
  assert(
    renderIndex < promptIndex && renderIndex < configIndex,
    'bootstrap should render the UI shell before prompt/config IPC calls'
  );

  assert(
    !bootstrap.includes('window.appApi.onChatStream'),
    'bootstrap should not dereference window.appApi before checking the preload bridge'
  );
  assert(
    bootstrap.includes('const appApi = getAppApi();'),
    'bootstrap should use getAppApi() as the preload bridge guard'
  );
  assert(
    bootstrap.includes('Promise.allSettled'),
    'bootstrap refresh tasks should not abort all renderer initialization on one IPC failure'
  );
  assert(
    appText.includes('Electron preload bridge is unavailable'),
    'renderer should expose a visible diagnostic when the preload bridge is unavailable'
  );
  assert(
    appText.includes('window.appApi?.getPromptResource'),
    'prompt resource loading should tolerate a missing preload bridge'
  );
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
