const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { assertPathAllowed } = require('../toolGuards');
const { appendBoundedText, limitText } = require('../toolOutput');
const { createFileTools } = require('./fileTools');
const { createTerminalTools } = require('./terminalTool');
const { attachAbortListener, spawnProcessTree, terminateProcessTree } = require('./processRegistry');

const DEFAULT_ALLOWED_TOOLS = ['read_file', 'write_file', 'search_files', 'patch', 'terminal'];

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

function normalizeAllowedTools(input) {
  const allowed = Array.isArray(input) && input.length ? input : DEFAULT_ALLOWED_TOOLS;
  return [...new Set(allowed.map((item) => String(item || '').trim()).filter((item) => DEFAULT_ALLOWED_TOOLS.includes(item)))];
}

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

function redactSecrets(value) {
  return String(value || '')
    .replace(/sk-[A-Za-z0-9_-]{20,}/g, 'sk-***')
    .replace(/(api[_-]?key|token|secret|password)\s*[:=]\s*([^\s"'`]+)/gi, '$1=***');
}

function emitExecutionDelta(options: any = {}, stream, text) {
  const chunk = limitText(redactSecrets(text), { maxBytes: 4000, maxLines: 120, maxLineLength: 1000 });
  if (!chunk || typeof options.onEvent !== 'function') return;
  options.onEvent({
    type: 'tool_delta',
    tool: options.toolName || 'execute_code',
    callId: options.toolCallId || '',
    output: {
      stream,
      text: chunk
    }
  });
}

function generatePrivateToolsModule(allowedTools) {
  const stubs = {
    read_file: 'def read_file(path, offset=1, limit=500):\n    return _call("read_file", {"path": path, "offset": offset, "limit": limit})\n',
    write_file: 'def write_file(path, content):\n    return _call("write_file", {"path": path, "content": content})\n',
    search_files: 'def search_files(pattern=None, query=None, target="content", path=".", file_glob=None, limit=50, offset=0, context=0):\n    return _call("search_files", {"query": query or pattern or "", "target": target, "path": path, "file_glob": file_glob, "limit": limit, "offset": offset, "context": context})\n',
    patch: 'def patch(path, old_string=None, new_string=None, replace_all=False, find=None, replace=None):\n    return _call("patch", {"path": path, "old_string": old_string if old_string is not None else find, "new_string": new_string if new_string is not None else replace, "replace_all": replace_all})\n',
    terminal: 'def terminal(command, timeout=None, workdir=None):\n    return _call("terminal", {"command": command, "timeout": timeout, "workdir": workdir, "background": False})\n'
  };
  return `
import json
import os
import shlex
import socket
import time

_HOST = os.environ.get("PRIVATE_TOOLS_HOST", "127.0.0.1")
_PORT = int(os.environ.get("PRIVATE_TOOLS_PORT", "0"))
_TOKEN = os.environ.get("PRIVATE_TOOLS_TOKEN", "")

def _call(tool_name, args):
    payload = json.dumps({"token": _TOKEN, "tool": tool_name, "args": args}, ensure_ascii=False) + "\\n"
    with socket.create_connection((_HOST, _PORT), timeout=300) as sock:
        sock.sendall(payload.encode("utf-8"))
        sock.shutdown(socket.SHUT_WR)
        chunks = []
        while True:
            chunk = sock.recv(65536)
            if not chunk:
                break
            chunks.append(chunk)
    raw = b"".join(chunks).decode("utf-8", errors="replace")
    data = json.loads(raw or "{}")
    if not data.get("ok"):
        raise RuntimeError(data.get("error") or "tool_call_failed")
    return data.get("result")

def json_parse(text):
    return json.loads(text, strict=False)

def shell_quote(value):
    return shlex.quote(str(value))

def retry(fn, max_attempts=3, delay=2):
    last = None
    for attempt in range(max(1, int(max_attempts))):
        try:
            return fn()
        except Exception as exc:
            last = exc
            if attempt + 1 < max_attempts:
                time.sleep(delay * (2 ** attempt))
    raise last

${allowedTools.map((name) => stubs[name]).filter(Boolean).join('\n')}
`;
}

function startRpcServer(handlers, token, limits, maxToolCalls) {
  let calls = 0;
  const callLog = [];
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    let raw = '';
    socket.setEncoding('utf8');
    socket.on('error', () => {
      // The Python client may disconnect while an async tool handler is still running.
    });
    socket.on('data', (chunk) => {
      raw += String(chunk || '');
    });
    socket.on('end', async () => {
      try {
        const request = JSON.parse(raw.trim() || '{}');
        if (request.token !== token) throw new Error('execute_code_rpc_auth_failed');
        const toolName = String(request.tool || '').trim();
        const handler = handlers[toolName];
        if (typeof handler !== 'function') throw new Error(`execute_code_tool_unavailable:${toolName}`);
        calls += 1;
        if (calls > maxToolCalls) throw new Error(`execute_code_tool_call_limit:${maxToolCalls}`);
        const result = await handler(request.args && typeof request.args === 'object' ? request.args : {});
        callLog.push({ tool: toolName, at: new Date().toISOString(), argsPreview: JSON.stringify(request.args || {}).slice(0, 200) });
        socket.end(JSON.stringify({ ok: true, result }));
      } catch (err) {
        socket.end(JSON.stringify({ ok: false, error: err?.message || String(err || 'execute_code_rpc_failed') }));
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        port: address && typeof address === 'object' ? address.port : 0,
        callLog,
        get calls() {
          return calls;
        }
      });
    });
  });
}

