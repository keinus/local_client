// Classify observable failures, without guessing who caused a missing path or bad output.
function classifyToolFailure(error: any = {}, context: any = {}) {
  const phase = String(context.phase || '');
  if (!phase.startsWith('tool_')) return null;
  const message = String(error.message || error.error || '');
  let root = error;
  const seen = new Set();
  while (root?.cause && typeof root.cause === 'object' && !seen.has(root.cause)) {
    seen.add(root);
    root = root.cause;
  }
  const code = String(root?.code || error.code || '');
  const execution = phase === 'tool_preflight' || phase === 'tool_call_validation' ? 'not_started'
    : phase === 'tool_result' || phase === 'tool_result_validation' ? 'returned'
      : error.processStarted === true ? 'started' : error.processStarted === false ? 'process_not_started' : 'unknown';
  const evidence = [code ? `code: ${code}` : '', message ? `error: ${message}` : '',
    error.exitCode != null ? `exitCode: ${error.exitCode}` : '',
    root?.syscall ? `syscall: ${root.syscall}` : '',
    context.reportedStatus ? `reportedStatus: ${JSON.stringify(context.reportedStatus)}` : ''].filter(Boolean);
  const result = (category, label, attribution, confidence, summary, nextCheck) => ({
    category, label, attribution, confidence, stage: phase, execution, evidence, summary, nextCheck
  });
  if (/^invalid_tool_schema:|^tool_handler_missing:/.test(message)) return result(
    'tool_configuration', '도구 설정 오류', 'application', 'confirmed',
    '등록된 도구의 스키마 또는 실행 함수가 올바르지 않습니다.', '도구 등록과 스키마를 수정하세요. 모델 인자 수정만으로 해결되지 않습니다.');
  if (execution === 'not_started' && ['tool_preflight', 'tool_call_validation'].includes(phase)) return result(
    'tool_call_format', '모델 호출 형식 오류', 'model_call', 'confirmed',
    '도구 이름 또는 인자가 호출 규격과 일치하지 않아 실행 전에 차단했습니다.',
    '검증 오류의 필드·타입·필수 인자를 확인하고 호출 전체를 수정하세요. 차단된 호출의 부작용은 없습니다.');
  if (/^(?:agentic_tool_aborted|agentic_loop_aborted)$/.test(code || message)) return result(
    'cancelled', '실행 취소', 'unknown', 'confirmed', '실행이 취소되었습니다.', '취소 시점과 실행 출력을 확인하세요. 이미 발생한 변경은 되돌려지지 않습니다.');
  if (/timeout|ETIMEDOUT/i.test(code) || /^(?:agentic_tool_timeout|terminal_timeout)$/.test(message)) return result(
    'timeout', '실행 시간 초과', 'unknown', 'confirmed', '시간 제한을 초과했습니다. 원인은 시간 초과만으로 확정할 수 없습니다.',
    '마지막 출력과 경과 시간, 프로세스 상태를 확인하세요. 변경 도구를 자동으로 재실행하지 마세요.');
  if (/^(?:ENOENT|ENOTDIR|EACCES|EPERM|ENOSPC|EROFS|EMFILE|ENFILE|ENOMEM|EADDRINUSE|ECONNREFUSED|ECONNRESET|ENOTFOUND|EPIPE)$/.test(code)) return result(
    'environment', 'OS·환경 오류', 'unknown', 'confirmed',
    `OS 또는 연결 계층에서 ${code} 오류를 반환했습니다. 잘못된 모델 입력인지 환경 문제인지는 이 코드만으로 확정할 수 없습니다.`,
    '요청 경로·작업 디렉터리·실행 파일·권한·연결 상태와 syscall을 대조하세요.');
  if (/^(?:workspace_path_escape|path_not_allowed:|git_init_requires_explicit_user_command)/.test(message)) return result(
    'policy', '실행 정책 차단', 'policy', 'confirmed', '요청이 작업 영역 또는 실행 정책에 의해 차단되었습니다.', '허용 경로와 요청 범위를 확인하고 호출을 수정하세요.');
  if (phase === 'tool_result_validation') return result(
    'result_validation', '반환 결과 검증 실패', 'unknown', 'confirmed',
    '도구가 반환했지만 결과가 없거나 성공 표시와 실행 증거가 일치하지 않습니다.',
    '원래 반환값과 실제 생성물·실행 상태를 확인하세요. 재실행 전에 이미 발생한 변경을 확인해야 합니다.');
  const failedExit = typeof error.exitCode === 'number' && error.exitCode !== 0;
  if (failedExit && ['terminal', 'execute_code'].includes(context.tool)) {
    const stderr = String(error.stderr || '');
    const syntax = stderr.match(/ParserError|UnexpectedToken|SyntaxError:|syntax error near unexpected token|(?:unrecognized|unknown|invalid) (?:option|argument)|NamedParameterNotFound|PositionalParameterNotFound/i);
    if (syntax) {
      evidence.push(`stderr signature: ${syntax[0]}`);
      return result('command_syntax', '명령·구문 오류 의심', 'unknown', 'likely',
        '프로세스가 명령·구문 오류를 보고했습니다. 모델 명령과 실행한 파일 중 어느 쪽 오류인지는 원문 확인이 필요합니다.',
        '실제 셸의 문법, CLI 옵션과 stderr의 파일·행 정보를 확인하세요.');
    }
  }
  if (execution === 'returned' || failedExit) return result(
    'execution_failed', '실행 후 실패', 'unknown', 'confirmed',
    '도구 또는 실행 프로세스가 실패를 보고했습니다. 실패 반환 자체로 모델이나 OS의 책임을 확정하지 않습니다.',
    '종료 코드와 stdout/stderr, 도구 오류 원문 및 결과물을 확인하세요.');
  return result('unknown', '실행 중 오류 · 원인 미확정', 'unknown', 'unknown',
    '실행 경로에서 예외가 발생했지만 원인 분류에 필요한 근거가 부족합니다.', '중첩 cause, 호출 스택과 직전 실행 기록을 확인하세요.');
}

function inspectToolResult(output) {
  if (output?.approval_required === true) return null;
  if (output == null) return { phase: 'tool_result_validation', error: 'tool_result_missing' };
  // Only unwrap the known result envelope; arbitrary data fields may contain errors.
  const value = output?.ok === true && output.result && typeof output.result === 'object' && !output.path
    ? output.result : output;
  if (value?.approval_required === true) return null;
  const failedExit = typeof value?.exitCode === 'number' && value.exitCode !== 0;
  if (value?.ok === true && (failedExit || value.isError === true)) {
    return { phase: 'tool_result_validation', error: 'tool_result_success_conflicts_with_failure', value };
  }
  if (output?.ok === false || value?.ok === false || value?.isError === true || failedExit) {
    return { phase: 'tool_result', error: String(value?.error || output?.error || (failedExit ? `process_exit:${value.exitCode}` : 'tool_reported_failure')), value };
  }
  return null;
}

module.exports = { classifyToolFailure, inspectToolResult };
