const { buildAnalysisPlan } = require('./analysisPlanner');
const { retrieveAnalysisCandidates } = require('./analysisRetriever');
const { readSourceGroup } = require('./analysisReader');
const { mergeAnalysisEvidence } = require('./analysisMerger');
const { writePlan, appendTrace, appendEvidence, writeResult } = require('./analysisStore');
const { writeAnalysisOutputs } = require('./analysisWriter');
const { listWikiKbSources, normalizeSourceLayer } = require('./wikiKbSources');
const { resolveAgenticAnalysisRuntime } = require('./ragOptions');
const { createAppError } = require('./errors');

function jobCanceled(reason = 'job_canceled') {
  return createAppError('job_canceled', String(reason || 'job_canceled'));
}

function makeTrace(jobId, phase, event, extra: any = {}) {
  return {
    job_id: String(jobId || ''),
    at: new Date().toISOString(),
    phase: String(phase || ''),
    event: String(event || ''),
    ...extra
  };
}

function shouldStop(shouldCancel) {
  return typeof shouldCancel === 'function' ? Boolean(shouldCancel()) : false;
}

async function mapLimit(items, limit, worker) {
  const rows = Array.isArray(items) ? items : [];
  const max = Math.max(1, Number(limit || 1));
  const results = new Array(rows.length);
  let cursor = 0;

  async function runOne() {
    while (cursor < rows.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(rows[index], index);
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(max, rows.length); i += 1) {
    workers.push(runOne());
  }
  await Promise.all(workers);
  return results;
}

async function runKnowledgeAnalysisResult({
  dataRoot,
  kbId = 'default',
  sourceLayer = 'raw',
  scope = 'all',
  sourceUris = [],
  goal = '',
  ragConfig = {},
  upstreamConfig = {},
  writebackMode = '',
  jobId = '',
  onStatus = () => {},
  onTrace = () => {},
  onEvidence = () => {},
  shouldCancel = () => false
}: any) {
  const runtime = resolveAgenticAnalysisRuntime(ragConfig, upstreamConfig);
  const normalizedKbId = String(kbId || 'wiki').trim() || 'wiki';
  const normalizedScope = String(scope || 'all').trim() || 'all';
  const normalizedSourceLayer = normalizeSourceLayer(sourceLayer, 'raw');
  const selectedSet = new Set((Array.isArray(sourceUris) ? sourceUris : []).map((value) => String(value || '').trim()).filter(Boolean));

  if (shouldStop(shouldCancel)) throw jobCanceled();
  onStatus({
    status: 'running',
    phase: 'planning',
    progress: { current: 0, total: 0, unit: 'sources' },
    stats: { source_count: 0, read_groups: 0, followups: 0 }
  });

  const allSourceRows = listWikiKbSources(dataRoot, {
    layer: normalizedSourceLayer,
    limit: 2000
  }, { wiki: ragConfig?.wiki || {} });
  const sourceRows =
    normalizedScope === 'selected' && selectedSet.size > 0
      ? allSourceRows.filter((row) => selectedSet.has(String(row?.source_uri || '')))
      : allSourceRows;
  if (!sourceRows.length) {
    throw createAppError('analysis_sources_empty', `no_wiki_sources:${normalizedSourceLayer}`);
  }
  const sourceByUri = new Map(sourceRows.map((row) => [String(row.source_uri || ''), row]));

  const plan = await buildAnalysisPlan({
    goal,
    scope: normalizedScope,
    sourceRows,
    ragConfig,
    upstreamConfig
  });
  if (jobId) writePlan(dataRoot, jobId, { ...plan, job_id: jobId, kb_id: normalizedKbId });
  const planTrace = makeTrace(jobId, 'planning', 'plan_created', {
    kb_id: normalizedKbId,
    source_count: sourceRows.length,
    subquery_count: Array.isArray(plan.subqueries) ? plan.subqueries.length : 0
  });
  if (jobId) appendTrace(dataRoot, jobId, planTrace);
  onTrace(planTrace);

  let pendingSubqueries = Array.isArray(plan.subqueries) ? [...plan.subqueries] : [];
  const seenSourceUris = new Set();
  const evidenceRows = [];
  const failedSources = [];
  const executedQueries = pendingSubqueries.map((row) => String(row?.text || '').trim()).filter(Boolean);
  let followupCount = 0;
  let step = 0;

  while (pendingSubqueries.length && step < runtime.maxSteps) {
    if (shouldStop(shouldCancel)) throw jobCanceled();
    step += 1;
    onStatus({
      status: 'running',
      phase: 'retrieving',
      progress: { current: step, total: runtime.maxSteps, unit: 'steps' },
      stats: {
        source_count: sourceRows.length,
        read_groups: evidenceRows.length,
        followups: followupCount,
        subqueries: pendingSubqueries.length
      }
    });

    const retrieved = await retrieveAnalysisCandidates({
      dataRoot,
      kbId: normalizedKbId,
      sourceRows,
      subqueries: pendingSubqueries,
      maxSources: runtime.maxSources,
      ragConfig,
      upstreamConfig,
    allowedSourceUris: normalizedScope === 'selected' && selectedSet.size > 0 ? selectedSet : undefined,
      skipSourceUris: seenSourceUris
    });

    const retrievalTrace = makeTrace(jobId, 'retrieving', 'retrieval_step_completed', {
      step,
      subquery_count: pendingSubqueries.length,
      candidate_groups: Array.isArray(retrieved.candidate_groups) ? retrieved.candidate_groups.length : 0
    });
    if (jobId) appendTrace(dataRoot, jobId, retrievalTrace);
    onTrace(retrievalTrace);

    const candidateGroups = Array.isArray(retrieved.candidate_groups) ? retrieved.candidate_groups : [];
    if (!candidateGroups.length) break;

    const readBudget = Math.max(1, runtime.maxSources - seenSourceUris.size);
    const groupsToRead = candidateGroups.slice(0, readBudget);

    onStatus({
      status: 'running',
      phase: 'reading',
      progress: { current: 0, total: groupsToRead.length, unit: 'source_groups' },
      stats: {
        source_count: sourceRows.length,
        retrieved_groups: candidateGroups.length,
        read_groups: evidenceRows.length,
        followups: followupCount
      }
    });

    await mapLimit(groupsToRead, runtime.parallelReads, async (group, index) => {
      if (shouldStop(shouldCancel)) throw jobCanceled();
      const sourceUri = String(group?.source_uri || '');
      const sourceRow = sourceByUri.get(sourceUri);
      if (!sourceRow) return null;
      try {
        const evidence = await readSourceGroup({
          sourceRow,
          sourceGroup: group,
          ragConfig,
          upstreamConfig
        });
        evidenceRows.push(evidence);
        seenSourceUris.add(sourceUri);
        const evidenceTrace = makeTrace(jobId, 'reading', 'source_read', {
          source_uri: sourceUri,
          confidence: Number(evidence?.confidence || 0)
        });
        if (jobId) {
          appendEvidence(dataRoot, jobId, { job_id: jobId, ...evidence });
          appendTrace(dataRoot, jobId, evidenceTrace);
        }
        onEvidence(evidence);
        onTrace(evidenceTrace);
        onStatus({
          status: 'running',
          phase: 'reading',
          progress: { current: index + 1, total: groupsToRead.length, unit: 'source_groups' },
          stats: {
            source_count: sourceRows.length,
            retrieved_groups: candidateGroups.length,
            read_groups: evidenceRows.length,
            followups: followupCount
          },
          meta: { current_source_uri: sourceUri }
        });
      } catch (err) {
        if (String(err?.code || '') === 'job_canceled' || String(err?.message || '') === 'job_canceled') throw err;
        failedSources.push({
          source_uri: sourceUri,
          error: String(err?.message || 'source_read_failed')
        });
        const errorTrace = makeTrace(jobId, 'reading', 'source_read_failed', {
          source_uri: sourceUri,
          error: String(err?.message || 'source_read_failed')
        });
        if (jobId) appendTrace(dataRoot, jobId, errorTrace);
        onTrace(errorTrace);
        return null;
      }
      return null;
    });

    onStatus({
      status: 'running',
      phase: 'merging',
      progress: { current: evidenceRows.length, total: sourceRows.length, unit: 'sources' },
      stats: {
        source_count: sourceRows.length,
        read_groups: evidenceRows.length,
        followups: followupCount,
        failed_sources: failedSources.length
      }
    });

    const merged = await mergeAnalysisEvidence({
      sourceRows,
      evidenceRows,
      ragConfig,
      upstreamConfig,
      existingQueries: executedQueries
    });

    const nextQueries = (Array.isArray(merged.followup_queries) ? merged.followup_queries : [])
      .map((text, index) => ({
        id: `sq-followup-${followupCount + index + 1}`,
        text: String(text || '').trim(),
        purpose: 'followup',
        priority: index + 1
      }))
      .filter((row) => row.text && !executedQueries.includes(row.text))
      .slice(0, runtime.maxFollowups - followupCount);

    if (!nextQueries.length || evidenceRows.length >= runtime.maxSources || followupCount >= runtime.maxFollowups) {
      pendingSubqueries = [];
      continue;
    }

    followupCount += nextQueries.length;
    for (const row of nextQueries) executedQueries.push(row.text);
    const followupTrace = makeTrace(jobId, 'merging', 'followups_scheduled', {
      count: nextQueries.length,
      queries: nextQueries.map((row) => row.text)
    });
    if (jobId) appendTrace(dataRoot, jobId, followupTrace);
    onTrace(followupTrace);
    pendingSubqueries = nextQueries;
  }

  if (shouldStop(shouldCancel)) throw jobCanceled();
  const mergedResult = await mergeAnalysisEvidence({
    sourceRows,
    evidenceRows,
    ragConfig,
    upstreamConfig,
    existingQueries: executedQueries
  });
  const duplicateMemberSet = new Map();
  for (const cluster of Array.isArray(mergedResult.duplicates) ? mergedResult.duplicates : []) {
    for (const member of Array.isArray(cluster.members) ? cluster.members : []) {
      duplicateMemberSet.set(String(member || ''), cluster);
    }
  }

  const completedAt = new Date().toISOString();
  const finalResult: any = {
    schema_version: Number(runtime.schemaVersion || 1),
    job_id: String(jobId || ''),
    kb_id: normalizedKbId,
    source_layer: normalizedSourceLayer,
    completed_at: completedAt,
    goal: String(plan.goal || goal || ''),
    scope: normalizedScope,
    summary: mergedResult.summary,
    sources: (Array.isArray(mergedResult.source_results) ? mergedResult.source_results : []).map((row) => {
      const cluster = duplicateMemberSet.get(String(row.source_uri || ''));
      return {
        ...row,
        duplicate_cluster_id: String(cluster?.cluster_id || ''),
        duplicate_cluster_size: Array.isArray(cluster?.members) ? cluster.members.length : 0
      };
    }),
    duplicates: Array.isArray(mergedResult.duplicates) ? mergedResult.duplicates : [],
    stats: {
      source_count: sourceRows.length,
      read_count: evidenceRows.length,
      failed_sources: failedSources.length,
      followup_queries: followupCount,
      model_calls: 0,
      subqueries: Array.isArray(plan.subqueries) ? plan.subqueries.length : 0
    },
    failures: failedSources
  };

  onStatus({
    status: 'running',
    phase: 'writing',
    progress: { current: 1, total: 1, unit: 'writeback' },
    stats: finalResult.stats
  });

  const writeSummary = await writeAnalysisOutputs({
    dataRoot,
    kbId: normalizedKbId,
    jobId,
    result: finalResult,
    writebackMode: writebackMode || runtime.writebackMode
  });
  finalResult.writeback = writeSummary;
  if (jobId) {
    writeResult(dataRoot, jobId, finalResult);
  }

  const finalTrace = makeTrace(jobId, 'writing', 'writeback_completed', writeSummary);
  if (jobId) appendTrace(dataRoot, jobId, finalTrace);
  onTrace(finalTrace);
  onStatus({
    status: 'completed',
    phase: 'completed',
    progress: { current: evidenceRows.length, total: sourceRows.length, unit: 'sources' },
    stats: finalResult.stats
  });
  return finalResult;
}

module.exports = {
  runKnowledgeAnalysisResult,
  jobCanceled
};
