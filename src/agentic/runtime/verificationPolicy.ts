function isVerificationCommand(value) {
  const command = String(value || '').trim();
  // A shell chain's exit status can hide a failed check. Printed PASS/exit text
  // is not process evidence; request a separate invocation instead.
  // PowerShell's leading call operator invokes a quoted executable; it is not a chain.
  const invocation = command.replace(/^&\s+(?=["'])/, '');
  if (/[;&|`$\r\n<>]/.test(invocation)) return false;
  const words = invocation.match(/"[^"\r\n]*"|'[^'\r\n]*'|[^\s"']+/g) || [];
  const args = words.map((word) => word.replace(/^(["'])(.*)\1$/, '$2'));
  const executable = String(args.shift() || '').replaceAll('\\', '/').split('/').pop();
  if (/^node(?:\.exe)?$/i.test(executable)) {
    if (args.some((arg) => /^-[ep]|^--(?:eval|print)(?:=|$)|^(?:--help|--version|-[hv])$/i.test(arg))) return false;
    if (args[0] === '--test') return true;
    const file = String(args[0] || '').replaceAll('\\', '/');
    return /\.[cm]?js$/i.test(file) && /(?:^|[\/_.-])(?:tests?|spec|smoke|check|verify)(?=$|[\/_.-])/i.test(file);
  }
  if (args.some((arg) => /^(?:--help|--version|-h|--collect-only|--co|-N|--dry-run|--list-tests|--no-run)$/i.test(arg))) return false;
  const program = executable.replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
  if (['npm', 'pnpm', 'yarn'].includes(program)) return /^(?:run\s+)?(?:test|build|lint|typecheck|check|smoke)(?=$|[\s:])/.test(args.join(' '));
  if (['pytest', 'ctest'].includes(program)) return true;
  if (/^python(?:\d+(?:\.\d+)?)?$/.test(program) || program === 'py') {
    const pythonArgs = program === 'py' && /^-\d+(?:\.\d+)?$/.test(args[0] || '') ? args.slice(1) : args;
    return pythonArgs[0] === '-m' && ['pytest', 'unittest'].includes(pythonArgs[1]);
  }
  if (program === 'cmake') return args[0] === '--build';
  if (['dotnet', 'go', 'cargo'].includes(program)) return /^(?:test|build|check|clippy)$/.test(args[0] || '');
  return ['mvn', 'mvnw', 'gradle', 'gradlew'].includes(program) && /^(?:test|verify|check|build)$/.test(args[0] || '');
}

function verificationCommandInfo(value): { accepted: boolean; reason?: string; suggestedCommands?: string[]; guidance?: string } {
  const command = String(value || '').trim();
  if (isVerificationCommand(command)) return { accepted: true };
  // These are suggestions only: never split and execute an arbitrary shell program.
  const candidates = command.split(/;|&&|\|\||\r?\n/).map((part) => part.trim()).filter(isVerificationCommand);
  const suggestedCommands = [...new Set(candidates)].slice(0, 3);
  return {
    accepted: false,
    reason: /[;&|`$\r\n<>]/.test(command) ? 'shell_exit_status_ambiguous' : 'unrecognized_project_check',
    ...(suggestedCommands.length ? {
      suggestedCommands,
      guidance: `This shell command does not establish verification. Run each relevant check in a separate terminal call, with no shell chaining, exit echo or cleanup. Suggested individual commands: ${JSON.stringify(suggestedCommands)}. Use the tool exitCode.`
    } : {})
  };
}

function hasVerificationSuccessClaim(value) {
  return /\b(?:tests?|build|verification)\b[^\n.!?]{0,40}\b(?:pass(?:ed|es)?|successful(?:ly)?)\b|(?:검증|테스트|빌드)[^\n.!?]{0,40}(?:통과|성공)|(?:이제|현재|모두)[^\n.!?]{0,20}통과/i.test(String(value || ''));
}

function currentStatusStatements(value) {
  return String(value || '').split(/[\r\n]+|(?<=[.!?])\s+/)
    .filter((statement) => !/구현\s*전|수정\s*전|이전|당시|\b(?:previously|initially|RED)\b|\bbefore\s+(?:(?:the|this)\s+)?(?:fix|implementation|change|patch)\b/i.test(statement));
}

function reportsUnverifiedWork(value) {
  const text = String(value || '').replace(/[*_`]/g, '');
  if (hasVerificationSuccessClaim(text)) return false;
  // RED or an earlier failure describes history, not a present limitation.
  return currentStatusStatements(text).some((statement) => {
    return /(?:검증|테스트|빌드)(?:은|는|을|를|이|가)?\s*(?:(?:실행|수행|진행)(?:은|는|에|을|를)?)?\s*(?:미실행|불가|불가능|하지\s*(?:않았습니다|못했습니다)|할\s*수\s*없|실패했습니다)/.test(statement)
      || /\b(?:tests?|build|verification)\s+(?:(?:was|were|is|are|have|has)\s+)?(?:not\s+(?:run|executed|performed|verified)|unavailable|failed)\b|\b(?:unable\s+to|cannot|could\s+not)\s+(?:(?:run|execute|perform)\s+(?:the\s+)?(?:tests?|build|verification)|test|verify|build)\b|\bnot\s+(?:tested|verified)\b/i.test(statement);
  });
}

function verificationRecoveryGuidance(checks = []) {
  const recent = checks.filter((check) => !check.stale).slice(-8);
  const candidates = [...new Set(recent.flatMap((check) => isVerificationCommand(check.command)
    ? [check.command] : verificationCommandInfo(check.command).suggestedCommands || []))].slice(-3);
  return [
    'Run the relevant project check in a separate terminal call. Do not append ;, &&, an exit-code echo, or cleanup; inspect the tool exitCode directly.',
    candidates.length ? `Previously attempted standalone checks (use the appropriate cwd): ${candidates.map((command) => JSON.stringify(command)).join(', ')}.`
      : 'Use the project check from AGENTS.md/build configuration. Node.js checks such as node --test, node test.cjs and node path/name.test.cjs are recognized.',
    'Fix actual failures. If verification cannot be performed, state that current limitation explicitly; describing a pre-fix/RED failure is not a verification limitation.'
  ].join(' ');
}

module.exports = { isVerificationCommand, verificationCommandInfo, hasVerificationSuccessClaim, currentStatusStatements, reportsUnverifiedWork, verificationRecoveryGuidance };
