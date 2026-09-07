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

function skillSearchDescription(skill) {
  const description = String(skill.description || '').trim();
  return (!description || /관련 작업을 돕는 번들 스킬/.test(description)) && SKILL_HINTS[skill.name]
    ? SKILL_HINTS[skill.name] : description;
}

function searchSkills(skills, query = '') {
  const rows = Array.isArray(skills) ? skills : [];
  const text = String(query || '').trim();
  if (!text) return rows.map((skill) => ({ ...skill, description: skillSearchDescription(skill), score: 0 }));
  const queryTokens = capabilityTokens(text);
  const ranked = rows.map((skill) => {
    const nameTokens = new Set(capabilityTokens(skill.name));
    const description = skillSearchDescription(skill);
    const terms = new Set(capabilityTokens([skill.name, skill.title, description, skill.tags?.join(' '), SKILL_HINTS[skill.name]].filter(Boolean).join(' ')));
    let score = text.toLowerCase() === String(skill.name).toLowerCase() ? 1000 : 0;
    for (const term of queryTokens) if (terms.has(term)) score += nameTokens.has(term) ? 4 : 1;
    return { ...skill, description, score };
  });
  return ranked.filter((skill) => skill.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

module.exports = { searchSkills, skillSearchDescription };
