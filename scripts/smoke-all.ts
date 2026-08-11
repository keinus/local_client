/* eslint-disable no-console */
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const rootDir = path.resolve(__dirname, '..', '..');
const scriptDir = __dirname;
const nodeScript = (name) => [process.execPath, [path.join(scriptDir, `${name}.js`)]];
const electronScript = (name) => [
  process.execPath,
  [path.join(scriptDir, 'run-electron-node.js'), path.join(scriptDir, `${name}.js`)]
];

const suites = [
  nodeScript('smoke-provider-validate'),
  nodeScript('smoke-paths'),
  nodeScript('smoke-job-manager'),
  nodeScript('smoke-ipc-contract'),
  nodeScript('smoke-electron-security'),
  nodeScript('smoke-main-lifecycle'),
  nodeScript('smoke-markdown-security'),
  nodeScript('smoke-native-rebuild-metadata'),
  electronScript('smoke-history'),
  electronScript('smoke-sqlite-memory'),
  electronScript('smoke-sqlite-init'),
  nodeScript('smoke-sqlite-lifecycle'),
  nodeScript('smoke-config'),
  nodeScript('smoke-logger'),
  nodeScript('smoke-prompt-resources'),
  nodeScript('smoke-renderer-bootstrap-resilience'),
  nodeScript('smoke-renderer-source-index'),
  nodeScript('smoke-renderer-architecture'),
  nodeScript('smoke-renderer-module-runtime'),
  nodeScript('smoke-renderer-shared'),
  nodeScript('smoke-renderer-state'),
  nodeScript('smoke-renderer-services'),
  nodeScript('smoke-renderer-admin'),
  nodeScript('smoke-renderer-chat'),
  nodeScript('smoke-renderer-knowledge'),
  nodeScript('smoke-renderer-agentic'),
  nodeScript('smoke-agentic-history-view'),
  nodeScript('smoke-renderer-shell'),
  nodeScript('smoke-long-prompt-rendering'),
  nodeScript('smoke-context'),
  nodeScript('smoke-citation-audit'),
  nodeScript('smoke-thinking-content'),
  nodeScript('smoke-chat-text-attachments'),
  nodeScript('smoke-openai-model-profile'),
  nodeScript('smoke-provider-thinking'),
  nodeScript('smoke-openai-schema-transform'),
  nodeScript('smoke-openai-message-transform'),
  nodeScript('smoke-llm-continuation'),
  nodeScript('smoke-llm-stream-resilience'),
  electronScript('smoke-provider-stream-resilience'),
  nodeScript('smoke-agentic-entry-contract'),
  nodeScript('smoke-agentic-completion-ui'),
  nodeScript('smoke-agentic-private-home'),
  nodeScript('smoke-agentic-workspace-registry'),
  electronScript('smoke-agentic-session-db'),
  electronScript('smoke-agentic-prompt-snapshot'),
  electronScript('smoke-agentic-workspace-required'),
  electronScript('smoke-agentic-project-context'),
  electronScript('smoke-agentic-slash-commands'),
  electronScript('smoke-agentic-tool-registry'),
  electronScript('smoke-agentic-mcp'),
  electronScript('smoke-agentic-mcp-management'),
  electronScript('smoke-mcp-process-manager'),
  nodeScript('smoke-agentic-skills'),
  electronScript('smoke-agentic-loop'),
  electronScript('smoke-agentic-rag'),
  electronScript('smoke-mcp-rag'),
  electronScript('smoke-rag-llm-qa'),
  electronScript('smoke-rag-chat-40-docs'),
  electronScript('smoke-rag-upstream-error-fallback'),
  electronScript('smoke-rag-upstream-prompt-budget'),
  electronScript('smoke-rag-large-stream-budget'),
  electronScript('smoke-rag-memory-no-preflush'),
  electronScript('smoke-rag-eval-metrics'),
  nodeScript('smoke-rag-ranking-fixture'),
  nodeScript('smoke-rag-quality-gates'),
  nodeScript('smoke-wiki-search-fusion'),
  electronScript('smoke-wiki-search-fusion-integration'),
  electronScript('smoke-agentic-cancel'),
  electronScript('smoke-agentic-long-form'),
  electronScript('smoke-agentic-tool-validation'),
  electronScript('smoke-agentic-memory'),
  electronScript('smoke-agentic-session-search'),
  electronScript('smoke-agentic-runtime-loop'),
  electronScript('smoke-agentic-run-service'),
  electronScript('smoke-agentic-artifact-completion'),
  electronScript('smoke-agentic-file-tools'),
  nodeScript('smoke-agentic-bundled-ripgrep'),
  electronScript('smoke-agentic-terminal-process'),
  electronScript('smoke-agentic-context-compression'),
  electronScript('smoke-agentic-context-recovery'),
  electronScript('smoke-agentic-delegation'),
  electronScript('smoke-agentic-private-parity'),
  nodeScript('smoke-agentic-workspace-ui'),
  nodeScript('smoke-agentic-rendering'),
  [process.execPath, [path.join(scriptDir, 'smoke-agentic-rendering.js'), '--focused-workspace-only']],
  electronScript('smoke-agentic-korean-output'),
  electronScript('smoke-agentic-recovery-repeat'),
  nodeScript('smoke-agentic-docs'),
  electronScript('smoke-agentic-extension-stubs'),
  electronScript('smoke-agentic-openai-json-fallback'),
  electronScript('smoke-agentic-openai-native-then-fallback'),
  electronScript('smoke-agentic-hermes-parity'),
  electronScript('smoke-agentic-approval-resume'),
  electronScript('smoke-agentic-approval-safety'),
  electronScript('smoke-agentic-tool-executor-preflight'),
  electronScript('smoke-agentic-file-staleness'),
  electronScript('smoke-agentic-v4a-patch'),
  electronScript('smoke-agentic-transport-recovery'),
  electronScript('smoke-agentic-always-streaming'),
  electronScript('smoke-agentic-process-lifecycle'),
  electronScript('smoke-agentic-delegate-lineage'),
  nodeScript('smoke-agentic-ui-encoding'),
  electronScript('smoke-agentic-error-surface'),
  nodeScript('smoke-upstream-adapters'),
  nodeScript('smoke-wiki-replacement-plan'),
  electronScript('smoke-wiki-store'),
  electronScript('smoke-wiki-assets'),
  electronScript('smoke-wiki-raw-ingest'),
  electronScript('smoke-wiki-materialize'),
  electronScript('smoke-wiki-lifecycle'),
  electronScript('smoke-wiki-query'),
  nodeScript('smoke-search-semantic-first-bundled-assets'),
  electronScript('smoke-wiki-vector-sync'),
  electronScript('smoke-wiki-vector-chunks'),
  electronScript('smoke-wiki-vector-sync-worker'),
  electronScript('smoke-wiki-vector-drain-process'),
  electronScript('smoke-embedding-host-rpc'),
  nodeScript('smoke-wiki-vector-drain-batch'),
  electronScript('smoke-wiki-vector-queue-plan'),
  electronScript('smoke-wiki-vector-drain-total'),
  electronScript('smoke-wiki-vector-manual-drain'),
  electronScript('smoke-wiki-vector-repair-resync'),
  electronScript('smoke-wiki-vector-e5'),
  nodeScript('smoke-onnxruntime-webgpu-support'),
  nodeScript('smoke-embedding-device-probe'),
  electronScript('smoke-wiki-vector-rebuild-batch'),
  electronScript('smoke-wiki-vector-lancedb-missing'),
  electronScript('smoke-wiki-vector-lancedb-index'),
  electronScript('smoke-wiki-vector-file-access'),
  electronScript('smoke-wiki-export'),
  electronScript('smoke-wiki-kb-zip'),
  electronScript('smoke-wiki-import-folder'),
  electronScript('smoke-wiki-rest-api'),
  nodeScript('smoke-knowledge-wiki-ui'),
  nodeScript('smoke-knowledge-kb-lifecycle-ui'),
  nodeScript('smoke-admin-diagnostics-ui'),
  electronScript('smoke-worker-cancel')
];

function runOne(cmd, args) {
  const out = spawnSync(cmd, args, {
    stdio: 'inherit',
    env: process.env,
    cwd: rootDir
  });
  return out.status === 0;
}

function main() {
  for (const [cmd, args] of suites) {
    const ok = runOne(cmd, args);
    if (!ok) {
      console.error(`SMOKE FAIL: ${cmd} ${(args as any[]).join(' ')}`);
      process.exit(1);
    }
  }
  console.log(JSON.stringify({ ok: true, suites: suites.length }));
}

main();
