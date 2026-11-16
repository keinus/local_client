const { LIMITS, fail, hash, checkAbort, boundedText, knowledgeLlmConnectionError } = require('./contracts');
const { sliceBlocks } = require('./documentIr');
const { buildChatBody } = require('../llmClient');
const { generationCompletion } = require('./generationActivity');
const { resolveOpenAiModelProfile } = require('../openAiModelProfile');
const { loadPrompt } = require('../promptResources');
const { llmConnectionFailureCode } = require('../llmTransportErrors');

function validateSections(value, window, body, ir, maxChars) {
  if (!value || value.schemaVersion !== 1 || value.windowId !== window.id || !Array.isArray(value.sections) ||
      !value.sections.length || value.sections.length > LIMITS.pages ||
      Object.keys(value).some((key) => !['schemaVersion','windowId','sections'].includes(key))) fail('knowledge_invalid_plan');
  let cursor = window.first;
  const index = new Map(ir.blocks.map((block) => [block.id, block.ordinal]));
  const sections = value.sections.map((section) => {
    if (!section || Object.keys(section).some((key) => !['title','summary','tags','startBlockId','endBlockId'].includes(key))) fail('knowledge_invalid_plan');
    const first: any = index.get(section.startBlockId);
    const last: any = index.get(section.endBlockId);
    if (first !== cursor || !Number.isInteger(last) || last < first || last > window.last) fail('knowledge_plan_coverage');
    const title = boundedText(section.title, 600, 'title').trim();
    const summary = boundedText(section.summary ?? '', 2400, 'summary');
    const sourceTags = section.tags ?? [];
    if (!title || !Array.isArray(sourceTags) || sourceTags.length > 20) fail('knowledge_invalid_plan');
    const tags = sourceTags.map((tag) => boundedText(tag, 160, 'tag'));
    if (sliceBlocks(body, ir, first, last).length > maxChars) fail('knowledge_page_too_large');
    cursor = last + 1;
    return { first, last, title, summary, tags };
  });
  if (cursor !== window.last + 1) fail('knowledge_plan_coverage');
  return sections;
}
function structuralSections(body, ir, target, maxChars, range = {first: 0, last: ir.blocks.length - 1}) {
  const sections = [];
  let first = range.first;
  let tokens = 0;
  function emit(last) {
    sections.push({first, last, title: ir.blocks[first].heading || '문서 ' + (sections.length + 1), summary: '', tags: []});
    first = last + 1; tokens = 0;
  }
  for (const block of ir.blocks.slice(range.first, range.last + 1)) {
    if (sliceBlocks(body, ir, block.ordinal, block.ordinal).length > maxChars) fail('knowledge_atomic_block_too_large');
    if (block.ordinal > first && (tokens >= target || sliceBlocks(body, ir, first, block.ordinal).length > maxChars)) emit(block.ordinal - 1);
    tokens += block.estimatedTokens;
  }
  emit(range.last);
  if (sections.length > LIMITS.pages) fail('knowledge_page_count_limit');
  return sections;
}
async function semanticSplitPlan({ body, ir, runtime, granularity = 'standard', maxChars = 40000, mode = 'llm', signal, checkpoint, onProgress, onActivity, budget }: any) {
  const target = ({coarse: 4800, standard: 2400, fine: 1200})[granularity];
  if (!target) fail('knowledge_invalid_granularity');
  if (mode === 'structure') return { sections: structuralSections(body, ir, target, maxChars), mode, model: '', calls: 0 };
  if (!runtime?.model || !runtime?.baseUrl) fail('knowledge_llm_not_configured');
  const profile = resolveOpenAiModelProfile(runtime.model, runtime.modelMeta, runtime.modelOverrides);
  const system = loadPrompt('wiki/split-plan.system.md');
  const promptVersion = hash(system);
  // UTF-8 byte budget is deliberately conservative when a provider has no tokenizer.
  const byteBudget = Math.min(24000, Number(runtime.maxBodyBytes || runtime.upstreamMaxBytes || 100000) - 4096,
    Math.max(0, Math.min(8192, Number(profile.limit?.context || 8192) - 3072, Number(profile.limit?.input || 8192))) - Buffer.byteLength(system) - 1024);
  if (byteBudget < 1024) fail('knowledge_model_context_too_small');
  const coreBudget = Math.max(1024, byteBudget - 1024);
  const blockPayload = (block) => ({id: block.id, text: sliceBlocks(body, ir, block.ordinal, block.ordinal)});
  const windows = [];
  let first = 0, bytes = 0;
  for (const block of ir.blocks) {
    const size = Buffer.byteLength(JSON.stringify({id: block.id, text: sliceBlocks(body, ir, block.ordinal, block.ordinal)}));
    if (block.endUtf16 - block.startUtf16 > maxChars) fail('knowledge_atomic_block_too_large');
    if (block.ordinal > first && (bytes + size > coreBudget || block.ordinal - first >= 32)) {
      windows.push({id: 'w' + windows.length, first, last: block.ordinal - 1}); first = block.ordinal; bytes = 0;
    }
    bytes += size;
  }
  windows.push({id: 'w' + windows.length, first, last: ir.blocks.length - 1});
  const sections = [];
  const warnings = [];
  let calls = 0;
  const usage = [];
  // Some OpenAI-compatible servers accept text or json_schema, but reject
  // json_object. Keep validating the returned JSON locally after retrying.
  let responseFormat = profile.capabilities?.structuredOutput === true ? {type: 'json_object'} : undefined;
  async function planWindow(window, position, phase = '의미 단위 분석', originalSections = null) {
    checkAbort(signal);
    const payload = {
      windowId: window.id, targetTokens: target, maxPageChars: maxChars,
      core: ir.blocks.slice(window.first, window.last + 1).map(blockPayload),
      context: []
    };
    // Context is explicitly non-owned: the validator still accepts core IDs only.
    for (const index of [window.first - 1, window.last + 1]) {
      if (!ir.blocks[index]) continue;
      const context = {...blockPayload(ir.blocks[index]), side: index < window.first ? 'before' : 'after'};
      if (Buffer.byteLength(JSON.stringify({...payload, context: [...payload.context, context]})) <= byteBudget) payload.context.push(context);
    }
    const inputHash = hash(JSON.stringify({payload, model: runtime.model, profile, promptVersion}));
    const cached = checkpoint?.get(window.id, inputHash);
    if (cached) {
      const result = validateSections(cached.plan, window, body, ir, maxChars);
      onActivity?.({type:'note',phase,content:'검증을 마친 분할 결과를 재사용합니다.'});
      warnings.push(...(cached.warnings || (cached.warning ? [cached.warning] : [])));
      return result;
    }
    function savePartition(partition, warning = null) {
      const plan = {schemaVersion: 1, windowId: window.id, sections: partition.map((section) => ({
        title: section.title, summary: section.summary, tags: section.tags,
        startBlockId: ir.blocks[section.first].id, endBlockId: ir.blocks[section.last].id
      }))};
      const validated = validateSections(plan, window, body, ir, maxChars);
      if (warning) warnings.push(warning);
      checkpoint?.put(window.id, inputHash, {plan, model: runtime.model, promptVersion,
        warnings: warnings.filter((value) => value.first >= window.first && value.last <= window.last)});
      return validated;
    }
    function recoverPartition(code) {
      onActivity?.({type:'note',phase,content:originalSections ? '경계 재검토에 실패해 앞서 검증한 분할을 유지합니다.' : '분할 응답을 검증할 수 없어 원문 구조로 나눕니다. 원문은 모두 보존합니다.'});
      // Only partition validation failures reach here. Auth, transport, cancel,
      // resource limits and corrupt source errors must retain their own errors.
      const partition = originalSections || structuralSections(body, ir, target, maxChars, window);
      return savePartition(partition, {code: originalSections ? 'boundary_preserved' : 'structure_fallback',
        first: window.first, last: window.last, reason: code});
    }
    if (Buffer.byteLength(JSON.stringify(payload)) > byteBudget) return recoverPartition('knowledge_model_input_limit');
    let invalid = '', transient = 0;
    for (let attempt = 0; attempt < 5; attempt++) {
      checkAbort(signal);
      if (++calls > LIMITS.calls) fail('knowledge_call_budget_exhausted');
      if (budget && ++budget.used > LIMITS.calls) fail('knowledge_call_budget_exhausted');
      onProgress?.({current: position + 1, total: windows.length, calls, phase});
      try {
        const messages = [{role: 'system', content: system}, {role: 'user', content: JSON.stringify(payload) +
          (invalid ? '\nYour previous plan failed validation (' + invalid + '). Return a corrected complete partition.' : '')}];
        const requestBody = buildChatBody({
          runtime, messages, temperature: 0.1, includeDefaultExtraBody: false,
          responseFormat,
          extraBody: {[profile.maxOutputTokensParam === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens']: 2048}
        });
        const result = await generationCompletion({
          runtime: {...runtime, overallTimeoutMs: 600000}, body: requestBody, signal,
          fetchImpl: runtime.fetchImpl, reasoningAsContent: false, timeoutCode: 'knowledge_llm_timeout'
        }, {onActivity,phase,attempt:attempt+1});
        if (!result.completion.ok) {
          if ([400,422].includes(result.completion.status) && responseFormat &&
              /response_format|json.?mode|structured.output/i.test(String(result.completion.errorText || ''))) {
            responseFormat = undefined;
            onActivity?.({type:'note',phase,content:'응답 형식을 지원하지 않아 호환 형식으로 다시 요청합니다.'});
            continue;
          }
          const error: any = new Error('knowledge_llm_request');
          error.status = result.completion.status;
          error.contextLimit = [400,413,422].includes(error.status) &&
            /context.{0,30}(length|window|limit)|maximum.{0,20}(context|token)|too many tokens|request.{0,15}too large/i.test(String(result.completion.errorText || ''));
          if (error.status === 413) error.contextLimit = true;
          throw error;
        }
        const text = String(result.completion.content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        if (text.length > 100000) fail('knowledge_invalid_plan');
        let plan;
        try { plan = JSON.parse(text); } catch { fail('knowledge_invalid_plan'); }
        const validated = validateSections(plan, window, body, ir, maxChars);
        const actualUsage = result.completion?.usage || null;
        checkpoint?.put(window.id, inputHash, {plan, usage: actualUsage, model: runtime.model, promptVersion});
        usage.push(actualUsage); return validated;
      } catch (error) {
        checkAbort(signal);
        if (['context_window_input_too_large','upstream_input_too_large'].includes(error.code)) error.contextLimit = true;
        if (error.contextLimit) {
          onActivity?.({type:'note',phase,content:'모델 입력 한도를 넘어 구간 크기를 줄입니다.'});
          if (originalSections) return recoverPartition('knowledge_model_context');
          if (window.first === window.last) return recoverPartition('knowledge_model_context');
          const middle = Math.floor((window.first + window.last) / 2);
          const left = await planWindow({id: window.id + 'a', first: window.first, last: middle}, position, '입력 크기를 줄여 다시 분석');
          const right = await planWindow({id: window.id + 'b', first: middle + 1, last: window.last}, position, '입력 크기를 줄여 다시 분석');
          // Cache the complete validated partition, so restart does not repeat
          // either the failed large request or its already completed children.
          return savePartition([...left, ...right]);
        }
        const code = String(error.code || error.message || '');
        if (/knowledge_(invalid_plan|plan_coverage|page_too_large|input_limit)/.test(code)) {
          if (invalid) return recoverPartition(code.split(':')[0]);
          onActivity?.({type:'note',phase,content:'분할 검증에 실패해 원문 범위를 수정 요청합니다.'});
          invalid = code.split(':')[0]; continue;
        }
        const status = Number(error.status || 0);
        if (([408,429,500,502,503,504].includes(status) || /timeout|ECONNRESET|fetch failed/.test(code)) && transient++ < 2) {
          onActivity?.({type:'note',phase,content:'일시적인 요청 오류로 잠시 후 다시 시도합니다.'});
          await new Promise<void>((resolve, reject) => {
            const abort = () => { clearTimeout(timer); reject(new Error('knowledge_canceled')); };
            const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, Math.min(4000, 500 * 2 ** transient));
            signal?.addEventListener('abort', abort, {once: true});
          });
          continue;
        }
        const causeCode = llmConnectionFailureCode(error);
        if (causeCode) throw knowledgeLlmConnectionError(causeCode);
        fail(status ? 'knowledge_llm_http_' + status : 'knowledge_llm_failed');
      }
    }
    fail('knowledge_plan_validation_failed');
  }
  for (let wi = 0; wi < windows.length; wi++) {
    const planned = await planWindow(windows[wi], wi);
    if (sections.length && planned.length) {
      const left = sections[sections.length - 1], right = planned[0];
      const combined = ir.blocks.slice(left.first, right.last + 1);
      // Reconsider a bounded adjacent boundary using the same strict partition
      // contract. Never join non-adjacent topics or exceed the request budget.
      if (combined.length <= 32 && Buffer.byteLength(JSON.stringify(combined.map(blockPayload))) < coreBudget && calls < LIMITS.calls - 3) {
        const repaired = await planWindow({id: 'boundary-' + left.first + '-' + right.last, first: left.first, last: right.last}, wi, '문서 사이 경계 확인', [left, right]);
        sections.pop(); planned.shift(); sections.push(...repaired);
      }
    }
    sections.push(...planned);
    if (sections.length > LIMITS.pages) fail('knowledge_page_count_limit');
  }
  return {sections, mode: 'llm', model: runtime.model, calls, usage, promptVersion,
    warnings: [...new Map(warnings.map((warning) => [JSON.stringify(warning), warning])).values()]};
}
module.exports = { semanticSplitPlan, validateSections, structuralSections };
