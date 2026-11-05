const path = require('node:path');
const { verificationCommandInfo, isRecordedVerificationCheck } = require('./verificationPolicy');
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

// Executing a command and reporting its outcome does not require it to pass.
function isVerificationRequirement(row) { return ['check', 'change', 'artifact'].includes(row.kind); }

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

function updateVerificationPlan(ledger, contract, workspace, input, tracker = null) {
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
  const eligible = requirements.filter(isVerificationRequirement);
  const ids = new Set();
  const additions = input.items.map((item, index) => {
    const field = `items[${index}]`;
    const errors = [];
    if (!item || typeof item !== 'object') throw new Error(`verification_executable_plan_required: ${field} must be an object`);
    for (const [name, max] of [['id', 80], ['title', 200], ['procedure', 2000], ['passCriteria', 2000], ['command', 2000], ['basis', 2000]] as const) {
      if (!text(item[name], max)) errors.push(`${field}.${name} must be a nonempty string of at most ${max} characters`);
    }
    if (ids.has(item.id)) errors.push(`${field}.id duplicates ${JSON.stringify(item.id)}`);
    if (!Array.isArray(item.requirementIds) || !item.requirementIds.length) errors.push(`${field}.requirementIds must be a nonempty array`);
    else {
      const invalid = item.requirementIds.filter(id => !eligible.some(row => row.id === id));
      if (invalid.length) errors.push(`${field}.requirementIds contains ineligible IDs: ${invalid.map(id => `${String(id)} (${requirements.find(row => row.id === id)?.kind || 'unknown'})`).join(', ')}. `
        + `Eligible IDs: ${eligible.map(row => `${row.id} (${row.kind})`).join(', ') || 'none'}. `
        + 'Use only check/change/artifact requirements. For execution-only requests, run the command and report its actual outcome, including failure; do not register a PASS requirement. Source/constraint requirements use inspection and file evidence.');
    }
    if (!Array.isArray(item.outputIncludes) || item.outputIncludes.length > 8
      || item.outputIncludes.some(value => !text(value, 500))) errors.push(`${field}.outputIncludes must be an array of at most 8 nonempty strings, each at most 500 characters; use [] when no literal output is required`);
    if (errors.length) throw new Error(`verification_executable_plan_required: ${errors.join('; ')}`);
    ids.add(item.id);
    const cwd = planCwd(workspace, item.cwd);
    const info = verificationCommandInfo(item.command);
    if (!info.accepted) {
      tracker?.refresh();
      if (!tracker?.nativeBuildForExecution(item.command, cwd)) throw new Error(`verification_command_not_executable_check:${field}.command: ${info.reason}. Use a standalone project test/build/check, not echo, inline code, help, dry-run or shell chaining.`);
    }
    const plan = { id: item.id, title: item.title.trim(), requirementIds: [...new Set(item.requirementIds)],
      procedure: item.procedure.trim(), passCriteria: item.passCriteria.trim(), basis: item.basis.trim(),
      command: commandKey(item.command), cwd, outputIncludes: item.outputIncludes,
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
    const recognized = isRecordedVerificationCheck(check);
    const passed = check.completed === true && check.exitCode === 0 && recognized && !missingOutput.length;
    const reason = !check.completed ? '실행이 정상 종료되지 않았습니다.' : check.exitCode !== 0 ? `종료 코드 ${check.exitCode}`
      : !recognized ? '현재 소스에서 빌드한 실행 파일인지 확인할 수 없습니다.'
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
    (contract?.requirements || []).some(row => row.id === id && isVerificationRequirement(row)))).map(plan => {
    const latest = plan.attempts.at(-1);
    const check = latest && checks.find(row => row.callId === latest.callId && row.command === plan.definition.command
      && cwdKey(row.cwd) === cwdKey(plan.definition.cwd));
    const stale = latest?.status === 'passed' && (!check || !tracker.checkCurrent(check));
    const undiagnosed = latest?.status === 'failed' && !latest.diagnosis ? [latest] : [];
    const repeats = latest?.status === 'failed' ? plan.attempts.slice(-3).filter(row => row.status === 'failed'
      && row.reason === latest.reason && JSON.stringify(row.diagnostics) === JSON.stringify(latest.diagnostics)
      && row.workspaceRevision === latest.workspaceRevision) : [];
    return { ...plan.definition, status: !latest ? 'pending' : stale ? 'stale' : latest.status,
      latest, attempts: plan.attempts, needsDiagnosis: undiagnosed.map(row => row.callId), blocked: repeats?.length >= 3 };
  });
  if (!items.length) return { required: false, items: [], unplannedFailures: [], missingRequirementIds: [], missingRequirements: [],
    status: 'not_run', reason: 'no_registered_verification_plan' };
  const missing = requirements.filter(row => !items.some(item => item.requirementIds.includes(row.id))).map(row => row.id);
  const unplannedFailures = checks.filter(check => check.completed && check.exitCode !== 0
    && isRecordedVerificationCheck(check) && !items.some(item => item.command === check.command && cwdKey(item.cwd) === cwdKey(check.cwd)))
    .map(check => ({ command: check.command, cwd: check.cwd, exitCode: check.exitCode, diagnostics: check.diagnostics || [] }));
  return { required: true, items, unplannedFailures, missingRequirementIds: missing, missingRequirements: requirements.filter(row => missing.includes(row.id)),
    status: items.some(row => row.blocked) ? 'blocked'
      : items.some(row => row.status === 'failed') ? 'failed' : items.some(row => row.status === 'stale') ? 'stale'
        : items.every(row => row.status === 'passed') ? 'passed' : 'pending' };
}

function createVerificationPlanTool(update) {
  return { verification_plan: {
    toolset: 'todo',
    spec: { type: 'function', function: { name: 'verification_plan',
      description: 'Register realistic, executable verification methods BEFORE running required checks. Use check/change/artifact requirement IDs only. Execution-only result reporting, source inspection and file-preservation constraints do not require PASS registration. Do not add executable checks for prose/document-only work unless explicitly required. Inspect project commands/test code first. For a native test executable, build it in a standalone foreground compiler call with an explicit output path, then register its path before running it. PASS requires a completed standalone check with exitCode 0 and every literal outputIncludes. Register assertions in a test script for behavior; prose alone is not verification. Diagnose each failed call using observed logs before fixing and rerunning. Registered definitions are fixed; status returns saved plans.',
      parameters: { type: 'object', properties: {
        action: { type: 'string', enum: ['register', 'diagnose', 'status'] },
        items: { type: 'array', minItems: 1, maxItems: 24, items: { type: 'object', properties: {
          id: { type: 'string', maxLength: 80 }, title: { type: 'string', maxLength: 200 },
          requirementIds: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'Existing IDs of check/change/artifact requirements only. Never source, constraint, answer or execution IDs. A requested command result can be a failure and does not need a PASS plan.' },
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

module.exports = { updateVerificationPlan, recordVerificationAttempt, verificationPlanSnapshot, createVerificationPlanTool, verificationRetryAllowed, isVerificationRequirement };
