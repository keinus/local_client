const { esc } = require('../../shared/format');
const { resolveQwenCapabilities } = require('../../../src/qwenModelProfile');
const {
  readModelGenerationSettings, resolveGenerationCapabilities, validateModelGenerationSettings, validateGenerationSupport
} = require('../../../src/modelGenerationSettings');

const GENERATION_CONTROLS = {
  adminTemperature: 'temperature',
  adminReasoningEffort: 'reasoningEffort',
  adminReasoningBudgetTokens: 'reasoningBudgetTokens',
  adminMaxCompletionTokens: 'maxCompletionTokens'
};

function createModelGenerationForm({ getCurrentConfig, findModel, modelId }) {
  const drafts = new Map();
  const resets = new Set();
  const ids = Object.keys(GENERATION_CONTROLS);
  function override(id) { return getCurrentConfig()?.upstream?.modelOverrides?.[id] || {}; }
  function saved(id) {
    const row = override(id);
    return Object.fromEntries(Object.entries(readModelGenerationSettings(row)).map(([key, value]) => [key, value == null ? '' : String(value)]));
  }
  function current(id = modelId()) { return drafts.get(id) || saved(id); }
  function capabilities(id) {
    const baseUrl = document.getElementById('adminBaseUrl')?.value || getCurrentConfig()?.upstream?.baseUrl;
    const sameConnection = String(baseUrl || '').replace(/\/$/, '') === String(getCurrentConfig()?.upstream?.baseUrl || '').replace(/\/$/, '');
    const meta = { ...(sameConnection ? findModel(id) || {} : {}), baseUrl };
    const row = override(id);
    return resolveGenerationCapabilities(id, meta, row, resolveQwenCapabilities(id, meta, row));
  }
  function changed(id, key) { return current(id)[key] !== saved(id)[key] || resets.has(id); }
  function trackedValue(controlId) {
    const key = GENERATION_CONTROLS[controlId];
    return JSON.stringify([...drafts.keys()].sort().filter(id => changed(id, key)).map(id => [id, current(id)[key]]));
  }
  function parsed(id) {
    const values = current(id);
    const generation = {
      temperature: values.temperature === '' ? null : Number(values.temperature),
      reasoningEffort: values.reasoningEffort || null,
      reasoningBudgetTokens: values.reasoningBudgetTokens === '' ? null : Number(values.reasoningBudgetTokens),
      maxCompletionTokens: values.maxCompletionTokens === '' ? null : Number(values.maxCompletionTokens)
    };
    const row = { generation };
    validateModelGenerationSettings(row);
    const managed = { ...override(id).generation };
    for (const key of Object.keys(generation)) if (changed(id, key)) managed[key] = generation[key];
    validateGenerationSupport(managed, capabilities(id));
    return row;
  }
  function error(controlId) {
    for (const id of drafts.keys()) {
      try { parsed(id); } catch (error) {
        const message = String(error.message || '');
        const errorControl = /temperature/.test(message) ? 'adminTemperature'
          : /maxCompletionTokens|max_completion_tokens|exceeds_model_limit/.test(message) ? 'adminMaxCompletionTokens'
          : /reasoningEffort|reasoning_effort/.test(message) ? 'adminReasoningEffort'
            : 'adminReasoningBudgetTokens';
        if (controlId && controlId !== errorControl) continue;
        const hint = message.includes('exceeds_model_limit') ? '합산 예산이 모델에서 안내한 최대 출력 토큰 수를 초과합니다.'
          : message.includes('conflicting_thinking') ? '추론 중단(none 또는 0)과 추론 활성화 설정을 함께 사용할 수 없습니다.'
            : message.includes('unsupported_reasoning_effort') ? '이 모델에서 지원하지 않는 추론 강도입니다. 기본값 또는 지원 강도를 선택하세요.'
              : message.includes('unsupported_generation_option') ? '이 모델 API에서 지원이 확인되지 않은 설정입니다. 기본값으로 되돌리세요.'
                : message.includes('temperature') ? 'Temperature는 0~2 사이의 숫자여야 합니다.'
                  : message.includes('reasoningBudgetTokens') ? '추론 예산은 -1, 0 또는 양의 정수여야 합니다(최대 2,147,483,647).'
                  : message.includes('maxCompletionTokens') ? '합산 예산은 양의 정수여야 합니다(최대 2,147,483,647).'
                    : '생성 설정을 확인하세요.';
        return `${id}: ${hint}`;
      }
    }
    return '';
  }
  function sync(writeValues = true) {
    const id = modelId();
    if (!document.getElementById('adminReasoningEffort')) return;
    const values = current(id);
    const caps = capabilities(id);
    const effort = document.getElementById('adminReasoningEffort');
    const effortValues = [...caps.efforts];
    if (values.reasoningEffort && !effortValues.includes(values.reasoningEffort)) effortValues.push(values.reasoningEffort);
    if (writeValues) effort.innerHTML = '<option value="">기본값</option>' + effortValues.map(value => `<option value="${esc(value)}"${caps.efforts.includes(value) ? '' : ' disabled'}>${esc(value)}${caps.efforts.includes(value) ? '' : ' (지원 미확인 · 이전 설정)'}</option>`).join('');
    for (const controlId of writeValues ? ids : []) {
      const el = document.getElementById(controlId);
      if (el) el.value = values[GENERATION_CONTROLS[controlId]];
    }
    effort.disabled = !caps.efforts.length && !values.reasoningEffort;
    document.getElementById('adminTemperature').disabled = !caps.temperature;
    document.getElementById('adminReasoningBudgetTokens').disabled = !caps.budgetParam;
    document.getElementById('adminMaxCompletionTokens').disabled = caps.outputParam === 'omit';
    for (const [controlId, supported] of [['adminTemperature', caps.temperature], ['adminReasoningEffort', caps.efforts.length], ['adminReasoningBudgetTokens', caps.budgetParam]]) {
      const row = document.getElementById(controlId)?.closest?.('[data-admin-setting-id]');
      if (row) {
        row.dataset.generationUnsupported = String(!supported && values[GENERATION_CONTROLS[controlId]] === '');
        row.hidden = row.dataset.generationUnsupported === 'true';
      }
    }
    document.querySelectorAll?.('[data-generation-preset]').forEach(button => {
      const preset = button.dataset.generationPreset;
      button.disabled = preset !== '' && (!caps.budgetParam || preset === '0' && !caps.canDisable);
      if (preset === '-1') button.textContent = caps.budgetParam === 'thinking_token_budget' ? '제한 해제 -1' : 'API 기본값 -1';
    });
    const label = document.getElementById('adminGenerationModel');
    if (label) label.textContent = id || '모델을 먼저 선택하세요';
    const hint = document.getElementById('adminGenerationHint');
    if (hint) hint.textContent = caps.efforts.length ? `모델의 지원 정보에 있는 추론 강도만 표시합니다.${caps.thinkingMandatory ? ' 이 모델은 추론을 끌 수 없습니다.' : ''}`
      : caps.reasoningMode === 'toggle' ? '이 모델은 추론 켜기·끄기를 지원하지만 단계별 추론 강도는 제공하지 않습니다.'
        : '이 모델의 추론 강도 지원 정보가 없어 해당 설정을 표시하지 않습니다.';
    if (hint && !caps.budgetParam) hint.textContent += ' 별도 숫자 추론 예산도 API 지원 정보가 없어 전송하지 않습니다.';
    if (hint && caps.outputParam === 'omit') hint.textContent += ' 이 연결의 합산 출력 제한 필드가 확인되지 않아 합산 예산을 설정할 수 없습니다.';
    const meaning = document.getElementById('adminReasoningBudgetMeaning');
    if (meaning) meaning.textContent = `${caps.canDisable ? '0: 추론 중단 · ' : ''}${caps.budgetParam === 'thinking_token_budget' ? '-1: 별도 추론 제한 해제' : '-1: API 기본 예산 사용(무제한 보장 안 됨)'}`;
    const legacy = override(id).defaultExtraBody || {};
    const generation = override(id).generation || {};
    if (hint && !resets.has(id) && !Object.hasOwn(generation, 'reasoningEffort') && !Object.hasOwn(generation, 'reasoningBudgetTokens') &&
      [legacy.think, legacy.enable_thinking, legacy.thinking?.type, legacy.reasoning?.enabled, legacy.chat_template_kwargs?.enable_thinking].some(value => value != null)) {
      hint.textContent += ' 기존 고급 추론 스위치가 유지됩니다. 서버 기본값을 사용하려면 기본값으로 되돌린 뒤 저장하세요.';
    }
    const warning = document.getElementById('adminGenerationWarning');
    if (warning) warning.textContent = values.reasoningBudgetTokens !== '' && values.maxCompletionTokens !== '' && Number(values.reasoningBudgetTokens) >= Number(values.maxCompletionTokens)
      ? '추론 예산이 합산 예산 이상입니다. 최종 답변이 잘릴 수 있습니다.' : '';
  }
  function capture(controlId) {
    const id = modelId();
    if (!id || !ids.includes(controlId)) return;
    const value = document.getElementById(controlId)?.value ?? '';
    drafts.set(id, { ...current(id), [GENERATION_CONTROLS[controlId]]: value });
    sync(false);
  }
  function resetModel() {
    const id = modelId();
    if (!id) return;
    drafts.set(id, Object.fromEntries(Object.values(GENERATION_CONTROLS).map(key => [key, ''])));
    resets.add(id);
    sync();
  }
  function write(config) {
    for (const id of drafts.keys()) {
      if (!Object.values(GENERATION_CONTROLS).some(key => changed(id, key))) continue;
      const row = parsed(id);
      const previous = config.upstream.modelOverrides?.[id] || {};
      const generation = { ...previous.generation };
      for (const key of Object.values(GENERATION_CONTROLS)) if (changed(id, key)) generation[key] = row.generation[key];
      config.upstream.modelOverrides = config.upstream.modelOverrides || {};
      config.upstream.modelOverrides[id] = { ...previous, ...(Object.keys(generation).length ? { generation } : {}) };
      delete config.upstream.modelOverrides[id].generationAdapter;
    }
  }
  return { ids, trackedValue, capture, sync, error, write, resetModel, clear: () => { drafts.clear(); resets.clear(); } };
}

module.exports = { createModelGenerationForm };