function buildHandlers(options, allowedTools) {
  const fileTools = createFileTools(options);
  const terminalTools = createTerminalTools(options);
  const handlers: any = {};
  if (allowedTools.includes('read_file')) handlers.read_file = fileTools.read_file.execute;
  if (allowedTools.includes('write_file')) handlers.write_file = fileTools.write_file.execute;
  if (allowedTools.includes('search_files')) handlers.search_files = fileTools.search_files.execute;
  if (allowedTools.includes('patch')) handlers.patch = fileTools.patch.execute;
  if (allowedTools.includes('terminal')) {
    handlers.terminal = async (input: any = {}) => terminalTools.terminal.execute({
      ...input,
      background: false,
      notify_on_complete: false,
      watch_patterns: []
    }, {
      onEvent: options.onEvent,
      toolName: options.toolName || 'execute_code',
      toolCallId: options.toolCallId || ''
    });
  }
  return handlers;
}

async function executePython(code, options: any = {}, config: any = {}) {
  const python = resolvePython(config.pythonPath || '');
  if (!python) throw new Error('execute_code_python_unavailable');
  const workspaceRoot = String(options.workspaceRoot || '').trim();
  if (!workspaceRoot) throw new Error('workspace_required');
  if (options.signal?.aborted) {
    const err: any = new Error(String(options.signal.reason || 'agentic_tool_aborted'));
    err.name = 'AbortError';
    err.code = 'agentic_tool_aborted';
    throw err;
  }

  const fsImpl = options.fsImpl || fs;
  const startRpcServerImpl = options.startRpcServer || startRpcServer;
  const timeoutMs = Math.max(1000, Math.min(1800000, Number(config.timeoutMs || 300000)));
  const stdoutMaxBytes = Math.max(1000, Math.min(10 * 1024 * 1024, Number(config.stdoutMaxBytes || 50000)));
  let cwd = '';
  let tmpdir = '';
  let rpc: any = null;
  let child: any = null;
  let timer: any = null;
  let abortCleanup: any = null;
  let cleanupPromise: any = null;
  let termination = { exited: true, forced: false };

  const closeRpcServer = async () => {
    if (!rpc?.server) return;
    await new Promise((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(closeTimer);
        resolve(null);
      };
      const closeTimer = setTimeout(finish, 1000);
      try {
        rpc.server.close(finish);
      } catch {
        finish();
      }
    });
  };
  const removeDir = (dir) => {
    if (!dir) return;
    try {
      fsImpl.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Cleanup is best-effort and must not strand the caller promise.
    }
  };
  const cleanup = (terminate = false) => {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      if (timer) clearTimeout(timer);
      abortCleanup?.();
      if (terminate && child) {
        try {
          termination = await terminateProcessTree(child);
        } catch {
          termination = { exited: false, forced: true };
        }
      }
      await closeRpcServer();
      removeDir(tmpdir);
      if (config.mode === 'strict') removeDir(cwd);
    })();
    return cleanupPromise;
  };

  try {
    cwd = config.mode === 'strict'
      ? fsImpl.mkdtempSync(path.join(os.tmpdir(), 'agentic-python-cwd-'))
      : assertPathAllowed(workspaceRoot, '.', options.policy || {}, 'execute').absolutePath;
    tmpdir = fsImpl.mkdtempSync(path.join(os.tmpdir(), 'agentic-exec-'));
    const token = crypto.randomBytes(24).toString('hex');
    const allowedTools = normalizeAllowedTools(config.allowedTools);
    const handlers = buildHandlers(options, allowedTools);
    const maxToolCalls = Math.max(1, Math.min(500, Number(config.maxToolCalls || 50)));
    rpc = await startRpcServerImpl(handlers, token, options.agenticConfig?.toolOutput || {}, maxToolCalls);
    if (options.signal?.aborted) {
      const err: any = new Error(String(options.signal.reason || 'agentic_tool_aborted'));
      err.name = 'AbortError';
      err.code = 'agentic_tool_aborted';
      throw err;
    }
    const modulePath = path.join(tmpdir, 'private_tools.py');
    const scriptPath = path.join(tmpdir, 'script.py');
    fsImpl.writeFileSync(modulePath, generatePrivateToolsModule(allowedTools), 'utf8');
    fsImpl.writeFileSync(scriptPath, String(code || ''), 'utf8');

    const env = {
      PATH: process.env.PATH || '',
      Path: process.env.Path || '',
      SystemRoot: process.env.SystemRoot || '',
      TEMP: process.env.TEMP || os.tmpdir(),
      TMP: process.env.TMP || os.tmpdir(),
      PYTHONPATH: tmpdir,
      PRIVATE_TOOLS_HOST: '127.0.0.1',
      PRIVATE_TOOLS_PORT: String(rpc.port),
      PRIVATE_TOOLS_TOKEN: token
    };
    if (options.signal?.aborted) {
      const err: any = new Error(String(options.signal.reason || 'agentic_tool_aborted'));
      err.name = 'AbortError';
      err.code = 'agentic_tool_aborted';
      throw err;
    }
    child = spawnProcessTree(python, [scriptPath], { cwd, env, shell: false, windowsHide: true });
    let stdout = '';
    let stderr = '';

    return await new Promise((resolve, reject) => {
      let settling = false;
      const finish = async (kind, payload: any = {}) => {
        if (settling) return;
        settling = true;
        const terminate = kind === 'timeout' || kind === 'abort';
        await cleanup(terminate);
        const common = {
          output: limitText(redactSecrets(stdout), { maxBytes: stdoutMaxBytes }),
          stdout: limitText(redactSecrets(stdout), { maxBytes: stdoutMaxBytes }),
          stderr: limitText(redactSecrets(stderr), { maxBytes: stdoutMaxBytes }),
          toolCallsMade: rpc?.calls || 0,
          toolCallLog: rpc?.callLog || []
        };
        if (kind === 'abort') {
          const err: any = payload.error || new Error('agentic_tool_aborted');
          err.name = 'AbortError';
          err.code = err.code || 'agentic_tool_aborted';
          err.processTreeExited = termination.exited === true;
          err.forced = termination.forced === true;
          reject(err);
          return;
        }
        if (kind === 'error') {
          reject(payload.error);
          return;
        }
        if (kind === 'timeout') {
          resolve({
            ok: false,
            status: 'timeout',
            error: `Script timed out after ${timeoutMs}ms and was killed.`,
            processTreeExited: termination.exited === true,
            forced: termination.forced === true,
            ...common
          });
          return;
        }
        resolve({
          ok: payload.code === 0,
          status: payload.code === 0 ? 'completed' : 'failed',
          exitCode: payload.code,
          signal: payload.signal || '',
          ...common
        });
      };

      child.stdout?.on('data', (chunk) => {
        const text = String(chunk || '');
        stdout = appendBoundedText(stdout, text, stdoutMaxBytes);
        emitExecutionDelta(options, 'stdout', text);
      });
      child.stderr?.on('data', (chunk) => {
        const text = String(chunk || '');
        stderr = appendBoundedText(stderr, text, stdoutMaxBytes);
        emitExecutionDelta(options, 'stderr', text);
      });
      child.once('error', (err) => void finish('error', { error: err }));
      child.once('close', (codeValue, signal) => void finish('close', { code: codeValue, signal }));
      timer = setTimeout(() => void finish('timeout'), timeoutMs);
      if (options.signal) {
        abortCleanup = attachAbortListener(options.signal, () => {
          const err: any = new Error(String(options.signal.reason || 'agentic_tool_aborted'));
          err.name = 'AbortError';
          err.code = 'agentic_tool_aborted';
          void finish('abort', { error: err });
        });
      }
    });
  } catch (err) {
    await cleanup(Boolean(child));
    throw err;
  }
}

