const { spawn } = require('node:child_process');
const { assertPathAllowed } = require('../toolGuards');

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

function runNodeSnippet(code, cwd, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', String(code || '')], {
      cwd,
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        AGENTIC_CODE_EXECUTION: '1'
      }
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error('execute_code_timeout'));
    }, timeoutMs);
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk || '');
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk || '');
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        exitCode: code,
        signal: signal || '',
        stdout: stdout.slice(-60000),
        stderr: stderr.slice(-60000)
      });
    });
  });
}

function createCodeExecutionTools(options: any = {}) {
  const workspaceRoot = String(options.workspaceRoot || '').trim();
  const policy = options.policy && typeof options.policy === 'object' ? options.policy : {};
  return {
    execute_code: {
      toolset: 'code_execution',
      mutates: true,
      spec: toolSpec('execute_code', 'Execute a small Node.js snippet in the selected workspace.', {
        type: 'object',
        properties: {
          code: { type: 'string' },
          workdir: { type: 'string' },
          timeoutMs: { type: 'integer', minimum: 100, maximum: 120000 }
        },
        required: ['code'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        if (!workspaceRoot) throw new Error('workspace_required');
        const code = String(input.code || '');
        if (!code.trim()) throw new Error('execute_code_required');
        const cwd = assertPathAllowed(workspaceRoot, String(input.workdir || '.'), policy, 'execute').absolutePath;
        const timeoutMs = Math.max(100, Math.min(120000, Number(input.timeoutMs || 15000)));
        return await runNodeSnippet(code, cwd, timeoutMs);
      }
    }
  };
}

module.exports = {
  createCodeExecutionTools
};
