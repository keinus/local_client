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

function createModelGenerationForm({ getUpstream, findModel, modelId }) {
  const drafts = new Map();
  const resets = new Set();
  const inputErrors = new Map();
  const ids = Object.keys(GENERATION_CONTROLS);
  function override(id) { return getUpstream().modelOverrides?.[id] || {}; }
  function saved(id) {
    const row = override(id);
    return Object.fromEntries(Object.entries(readModelGenerationSettings(row)).map(([key, value]) => [key, value == null ? '' : String(value)]));
  }
  function current(id = modelId()) { return drafts.get(id) || saved(id); }
  function capabilities(id) {
    const savedUrl = getUpstream().baseUrl || '';
    const baseUrl = document.getElementById('adminBaseUrl')?.value ?? savedUrl;
    const sameConnection = String(baseUrl).replace(/\/$/, '') === savedUrl.replace(/\/$/, '');
    const meta = { ...(sameConnection ? findModel(id) || {} : {}), baseUrl };
    const row = override(id);
    return resolveGenerationCapabilities(id, meta, row, resolveQwenCapabilities(id, meta, row));
  }
  function hasLegacyThinkingSwitch(id) {
    const { defaultExtraBody: legacy = {}, generation = {} } = override(id);
    return !Object.hasOwn(generation, 'reasoningEffort') && !Object.hasOwn(generation, 'reasoningBudgetTokens') &&
      [legacy.think, legacy.enable_thinking, legacy.thinking?.type, legacy.reasoning?.enabled, legacy.chat_template_kwargs?.enable_thinking].some(value => value != null);
  }
  function generationValue(key, raw) {
    if (raw === '') return null;
    return key === 'reasoningEffort' ? raw : Number(raw);
  }
  function changed(key, values, original) {
    return generationValue(key, values[key]) !== generationValue(key, original[key]);
  }
  function generationToSave(id, values, original, caps) {
    const generation = Object.fromEntries(Object.entries(values).map(([key, raw]) => [key, generationValue(key, raw)]));
    validateModelGenerationSettings({ generation });
    const managed = { ...override(id).generation };
    for (const key of Object.keys(generation)) {
      if (resets.has(id) || changed(key, values, original)) managed[key] = generation[key];
    }
    validateGenerationSupport(managed, caps);
    return managed;
  }
  function issueMessage(error) {
    const message = String(error.message || '');
    if (message.includes('exceeds_model_limit')) return '합산 예산이 모델에서 안내한 최대 출력 토큰 수를 초과합니다.';
    if (message.includes('conflicting_thinking')) return '추론 중단(none 또는 0)과 추론 활성화 설정을 함께 사용할 수 없습니다.';
    if (/reasoningEffort|reasoning_effort/.test(message)) return '이 모델에서 지원하는 추론 강도 또는 서버 기본값을 선택하세요.';
    if (message.includes('unsupported_generation_option')) return '이 모델 API에서 지원이 확인되지 않은 설정입니다. 서버 기본값으로 되돌리세요.';
    if (message.includes('temperature')) return '응답 다양성은 0~2 사이의 숫자여야 합니다.';
    if (message.includes('reasoningBudgetTokens')) return '추론 예산은 -1~2,147,483,647 사이의 정수여야 합니다.';
    if (message.includes('maxCompletionTokens')) return '합산 예산은 1~2,147,483,647 사이의 정수여야 합니다.';
    return '생성 설정을 확인하세요.';
  }
  function changes() {
    const result = [];
    for (const [model, values] of drafts) {
      const original = saved(model);
      const caps = capabilities(model);
      const rows = [];
      for (const [id, key] of Object.entries(GENERATION_CONTROLS)) {
        const legacyReset = key === 'reasoningEffort' && resets.has(model) && hasLegacyThinkingSwitch(model);
        let error = inputErrors.get(model)?.[id] || '';
        if (!changed(key, values, original) && !legacyReset && !error) continue;
        const field = { [key]: generationValue(key, values[key]) };
        try {
          validateModelGenerationSettings({ generation: field });
          validateGenerationSupport(field, caps);
        } catch (err) { error = issueMessage(err); }
        rows.push({ id, modelId: model, before: original[key] || (legacyReset ? '기존 고급 추론 설정' : ''), after: values[key], error });
      }
      if (rows.length && !rows.some(row => row.error)) {
        try { generationToSave(model, values, original, caps); } catch (err) {
          // A combination can be invalid even when each option is valid alone.
          const row = rows.find(row => ['adminReasoningBudgetTokens', 'adminReasoningEffort'].includes(row.id)) || rows[0];
          row.error = issueMessage(err);
        }
      }
      result.push(...rows);
    }
    return result;
  }
  function supported(controlId, caps) {
    switch (controlId) {
      case 'adminTemperature': return caps.temperature;
      case 'adminReasoningEffort': return caps.efforts.length > 0;
      case 'adminReasoningBudgetTokens': return Boolean(caps.budgetParam);
      case 'adminMaxCompletionTokens': return caps.outputParam !== 'omit';
      default: return true;
    }
  }
  function sync(writeValues = true) {
    const id = modelId();
    if (!document.getElementById('adminReasoningEffort')) return;
    const original = saved(id);
    const values = drafts.get(id) || original;
    const caps = capabilities(id);
    const effort = document.getElementById('adminReasoningEffort');
    const effortValues = [...caps.efforts];
    if (values.reasoningEffort && !effortValues.includes(values.reasoningEffort)) effortValues.push(values.reasoningEffort);
    if (writeValues) effort.innerHTML = '<option value="">서버 기본값</option>' + effortValues.map(value => `<option value="${esc(value)}"${caps.efforts.includes(value) ? '' : ' disabled'}>${esc(value)}${caps.efforts.includes(value) ? '' : ' (지원 미확인 · 이전 설정)'}</option>`).join('');
    for (const controlId of writeValues ? ids : []) {
      const el = document.getElementById(controlId);
      if (el) el.value = values[GENERATION_CONTROLS[controlId]];
    }
    for (const [controlId, key] of Object.entries(GENERATION_CONTROLS)) {
      const control = document.getElementById(controlId);
      if (!control) continue;
      const legacyReset = key === 'reasoningEffort' && resets.has(id) && hasLegacyThinkingSwitch(id);
      const unavailable = !supported(controlId, caps) && !values[key] && !original[key] && !legacyReset && !inputErrors.get(id)?.[controlId];
      control.disabled = unavailable;
      const row = control.closest?.('[data-admin-setting-id]');
      if (row) {
        row.dataset.generationUnsupported = String(unavailable);
        row.hidden = unavailable;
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
    if (hint && !resets.has(id) && hasLegacyThinkingSwitch(id)) {
      hint.textContent += ' 기존 고급 추론 스위치가 유지됩니다. 서버 기본값을 사용하려면 기본값으로 되돌린 뒤 저장하세요.';
    }
    const warning = document.getElementById('adminGenerationWarning');
    if (warning) warning.textContent = values.reasoningBudgetTokens !== '' && values.maxCompletionTokens !== '' && Number(values.reasoningBudgetTokens) >= Number(values.maxCompletionTokens)
      ? '추론 예산이 합산 예산 이상입니다. 최종 답변이 잘릴 수 있습니다.' : '';
  }
  function capture(controlId) {
    const id = modelId();
    if (!id || !ids.includes(controlId)) return;
    const control = document.getElementById(controlId);
    const value = control?.value ?? '';
    const errors = inputErrors.get(id) || {};
    if (control?.validity?.badInput) errors[controlId] = control.validationMessage || '숫자를 입력하세요.';
    else delete errors[controlId];
    inputErrors.set(id, errors);
    drafts.set(id, { ...current(id), [GENERATION_CONTROLS[controlId]]: value });
    sync(false);
  }
  function resetModel() {
    const id = modelId();
    if (!id) return;
    drafts.set(id, Object.fromEntries(Object.values(GENERATION_CONTROLS).map(key => [key, ''])));
    inputErrors.delete(id);
    if (Object.values(saved(id)).some(value => value !== '') || hasLegacyThinkingSwitch(id)) resets.add(id);
    else resets.delete(id);
  }
  function write(config) {
    for (const [id, values] of drafts) {
      const original = saved(id);
      const resetsLegacy = resets.has(id) && hasLegacyThinkingSwitch(id);
      if (!resetsLegacy && !Object.keys(original).some(key => changed(key, values, original))) continue;
      const generation = generationToSave(id, values, original, capabilities(id));
      const previous = config.upstream.modelOverrides?.[id] || {};
      const updated = { ...previous, generation };
      delete updated.generationAdapter;
      config.upstream.modelOverrides = { ...config.upstream.modelOverrides, [id]: updated };
    }
  }
  return {
    ids, capture, changes, sync, write, resetModel,
    supports: (id, controlId) => supported(controlId, capabilities(id)),
    clear() { drafts.clear(); resets.clear(); inputErrors.clear(); }
  };
}

module.exports = { createModelGenerationForm };
