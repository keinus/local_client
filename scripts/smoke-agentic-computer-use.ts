import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const { createMcpManager } = require('../src/agentic/mcpManager');
const [python, note, token, calc, modelCache] = process.argv.slice(2);

type Call = (name: string, input?: Record<string, unknown>, signal?: AbortSignal) => Promise<string>;

async function probe(args: string[], tools: string[], check: (call: Call) => Promise<void>) {
  const server = {
    id: 'probe', enabled: true, type: 'stdio', command: python, args,
    env: { PYTHONUTF8: '1', ANONYMIZED_TELEMETRY: 'false' },
    envFromHost: ['LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP', 'PROGRAMDATA'],
    ragSearchEnabled: false, discoveryTimeoutMs: 30000
  };
  const manager = createMcpManager({ agenticConfig: { mcp: {
    enabled: true, servers: [server], callTimeoutMs: 10000
  } } });
  try {
    const info = await manager.discoverServer(server.id);
    assert(info.available, info.error + ' ' + info.stderr);
    assert.deepEqual(info.tools.map(t => t.name).sort(), tools);
    await check(async (name, input = {}, signal?: AbortSignal) => {
      const result = await manager.callTool(server.id, name, input, { signal });
      assert(result.ok, result.error || result.content?.[0]?.text);
      return result.content[0].text;
    });
  } finally {
    await manager.close();
  }
}

async function planTasks() {
  const expected = { notepad: '한글 입력 확인 1', calculator: '12+30=' };
  if (!modelCache) return expected;
  const { pipeline } = require('@huggingface/transformers');
  const model = await pipeline('text-generation', 'onnx-community/Qwen2.5-0.5B-Instruct',
    { dtype: 'q4', cache_dir: modelCache, local_files_only: true });
  try {
    const routes = [];
    for (const task of ['Type text into Notepad', 'Press calculator buttons for 12 + 30']) {
      const output = await model([
        { role: 'system', content: 'Call one available tool. Output only its name.' },
        { role: 'user', content: 'Write a sentence' }, { role: 'assistant', content: 'notepad' },
        { role: 'user', content: '3+15' }, { role: 'assistant', content: 'calculator' },
        { role: 'user', content: task }
      ], { max_new_tokens: 8, do_sample: false });
      routes.push(output[0].generated_text.at(-1).content.trim().toLowerCase());
    }
    assert.deepEqual(routes, ['notepad', 'calculator']);
    const actions: Record<string, string> = {};
    for (const app of routes) {
      const output = await model([
        { role: 'system', content: 'Output only the calculator key sequence or copy the given Korean text exactly.' },
        { role: 'user', content: '4 plus 5' }, { role: 'assistant', content: '4+5=' },
        { role: 'user', content: '안녕하세요 2' }, { role: 'assistant', content: '안녕하세요 2' },
        { role: 'user', content: '10 + 25' }, { role: 'assistant', content: '10+25=' },
        { role: 'user', content: app === 'notepad' ? expected.notepad : '12 plus 30' }
      ], { max_new_tokens: 16, do_sample: false });
      actions[app] = output[0].generated_text.at(-1).content.trim();
    }
    // Reject unexpected model output before connecting to either window.
    assert.deepEqual(actions, expected);
    console.log('Local model routing and actions OK', actions);
    return actions;
  } finally {
    await model.dispose();
  }
}

async function main() {
  assert(process.platform === 'win32' && python && [note, calc].every(h => /^[1-9]\d*$/.test(h))
    && /^pa-[a-f0-9]{8,32}$/.test(token),
  'Live test requires python.exe, dedicated Notepad HWND, pa-<hex> filename stem, CalculatorApp HWND and optional model cache');
  await probe(['-m', 'windows_mcp', 'serve', '--tools', 'Wait'], ['Wait'], async call => {
    assert.match(await call('Wait', { duration: 0 }), /Waited/);
    console.log('Windows-MCP stdio OK');
  });
  const fixture = path.resolve(__dirname, '../../scripts/fixtures/windows-uia-probe.py');
  const actions = await planTasks();
  for (const [app, action] of Object.entries(actions)) {
    const isNote = app === 'notepad';
    await probe(['-B', fixture, app, isNote ? note : calc, token], ['act', 'observe'], async call => {
      const initial = isNote ? 'empty' : '0';
      assert.equal(await call('observe'), initial);
      const value = isNote ? action : action[0];
      const cancel = AbortSignal.timeout(200);
      await assert.rejects(call('act', { value, delayed: true }, cancel));
      assert(cancel.aborted);
      await wait(1200);
      assert.equal(await call('observe'), initial);
      console.log(app, 'cancel OK');
      const focus = { background: 0, foreground: 0, target_activated: 0, other_focus_change: 0 };
      async function act(value: string) {
        const state = await call('act', { value });
        assert(Object.hasOwn(focus, state));
        focus[state]++;
      }
      for (let i = 1; i <= 5; i++) {
        if (isNote) {
          await act(action);
          assert.equal(await call('observe'), 'matched');
          await act('');
        } else {
          for (const key of action) await act(key);
          assert.equal(await call('observe'), '42');
          await act('C');
        }
        assert.equal(await call('observe'), initial);
        console.log(app, i, 'OK');
      }
      console.log(app, 'focus measurements', focus);
      assert.equal(focus.target_activated + focus.other_focus_change, 0, 'focus was not preserved');
      assert(focus.background > 0, app + ' must be tested in the background');
    });
  }
}

main().catch(error => {
  console.error('SMOKE FAIL:', error.message);
  process.exitCode = 1;
});
