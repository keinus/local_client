const { requestToolChat, parseJsonSafe } = require('./openAiToolClient');
const { formatPrompt } = require('../promptResources');
const { textFromContentValue } = require('../thinkingContent');
const {
  isContextLengthExceeded
} = require('../contextWindow/contextLengthError');

const extractTextContent = textFromContentValue;

function streamDeltaText(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  if (typeof value.delta === 'string') return value.delta;
  if (typeof value.content === 'string') return value.content;
  if (typeof value.text === 'string') return value.text;
  return '';
}

function latestUserText(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index]?.role === 'user') return extractTextContent(rows[index].content || '');
  }
  return '';
}

function compactLongFormInput(value, maxChars = 12000) {
  const text = String(value || '').trim();
  const limit = Math.max(2000, Math.min(30000, Number(maxChars || 12000)));
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.7);
  const tail = Math.min(Math.max(800, limit - head - 140), Math.max(0, text.length - head));
  const omitted = Math.max(0, text.length - head - tail);
  return [
    text.slice(0, head).trimEnd(),
    '',
    `[long-form input compressed: ${omitted} chars omitted]`,
    '',
    text.slice(-tail).trimStart()
  ].join('\n');
}

function normalizedIntentText(value) {
  const raw = Array.isArray(value) ? latestUserText(value) : String(value || '');
  return raw.toLowerCase().replace(/\s+/g, ' ').trim();
}

function matchesEnglishAction(text, verbs) {
  const group = `(?:${verbs.join('|')})`;
  return new RegExp(`(?:^|[.!?]\\s*|\\b(?:and|then)\\s+)(?:please\\s+)?${group}\\b`).test(text)
    || new RegExp(`\\b(?:can|could|would|will)\\s+you\\s+(?:please\\s+)?${group}\\b`).test(text)
    || new RegExp(`\\b(?:need|want)\\s+(?:you\\s+)?to\\s+${group}\\b`).test(text);
}

function matchesKoreanRequestedAction(text, actions) {
  const group = `(?:${actions.join('|')})`;
  return new RegExp(`${group}\\s*(?:좀\\s*)?(?:해\\s*줘|해\\s*주세요|해주세요|하세요|하십시오|해라|하라|부탁해|부탁합니다|부탁드려요|부탁드립니다)`).test(text);
}

