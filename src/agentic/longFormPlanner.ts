const { requestToolChat, parseJsonSafe } = require('./openAiToolClient');
const { compactText } = require('./toolRegistry');

function extractTextContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part.text === 'string') return part.text;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function latestUserText(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index]?.role === 'user') return extractTextContent(rows[index].content || '');
  }
  return '';
}

function shouldUseLongFormPlanning(messages, options: any = {}) {
  if (options.longForm === false) return false;
  if (options.longForm === true) return true;
  const text = latestUserText(messages).toLowerCase();
  if (!text) return false;
  if (/brief|short|concise|quick|간단히|짧게|요약만|한\s*문단/.test(text)) return false;
  const asksReport = /report|paper|write[-\s]?up|analysis|architecture|design|proposal|guide|strategy|보고서|리포트|문서|가이드|분석|아키텍처|설계|전략|기획/.test(text);
  const asksLong = /more than|at least|long|lengthy|detailed|comprehensive|exhaustive|in[-\s]?depth|full|complete|page|pages|장문|긴\s*답변|길게|상세|자세|자세히|심층|종합|전체|전부|모든|페이지|쪽|분량/.test(text);
  const pageCount = text.match(/(\d+)\s*(page|pages|페이지|쪽)/);
  const asksStructured = /section|chapter|outline|table of contents|compare|comparison|pros and cons|step[-\s]?by[-\s]?step|architecture|plan|목차|섹션|장단점|비교|단계별|플랜|계획|구조|표로|각각/.test(text);
  const complexSignals = [asksReport, asksLong, asksStructured].filter(Boolean).length;
  return asksLong || (pageCount && Number(pageCount[1]) >= 2) || (asksReport && asksStructured) || complexSignals >= 2;
}

function isLongFormRefusalText(value) {
  const text = String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!text) return false;
  const lengthReason = /too long|lengthy|long response|long answer|response length|answer length|한\s*번에|너무\s*길|긴\s*응답|긴\s*답변|분량이?\s*너무|길어서|장문/.test(text);
  const refusal = /cannot|can't|can not|unable|not able|won't|refuse|제공할 수 없|작성할 수 없|답변할 수 없|처리할 수 없|못하겠|어렵습니다|불가능/.test(text);
  return lengthReason && refusal;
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

function defaultPlan(userText) {
  return normalizePlan(null, userText, [
    '문제 정의와 목표',
    'ATT&CK mitigation 지식 구조',
    'Agentic RAG 아키텍처',
    '질의 계획과 근거 수집 흐름',
    '구현 절차와 운영 고려사항',
    '검증과 개선 방향'
  ]);
}

async function buildLongFormPlan({ runtime, messages, signal, fetchImpl, extraBody, temperature, modelProfile }) {
  const userText = latestUserText(messages);
  const system = [
    'You plan long-form local RAG answers.',
    'Return exactly one valid JSON object. Do not use Markdown.',
    'Break the answer into 5 to 7 focused sections so each section can be researched and drafted separately.',
    'Use Korean headings when the user asks for Korean.',
    'Schema: {"title":"...","sections":[{"heading":"...","objective":"...","queries":["search query 1","search query 2"]}]}'
  ].join('\n');
  const out = await requestToolChat({
    runtime,
    messages: [
      { role: 'system', content: system },
      {
        role: 'user',
        content: [
          'Create a research and writing plan for this user request.',
          'The plan will be executed by read-only local Wiki/RAG tools.',
          '',
          userText
        ].join('\n')
      }
    ],
    tools: [],
    toolChoice: 'none',
    temperature: Number(temperature ?? 0.1),
    maxTokens: 1200,
    extraBody,
    profile: modelProfile,
    signal,
    fetchImpl
  });
  const parsed = parseJsonSafe(out.content);
  return normalizePlan(parsed, userText, defaultPlan(userText).sections.map((row) => row.heading));
}

function evidenceText(evidence) {
  const rows = [];
  for (const item of Array.isArray(evidence) ? evidence : []) {
    const results = Array.isArray(item?.result?.results) ? item.result.results : [];
    for (const row of results) {
      rows.push({
        path: String(row.path || ''),
        title: String(row.title || ''),
        summary: compactText(row.summary || '', 500),
        body: compactText(row.body || row.bodyMarkdown || '', 1800)
      });
    }
  }
  return JSON.stringify(rows.slice(0, 12), null, 2);
}

async function collectSectionEvidence({ registry, section, signal, emit, step }) {
  const queries = Array.isArray(section.queries) && section.queries.length ? section.queries : [section.objective || section.heading];
  const evidence = [];
  for (const query of queries.slice(0, 3)) {
    emit({ type: 'tool_start', step, tool: 'rag_retrieve', input: { query, topK: 5 } });
    const result = await registry.execute('rag_retrieve', {
      query,
      topK: 5
    }, { signal });
    evidence.push({ query, result });
    emit({ type: 'tool_result', step, tool: 'rag_retrieve', output: result });
  }
  return evidence;
}

async function draftSection({ runtime, userText, planTitle, section, sectionIndex, sectionCount, evidence, signal, fetchImpl, extraBody, temperature, modelProfile }) {
  const system = [
    'You write one section of a larger Korean report.',
    'Do not refuse because the overall report is long; this call only writes one bounded section.',
    'Use the provided local evidence. Cite paths or titles inline where useful.',
    'If evidence is incomplete, state the limitation briefly and still provide the best section.',
    'Return Markdown for this section only.'
  ].join('\n');
  const out = await requestToolChat({
    runtime,
    messages: [
      { role: 'system', content: system },
      {
        role: 'user',
        content: [
          `Report title: ${planTitle}`,
          `Original request: ${userText}`,
          `Section ${sectionIndex + 1}/${sectionCount}: ${section.heading}`,
          `Section objective: ${section.objective}`,
          '',
          'Local evidence JSON:',
          evidenceText(evidence),
          '',
          'Write a substantive Korean section in Markdown. Target 1200-1800 Korean characters when possible.'
        ].join('\n')
      }
    ],
    tools: [],
    toolChoice: 'none',
    temperature: Number(temperature ?? 0.2),
    maxTokens: 2400,
    extraBody,
    profile: modelProfile,
    signal,
    fetchImpl
  });
  return String(out.content || '').trim();
}

function composeReport({ title, sections, sectionTexts, userText }) {
  const parts = [
    `# ${title}`,
    '',
    '> 이 답변은 Agentic RAG가 내부 계획을 세운 뒤 섹션별로 로컬 Wiki/RAG 근거를 조회해 합성한 보고서입니다.',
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
  parts.push('## 결론', '', '위 구조는 ATT&CK mitigation 지식을 단순 검색 결과로 붙이는 방식이 아니라, 계획 수립, 근거 조회, 섹션별 합성, 최종 보고서 조립으로 나누어 긴 답변을 안정적으로 생성하는 방식이다.');
  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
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
    modelProfile
  } = options;
  const userText = latestUserText(messages);
  emit({ type: 'plan_start', step: 0, message: 'long_form_plan' });
  let plan;
  try {
    plan = await buildLongFormPlan({ runtime, messages, signal, fetchImpl, extraBody, temperature, modelProfile });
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
      modelProfile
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
  shouldUseLongFormPlanning,
  isLongFormRefusalText,
  runLongFormPlanner,
  latestUserText
};
