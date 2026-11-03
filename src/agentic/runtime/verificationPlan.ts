const path = require('node:path');
const { verificationCommandInfo } = require('./verificationPolicy');
const { assertPathAllowed } = require('../toolGuards');

function planCwd(workspace, value) {
  const root = workspace.workspaceRoot || workspace.root || '';
  if (workspace.kind === 'ssh' || workspace.backend?.kind === 'ssh') return path.posix.resolve(root, value || '.');
  return assertPathAllowed(root, value || '.', workspace.policy || {}, 'execute').absolutePath;
}

function commandKey(command) { return String(command || '').trim(); }
function cwdKey(cwd) {
  const value = String(cwd);
  return process.platform === 'win32' && !value.startsWith('/') ? value.toLowerCase() : value;
}
function text(value, max = 2000) { return typeof value === 'string' && value.trim() && value.length <= max; }

function verificationRetryAllowed(ledger, workspace, call) {
  if (call.name !== 'terminal') return false;
  try {
    const command = require('../shellInvocation').commandTextFromInput(call.arguments || {});
    const cwd = planCwd(workspace, call.arguments?.workdir || call.arguments?.cwd);
    return (ledger.verificationPlans || []).some(plan => {
      if (plan.definition.command !== command || cwdKey(plan.definition.cwd) !== cwdKey(cwd)) return false;
      const latest = plan.attempts.at(-1);
      return latest?.status === 'failed' && plan.attempts.slice(-3).filter(row => row.status === 'failed'
        && row.workspaceRevision === latest.workspaceRevision).length === 2;
    });
  } catch { return false; }
}

function updateVerificationPlan(ledger, contract, workspace, input) {
  const plans = ledger.verificationPlans ||= [];
  if (input.action === 'status') return { ok: true, plans };
  if (input.action === 'diagnose') {
    const plan = plans.find(row => row.id === input.id);
    const attempt = plan?.attempts?.find(row => row.callId === input.callId && row.status === 'failed');
    if (!attempt || !text(input.cause) || !text(input.nextAction)) throw new Error('verification_failure_diagnosis_required');
    attempt.diagnosis = { cause: input.cause.trim(), nextAction: input.nextAction.trim() };
    return { ok: true, plans };
  }
  if (input.action !== 'register' || !Array.isArray(input.items) || !input.items.length || input.items.length > 24) throw new Error('verification_items_required');
  const requirements = contract?.requirements || [];
  if (contract?.status !== 'reviewed') throw new Error('verification_contract_unavailable');
  const ids = new Set();
  const additions = input.items.map(item => {
    if (!text(item.id, 80) || ids.has(item.id) || !text(item.title, 200) || !text(item.procedure)
      || !text(item.passCriteria) || !text(item.command) || !text(item.basis)
      || !Array.isArray(item.requirementIds) || !item.requirementIds.length
      || item.requirementIds.some(id => !requirements.some(row => row.id === id && ['check', 'change', 'execution', 'artifact'].includes(row.kind)))
      || !Array.isArray(item.outputIncludes) || item.outputIncludes.length > 8
      || item.outputIncludes.some(value => !text(value, 500))) throw new Error('verification_executable_plan_required');
    ids.add(item.id);
    const info = verificationCommandInfo(item.command);
    if (!info.accepted) throw new Error(`verification_command_not_executable_check:${info.reason}. Use a standalone project test/build/check, not echo, inline code, help, dry-run or shell chaining.`);
    const plan = { id: item.id, title: item.title.trim(), requirementIds: [...new Set(item.requirementIds)],
      procedure: item.procedure.trim(), passCriteria: item.passCriteria.trim(), basis: item.basis.trim(),
      command: commandKey(item.command), cwd: planCwd(workspace, item.cwd), outputIncludes: item.outputIncludes,
      expectedExitCode: 0 };
    const previous = plans.find(row => row.id === plan.id);
    if (previous && JSON.stringify(previous.definition) !== JSON.stringify(plan)) throw new Error('verification_plan_fixed: preserve the registered method and PASS criteria');
    return previous || { id: plan.id, definition: plan, registeredAt: Date.now(), attempts: [] };
  });
  if (new Set([...plans, ...additions].map(row => row.id)).size > 24) throw new Error('verification_plan_limit');
  for (const item of additions) if (!plans.some(row => row.id === item.id)) plans.push(item);
  return { ok: true, plans };
}

function recordVerificationAttempt(ledger, check, callId, output) {
  for (const plan of ledger.verificationPlans || []) {
    const definition = plan.definition;
    if (!Number.isFinite(check.startedAt) || check.startedAt < plan.registeredAt
      || commandKey(check.command) !== definition.command || cwdKey(check.cwd) !== cwdKey(definition.cwd)
      || plan.attempts.some(row => row.callId === callId)) continue;
    const body = Array.isArray(output?.logs) ? output.logs.map(row => row.text || '').join('')
      : [output?.stdout, output?.stderr].filter(value => typeof value === 'string').join('\n');
    const missingOutput = definition.outputIncludes.filter(value => !body.includes(value));
    const passed = check.completed === true && check.exitCode === 0 && !missingOutput.length;
    const reason = !check.completed ? '실행이 정상 종료되지 않았습니다.' : check.exitCode !== 0 ? `종료 코드 ${check.exitCode}`
      : missingOutput.length ? `필수 출력 누락: ${missingOutput.join(', ')}` : '종료 코드와 등록된 출력 조건을 충족했습니다.';
    plan.attempts.push({ callId, status: passed ? 'passed' : 'failed', exitCode: check.exitCode,
      workspaceRevision: check.workspaceRevision, reason, diagnostics: (check.diagnostics || []).slice(0, 6),
      output: body.slice(-2000), at: new Date().toISOString() });
    // Retain the most recent history and the latest result; observations keep the full execution log.
    if (plan.attempts.length > 24) plan.attempts.splice(0, plan.attempts.length - 24);
  }
}