function buildDescription(config: any = {}) {
  const allowed = normalizeAllowedTools(config.allowedTools);
  const docs = [
    allowed.includes('read_file') ? '  read_file(path, offset=1, limit=500)' : '',
    allowed.includes('write_file') ? '  write_file(path, content)' : '',
    allowed.includes('search_files') ? '  search_files(pattern=None, query=None, target="content", path=".", file_glob=None, limit=50)' : '',
    allowed.includes('patch') ? '  patch(path, old_string, new_string, replace_all=False)' : '',
    allowed.includes('terminal') ? '  terminal(command, timeout=None, workdir=None)' : ''
  ].filter(Boolean).join('\n');
  return [
    'Run a Python script that can call allowed Private tools through `from private_tools import ...`.',
    'Use it for loops, filtering, or 3+ tool calls where intermediate output should stay out of the model context.',
    `Available tools:\n${docs}`,
    `Mode: ${config.mode || 'project'}. Limits: timeout=${config.timeoutMs || 300000}ms, maxToolCalls=${config.maxToolCalls || 50}.`,
    'Print the final result to stdout.'
  ].join('\n\n');
}

function createCodeExecutionTools(options: any = {}) {
  const workspaceRoot = String(options.workspaceRoot || '').trim();
  const config = options.agenticConfig?.codeExecution || {};
  return {
    execute_code: {
      toolset: 'code_execution',
      mutates: true,
      checkFn: () => Boolean(resolvePython(config.pythonPath || '')),
      dynamicSchemaOverrides() {
        return { description: buildDescription(config) };
      },
      spec: toolSpec('execute_code', buildDescription(config), {
        type: 'object',
        properties: {
          code: { type: 'string' }
        },
        required: ['code'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        if (!workspaceRoot) throw new Error('workspace_required');
        const code = String(input.code || '');
        if (!code.trim()) throw new Error('execute_code_required');
        return await executePython(code, {
          ...options,
          signal: ctx.signal || options.signal,
          onEvent: ctx.onEvent || options.onEvent,
          toolCallId: ctx.toolCallId || '',
          toolName: ctx.toolName || 'execute_code'
        }, config);
      }
    }
  };
}

module.exports = {
  createCodeExecutionTools,
  pythonCandidates,
  resolvePython,
  generatePrivateToolsModule
};
