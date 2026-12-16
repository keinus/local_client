import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
const { createHarness, waitFor, click, input, viewport, assert, sleep } = require('./chat-usability-smoke-utils');
const { replyCodexCall, replyCodexText } = require('./fixtures/codex-responses');

async function main() {
  assert(process.platform === 'win32', 'Windows required');
  const { pin } = require('../src/agentic/computerPackage');
  const zip = path.resolve(__dirname, '../../dist', pin.file);
  assert(fs.existsSync(zip), 'Build the offline package with npm.cmd run build:computer-use');
  const h = await createHarness('agentic-computer', { inspectMain: true });
  const c = h.client;
  const name = 'PA-Test-' + randomUUID().slice(0, 8);
  const output = path.join(h.outputDir, 'test-input.txt');
  const target = spawn('powershell.exe', ['-NoProfile', '-Command', `
    Add-Type -AssemblyName System.Windows.Forms
    $form = New-Object System.Windows.Forms.Form
    $form.Text = '${name}'
    $field = New-Object System.Windows.Forms.TextBox
    $field.Text = 'CU_EMPTY'
    $field.add_TextChanged({
      if ($form.ContainsFocus) { [IO.File]::WriteAllText($env:CU_OUTPUT + '.focused', '1') }
      [IO.File]::WriteAllText($env:CU_OUTPUT, $field.Text)
    })
    $form.Controls.Add($field)
    $form.add_Shown({ $form.Hide(); $form.Show() })
    [System.Windows.Forms.Application]::Run($form)
  `], { windowsHide: true, env: { ...process.env, CU_OUTPUT: output }, stdio: 'ignore' });
  const python = path.join(h.isolated.dataRoot, 'mcp/computer-use/runtime/python.exe');
  const choose = '[data-agentic-computer="choose"]';
  const approve = '[data-agentic-decision="approve"]';
  const shortcut = "process.mainModule.require('electron').globalShortcut.isRegistered('Control+Alt+Shift+F12')";
  async function pick(install = false) {
    await click(c, choose);
    if (install) {
      await waitFor(c, "document.querySelector('.agentic-computer-picker [data-install]')?.hidden === false");
      await h.mainClient.evaluate(`process.mainModule.require('electron').dialog.showOpenDialog = async () =>
        ({ canceled: false, filePaths: [${JSON.stringify(zip)}] }); true`);
      await click(c, '.agentic-computer-picker [data-install]');
      await waitFor(c, "document.querySelector('.agentic-computer-picker [role=status]')?.textContent.includes('Windows-MCP')", 180000);
    }
    await waitFor(c, `(() => {
      const match = [...document.querySelectorAll('.computer-window-list label')].find(row =>
        row.querySelector('strong').textContent === '${name}' && row.querySelector('small').textContent.endsWith('PID ${target.pid}'));
      if (match) match.id = 'fixtureWindow';
      return !!match;
    })()`, 10000);
    await click(c, '#fixtureWindow');
    await click(c, '[data-confirm]');
    await waitFor(c, `document.querySelector('.agentic-computer-status').textContent.includes('${name}')`);
  }
  async function request(index) {
    for (let i = 0; i < 300 && h.requests.length <= index; i++) await sleep(100);
    assert(h.requests[index], 'No model request ' + index);
    return h.requests[index];
  }
  try {
    const registry = path.resolve(__dirname, '../src/agentic/workspaceRegistry.js');
    const root = path.join(h.outputDir, 'workspace');
    fs.mkdirSync(root);
    const workspace = await h.mainClient.evaluate(`process.mainModule.require(${JSON.stringify(registry)}).ensureAgenticWorkspace(${JSON.stringify(h.isolated.dataRoot)}, ${JSON.stringify(root)})`);
    const seed = async (threadId, workspaceKind = 'local') => {
      await c.evaluate(`window.__agenticSmokeRender.renderRuns(${JSON.stringify({ workspaceId: workspace.id, workspaceKind, threadId, runs: [] })});true`);
      await sleep(300);
    };
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('personal-archive:agentic-smoke-render-hook','1');" });
    await c.send('Page.reload');
    await waitFor(c, 'window.__agenticSmokeRender && window.ChatMarkdownViewer');
    await viewport(c, 1280, 720);
    await seed('ssh', 'ssh');
    assert(await c.evaluate(`!document.querySelector('${choose}')`), 'SSH must not offer computer use');
    await seed('desktop');
    await pick(true);
    await click(c, '[data-agentic-computer="clear"]');
    await pick();
    await input(c, '#agenticTaskPrompt', '테스트 창에 한글을 입력해 주세요');
    await h.capture('selected');
    await click(c, '#startAgenticRunBtn');
    const first = await request(0);
    assert(first.tools.some(t => t.name === 'computer_observe'), 'Missing dynamic tools');
    h.release(res => replyCodexCall(res, 'computer_observe', {}, 'read'));
    await waitFor(c, `document.querySelector('${approve}') && document.querySelector('.agentic-computer-status').textContent.includes('승인 대기')`);
    assert(await h.mainClient.evaluate(shortcut), 'Missing emergency shortcut');
    await h.capture('approval');
    await click(c, approve);
    const next = await request(1);
    const result = next.input.find(item => item.call_id === 'read' && item.type === 'function_call_output');
    const rows = JSON.parse(typeof result.output === 'string' ? result.output : result.output[0].text);
    const field = rows.find(row => row.value === 'CU_EMPTY' && row.action === 'set_text');
    assert(field, 'Expected a scoped text input');
    h.release(res => replyCodexCall(res, 'computer_act', { element: field.id, action: 'set_text', text: '한글 확인' }, 'write'));
    await waitFor(c, "document.querySelector('[data-agentic-approval-command]')?.textContent.includes('한글 확인')");
    assert(!fs.existsSync(output), 'Input before approval');
    await click(c, approve);
    await request(2);
    assert(fs.readFileSync(output, 'utf8') === '한글 확인', 'Expected approved text');
    assert(!fs.existsSync(output + '.focused'), 'Approved input focused the target');
    h.release(res => replyCodexText(res, '입력했습니다.'));
    await waitFor(c, "document.querySelector('.agentic-computer-status').hidden");
    assert(!await h.mainClient.evaluate(shortcut), 'Shortcut was not released');
    for (const mode of ['reject', 'stop', 'shortcut']) {
      await seed(mode);
      await pick();
      await input(c, '#agenticTaskPrompt', '테스트 창 확인');
      const index = h.requests.length;
      await click(c, '#startAgenticRunBtn');
      await request(index);
      h.release(res => replyCodexCall(res, 'computer_observe', {}, 'read-' + mode));
      await waitFor(c, `document.querySelector('${approve}') && document.querySelector('.agentic-computer-status').textContent.includes('승인 대기')`);
      if (mode === 'reject') {
        await click(c, '[data-agentic-decision="reject"]');
        const reply = await request(index + 1);
        assert(JSON.stringify(reply.input).includes('computer_use_declined'), 'Denied access');
        h.release(res => replyCodexText(res, '승인이 거절되었습니다.'));
      } else if (mode === 'stop') {
        await click(c, '#startAgenticRunBtn[data-agentic-run-action="cancel"]');
      } else {
        assert(await h.mainClient.evaluate(shortcut), 'Only send a shortcut owned by the test app');
        execFileSync(python, ['-I', '-B', '-c', `
import win32api as win
keys = [0x11, 0x12, 0x10, 0x7B]
assert not any(win.GetAsyncKeyState(k) & 0x8000 for k in keys)
for k in keys: win.keybd_event(k, 0, 0, 0)
for k in reversed(keys): win.keybd_event(k, 0, 2, 0)
`], { windowsHide: true });
      }
      await waitFor(c, "document.querySelector('.agentic-computer-status').hidden && !document.querySelector('[data-agentic-decision=approve]')");
      assert(!await h.mainClient.evaluate(shortcut), 'Shortcut remained registered after ' + mode);
      console.log(mode, 'OK');
    }
    assert(await c.evaluate('!window.__usabilityErrors.length'), 'Renderer errors');
    console.log('Computer UI OK', h.outputDir);
  } catch (error) {
    console.error(h.outputDir, await c.evaluate(`JSON.stringify({errors:window.__usabilityErrors, picker:document.querySelector('.agentic-computer-picker [role=status]')?.textContent, status:document.querySelector('.agentic-computer-status')?.textContent, notice:document.querySelector('.agentic-composer-notice')?.textContent, run:document.querySelector('#startAgenticRunBtn')?.outerHTML})`));
    throw error;
  } finally {
    target.kill();
    await h.close();
  }
}

main().catch(error => {
  console.error('SMOKE FAIL:', error);
  process.exitCode = 1;
});