function verificationPlanSnapshot(ledger, contract, tracker) {
  const checks = ledger.verifications || [];
  const requirements = (contract?.requirements || []).filter(row => row.kind === 'check');
  const items = (ledger.verificationPlans || []).filter(plan => plan.definition.requirementIds.some(id =>
    (contract?.requirements || []).some(row => row.id === id))).map(plan => {
    const latest = plan.attempts.at(-1);
    const check = latest && checks.find(row => row.callId === latest.callId && row.command === plan.definition.command
      && cwdKey(row.cwd) === cwdKey(plan.definition.cwd));
    const stale = latest?.status === 'passed' && (!check || !tracker.checkCurrent(check));
    const undiagnosed = plan.attempts.filter(row => row.status === 'failed' && !row.diagnosis);
    const repeats = latest?.status === 'failed' ? plan.attempts.slice(-3).filter(row => row.status === 'failed'
      && row.reason === latest.reason && JSON.stringify(row.diagnostics) === JSON.stringify(latest.diagnostics)
      && row.workspaceRevision === latest.workspaceRevision) : [];
    return { ...plan.definition, status: !latest ? 'pending' : stale ? 'stale' : latest.status,
      latest, attempts: plan.attempts, needsDiagnosis: undiagnosed.map(row => row.callId), blocked: repeats?.length >= 3 };
  });
  const missing = requirements.filter(row => !items.some(item => item.requirementIds.includes(row.id))).map(row => row.id);
  const unplannedFailures = checks.filter(check => check.completed && check.exitCode !== 0
    && verificationCommandInfo(check.command).accepted && !items.some(item => item.command === check.command && cwdKey(item.cwd) === cwdKey(check.cwd)))
    .map(check => ({ command: check.command, cwd: check.cwd, exitCode: check.exitCode, diagnostics: check.diagnostics || [] }));
  const codeChanged = (ledger.changes || []).some(row => tracker.netChangedPaths(row.changedPaths || []).some(file =>
    /\.(?:[cm]?[jt]sx?|py|go|rs|cs|java|kt|swift|vue|svelte|c|cc|cpp|cxx|h|hh|hpp|hxx)$|(?:^|\/)package\.json$/i.test(file)));
  const required = requirements.length > 0 || items.length > 0 || codeChanged
    && (contract?.requirements || []).some(row => ['change', 'artifact'].includes(row.kind));
  return { required, items, unplannedFailures, missingRequirementIds: missing, missingRequirements: requirements.filter(row => missing.includes(row.id)),
    status: items.some(row => row.blocked) ? 'blocked' : unplannedFailures.length ? 'failed' : missing.length || !items.length ? 'pending'
      : items.some(row => row.status === 'failed') ? 'failed' : items.some(row => row.status === 'stale') ? 'stale'
        : items.every(row => row.status === 'passed' && !row.needsDiagnosis.length) ? 'passed' : 'pending' };
}

function createVerificationPlanTool(update) {
  return { verification_plan: {
    toolset: 'todo',
    spec: { type: 'function', function: { name: 'verification_plan',
      description: 'Register realistic, executable verification methods BEFORE running checks. Inspect project commands/test code first. PASS requires a completed standalone check with exitCode 0 and every literal outputIncludes. Register assertions in a test script for behavior; prose alone is not verification. Diagnose each failed call using observed logs before fixing and rerunning. Registered definitions are fixed; status returns saved plans.',
      parameters: { type: 'object', properties: {
        action: { type: 'string', enum: ['register', 'diagnose', 'status'] },
        items: { type: 'array', minItems: 1, maxItems: 24, items: { type: 'object', properties: {
          id: { type: 'string', maxLength: 80 }, title: { type: 'string', maxLength: 200 },
          requirementIds: { type: 'array', minItems: 1, items: { type: 'string' } },
          procedure: { type: 'string', maxLength: 2000 }, passCriteria: { type: 'string', maxLength: 2000 },
          basis: { type: 'string', maxLength: 2000, description: 'Inspected project configuration/test code establishing this command exists, or the concrete assertion script to create.' },
          command: { type: 'string', maxLength: 2000 }, cwd: { type: 'string' },
          outputIncludes: { type: 'array', maxItems: 8, items: { type: 'string', minLength: 1, maxLength: 500 }, description: 'Literal expected output fragments; [] when assertions and exit code establish success.' }
        }, required: ['id', 'title', 'requirementIds', 'procedure', 'passCriteria', 'basis', 'command', 'cwd', 'outputIncludes'], additionalProperties: false } },
        id: { type: 'string' }, callId: { type: 'string' }, cause: { type: 'string', maxLength: 2000 }, nextAction: { type: 'string', maxLength: 2000 }
      }, required: ['action'], additionalProperties: false } } },
    execute: async input => typeof update === 'function' ? update(input) : { ok: false, error: 'verification_runtime_unavailable' }
  } };
}

module.exports = { updateVerificationPlan, recordVerificationAttempt, verificationPlanSnapshot, createVerificationPlanTool, verificationRetryAllowed };