function isAgenticMutationRequest(value) {
  const text = normalizedIntentText(value);
  if (!text) return false;
  const englishMutation = matchesEnglishAction(text, [
    'fix', 'apply', 'modify', 'edit', 'update', 'add', 'remove', 'delete', 'implement',
    'refactor', 'build', 'install', 'deploy', 'commit', 'push', 'merge', 'save'
  ]);
  const koreanMutation = /(?:고쳐|고치(?:고|세요|십시오|자)|수정(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|변경(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|적용(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|반영(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|구현(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|추가(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|삭제(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|제거(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|리팩터링(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|빌드(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|설치(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|배포(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|커밋(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|푸시(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|머지(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|저장(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|바꿔)(?:\s*(?:줘|주세요|주십시오|봐|보세요))?/.test(text);
  const koreanRequestedMutation = matchesKoreanRequestedAction(text, [
    '수정', '변경', '적용', '반영', '구현', '추가', '삭제', '제거', '리팩터링',
    '빌드', '설치', '배포', '커밋', '푸시', '머지', '저장'
  ]);
  return englishMutation || koreanMutation || koreanRequestedMutation;
}

function isAgenticExecutionRequest(value) {
  const text = normalizedIntentText(value);
  if (!text) return false;
  if (isAgenticMutationRequest(text)) return true;
  const englishExecution = matchesEnglishAction(text, ['run', 'execute', 'test', 'verify']);
  const koreanExecution = /(?:실행(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|테스트(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|검증(?:해|하(?:고|라|세요|십시오|자|도록)|해서)|돌려)(?:\s*(?:줘|주세요|주십시오|봐|보세요))?/.test(text);
  const koreanRequestedExecution = matchesKoreanRequestedAction(text, ['실행', '테스트', '검증']);
  return englishExecution || koreanExecution || koreanRequestedExecution;
}

function isAgenticVerificationRequest(value) {
  const text = normalizedIntentText(value);
  return matchesEnglishAction(text, ['test', 'verify'])
    || /(?:검증|테스트|빌드)(?:도|까지)?\s*(?:해|하(?:고|라|세요|십시오|도록)|돌려|실행)/.test(text)
    || matchesKoreanRequestedAction(text, ['검증', '테스트', '빌드']);
}

function isWorkspaceGroundedRequest(value) {
  const text = normalizedIntentText(value);
  if (!text) return false;
  const explicitPath = /(?:^|[\s('"`])(?:\.\.?[\\/])?(?:[a-z0-9_.-]+[\\/])*[a-z0-9_.-]+\.(?:md|markdown|txt|json|csv|tsv|js|jsx|ts|tsx|css|scss|py|ps1|sh|yml|yaml|xml|toml|ini|sql|java|kt|go|rs|c|cc|cpp|h|hpp)(?:$|[\s)'"`,:;])/i.test(text);
  const workspaceLanguage = /\b(?:codebase|repository|repo|workspace|source\s+tree|project\s+(?:files?|structure|code|folder|directory|path))\b|코드베이스|저장소|리포지토리|워크스페이스|작업\s*트리|소스\s*(?:코드|트리)|프로젝트\s*(?:전체|구조|코드|파일|폴더|디렉터리|경로)|(?:파일|코드|폴더|디렉터리)\s*(?:전체|구조|내용)/i.test(text);
  const workspaceReview = /\b(?:code|source|software|sw|application|app|project|repository|repo|codebase)(?:\s+\w+){0,4}\s+(?:review|audit|inspection)\b|코드\s*(?:리뷰|검토)|(?:sw|소프트웨어|프로그램|앱|애플리케이션|프로젝트|저장소|리포지토리)(?:의|\s)*.{0,20}(?:리뷰|검토|점검)/i.test(text);
  return explicitPath || workspaceLanguage || workspaceReview;
}

function shouldUseLongFormPlanning(messages, options: any = {}) {
  if (options.longForm !== true) return false;
  const text = latestUserText(messages).toLowerCase();
  if (!text) return false;
  if (isAgenticExecutionRequest(text)) return false;
  if (isWorkspaceGroundedRequest(text)) return false;
  // Exhaustive reading needs the iterative document/list tools, not a fixed
  // section planner that only collects relevance-ranked excerpts.
  if (/(?:처음부터|끝까지|빠짐없이|모든\s*(?:문서|자료|데이터)|(?:문서|자료|데이터).{0,12}(?:전체|모두)|(?:read|review|summarize).{0,30}(?:entire|every|all documents)|end.to.end reading)/i.test(text)) return false;
  return true;
}

function parseContextCapacityTokens(err) {
  const message = String(err?.message || err || '');
  const requestedMatch = message.match(/request\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i);
  const availableMatch =
    message.match(/available\s+context\s+size\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i) ||
    message.match(/"n_ctx"\s*:\s*([0-9][0-9,]*)/i);
  const requestedTokens = requestedMatch ? Number(requestedMatch[1].replace(/,/g, '')) : 0;
  const availableContextTokens = availableMatch ? Number(availableMatch[1].replace(/,/g, '')) : 0;
  return {
    requestedTokens: Number.isFinite(requestedTokens) ? requestedTokens : 0,
    availableContextTokens: Number.isFinite(availableContextTokens) ? availableContextTokens : 0
  };
}

function normalizePlan(raw, userText, fallbackSections) {
  const parsed = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const title = String(parsed.title || parsed.report_title || 'Agentic RAG Report').trim();
  const rows = Array.isArray(parsed.sections) ? parsed.sections : [];
  const sections = rows
    .map((row, index) => {
      const heading = String(row?.heading || row?.title || `Section ${index + 1}`).trim();
      const objective = String(row?.objective || row?.goal || heading).trim();
      const queries = Array.isArray(row?.queries)
        ? row.queries.map((value) => String(value || '').trim()).filter(Boolean)
        : [];
      return {
        heading,
        objective,
        queries: queries.length ? queries.slice(0, 3) : [objective || userText]
      };
    })
    .filter((row) => row.heading)
    .slice(0, 8);
  if (sections.length) return { title, sections };
  return {
    title,
    sections: fallbackSections.map((heading) => ({
      heading,
      objective: `${heading}: ${userText}`,
      queries: [userText, heading]
    }))
  };
}

function isAttackFrameworkRequest(userText) {
  return /(?:mitre\s+)?att\s*(?:&|＆)\s*ck/i.test(String(userText || ''));
}

function defaultPlan(userText) {
  const fallbackSections = isAttackFrameworkRequest(userText)
    ? [
        '문제 정의와 목표',
        'ATT&CK mitigation 지식 구조',
        'Agentic RAG 아키텍처',
        '질의 계획과 근거 수집 흐름',
        '구현 절차와 운영 고려사항',
        '검증과 개선 방향'
      ]
    : [
        '문제 정의와 목표',
        '핵심 개념과 배경',
        '분석 구조와 주요 관점',
        '근거와 사례',
        '실행 절차와 운영 고려사항',
        '검증과 개선 방향'
      ];
  return normalizePlan(null, userText, fallbackSections);
}

async function buildLongFormPlan({ runtime, messages, userText: inputUserText, signal, fetchImpl, extraBody, temperature, modelProfile, ragConfig, onActivity, executionLog = undefined }) {
  const userText = compactLongFormInput(inputUserText || latestUserText(messages));
  const out = await requestToolChat({
    executionLog,
    runtime,
    messages: [
      { role: 'system', content: formatPrompt('agentic/long-form-plan.system.md') },
      {
        role: 'user',
        content: formatPrompt('agentic/long-form-plan.user.md', { userText })
      }
    ],
    tools: [],
    toolChoice: 'none',
    temperature: Number(temperature ?? 0.1),
    maxTokens: 1200,
    extraBody,
    profile: modelProfile,
    ragConfig,
    signal,
    fetchImpl,
    stream: true,
    onDelta: (delta) => onActivity?.({ phase: 'plan', delta: streamDeltaText(delta) || delta })
  });
  const parsed = parseJsonSafe(out.content);
  return normalizePlan(parsed, userText, defaultPlan(userText).sections.map((row) => row.heading));
}

function evidenceText(evidence, options: any = {}) {
  const maxChars = Math.max(1000, Number(options.maxChars || 48000));
  const bySource = new Map<string, any>();
  const warnings = [];
  for (const item of Array.isArray(evidence) ? evidence : []) {
    if (item?.result?.partial) warnings.push({ query: item.query, warnings: item.result.warnings || [], partial: true });
    const results = Array.isArray(item?.result?.results) ? item.result.results : [];
    for (const row of results) {
      const source = String(row.source_uri || row.path || '');
      if (!source) continue;
      if (!bySource.has(source)) bySource.set(source, { source, path: String(row.path || ''), title: String(row.title || ''), bodies: [] });
      const body = String(row.body || row.bodyMarkdown || row.summary || '');
      if (!bySource.get(source).bodies.includes(body)) bySource.get(source).bodies.push(body);
    }
  }
  const rows = [...bySource.values()];
  const bodyBudget = Math.floor(maxChars / Math.max(1, rows.length));
  return JSON.stringify({ scope: 'retrieved_excerpts_not_full_documents', warnings,
    documents: rows.map(({ bodies, ...row }) => {
      const body = bodies.join('\n\n');
      return { ...row, body: body.slice(0, bodyBudget), originalChars: body.length,
        providedChars: Math.min(body.length, bodyBudget), truncated: body.length > bodyBudget };
    }) }, null, 2);
}

async function collectSectionEvidence({ registry, section, signal, emit, step }) {
  const queries = Array.isArray(section.queries) && section.queries.length ? section.queries : [section.objective || section.heading];
  const evidence = [];
  for (const query of queries.slice(0, 3)) {
    const callId = require('node:crypto').randomUUID();
    emit({ type: 'tool_start', step, callId, tool: 'rag_retrieve', input: { query, topK: 5 } });
    const result = await registry.execute('rag_retrieve', {
      query,
      topK: 5
    }, { signal });
    evidence.push({ query, result });
    emit({ type: 'tool_result', step, callId, tool: 'rag_retrieve', output: result });
  }
  return evidence;
}

async function draftSection({ runtime, userText, planTitle, section, sectionIndex, sectionCount, evidence, signal, fetchImpl, extraBody, temperature, modelProfile, ragConfig, onActivity, emit, executionLog = undefined }) {
  const requestDraft = async (evidenceJson) => await requestToolChat({
    executionLog: { ...executionLog, step: sectionIndex + 1 },
    runtime,
    messages: [
      { role: 'system', content: formatPrompt('agentic/draft-section.system.md') },
      {
        role: 'user',
        content: formatPrompt('agentic/draft-section.user.md', {
          planTitle,
          userText,
          sectionNumber: sectionIndex + 1,
          sectionCount,
          sectionHeading: section.heading,
          sectionObjective: section.objective,
          evidenceJson
        })
      }
    ],
    tools: [],
    toolChoice: 'none',
    temperature: Number(temperature ?? 0.2),
    maxTokens: 2400,
    extraBody,
    profile: modelProfile,
    ragConfig,
    signal,
    fetchImpl,
    stream: true,
    onDelta: (delta) => {
      const text = streamDeltaText(delta);
      onActivity?.({ phase: 'section', sectionIndex, delta: text || delta });
      if (text) emit?.({ type: 'section_delta', step: sectionIndex + 1, text });
    }
  });
  let out;
  try {
    out = await requestDraft(evidenceText(evidence));
  } catch (err) {
    if (!isContextLengthExceeded(err)) throw err;
    const contextCapacity = parseContextCapacityTokens(err);
    emit?.({
      type: 'context_compression',
      step: sectionIndex + 1,
      message: 'long_form_section_context_retry',
      output: {
        reason: 'context_capacity_error',
        requestedTokens: Number(contextCapacity.requestedTokens || 0),
        availableContextTokens: Number(contextCapacity.availableContextTokens || 0)
      }
    });
    out = await requestDraft(evidenceText(evidence, { maxChars: 6000 }));
  }
  return String(out.content || '').trim();
}

function composeReport({ title, sections, sectionTexts, userText }) {
  const parts = [
    `# ${title}`,
    '',
    '> 이 보고서는 섹션별 검색 발췌를 바탕으로 작성했습니다. 전체 문서 정독이나 모든 문서의 누락 없는 조사를 뜻하지 않습니다.',
    '',
    '## 요청 해석',
    '',
    userText,
    '',
    '## 목차',
    '',
    ...sections.map((section, index) => `${index + 1}. ${section.heading}`),
    ''
  ];
  sectionTexts.forEach((text, index) => {
    const heading = sections[index]?.heading || `Section ${index + 1}`;
    const trimmed = String(text || '').trim();
    if (/^#{1,3}\s+/.test(trimmed)) {
      parts.push(trimmed);
    } else {
      parts.push(`## ${heading}`, '', trimmed || '_근거 부족으로 이 섹션을 작성하지 못했습니다._');
    }
    parts.push('');
  });
  const conclusion = isAttackFrameworkRequest(userText)
    ? '위 구조는 ATT&CK mitigation 지식을 단순 검색 결과로 붙이는 방식이 아니라, 계획 수립, 근거 조회, 섹션별 합성, 최종 보고서 조립으로 나누어 긴 답변을 안정적으로 생성하는 방식이다.'
    : '위 보고서는 요청 주제를 단순 검색 결과로 나열하지 않고, 계획 수립, 근거 조회, 섹션별 합성, 최종 조립으로 나누어 핵심 내용과 실행 방향을 일관되게 정리한다.';
  parts.push('## 결론', '', conclusion);
  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function assertPlannerToolAccess(allowedToolNames) {
  if (allowedToolNames == null) return;
  const allowed = new Set((Array.isArray(allowedToolNames) ? allowedToolNames : [allowedToolNames])
    .map((name) => String(name || '').trim())
    .filter(Boolean));
  if (allowed.has('rag_retrieve')) return;
  const err: any = new Error('long_form_planner_tool_not_allowed:rag_retrieve');
  err.code = 'long_form_planner_tool_not_allowed';
  err.tool = 'rag_retrieve';
  throw err;
}

async function runLongFormPlanner(options: any = {}) {
  const {
    runtime,
    messages,
    registry,
    signal,
    emit,
    fetchImpl,
    extraBody,
    temperature,
    modelProfile,
    ragConfig,
    onActivity,
    allowedToolNames
  } = options;
  assertPlannerToolAccess(allowedToolNames);
  const userText = compactLongFormInput(latestUserText(messages));
  emit({ type: 'plan_start', step: 0, message: 'long_form_plan' });
  let plan;
  try {
    plan = await buildLongFormPlan({ runtime, messages, userText, signal, fetchImpl, extraBody, temperature, modelProfile, ragConfig, onActivity, executionLog: options.executionLog });
  } catch (err) {
    plan = defaultPlan(userText);
    emit({ type: 'plan_ready', step: 0, message: `fallback_plan:${err?.message || err}` });
  }
  const sections = plan.sections.slice(0, 7);
  emit({
    type: 'plan_ready',
    step: 0,
    output: {
      title: plan.title,
      sections: sections.map((section) => section.heading)
    }
  });

  const sectionTexts = [];
  for (let index = 0; index < sections.length; index += 1) {
    const step = index + 1;
    const section = sections[index];
    emit({ type: 'section_start', step, message: section.heading });
    const evidence = await collectSectionEvidence({ registry, section, signal, emit, step });
    const text = await draftSection({
      executionLog: options.executionLog,
      runtime,
      userText,
      planTitle: plan.title,
      section,
      sectionIndex: index,
      sectionCount: sections.length,
      evidence,
      signal,
      fetchImpl,
      extraBody,
      temperature,
      modelProfile,
      ragConfig,
      onActivity,
      emit
    });
    sectionTexts.push(text);
    emit({ type: 'section_finish', step, message: section.heading });
  }

  return {
    finalText: composeReport({ title: plan.title, sections, sectionTexts, userText }),
    plan,
    sections,
    sectionTexts
  };
}

module.exports = {
  isAgenticExecutionRequest,
  isAgenticMutationRequest,
  isAgenticVerificationRequest,
  isWorkspaceGroundedRequest,
  shouldUseLongFormPlanning,
  evidenceText,
  runLongFormPlanner
};
