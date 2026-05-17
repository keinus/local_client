/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function collect(pattern, text) {
  const out = [];
  let m;
  while ((m = pattern.exec(text)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function main() {
  const repoRoot = path.join(__dirname, '..', '..');
  const ipcPath = path.join(repoRoot, 'src', 'ipc.ts');
  const preloadPath = path.join(repoRoot, 'preload.ts');
  const ipcText = fs.readFileSync(ipcPath, 'utf8');
  const preloadText = fs.readFileSync(preloadPath, 'utf8');

  const handles = collect(/ipcMain\.handle\('([^']+)'/g, ipcText);
  const invokes = collect(/ipcRenderer\.invoke\('([^']+)'/g, preloadText);

  const handleSet = new Set(handles);
  const duplicates = handles.filter((v, i) => handles.indexOf(v) !== i);
  assert(duplicates.length === 0, `duplicate ipc handlers: ${[...new Set(duplicates)].join(', ')}`);

  const missing = invokes.filter((ch) => !handleSet.has(ch));
  assert(missing.length === 0, `preload invokes missing handlers: ${missing.join(', ')}`);
  assert(ipcText.includes('STREAM_RETURN_PREVIEW_CHARS'), 'streaming chat IPC should cap returned SSE preview');
  assert(!ipcText.includes('let sse ='), 'streaming chat IPC must not accumulate unbounded SSE output');
  assert(ipcText.includes("if (hasPayloadKey(metadataInput, 'rag'))"), 'provider chat IPC should preserve explicit RAG metadata');
  assert(!ipcText.includes('...asObject(metadataInput.rag),\n        enabled: true'), 'provider chat IPC must not force RAG on');
  assert(
    ipcText.includes("ragEnabled: hasPayloadKey(p, 'ragEnabled') ? Boolean(p.ragEnabled) : undefined"),
    'active thread IPC should preserve RAG enabled false'
  );

  console.log(
    JSON.stringify({
      ok: true,
      handle_count: handles.length,
      invoke_count: invokes.length
    })
  );
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
