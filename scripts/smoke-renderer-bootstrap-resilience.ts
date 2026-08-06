/* eslint-disable no-console */
const path = require('node:path');
const { readRendererSources, rendererContains } = require('./renderer-source-index');
const { rendererFunctionSource } = require('./renderer-ast');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const repoRoot = path.join(__dirname, '..', '..');
  const rendererSources = readRendererSources(repoRoot);
  const bootstrap = rendererFunctionSource(rendererSources, 'bootstrap');
  const loadPromptResources = rendererFunctionSource(rendererSources, 'loadPromptResources');

  const renderIndex = bootstrap.indexOf('shellFeature.mount();');
  const promptIndex = bootstrap.indexOf('await chatFeature.loadPromptResources();');
  const configIndex = bootstrap.indexOf('getRuntimeConfig');
  assert(renderIndex >= 0, 'bootstrap should mount the static UI shell through the facade');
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
    rendererContains(rendererSources, 'Electron preload bridge is unavailable'),
    'renderer should expose a visible diagnostic when the preload bridge is unavailable'
  );
  assert(
    loadPromptResources.includes('getAppApi()?.getPromptResource'),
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
