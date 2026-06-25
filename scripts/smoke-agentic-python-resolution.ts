/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pythonCandidates, resolvePython } = require('../src/agentic/tools/codeExecutionTool');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-python-resolution-'));
  try {
    const localPythonDir = path.join(tempRoot, 'Programs', 'Python', 'Python313');
    const configuredDir = path.join(tempRoot, 'Configured');
    fs.mkdirSync(localPythonDir, { recursive: true });
    fs.mkdirSync(configuredDir, { recursive: true });
    const localPython = path.join(localPythonDir, 'python.exe');
    const configuredPython = path.join(configuredDir, 'python.exe');
    fs.writeFileSync(localPython, '');
    fs.writeFileSync(configuredPython, '');

    const env = {
      LOCALAPPDATA: tempRoot,
      USERPROFILE: path.join(tempRoot, 'User'),
      Path: 'C:\\Windows\\System32'
    };
    const candidates = pythonCandidates('', { platform: 'win32', env });
    assert(candidates.includes(localPython), 'Windows local Python install should be discovered outside PATH');

    const ordered = pythonCandidates(configuredPython, { platform: 'win32', env });
    assert(ordered[0] === configuredPython, 'configured Python path should remain the first candidate');

    const resolved = resolvePython('', {
      platform: 'win32',
      env,
      spawnSync(candidate) {
        return {
          status: candidate === localPython ? 0 : 1,
          stdout: candidate === localPython ? '3\r\n' : '',
          stderr: ''
        };
      }
    });
    assert(resolved === localPython, 'resolvePython should fall back to discovered local Python install');

    console.log(JSON.stringify({ ok: true, discovered: localPython }));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main();
