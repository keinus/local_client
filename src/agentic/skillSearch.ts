const { capabilityTokens } = require('./capabilitySearch');

const SKILL_HINTS = {
  'systematic-debugging': 'Reproduce bugs and errors, identify the root cause, fix and verify. 디버깅 오류 원인 재현 수정',
  'node-inspect-debugger': 'Debug Node.js JavaScript TypeScript using the local inspector. Node 디버깅',
  'python-debugpy': 'Debug Python with debugpy. Python 디버깅',
  'writing-plans': 'Write concrete implementation plans with files and verification steps. 구현 계획',
  plan: 'Plan implementation work before editing. 구현 계획',
  'test-driven-development': 'Implement changes with regression tests. 구현 테스트 검증',
  'requesting-code-review': 'Request code review after implementation. 코드 리뷰 요청',
  'subagent-driven-development': 'Execute independent planned tasks with delegated agents. 계획 위임 분담',
  'popular-web-designs': 'Implement frontend UI layouts and visual design. 프론트엔드 화면 디자인 구현',
  'design-md': 'Create and apply project UI design guidance. 프론트엔드 화면 디자인 지침',
  dogfood: 'Review a running app UI, reproduce interaction bugs and inspect screenshots. UI 검토 브라우저 테스트',
  'nano-pdf': 'Read and edit PDF documents. PDF 문서',
  'ocr-and-documents': 'Extract text from images and documents with OCR. 문서 이미지 텍스트 추출'
};

// Host selection guidance, kept separate from upstream instructions and user overrides.
const SELECTION_PROFILE_VERSION = 1;
const SELECTION_PROFILES = {
  'systematic-debugging': '원인 불명·재발·간헐적 오류 조사에 유용. 재현→가설 확인→원인 수정→회귀 검증을 연결. 오류 메시지 번역·단순 문구 수정에는 보통 불필요.',
  'writing-plans': '여러 파일·의존성·단계를 포함한 구현 계획 작성에 유용. 변경 지점과 검증 기준을 작업 순서에 연결. 단순 일정 문의·작은 수정에는 보통 불필요.',
  'test-driven-development': '회귀 위험이 있는 동작 변경이나 테스트 우선 요청에 유용. 실패 테스트→최소 구현→통과 확인. 개념 설명·문구 교정에는 보통 불필요.',
  'verification-before-completion': '변경을 완료했다고 보고하기 전 실제 검사 결과를 확인할 때 유용. 현재 변경과 검증 근거를 연결. 이미 충분한 검증이 있으면 불필요한 재검사를 늘리지 않음.',
  brainstorming: '요구가 불명확하거나 여러 설계 대안을 비교할 때 유용. 목표·제약·선택지를 구체화. 이미 확정된 작은 수정에는 보통 불필요.',
  'requesting-code-review': '구현 후 독립적인 코드 검토가 필요할 때 유용. 변경 범위·수용 기준·검증 근거를 검토자에게 제공. 일반 개념 설명에는 불필요.'
};

function skillSelectionInfo(skill) {
  const profile = (skill.origin === 'builtin' || (skill.origin === 'pack' && skill.packId === 'superpowers'))
    ? SELECTION_PROFILES[skill.name] : '';
  return {
    selectionDescription: profile || skillSearchDescription(skill),
    selectionSource: profile ? { kind: 'app-profile', version: SELECTION_PROFILE_VERSION, contentHash: skill.contentHash || '' }
      : { kind: 'skill-description', contentHash: skill.contentHash || '' }
  };
}

function skillSearchDescription(skill) {
  const description = String(skill.description || '').trim();
  return (!description || /관련 작업을 돕는 번들 스킬/.test(description)) && SKILL_HINTS[skill.name]
    ? SKILL_HINTS[skill.name] : description;
}

function searchSkills(skills, query = '') {
  const rows = Array.isArray(skills) ? skills : [];
  const text = String(query || '').trim();
  if (!text) return rows.map((skill) => ({ ...skill, description: skillSearchDescription(skill), ...skillSelectionInfo(skill), score: 0 }));
  const queryTokens = capabilityTokens(text);
  const ranked = rows.map((skill) => {
    const nameTokens = new Set(capabilityTokens(skill.name));
    const description = skillSearchDescription(skill);
    const terms = new Set(capabilityTokens([skill.name, skill.title, description, skill.tags?.join(' '), SKILL_HINTS[skill.name]].filter(Boolean).join(' ')));
    let score = text.toLowerCase() === String(skill.name).toLowerCase() ? 1000 : 0;
    for (const term of queryTokens) if (terms.has(term)) score += nameTokens.has(term) ? 4 : 1;
    return { ...skill, description, ...skillSelectionInfo(skill), score };
  });
  return ranked.filter((skill) => skill.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

module.exports = { searchSkills, skillSearchDescription, skillSelectionInfo };
