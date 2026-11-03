const { verificationCommandInfo } = require('../../src/agentic/runtime/verificationPolicy');
const { resultDigest } = require('../../src/agentic/runtime/executionEvidence');

// Existing completion fixtures exercise other gates with a realistic plan already registered.
// The verification-plan smoke opts out and tests registration through the public tool itself.
function registerFixtureCheck(runtime, command, cwd = '.', args = []) {
  command = require('../../src/agentic/shellInvocation').commandTextFromInput({ command, args });
  const requirements = runtime.completionContract?.requirements || [];
  if (!requirements.some(row => ['change', 'check'].includes(row.kind)) || !verificationCommandInfo(command).accepted) return;
  if (command.includes('unrelated.test.cjs') || requirements.some(row => row.checkKind === 'link')
    && verificationCommandInfo(command).kind === 'compile') return;
  const id = resultDigest('fixture-plan', { command, cwd }).slice(0, 24);
  runtime.updateVerificationPlan({ action: 'register', items: [{ id, title: command,
    requirementIds: requirements.filter(row => ['change', 'check'].includes(row.kind)).map(row => row.id),
    procedure: 'Execute the fixture assertion script or real project compiler/build.',
    passCriteria: 'The assertion script/build must exit successfully.', basis: 'The fixture creates the assertion script/project files.',
    command, cwd, outputIncludes: [] }] });
  for (const attempt of runtime.workLedger.verificationPlans.find(row => row.id === id).attempts.filter(row => row.status === 'failed' && !row.diagnosis)) {
    runtime.updateVerificationPlan({ action: 'diagnose', id, callId: attempt.callId,
      cause: attempt.reason, nextAction: 'Repair the fixture implementation and rerun this same check.' });
  }
}

module.exports = { registerFixtureCheck };
