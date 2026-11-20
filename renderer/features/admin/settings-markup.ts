const { esc } = require('../../shared/format');

function settingRow(id, label, control, hint, hintId = id + 'Hint') {
  return `
    <div class="admin-setting-row" data-admin-setting-id="${id}">
      <label class="admin-setting-label" for="${id}">${esc(label)}</label>
      <div class="admin-setting-control">${control}</div>
      ${hint ? `<small class="admin-field-hint" id="${hintId}">${esc(hint)}</small>` : ''}
    </div>`;
}

function numberSetting(id, label, hint, options) {
  const { value, min, max, unit, step = 1, rangeStep, placeholder } = options;
  const bounds = `min="${min}"${max == null ? '' : ` max="${max}"`}`;
  const description = [hint && id + 'Hint', options.describedBy].filter(Boolean).join(' ');
  const describedBy = description ? ` aria-describedby="${description}"` : '';
  const input = `<input id="${id}" type="number" ${bounds} step="${step}" value="${esc(value)}"${value !== '' ? ' required' : ''}${placeholder ? ` placeholder="${esc(placeholder)}"` : ''}${describedBy} />`;
  const number = unit ? `<span class="admin-unit-input">${input}<span class="admin-unit-pill">${esc(unit)}</span></span>` : input;
  const control = rangeStep == null ? number : `<span class="admin-aligned-range-control">
    ${number}
    <input id="${id}Range" type="range" ${bounds} step="${rangeStep}" value="${esc(value)}" aria-label="${esc(label)} 슬라이더"${describedBy} />
  </span>`;
  return settingRow(id, label, control, hint);
}

function toggleSetting(id, label, hint, checked = false) {
  const control = `<input id="${id}" type="checkbox" role="switch" class="toggle-switch" aria-describedby="${id}Hint"${checked ? ' checked' : ''} />`;
  return settingRow(id, label, control, hint);
}

function sectionLink(view, label) {
  return `<button type="button" class="admin-section-link" data-admin-view="${view}">${esc(label)}</button>`;
}

module.exports = { settingRow, numberSetting, toggleSetting, sectionLink };
