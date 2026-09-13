/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { waitForProcessFixtureSync, assertProcessFixtureStopped } = require('./process-smoke-utils');
const { ensureAgenticHome } = require('../src/agentic/privateHome');
const { appendBoundedText } = require('../src/agentic/toolOutput');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { createCodeExecutionTools, resolvePython } = require('../src/agentic/tools/codeExecutionTool');
const { listProcesses } = require('../src/agentic/tools/processRegistry');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createAbortRegistrationRaceSignal(reason, readyPath) {
  const controller = new AbortController();
  let tripped = false;
  return {
    signal: {
      get aborted() {
        return controller.signal.aborted;
      },
      get reason() {
        return controller.signal.reason;
      },
      addEventListener(type, listener, options) {
        if (!tripped) {
          waitForProcessFixtureSync(readyPath);
          tripped = true;
          controller.abort(reason);
        }
        controller.signal.addEventListener(type, listener, options);
      },
      removeEventListener(type, listener) {
        controller.signal.removeEventListener(type, listener);
      }
    },
    get tripped() {
      return tripped;
    }
  };
}

async function waitForFile(filePath, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(filePath)) return;
    await delay(25);
  }
  throw new Error(`timed out waiting for ${filePath}`);
}

function pythonTreeCode(markerPath, readyPath, markerDelaySeconds = 30) {
  const childCode = [
    'import time',
    'from pathlib import Path',
    `time.sleep(${markerDelaySeconds})`,
    `Path(${JSON.stringify(markerPath)}).write_text('descendant-survived', encoding='utf-8')`
  ].join('\n');
  return [
    'import subprocess, sys, time, os, json',
    'from pathlib import Path',
    `child = subprocess.Popen([sys.executable, '-c', ${JSON.stringify(childCode)}])`,
    `ready = Path(${JSON.stringify(readyPath)})`,
    `ready.with_suffix('.tmp').write_text(json.dumps({"parentPid": os.getpid(), "childPid": child.pid}), encoding='utf-8')`,
    "ready.with_suffix('.tmp').replace(ready)",
    'time.sleep(60)'
  ].join('\n');
}

