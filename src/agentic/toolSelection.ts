const CORE_TOOLSETS = ['file', 'terminal', 'todo', 'skills', 'tool_selection', 'mcp'];

function initialToolsets(query = '') {
  const text = String(query || '');
  const selected = new Set(CORE_TOOLSETS);
  if (/\b(git|commit|branch|merge|pull request)\b|커밋|브랜치|병합|버전업|릴리즈/i.test(text)) selected.add('git');
  if (/\b(rag|wiki|knowledge|misra)\b|지식|룰북|문서\s*(검색|에서)|자료\s*검색/i.test(text)) selected.add('rag');
  if (/\b(memory|remember|session)\b|기억|이전\s*대화|지난\s*대화/i.test(text)) {
    selected.add('memory'); selected.add('session_search'); selected.add('conversation');
  }
  if (/\b(delegate|delegation|subagent)\b|위임|분담|하위\s*에이전트/i.test(text)) selected.add('delegation');
  if (/\b(execute_code|code execution)\b|코드\s*실행\s*도구/i.test(text)) selected.add('code_execution');
  return selected;
}

module.exports = { CORE_TOOLSETS, initialToolsets };
