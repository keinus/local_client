/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { waitForProcessFixtureSync, assertProcessFixtureStopped } = require('./process-smoke-utils');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { executeToolWithTimeout } = require('../src/agentic/runtime/toolExecutor');
const { decideApproval, listPendingApprovals } = require('../src/agentic/approvalStore');
const { initWiki } = require('../src/wikiStore');
const { decodeProcessOutputChunk } = require('../src/agentic/processOutput');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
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

function writeNodeTreeFixture(dir) {
  const childPath = path.join(dir, 'terminal-tree-child.js');
  const parentPath = path.join(dir, 'terminal-tree-parent.js');
  fs.writeFileSync(childPath, [
    "const fs = require('node:fs');",
    'const markerPath = process.argv[2];',
    'const delayMs = Number(process.argv[3] || 0);',
    "setTimeout(() => fs.writeFileSync(markerPath, 'descendant-survived'), delayMs);"
  ].join('\n'), 'utf8');
  fs.writeFileSync(parentPath, [
    "const fs = require('node:fs');",
    "const { spawn } = require('node:child_process');",
    'const [childPath, markerPath, readyPath, markerDelayMs, parentDelayMs] = process.argv.slice(2);',
    "const child = spawn(process.execPath, [childPath, markerPath, markerDelayMs], { stdio: 'ignore' });",
    "fs.writeFileSync(readyPath + '.tmp', JSON.stringify({ parentPid: process.pid, childPid: child.pid }));",
    "fs.renameSync(readyPath + '.tmp', readyPath);",
    'setTimeout(() => process.exit(0), Number(parentDelayMs || 60000));'
  ].join('\n'), 'utf8');
  return { childPath, parentPath };
}

function nodeTreeArgs(fixture, markerPath, readyPath, markerDelayMs, parentDelayMs = 60000) {
  return [fixture.parentPath, fixture.childPath, markerPath, readyPath, String(markerDelayMs), String(parentDelayMs)];
}

async function expectReject(promise, code) {
  try {
    await promise;
  } catch (err) {
    assert(String(err.message || '').includes(code), `expected ${code}, got ${err.message}`);
    return err;
  }
  throw new Error(`expected rejection ${code}`);
}

