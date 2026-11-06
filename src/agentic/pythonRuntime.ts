const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function addCandidate(candidates, value) {
  const text = String(value || '').trim();
  if (text) candidates.push(text);
}

function addExistingFileCandidate(candidates, filePath, fsImpl = fs) {
  if (!filePath) return;
  try {
    if (fsImpl.existsSync(filePath)) candidates.push(filePath);
  } catch {
    // Ignore unreadable install roots.
  }
}

function addWindowsPythonBaseCandidates(candidates, baseDir, fsImpl = fs) {
  if (!baseDir) return;
  try {
    const entries = fsImpl.readdirSync(baseDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory && entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => /^Python\d+/i.test(name))
      .sort()
      .reverse();
    for (const name of entries) {
      addExistingFileCandidate(candidates, path.join(baseDir, name, 'python.exe'), fsImpl);
    }
  } catch {
    // Ignore missing install roots.
  }
  addExistingFileCandidate(candidates, path.join(baseDir, 'Launcher', 'py.exe'), fsImpl);
}

function addWindowsPythonInstallCandidates(candidates, options: any = {}) {
  const env = options.env || process.env;
  const fsImpl = options.fs || fs;
  const localBases = [
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs', 'Python') : '',
    env.USERPROFILE ? path.join(env.USERPROFILE, 'AppData', 'Local', 'Programs', 'Python') : ''
  ];
  const globalBases = [env.ProgramFiles, env['ProgramFiles(x86)']];
  for (const base of [...localBases, ...globalBases]) addWindowsPythonBaseCandidates(candidates, base, fsImpl);
}

function uniqueCandidates(candidates, platform = process.platform) {
  const seen = new Set();
  const result = [];
  for (const candidate of candidates) {
    const key = platform === 'win32' ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result;
}

function pythonCandidates(pythonPath = '', options: any = {}) {
  const platform = options.platform || process.platform;
  const candidates = [];
  addCandidate(candidates, pythonPath);
  if (platform === 'win32') {
    addCandidate(candidates, 'python.exe');
    addCandidate(candidates, 'python');
    addCandidate(candidates, 'py.exe');
    addCandidate(candidates, 'py');
    addCandidate(candidates, 'python3');
    addWindowsPythonInstallCandidates(candidates, options);
  } else {
    addCandidate(candidates, 'python3');
    addCandidate(candidates, 'python');
  }
  return uniqueCandidates(candidates, platform);
}

function resolvePython(pythonPath = '', options: any = {}) {
  const spawnSyncImpl = options.spawnSync || spawnSync;
  for (const candidate of pythonCandidates(pythonPath, options)) {
    try {
      const result = spawnSyncImpl(candidate, ['-c', 'import sys; print(sys.version_info[0])'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000
      });
      if (result.status === 0 && String(result.stdout || '').trim() === '3') return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return '';
}

module.exports = { resolvePython, pythonCandidates };
