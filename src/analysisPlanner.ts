const { buildSearchFingerprint, unique } = require('./textNormalization');
const { resolveAgenticAnalysisRuntime } = require('./ragOptions');
const { canUseModelRuntime, modelJsonChat } = require('./analysisModel');

function containsKorean(text) {
  return /[가-힣]/.test(String(text || ''));
}

function defaultGoalText(goal, sourceCount) {
  const text = String(goal || '').trim();
  if (text) return text;
  return sourceCount > 1 ? '문서 KB 전체를 요약/태그/중복 기준으로 정리' : '문서를 요약하고 태그를 정리';
}

function heuristicSubqueries(goal, runtime) {
  const text = String(goal || '').trim();
  const korean = containsKorean(text);
  const base = text || (korean ? '문서 지식 정리' : 'knowledge analysis');
  const out = [
    {
      id: 'sq-summary',
      text: korean ? `${base} 핵심 주제와 책임 요약` : `${base} key topics responsibilities summary`,
      purpose: 'summary',
      priority: 1
    },
    {
      id: 'sq-tags',
      text: korean ? `${base} 태그 핵심 개념 엔티티` : `${base} tags key concepts entities`,
      purpose: 'tagging',
      priority: 2
    }
  ];

  if (runtime.enableTopics) {
    out.push({
      id: 'sq-topics',
      text: korean ? `${base} 문서 주제 분류와 범주` : `${base} document topics categories`,
      purpose: 'topics',
      priority: 3
    });
  }

  if (runtime.enableEntities) {
    out.push({
      id: 'sq-entities',
      text: korean ? `${base} 중요 엔티티 경로 이름 시스템 용어` : `${base} important entities paths names system terms`,
      purpose: 'entities',
      priority: 4
    });
  }

  if (runtime.enableDedup) {
    out.push({
      id: 'sq-duplicates',
      text: korean ? `${base} 중복되거나 매우 유사한 문서` : `${base} duplicate or highly similar documents`,
      purpose: 'duplicates',
      priority: 5
    });
  }

  return out;
}

function normalizeModelPlan(raw, fallbackQueries) {
  const items = Array.isArray(raw?.subqueries) ? raw.subqueries : [];
  const normalized = items
    .map((row, index) => ({
      id: String(row?.id || `sq-model-${index + 1}`),
      text: String(row?.text || '').trim(),
      purpose: String(row?.purpose || 'analysis').trim() || 'analysis',
      priority: Number(row?.priority || index + 1)
    }))
    .filter((row) => row.text);
  return normalized.length ? normalized : fallbackQueries;
}

async function buildModelPlan(goal, sourceRows, runtime) {
  const prompt = [
    'Return strict JSON only.',
    'Plan retrieval-oriented knowledge analysis queries for a background document analysis job.',
    'Each subquery should be short and search-oriented.',
    'JSON schema: {"subqueries":[{"id":"sq-1","text":"...","purpose":"summary|tagging|topics|entities|duplicates","priority":1}]}',
    `Goal: ${goal}`,
    `Document count: ${Array.isArray(sourceRows) ? sourceRows.length : 0}`,
    `Sample titles: ${(Array.isArray(sourceRows) ? sourceRows : []).slice(0, 8).map((row) => row.title || row.source_uri).join(' | ')}`
  ].join('\n');

  return modelJsonChat({
    runtime,
    timeoutCode: 'agentic_analysis_plan_timeout',
    systemPrompt:
      'You generate short retrieval subqueries for document analysis. Return JSON only. Keep queries concise and retrieval-oriented.',
    userPrompt: prompt
  });
}

async function buildAnalysisPlan({ goal, scope, sourceRows, ragConfig, upstreamConfig }) {
  const runtime = resolveAgenticAnalysisRuntime(ragConfig, upstreamConfig);
  const sourceCount = Array.isArray(sourceRows) ? sourceRows.length : 0;
  const normalizedGoal = defaultGoalText(goal, sourceCount);
  const fallbackQueries = heuristicSubqueries(normalizedGoal, runtime);
  let subqueries = fallbackQueries;
  let plannerProvider = 'heuristic';

  if (canUseModelRuntime(runtime)) {
    try {
      const modelPlan = await buildModelPlan(normalizedGoal, sourceRows, runtime);
      subqueries = normalizeModelPlan(modelPlan, fallbackQueries);
      plannerProvider = runtime.model ? `model:${runtime.model}` : 'model';
    } catch {
      subqueries = fallbackQueries;
      plannerProvider = 'heuristic_fallback';
    }
  }

  const fingerprint = buildSearchFingerprint(normalizedGoal, { maxTokens: 24, dropStopwords: true });
  return {
    schema_version: Number(runtime.schemaVersion || 1),
    goal: normalizedGoal,
    scope: String(scope || 'all'),
    planner_provider: plannerProvider,
    targets: {
      source_count: sourceCount
    },
    coverage_targets: {
      min_sources: Math.min(sourceCount, Math.max(3, Math.min(runtime.maxSources, 8))),
      target_sources: Math.min(sourceCount, runtime.maxSources)
    },
    selection_strategy: {
      read_unit: 'source_uri',
      retrieval_mode: 'multi_query_grouped',
      dedupe_key: 'source_uri'
    },
    keywords: unique(fingerprint.tokens).slice(0, 12),
    limits: {
      max_steps: runtime.maxSteps,
      max_sources: runtime.maxSources,
      parallel_reads: runtime.parallelReads,
      max_followups: runtime.maxFollowups
    },
    subqueries
  };
}

module.exports = {
  buildAnalysisPlan
};