async function main() {
  const koreanText = '\uD55C\uAE00';
  assert(
    decodeProcessOutputChunk(Buffer.from('wsl: utf16 warning', 'utf16le')) === 'wsl: utf16 warning',
    'terminal output should decode utf16le chunks without NUL separators'
  );
  assert(
    decodeProcessOutputChunk(Buffer.from(koreanText, 'utf8')) === koreanText,
    'terminal output should preserve utf8 Korean chunks'
  );
  assert(
    decodeProcessOutputChunk(Buffer.from([0xc7, 0xd1, 0xb1, 0xdb])) === koreanText,
    'terminal output should decode Korean cp949/euc-kr chunks'
  );
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-terminal-'));
  const treeFixture = writeNodeTreeFixture(tempRoot);
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const baseContext = {
    workspaceId: workspace.id,
    workspaceRoot: workspace.root,
    policy: workspace.policy,
    policyHash: workspace.policyHash
  };

  const askRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'terminal-smoke',
    workspaceContext: baseContext,
    toolsets: ['terminal']
  });
  assert(askRegistry.names().includes('terminal'), 'terminal toolset should expose terminal');
  const terminalSpec = askRegistry.toolSpecs().find((spec) => spec?.function?.name === 'terminal');
  assert(String(terminalSpec?.function?.description || '').includes('Windows PowerShell 5.1'), 'terminal tool schema should disclose the Windows PowerShell 5.1 runtime');
  assert(String(terminalSpec?.function?.description || '').includes('do not use && or ||'), 'terminal tool schema should reject unsupported PowerShell chaining operators');
  assert(String(terminalSpec?.function?.description || '').includes('Foreground commands run with stdin closed'), 'terminal tool schema should require unattended foreground commands');
  assert(String(terminalSpec?.function?.description || '').includes('target CLI non-interactive flags'), 'terminal tool schema should request CLI-specific non-interactive flags');
  const pending = await askRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'console.log("approval")']
  });
  assert(pending.approval_required === true, 'terminal should request approval by default');
  assert(listPendingApprovals(dataRoot, workspace.id).some((row) => row.id === pending.approvalId), 'terminal approval should be stored');
  await expectReject(askRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'console.log("outside")'],
    workdir: '..'
  }), 'workspace_path_escape');

  const streamEvents = [];
  const allowRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'terminal-smoke',
    workspaceContext: {
      ...baseContext,
      policy: { ...workspace.policy, executeMode: 'allow' }
    },
    toolsets: ['terminal'],
    onEvent: (event) => streamEvents.push(event)
  });
  const out = await allowRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'console.log(process.cwd())'],
    timeoutMs: 5000
  });
  assert(out.ok === true && out.stdout.includes(workspace.root), 'foreground command should run in workspace cwd');
  assert(
    streamEvents.some((event) => event.type === 'tool_delta' && event.output?.stream === 'stdout' && String(event.output?.text || '').includes(workspace.root)),
    'foreground command stdout should stream as tool_delta'
  );
  if (process.platform === 'win32') {
    const inheritedModulePath = path.join(tempRoot, 'inherited-modules');
    const incompatibleUtility = path.join(inheritedModulePath, 'Microsoft.PowerShell.Utility');
    fs.mkdirSync(incompatibleUtility, { recursive: true });
    fs.writeFileSync(path.join(incompatibleUtility, 'Microsoft.PowerShell.Utility.psm1'),
      ["function New-Object { throw 'Incompatible Utility module' }", "function Get-FileHash { throw 'Incompatible Utility module' }"].join('\n'));
    const fixture = 'PowerShell module path regression\n';
    fs.writeFileSync(path.join(workspaceRoot, 'hash-input.txt'), fixture);
    const expectedHash = createHash('sha256').update(fixture).digest('hex').toUpperCase();
    const hashInput = {
      command: "(Get-FileHash -LiteralPath 'hash-input.txt' -Algorithm SHA256 -ErrorAction Stop).Hash",
      timeoutMs: 10000
    };
    const originalModulePath = process.env.PSModulePath;
    process.env.PSModulePath = inheritedModulePath;
    try {
      const replay = async (input) => {
        const approval = await askRegistry.execute('terminal', input);
        assert(approval.approval_required && approval.approvalId, 'hash command should require approval before replay');
        return (await decideApproval(dataRoot, approval.approvalId, { approved: true, decidedBy: 'smoke' })).replayResult;
      };
      for (const [label, execute] of [['direct', (input) => allowRegistry.execute('terminal', input)], ['approved', replay]] as const) {
        const foreground = await execute(hashInput);
        assert(foreground?.ok === true && foreground.stdout.trim() === expectedHash,
          `${label} PowerShell Get-FileHash should load the system module: ${foreground?.stderr || foreground?.error || ''}`);
        const background = await execute({ ...hashInput, background: true });
        assert(background?.ok === true && background.processId, `${label} background hash command should start`);
        const waited = await allowRegistry.execute('process', { operation: 'wait', processId: background.processId, timeoutMs: 10000 });
        const logs = await allowRegistry.execute('process', { operation: 'logs', processId: background.processId });
        assert(waited.ok === true && logs.logs.some((row) => String(row.text || '').trim() === expectedHash),
          `${label} background PowerShell Get-FileHash should return the expected digest`);
      }
      assert(process.env.PSModulePath === inheritedModulePath, 'PowerShell execution should preserve the parent module path');
    } finally {
      if (originalModulePath === undefined) delete process.env.PSModulePath;
      else process.env.PSModulePath = originalModulePath;
    }
  }
  const foregroundStdin = await allowRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'const timer = setTimeout(() => process.exit(2), 5000); process.stdin.once("end", () => { clearTimeout(timer); console.log("FOREGROUND_STDIN_CLOSED"); }); process.stdin.resume();'],
    timeoutMs: 1000
  });
  assert(
    foregroundStdin.ok === true && String(foregroundStdin.stdout || '').includes('FOREGROUND_STDIN_CLOSED'),
    'foreground command should receive stdin EOF instead of waiting for interactive input'
  );
  const activeCommandStartedAt = Date.now();
  const activeCommand = await allowRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'let count = 0; const interval = setInterval(() => console.log(`active-${++count}`), 100); setTimeout(() => { clearInterval(interval); console.log("active-done"); }, 1200);'],
    timeoutMs: 500
  });
  assert(activeCommand.ok === true, 'foreground output activity should extend the idle timeout');
  assert(Date.now() - activeCommandStartedAt >= 1000, 'foreground activity fixture should outlive its idle timeout');
  assert(String(activeCommand.stdout || '').includes('active-done'), 'foreground activity fixture should finish normally');

  let executorDeltaCount = 0;
  const executorResult = await executeToolWithTimeout({
    execute(_name, _input, ctx) {
      return new Promise((resolve) => {
        const interval = setInterval(() => {
          executorDeltaCount += 1;
          ctx.onEvent({ type: 'tool_delta', output: { stream: 'stdout', text: `executor-${executorDeltaCount}\n` } });
        }, 100);
        setTimeout(() => {
          clearInterval(interval);
          resolve({ ok: true, stdout: 'executor-done' });
        }, 900);
      });
    }
  }, {
    id: 'terminal-outer-timeout-smoke',
    name: 'terminal',
    arguments: { timeoutMs: 500 }
  }, {
    timeoutMs: 300,
    onEvent: () => {}
  });
  assert(executorResult.ok === true && executorDeltaCount >= 5, 'generic tool timeout must not undercut terminal activity handling');

  const maxBoundRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'terminal-smoke',
    workspaceContext: {
      ...baseContext,
      policy: { ...workspace.policy, executeMode: 'allow' }
    },
    toolsets: ['terminal'],
    agenticConfig: {
      approvals: { alwaysAllow: true },
      terminal: { defaultTimeoutMs: 250, foregroundMaxTimeoutMs: 700 }
    }
  });
  const maxTimeoutError = await expectReject(maxBoundRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'setInterval(() => console.log("bounded-active"), 100)'],
    timeoutMs: 250
  }), 'terminal_timeout');
  assert(maxTimeoutError.timeoutKind === 'max', 'continuous output should still stop at the terminal absolute runtime cap');
  assert(maxTimeoutError.maxTimeoutMs === 700, 'terminal absolute runtime cap should retain its configured value');
  if (process.platform === 'win32') {
    const delayedCloseStartedAt = Date.now();
    const delayedCloseOut = await allowRegistry.execute('terminal', {
      command: "Start-Process powershell.exe -ArgumentList '-NoProfile','-Command','Start-Sleep -Seconds 3' -NoNewWindow; Write-Output 'PARENT_EXITED'; exit 0",
      timeoutMs: 2000
    });
    assert(delayedCloseOut.ok === true && String(delayedCloseOut.stdout || '').includes('PARENT_EXITED'), 'foreground parent exit should use its real exit code while descendant stdio remains open');
    assert(Date.now() - delayedCloseStartedAt < 2500, 'foreground parent exit should not wait for descendant stdio close');
    const koreanOut = await allowRegistry.execute('terminal', {
      command: "$text = [string][char]0xD55C + [string][char]0xAE00; $bytes = [Text.Encoding]::GetEncoding(949).GetBytes($text); [Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)",
      timeoutMs: 5000
    });
    assert(koreanOut.ok === true && String(koreanOut.stdout || '').includes(koreanText), 'foreground command should decode Korean legacy console output');
    const cmdShimOut = await allowRegistry.execute('terminal', {
      command: 'npm.cmd',
      args: ['--version'],
      timeoutMs: 10000
    });
    assert(cmdShimOut.ok === true && /^\d+\./m.test(String(cmdShimOut.stdout || '')), 'structured .cmd invocation should retain shell compatibility');
    const cmdletArgsOut = await allowRegistry.execute('terminal', {
      command: 'Write-Output',
      args: ['cmdlet-args-ok'],
      timeoutMs: 10000
    });
    assert(
      cmdletArgsOut.ok === true && String(cmdletArgsOut.stdout || '').includes('cmdlet-args-ok'),
      'PowerShell cmdlet + args input should remain inside PowerShell instead of direct spawn'
    );
  }

  const controlMarker = path.join(tempRoot, 'terminal-tree-control.txt');
  const controlReady = path.join(tempRoot, 'terminal-tree-control-ready.txt');
  const control = await allowRegistry.execute('terminal', {
    command: process.execPath,
    args: nodeTreeArgs(treeFixture, controlMarker, controlReady, 500, 1500),
    timeoutMs: 5000
  });
  assert(control.ok === true, `normal foreground process tree control failed: ${control.stderr || control.stdout || control.exitCode}`);
  await waitForFile(controlMarker);
  assert(fs.existsSync(controlMarker), 'normal foreground process tree control should write its marker');

  const foregroundRaceMarker = path.join(tempRoot, 'terminal-foreground-abort-registration-race.txt');
  const foregroundRaceReady = path.join(tempRoot, 'terminal-foreground-abort-registration-ready.json');
  const foregroundRace = createAbortRegistrationRaceSignal('terminal_abort_registration_race', foregroundRaceReady);
  let foregroundRaceError = '';
  try {
    await allowRegistry.execute('terminal', {
      command: process.execPath,
      args: nodeTreeArgs(treeFixture, foregroundRaceMarker, foregroundRaceReady, 30000),
      timeoutMs: 5000
    }, { signal: foregroundRace.signal });
  } catch (err) {
    foregroundRaceError = String(err?.message || err);
  }
  assert(foregroundRace.tripped, 'foreground race fixture should abort immediately before listener registration');
  assert(foregroundRaceError.includes('terminal_abort_registration_race'), 'foreground abort registration race should reject with its reason');
  await assertProcessFixtureStopped(foregroundRaceReady, 'foreground abort registration race');
  assert(!fs.existsSync(foregroundRaceMarker), 'foreground abort registration race should terminate the spawned process');

  const backgroundRaceMarker = path.join(tempRoot, 'terminal-background-abort-registration-race.txt');
  const backgroundRaceReady = path.join(tempRoot, 'terminal-background-abort-registration-ready.json');
  const backgroundRace = createAbortRegistrationRaceSignal('terminal_background_abort_registration_race', backgroundRaceReady);
  let backgroundRaceError = '';
  let backgroundRaceResult: any = null;
  try {
    backgroundRaceResult = await allowRegistry.execute('terminal', {
      command: process.execPath,
      args: nodeTreeArgs(treeFixture, backgroundRaceMarker, backgroundRaceReady, 30000),
      background: true
    }, { signal: backgroundRace.signal });
  } catch (err) {
    backgroundRaceError = String(err?.message || err);
  }
  if (backgroundRaceResult?.processId) {
    await allowRegistry.execute('process', { operation: 'kill', processId: backgroundRaceResult.processId });
  }
  assert(backgroundRace.tripped, 'background race fixture should abort immediately before listener registration');
  assert(backgroundRaceError.includes('terminal_background_abort_registration_race'), 'background abort registration race should reject with its reason');
  await assertProcessFixtureStopped(backgroundRaceReady, 'background abort registration race');
  assert(!fs.existsSync(backgroundRaceMarker), 'background abort registration race should terminate the spawned process');

  const timeoutMarker = path.join(tempRoot, 'terminal-tree-timeout.txt');
  const timeoutReady = path.join(tempRoot, 'terminal-tree-timeout-ready.txt');
  await expectReject(allowRegistry.execute('terminal', {
    command: process.execPath,
    args: nodeTreeArgs(treeFixture, timeoutMarker, timeoutReady, 30000),
    timeoutMs: 1000
  }), 'terminal_timeout');
  assert(fs.existsSync(timeoutReady), 'foreground timeout fixture should start its descendant before termination');
  await assertProcessFixtureStopped(timeoutReady, 'foreground timeout');
  assert(!fs.existsSync(timeoutMarker), 'foreground timeout should terminate descendants before they write a marker');

  const abortMarker = path.join(tempRoot, 'terminal-tree-abort.txt');
  const abortReady = path.join(tempRoot, 'terminal-tree-abort-ready.txt');
  const abortController = new AbortController();
  const abortRun = allowRegistry.execute('terminal', {
    command: process.execPath,
    args: nodeTreeArgs(treeFixture, abortMarker, abortReady, 30000),
    timeoutMs: 10000
  }, { signal: abortController.signal });
  await waitForFile(abortReady);
  abortController.abort('terminal_abort_smoke');
  await expectReject(abortRun, 'terminal_abort_smoke');
  await assertProcessFixtureStopped(abortReady, 'foreground abort');
  assert(!fs.existsSync(abortMarker), 'foreground abort should terminate descendants before they write a marker');

  const backgroundMarker = path.join(tempRoot, 'terminal-tree-background.txt');
  const backgroundReady = path.join(tempRoot, 'terminal-tree-background-ready.txt');
  const treeBackground = await allowRegistry.execute('terminal', {
    command: process.execPath,
    args: nodeTreeArgs(treeFixture, backgroundMarker, backgroundReady, 30000),
    background: true
  });
  await waitForFile(backgroundReady);
  const treeKilled = await allowRegistry.execute('process', { operation: 'kill', processId: treeBackground.processId });
  assert(treeKilled.ok === true, 'background process tree should be killable');
  await assertProcessFixtureStopped(backgroundReady, 'background kill');
  assert(!fs.existsSync(backgroundMarker), 'background kill should terminate descendants before they write a marker');

  const backgroundAbortMarker = path.join(tempRoot, 'terminal-tree-background-abort.txt');
  const backgroundAbortReady = path.join(tempRoot, 'terminal-tree-background-abort-ready.txt');
  const backgroundAbortController = new AbortController();
  await allowRegistry.execute('terminal', {
    command: process.execPath,
    args: nodeTreeArgs(treeFixture, backgroundAbortMarker, backgroundAbortReady, 30000),
    background: true
  }, { signal: backgroundAbortController.signal });
  await waitForFile(backgroundAbortReady);
  backgroundAbortController.abort('terminal_background_abort_smoke');
  await assertProcessFixtureStopped(backgroundAbortReady, 'background abort');
  assert(!fs.existsSync(backgroundAbortMarker), 'background abort should terminate descendants before they write a marker');

  const stdinBackground = await allowRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', 'const timer = setTimeout(() => process.exit(2), 5000); process.stdin.setEncoding("utf8"); process.stdin.once("data", (value) => { clearTimeout(timer); console.log(`BACKGROUND_STDIN:${value.trim()}`); setImmediate(() => process.exit(0)); });'],
    background: true
  });
  assert(stdinBackground.ok === true && stdinBackground.processId, 'background command should expose a process id for stdin');
  const stdinWrite = await allowRegistry.execute('process', {
    operation: 'stdin',
    processId: stdinBackground.processId,
    input: 'hello-background\n'
  });
  assert(stdinWrite.ok === true, 'background process stdin should remain writable');
  const stdinWait = await allowRegistry.execute('process', {
    operation: 'wait',
    processId: stdinBackground.processId,
    timeoutMs: 5000
  });
  assert(stdinWait.ok === true, 'background stdin fixture should exit after receiving input');
  const stdinLogs = await allowRegistry.execute('process', {
    operation: 'logs',
    processId: stdinBackground.processId
  });
  assert(
    stdinLogs.logs.some((row) => String(row?.text || '').includes('BACKGROUND_STDIN:hello-background')),
    'background process should preserve explicit process-tool stdin'
  );

  const bg = await allowRegistry.execute('terminal', {
    command: process.platform === 'win32' ? 'ping 127.0.0.1 -n 30' : 'printf bg-stream; sleep 30',
    background: true
  });
  assert(bg.ok === true && bg.processId, 'background command should return process id');
  await delay(1000);
  assert(
    streamEvents.some((event) => event.type === 'tool_delta' && event.output?.background === true && event.output?.stream === 'stdout'),
    'background command stdout should stream as tool_delta'
  );
  const listed = await allowRegistry.execute('process', { operation: 'list' });
  assert(listed.processes.some((row) => row.id === bg.processId), 'background process should be listed');
  const killed = await allowRegistry.execute('process', { operation: 'kill', processId: bg.processId });
  assert(killed.ok === true, 'background process should be killable');

  console.log(JSON.stringify({ ok: true, processId: bg.processId }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