async function main() {
  const overflowedOutput = appendBoundedText('', 'x'.repeat(5000), 4096);
  const completedOutput = appendBoundedText(overflowedOutput, '\n', 4096);
  assert(
    completedOutput.includes('Output truncated while process was running'),
    'a trailing chunk should preserve the live output truncation marker'
  );

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-process-life-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'process-lifecycle',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: { ...workspace.policy, executeMode: 'allow' },
      policyHash: workspace.policyHash
    },
    toolsets: ['terminal']
  });

  const bg = await registry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'console.log("watch-ready"); setTimeout(() => process.exit(0), 100)'],
    background: true,
    notifyOnComplete: true,
    watchPatterns: ['watch-ready']
  });
  assert(bg.ok === true && bg.processId, 'background process should start');
  const waited = await registry.execute('process', { operation: 'wait', processId: bg.processId, timeoutMs: 5000 });
  assert(waited.ok === true, 'process wait should complete');
  const logs = await registry.execute('process', { operation: 'logs', processId: bg.processId, limit: 20 });
  assert(logs.logs.some((row) => String(row.text || '').includes('watch-ready')), 'process logs should persist output');
  const notifications = await registry.execute('process', { operation: 'notifications', processId: bg.processId, limit: 20 });
  assert(notifications.notifications.some((row) => row.type === 'complete'), 'notify_on_complete should emit complete notification');
  assert(notifications.notifications.some((row) => row.type === 'watch_pattern'), 'watch pattern should emit notification');
  const closed = await registry.execute('process', { operation: 'close', processId: bg.processId });
  assert(closed.ok === true, 'process close should mark an exited process closed');

  const waitLeak = await registry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'setTimeout(() => process.exit(0), 30000)'],
    background: true
  });
  const otherWorkspaceRoot = path.join(tempRoot, 'other-repo');
  fs.mkdirSync(otherWorkspaceRoot, { recursive: true });
  const otherWorkspace = ensureAgenticWorkspace(dataRoot, otherWorkspaceRoot);
  const otherRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'process-lifecycle-other',
    workspaceContext: {
      workspaceId: otherWorkspace.id,
      workspaceRoot: otherWorkspace.root,
      policy: { ...otherWorkspace.policy, executeMode: 'allow' },
      policyHash: otherWorkspace.policyHash
    },
    toolsets: ['terminal']
  });
  const foreignGet = await otherRegistry.execute('process', { operation: 'get', processId: waitLeak.processId });
  assert(foreignGet.process === null, 'another workspace must not inspect a background process');
  const foreignLogs = await otherRegistry.execute('process', { operation: 'logs', processId: waitLeak.processId });
  assert(foreignLogs.ok === false && foreignLogs.reason === 'process_not_found', 'another workspace must not read process logs');
  const foreignKill = await otherRegistry.execute('process', { operation: 'kill', processId: waitLeak.processId });
  assert(foreignKill.ok === false && foreignKill.reason === 'process_not_found', 'another workspace must not kill a background process');
  const ownerGetAfterForeignKill = await registry.execute('process', { operation: 'get', processId: waitLeak.processId });
  assert(ownerGetAfterForeignKill.process?.status === 'running', 'foreign process operations must leave the owner process running');
  const warnings = [];
  const onWarning = (warning) => warnings.push(String(warning?.name || warning));
  process.on('warning', onWarning);
  try {
    for (let index = 0; index < 12; index += 1) {
      const timedOut = await registry.execute('process', {
        operation: 'wait',
        processId: waitLeak.processId,
        timeoutMs: 100
      });
      assert(timedOut.ok === false && timedOut.reason === 'process_wait_timeout', 'process wait fixture should time out');
    }
    await delay(25);
  } finally {
    process.removeListener('warning', onWarning);
    await registry.execute('process', { operation: 'kill', processId: waitLeak.processId });
  }
  assert(!warnings.includes('MaxListenersExceededWarning'), 'timed-out process waits should remove close/error listeners');

  const reconcileDataRoot = path.join(tempRoot, 'reconcile-data');
  const reconcileHome = ensureAgenticHome(reconcileDataRoot);
  fs.mkdirSync(reconcileHome.processesDir, { recursive: true });
  fs.writeFileSync(path.join(reconcileHome.processesDir, 'processes.json'), JSON.stringify({
    processes: [{
      id: 'process_stale_running',
      workspaceId: workspace.id,
      status: 'running',
      pid: 999999,
      startedAt: new Date(Date.now() - 60000).toISOString(),
      updatedAt: new Date(Date.now() - 60000).toISOString()
    }]
  }, null, 2), 'utf8');
  const reconciled = listProcesses(reconcileDataRoot, workspace.id);
  assert(reconciled[0]?.status === 'interrupted', 'persisted running process without a live handle should reconcile to interrupted');

  let codeExecutionChecked = false;
  if (resolvePython('')) {
    codeExecutionChecked = true;
    const codeOptions = {
      dataRoot,
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: { ...workspace.policy, executeMode: 'allow' },
      agenticConfig: {
        codeExecution: {
          mode: 'project',
          timeoutMs: 10000,
          stdoutMaxBytes: 4096,
          allowedTools: ['read_file']
        }
      }
    };
    const codeTools = createCodeExecutionTools(codeOptions);
    const control = await codeTools.execute_code.execute({ code: "print('code-execution-control')" });
    assert(control.ok === true && String(control.stdout || '').includes('code-execution-control'), 'execute_code normal control should complete');

    const rpcFixture = path.join(workspace.root, 'execute-code-rpc.txt');
    fs.writeFileSync(rpcFixture, 'execute-code-rpc-control', 'utf8');
    const rpcControl = await codeTools.execute_code.execute({
      code: [
        'from private_tools import read_file',
        "result = read_file('execute-code-rpc.txt')",
        "print(result.get('content', ''))"
      ].join('\n')
    });
    assert(rpcControl.ok === true, 'execute_code RPC control should complete after the client half-closes its write side');
    assert(String(rpcControl.stdout || '').includes('execute-code-rpc-control'), 'execute_code RPC should return asynchronous tool output');
    assert(rpcControl.toolCallsMade === 1, `execute_code RPC should record one tool call, got ${rpcControl.toolCallsMade}`);

    const noisy = await codeTools.execute_code.execute({ code: "print('x' * 200000)" });
    assert(Buffer.byteLength(String(noisy.stdout || ''), 'utf8') <= 4096, 'execute_code stdout should remain bounded while running');
    assert(String(noisy.stdout || '').includes('Output truncated while process was running'), 'execute_code bounded output should disclose truncation');

    const registrationRaceMarker = path.join(tempRoot, 'code-exec-abort-registration-race.txt');
    const registrationRaceReady = path.join(tempRoot, 'code-exec-abort-registration-ready.json');
    const registrationRace = createAbortRegistrationRaceSignal('execute_code_abort_registration_race', registrationRaceReady);
    let registrationRaceError = '';
    try {
      await codeTools.execute_code.execute({
        code: pythonTreeCode(registrationRaceMarker, registrationRaceReady)
      }, { signal: registrationRace.signal });
    } catch (err) {
      registrationRaceError = String(err?.message || err);
    }
    assert(registrationRace.tripped, 'execute_code race fixture should abort immediately before listener registration');
    assert(registrationRaceError.includes('execute_code_abort_registration_race'), 'execute_code abort registration race should reject with its reason');
    await assertProcessFixtureStopped(registrationRaceReady, 'execute_code abort registration race');
    assert(!fs.existsSync(registrationRaceMarker), 'execute_code abort registration race should terminate the spawned process');

    const failingFs = new Proxy(fs, {
      get(target, property) {
        if (property === 'mkdtempSync') return () => { throw new Error('synthetic_temp_failure'); };
        const value = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      }
    });
    const failingTools = createCodeExecutionTools({ ...codeOptions, fsImpl: failingFs });
    let setupError = '';
    await Promise.race([
      failingTools.execute_code.execute({ code: "print('never')" }).then(
        () => { throw new Error('execute_code setup failure unexpectedly resolved'); },
        (err) => { setupError = String(err?.message || err); }
      ),
      delay(3000).then(() => { throw new Error('execute_code setup failure remained pending'); })
    ]);
    assert(setupError.includes('synthetic_temp_failure'), 'execute_code setup failure should reject instead of remaining pending');

    const timeoutMarker = path.join(tempRoot, 'code-exec-timeout-marker.txt');
    const timeoutReady = path.join(tempRoot, 'code-exec-timeout-ready.txt');
    const timeoutTools = createCodeExecutionTools({
      ...codeOptions,
      agenticConfig: {
        ...codeOptions.agenticConfig,
        codeExecution: { ...codeOptions.agenticConfig.codeExecution, timeoutMs: 1000 }
      }
    });
    const timeoutResult = await timeoutTools.execute_code.execute({
      code: pythonTreeCode(timeoutMarker, timeoutReady)
    });
    assert(timeoutResult.status === 'timeout' && timeoutResult.processTreeExited === true, 'execute_code timeout should wait for process-tree termination');
    assert(fs.existsSync(timeoutReady), 'execute_code timeout fixture should start its descendant');
    await assertProcessFixtureStopped(timeoutReady, 'execute_code timeout');
    assert(!fs.existsSync(timeoutMarker), 'execute_code timeout should prevent descendant marker writes');

    const abortMarker = path.join(tempRoot, 'code-exec-abort-marker.txt');
    const abortReady = path.join(tempRoot, 'code-exec-abort-ready.txt');
    const abortController = new AbortController();
    const abortRun = codeTools.execute_code.execute({
      code: pythonTreeCode(abortMarker, abortReady)
    }, { signal: abortController.signal });
    await waitForFile(abortReady);
    abortController.abort('execute_code_abort_smoke');
    let abortError = '';
    try {
      await abortRun;
    } catch (err) {
      abortError = String(err?.message || err);
    }
    assert(abortError.includes('execute_code_abort_smoke'), 'execute_code abort should reject with the abort reason');
    await assertProcessFixtureStopped(abortReady, 'execute_code abort');
    assert(!fs.existsSync(abortMarker), 'execute_code abort should prevent descendant marker writes');
  }

  console.log(JSON.stringify({ ok: true, processId: bg.processId, codeExecutionChecked }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
