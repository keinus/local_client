'use strict';

(() => {
  const { pages, detailViews, fields, groups, models, firstServer } = previewCatalog;
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  // Line icons from Lucide. The distribution notice is in icons-LICENSE.
  const shapes = {
    server: '<rect x="3" y="3" width="18" height="8" rx="2"/><rect x="3" y="13" width="18" height="8" rx="2"/><path d="M7 7h.01M7 17h.01"/>',
    search: '<circle cx="10.7" cy="10.7" r="7.2"/><path d="m16 16 5 5"/>',
    bot: '<rect x="3" y="8" width="18" height="12" rx="3"/><path d="M12 8V4H9M8 13h.01M16 13h.01M9 17h6"/>',
    library: '<path d="M4 4v16M8 8v12M12 6v14m4-14 4 14"/>',
    network: '<rect x="9" y="2" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="16" y="16" width="6" height="6" rx="1"/><path d="M12 8v4M5 16v-4h14v4"/>',
    activity: '<path d="M2 12h4l3-8 6 16 3-8h4"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8M8 17h6"/>',
    cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
    sliders: '<path d="M4 7h8m4 0h4M4 17h3m4 0h9M12 4v6M7 14v6"/>',
    shield: '<path d="m12 2 8 4v6c0 5-4.3 8.2-8 10-3.7-1.8-8-5-8-10V6Z"/><path d="m8.5 12 2.3 2.4 4.8-5"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    right: '<path d="m9 18 6-6-6-6"/>', down: '<path d="m6 9 6 6 6-6"/>',
    arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>', upRight: '<path d="M7 17 17 7M7 7h10v10"/>',
    check: '<path d="m5 12 4 4L19 6"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>',
    refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.6 7.8A7 7 0 0 1 18 7l2 3M4 14l2 3a7 7 0 0 0 12.4-.8"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    moon: '<path d="M20.7 14.1A9 9 0 0 1 9.9 3.3 9 9 0 1 0 20.7 14.1Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
    lock: '<rect x="4.5" y="10" width="15" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'
  };
  const icon = name => `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${shapes[name] || ''}</svg>`;
  const tag = (label, tone = '') => `<span class="tag ${tone}">${esc(label)}</span>`;
  const button = (label, action, variant = '', glyph = '', value = '') => `<button type="button" class="${variant === 'link' ? 'link-button' : 'button ' + variant}" data-action="${esc(action)}" data-value="${esc(value)}">${glyph ? icon(glyph) : ''}${esc(label)}</button>`;
  const card = (title, glyph, body, action = '', id = '') => `<section class="panel"><header class="panel-head">${icon(glyph)}<h3${id ? ` id="${esc(id)}" tabindex="-1"` : ''}>${esc(title)}</h3>${action ? `<div class="head-action">${action}</div>` : ''}</header><div class="panel-body">${body}</div></section>`;
  const options = (choices, selected) => choices.map(choice => {
    const [value, label] = Array.isArray(choice) ? choice : [choice, choice];
    return `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`;
  }).join('');
  const fieldMap = new Map(fields.map(field => [field.id, field]));
  const baseline = new Map();
  const drafts = new Map();
  let page = 'settings';
  let view = page;
  const openSections = new Map();
  let editorModel = fields.find(field => field.id === 'adminModelSelect').initial;
  let tokenStored = true;
  let observedServer = firstServer;
  let connectionResult = true;
  let lastCheck = '예시 측정';
  let toastTimer;
  let dialogReturn;
  const dialog = $('modal');
  const keyOf = (field, model) => field.perModel ? field.id + '@' + model : field.id;
  function getValue(id, model = editorModel, applied = false) {
    const field = fieldMap.get(id);
    const key = keyOf(field, model);
    return (!applied && drafts.has(key)) ? drafts.get(key).value : baseline.get(key) ?? field.initial;
  }
  function change(field, value, model = editorModel) {
    const key = keyOf(field, model);
    if (value === (baseline.get(key) ?? field.initial)) drafts.delete(key);
    else drafts.set(key, { key, field, model, value });
  }
  function notify(message) {
    clearTimeout(toastTimer);
    $('toast').textContent = message;
    toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3600);
  }
  function showDialog(title, body, footer = '', { finder = false, focus = '' } = {}) {
    if (!dialog.open) dialogReturn = document.activeElement;
    dialog.classList.toggle('finder', finder);
    $('dialogContent').innerHTML = `<header class="dialog-header"><h2 id="modalTitle">${esc(title)}</h2><button class="icon-button" type="button" aria-label="닫기" data-action="close">${icon('close')}</button></header><div class="dialog-body">${body}</div>${footer ? `<footer class="dialog-footer">${footer}</footer>` : ''}`;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    const firstControl = dialog.querySelector(focus || '[data-action="close"]');
    firstControl?.focus({ preventScroll: true });
  }
  function closeDialog() {
    if (dialog.open) dialog.close();
    if (dialogReturn?.isConnected) dialogReturn.focus({ preventScroll: true });
    else $('pageTitle').focus({ preventScroll: true });
  }
  const cancel = () => button('취소', 'close', 'ghost');
  const resources = createPreviewResources({ $, esc, icon, tag, button, card, options, showDialog, closeDialog, notify, cancel, viewLink,
    refresh: renderContent, go: navigate, changeJsonBaseline });
  const jsonField = { id: 'previewMcpJson', page: 'tools', view: 'tools/json', group: 'MCP 서버', label: '서버 구성 JSON', hint: '편집한 JSON은 다른 설정과 함께 변경 저장으로 적용합니다.', type: 'json', initial: resources.json() };
  fieldMap.set(jsonField.id, jsonField);
  function changeJsonBaseline() {
    baseline.set(jsonField.id, resources.json());
    if (drafts.get(jsonField.id)?.value === resources.json()) drafts.delete(jsonField.id);
    renderDraftbar();
  }
  function valid(field, value) {
    if (field.type === 'url') {
      try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw Error();
      } catch { return 'http:// 또는 https://로 시작하는 서버 주소를 입력하세요.'; }
    }
    if (field.type === 'number') {
      if (value === '') return field.optional ? '' : '숫자를 입력하세요.';
      const n = Number(value);
      if (!Number.isFinite(n) || (field.step === 1 && !Number.isInteger(n)) || n < field.min || (field.max != null && n > field.max)) {
        return field.max != null ? `${field.min}~${field.max} 범위의 ${field.step === 1 ? '정수' : '숫자'}를 입력하세요.` : `${field.min} 이상의 ${field.step === 1 ? '정수' : '숫자'}를 입력하세요.`;
      }
      if (typeof field.step === 'number' && field.step < 1) {
        const steps = (n - field.min) / field.step;
        if (Math.abs(steps - Math.round(steps)) > 1e-7) return `${field.step} 단위로 입력하세요.`;
      }
    }
    if (field.type === 'json') return resources.validateJson(value);
    return '';
  }
  function renderField(field) {
    const { id, label, hint, type } = field;
    const value = getValue(id);
    const error = valid(field, value);
    const changed = drafts.has(keyOf(field, editorModel)) ? ' changed' : '';
    const describe = `aria-describedby="${id}-hint ${id}-error"${error ? ' aria-invalid="true"' : ''}`;
    const caption = `<label for="${id}">${esc(label)}</label>`;
    const hintText = id === 'adminModelSelect' ? `${hint} · 카탈로그 문맥 ${models[value].context.toLocaleString('ko-KR')}토큰` : hint;
    const help = `<small class="hint" id="${id}-hint">${esc(hintText)}</small>`;
    const issue = `<p class="error-text" id="${id}-error" ${error ? '' : 'hidden'}>${esc(error)}</p>`;
    let control;
    if (type === 'checkbox') control = `<input data-setting id="${id}" type="checkbox" role="switch" class="toggle" ${value ? 'checked' : ''} ${describe}>`;
    else if (type === 'select') control = `<span class="select-with-icon"><select id="${id}" data-setting ${describe}>${options(field.choices, value)}</select>${icon('down')}</span>`;
    else if (type === 'json') control = `<textarea id="${id}" data-setting rows="12" class="code" spellcheck="false" ${describe}>${esc(value)}</textarea>`;
    else {
      const attrs = type === 'number' ? `min="${field.min}" ${field.max != null ? `max="${field.max}"` : ''} step="${field.step}"` : '';
      control = `<input id="${id}" type="${type}" data-setting value="${esc(value)}" ${attrs} ${field.readonly ? 'readonly' : ''} ${field.optional ? 'placeholder="서버 기본값"' : ''} ${describe} ${type === 'url' ? 'spellcheck="false" autocomplete="off"' : ''}>`;
      if (field.unit) control = `<div class="unit-control">${control}<span class="unit">${esc(field.unit)}</span></div>`;
    }
    if (id === 'adminModelSelect') control += button('목록 동기화', 'sync-models', 'ghost', 'refresh');
    const layout = type === 'json' ? 'source-row' : 'setting-row';
    return `<div class="field ${layout}${changed}" data-row="${id}">${caption}<div class="setting-value">${control}</div>${help}${issue}</div>`;
  }
  function groupRows(key) {
    const group = groups[key];
    const rows = fields.filter(field => field.section === key && (!field.capability || models[editorModel][field.capability]));
    let body = group.note ? `<p class="panel-note">${esc(group.note)}</p>` : '';
    for (const field of rows) {
      body += renderField(field);
      if (field.id === 'adminBaseUrl') {
        body += `<div class="field setting-row"><strong class="row-label">API 토큰</strong><div class="setting-value"><span class="token-state">${icon('lock')}${tokenStored ? '등록됨' : '미등록'}</span>${button(tokenStored ? '토큰 교체' : '토큰 등록', 'token', 'ghost')}</div><small class="hint">토큰 교체는 보안 저장소에 즉시 적용됩니다.</small></div>`;
      }
    }
    return body;
  }
  function renderGroup(key, action = '') {
    const group = groups[key];
    return card(group.name, group.icon, groupRows(key), action, key);
  }
  function viewLink(key, label = detailViews[key].title) {
    return `<a class="detail-link" href="#${esc(key)}" data-view="${esc(key)}">${esc(label)}${icon('right')}</a>`;
  }
  function fact(label, value, mono = false) { return `<div><dt>${esc(label)}</dt><dd class="${mono ? 'code' : ''}">${esc(value)}</dd></div>`; }
  function appliedCard() {
    const server = getValue('adminBaseUrl', '', true);
    const tested = observedServer === server;
    const online = tested && connectionResult;
    const status = tested ? (online ? '연결됨' : '확인 불가') : '확인 필요';
    return `<section class="connection-card" aria-label="적용 중인 연결"><div class="status-heading"><h3>적용 중인 연결</h3>${tag(status, online ? 'good' : 'warn')}</div>
      <dl class="facts">${fact('서버', new URL(server).host, true)}${fact('모델', getValue('adminModelSelect', '', true), true)}${fact('응답', online ? '24 ms' : '측정 전', true)}</dl>
      <div class="status-action"><small>${tested ? esc(lastCheck) : '주소 변경됨'}</small>${button('상태 확인', 'check-server', 'link', 'refresh')}</div></section>`;
  }
  const sheet = (...sections) => `<div class="settings-sheet">${sections.join('')}</div>`;
  function fold(key, defaultOpen = false) {
    return `<details class="disclosure" name="options" data-disclosure="${key}" ${(openSections.get(key) ?? defaultOpen) ? 'open' : ''}><summary id="${key}">${icon('right')}<strong>${esc(groups[key].name)}</strong></summary><div class="panel-body">${groupRows(key)}</div></details>`;
  }
  function environment() {
    return appliedCard() + sheet(renderGroup('connection', viewLink('settings/model')),
      renderGroup('defaults', `<div class="list-actions">${viewLink('settings/search')}${viewLink('settings/agent')}</div>`));
  }
  function modelOptions() {
    const editor = `<div class="model-tools"><label for="editModel">편집 대상</label><span class="select-with-icon"><select id="editModel" class="inline-select" aria-describedby="editModelHint">${options(Object.keys(models), editorModel)}</select>${icon('down')}</span>${button('기본값 복원', 'reset-model', 'ghost')}<span class="sr-only" id="editModelHint">선택한 모델에서 지원하는 옵션만 표시합니다.</span></div>`;
    return sheet(renderGroup('model', editor), fold('routes'), fold('file-write'));
  }
  function searchOptions() {
    return sheet(fold('size', true),
      fold('channels'), fold('ranking'), fold('weights'), fold('embedding'));
  }
  const renderView = {
    settings: environment,
    'settings/model': modelOptions,
    'settings/search': searchOptions,
    'settings/agent': () => sheet(renderGroup('execution'), renderGroup('engine', tag('Codex 사용 가능', 'good'))),
    tools: () => sheet(resources.skillLibrary(), resources.mcpServers()),
    'tools/json': () => sheet(`<div class="panel-body">${renderField(jsonField)}</div>`),
    operations: () => sheet(resources.activity(), resources.historyList()),
    'operations/maintenance': () => sheet(resources.maintenance()),
    'operations/logs': () => sheet(renderGroup('policy'))
  };
  function renderContent(area) {
    if (area && area !== page) return;
    const body = $('viewBody');
    for (const item of body.querySelectorAll('details[data-disclosure]')) openSections.set(item.dataset.disclosure, item.open);
    body.innerHTML = renderView[view]();
    renderDraftbar();
  }
  function renderDraftbar() {
    const count = drafts.size;
    $('workspace').classList.toggle('has-draft', count > 0);
    $('draftbar').hidden = count === 0;
    $('reviewDraft').innerHTML = `${icon('list')}변경 내용 ${count}개${icon('right')}`;
    $('reviewDraft').setAttribute('aria-label', `저장 전 변경 내용 ${count}개 보기`);
  }
  function navigate(nextView, target = '', model = '', { focus = true, push = true } = {}) {
    if (!Object.hasOwn(renderView, nextView)) return;
    const previousView = view;
    const previousModel = editorModel;
    if (push && nextView !== view && location.hash !== '#' + nextView) history.pushState({ from: view }, '', '#' + nextView);
    view = nextView;
    page = view.split('/')[0];
    if (view === 'settings/model') {
      if (Object.hasOwn(models, model)) editorModel = model;
      const cap = fieldMap.get(target)?.capability;
      if (cap && !models[editorModel][cap]) editorModel = Object.keys(models).find(name => models[name][cap]);
    }
    const title = detailViews[view]?.title || pages[page].title;
    $('pageTitle').textContent = title;
    document.title = title + ' · 관리 설정 시안 · 개인 기록';
    const back = $('backToPage');
    back.hidden = view === page;
    back.href = '#' + page;
    back.dataset.view = page;
    back.innerHTML = icon('right') + esc(pages[page].title);
    back.setAttribute('aria-label', pages[page].title + ' 화면으로 돌아가기');
    for (const link of $('nav').querySelectorAll('a')) {
      if (link.dataset.view === page) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    const body = $('viewBody');
    if (!body.hasChildNodes() || previousView !== view || previousModel !== editorModel) renderContent();
    const requested = target && ($(target) || body.querySelector(`[data-action="${CSS.escape(target)}"]`));
    const returnLink = view === page && previousView.startsWith(page + '/') && body.querySelector(`[data-view="${CSS.escape(previousView)}"]`);
    const destination = requested || returnLink || $('pageTitle');
    for (let parent = destination.closest('details'); parent; parent = parent.parentElement.closest('details')) parent.open = true;
    if (!requested && !returnLink) window.scrollTo(0, 0);
    if (focus) destination.focus({ preventScroll: true });
    if (requested || returnLink) destination.scrollIntoView({ block: 'nearest' });
  }
  function showDrafts() {
    const display = (field, value) => {
      if (field.type === 'checkbox') return value ? '사용' : '사용 안 함';
      if (field.type === 'select') return (field.choices.find(c => Array.isArray(c) && c[0] === value) || [value, value])[1];
      if (field.type === 'json') return value.length + '자';
      return value === '' ? '서버 기본값' : value + (field.unit ? ' ' + field.unit : '');
    };
    showDialog(`저장 전 변경 ${drafts.size}개`, `<div class="draft-list">${Array.from(drafts.values(), entry => {
      const { field, key, value, model } = entry;
      const before = baseline.get(key) ?? field.initial;
      const jsonDetail = field.type === 'json' ? `<details class="json-diff"><summary>JSON 변경 전후 보기</summary><h3>변경 전</h3><pre>${esc(before)}</pre><h3>변경 후</h3><pre>${esc(value)}</pre></details>` : '';
      return `<div class="draft-item"><p class="hint">${esc(pages[field.page].title)} · ${esc(field.perModel ? model : field.group)}</p>
        <strong>${esc(field.label)}</strong><div class="diff"><del>${esc(display(field, before))}</del>${icon('arrow')}<ins>${esc(display(field, value))}</ins></div>${jsonDetail}
        ${button('항목으로 이동', 'draft-jump', 'link', '', key)}</div>`;
    }).join('')}</div>`, button('닫기', 'close', 'ghost') + button('변경 저장', 'save', 'primary'));
  }
  function saveAll() {
    if (!drafts.size) return;
    const invalid = Array.from(drafts.values()).find(({ field, value }) => valid(field, value));
    if (invalid) {
      if (dialog.open) closeDialog();
      navigate(invalid.field.view, invalid.field.id, invalid.model);
      notify(invalid.field.label + ' 값을 확인하세요.');
      return;
    }
    const count = drafts.size;
    for (const [key, entry] of drafts) baseline.set(key, entry.value);
    const changedJson = drafts.get(jsonField.id);
    drafts.clear();
    if (changedJson) { resources.applyJson(changedJson.value); changeJsonBaseline(); }
    if (dialog.open) closeDialog();
    renderContent();
    $('pageTitle').focus({ preventScroll: true });
    notify(`예시 설정 ${count}개를 저장했습니다.`);
  }
  function tokenDialog() {
    showDialog(tokenStored ? 'API 토큰 교체' : 'API 토큰 등록',
      `<p class="hint">토큰은 일반 설정과 별도로 즉시 저장합니다. 시안에서는 준비된 예시 토큰을 사용합니다.</p>
       <div class="field"><label for="sampleToken">예시 토큰</label><div class="inline-controls"><input id="sampleToken" type="password" value="preview-token" readonly autocomplete="off">${button('보기', 'token-visible', 'ghost')}</div></div>`,
      cancel() + button('예시 토큰 저장', 'token-save', 'primary'));
  }
  function resetModel() {
    for (const field of fields.filter(f => f.perModel && (!f.capability || models[editorModel][f.capability]))) change(field, field.initial);
    renderContent('settings');
    notify('모델 옵션을 기본값으로 맞췄습니다.');
  }
  function syncModels() {
    if (getValue('adminBaseUrl') !== getValue('adminBaseUrl', '', true)) { notify('서버 주소를 저장한 뒤 해당 서버의 목록을 동기화하세요.'); return; }
    if (![firstServer, 'http://127.0.0.1:8080/v1'].includes(getValue('adminBaseUrl'))) {
      notify('이 주소는 예시 카탈로그를 제공하지 않습니다.'); return;
    }
    notify(`예시 카탈로그의 모델 ${Object.keys(models).length}개를 동기화했습니다.`);
  }
  function checkServer() {
    observedServer = getValue('adminBaseUrl', '', true);
    connectionResult = [firstServer, 'http://127.0.0.1:8080/v1'].includes(observedServer);
    lastCheck = '방금 확인';
    renderContent('settings');
    document.querySelector('[data-action="check-server"]')?.focus({ preventScroll: true });
    notify(connectionResult ? '저장된 예시 서버가 응답했습니다.' : '시안에서 확인할 수 있는 예시 주소는 ' + firstServer + ' 입니다.');
  }
  const actions = {
    close: closeDialog, token: tokenDialog, 'sync-models': syncModels, 'check-server': checkServer,
    'reset-model': resetModel, save: saveAll,
    'token-visible': (_, node) => {
      const input = $('sampleToken');
      input.type = input.type === 'password' ? 'text' : 'password';
      node.textContent = input.type === 'password' ? '보기' : '숨기기';
    },
    'token-save': () => { tokenStored = true; closeDialog(); notify(drafts.size ? '예시 토큰을 저장했습니다. 편집 중인 설정은 별도로 저장하세요.' : '예시 토큰을 저장했습니다.'); },
    'draft-jump': key => { const entry = drafts.get(key); closeDialog(); if (entry) navigate(entry.field.view, entry.field.id, entry.model); },
    discard: () => {
      drafts.clear();
      editorModel = getValue('adminModelSelect');
      closeDialog();
      renderContent();
      $('pageTitle').focus({ preventScroll: true });
      notify('설정 변경을 되돌렸습니다.');
    }
  };
  let hits = [];
  let activeHit = 0;
  const searchEntries = [
    ...Object.entries(pages).map(([view, meta]) => ({ view, label: meta.title, aliases: meta.description, shortcut: true })),
    ...Object.entries(detailViews).map(([view, meta]) => ({ view, label: meta.title })),
    ...Object.entries(groups).map(([target, group]) => ({ view: group.view, label: group.name, target })),
    ...[...fields, jsonField].map(f => ({ view: f.view, label: f.label, target: f.id, context: f.group, aliases: [f.hint, f.aliases].join(' ') })),
    ...[
      ['settings','AI 서버 연결','API 토큰 교체','token','인증 키 Bearer JWT'],
      ['settings','AI 서버 연결','모델 목록 동기화','sync-models','AI 연결과 모델 새로고침'],
      ['settings/model','모델별 응답 설정','편집 대상 모델','editModel','모델별 생성 설정 모델별 옵션'],
      ['settings/model','','서버 요청 경로','routes','고급 연결 제한시간'],
      ['settings/search','','검색 후보 조정','channels','고급 검색 검색 방식 인덱싱'],
      ['tools','','설치된 스킬','skills','스킬 라이브러리'],
      ['tools','설치된 스킬','새 스킬 만들기','skill-new','skill 추가 지침'],
      ['tools','설치된 스킬','스킬 폴더 가져오기','skill-import','skill import'],
      ['tools','','스킬 패키지','packages','패키지 관리 Superpowers 설치 업데이트'],
      ['tools','','MCP 서버','servers','서버 관리 연결 상태'],
      ['tools','MCP 서버','MCP 서버 추가','mcp-add','manifest stdio ZIP 설치'],
      ['operations','','백그라운드 작업','jobs','작업 목록 작업과 진단'],
      ['operations','','백그라운드 프로세스','processes','처리기 실행 프로세스 종료'],
      ['operations','','저장된 대화','history','대화 기록 기록과 로그'],
      ['operations/maintenance','','임베딩 준비','prewarm','임베딩 엔진 준비 저장소 검색 진단'],
      ['operations/maintenance','','전체 재색인','full-index','인덱스 rebuild 다시 색인'],
      ['operations/maintenance','','대기열 처리','drain','큐 인덱스'],
      ['operations/maintenance','','부분 복구','recover','검색 인덱스 복구']
    ].map(([view,context,label,target,aliases]) => ({view,context,label,target,aliases}))
  ];
  function searchPath(entry) {
    return [pages[entry.view.split('/')[0]].title, detailViews[entry.view]?.title, entry.context]
      .filter(part => part && part !== entry.label).join(' · ');
  }
  function renderHits() {
    const words = $('findInput').value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    hits = searchEntries.map(entry => {
      const label = entry.label.toLocaleLowerCase();
      const text = [label, entry.target, entry.aliases, searchPath(entry)].join(' ').toLocaleLowerCase();
      const score = words.every(w => text.includes(w)) ? words.reduce((s, w) => s + (label.includes(w) ? 3 : 1), 0) : -1;
      return { entry, score };
    }).filter(({ entry, score }) => words.length ? score >= 0 : entry.shortcut)
      .sort((a,b) => b.score - a.score).map(result => result.entry);
    activeHit = 0;
    $('resultCount').textContent = words.length ? `검색 결과 ${hits.length}개` : '설정 화면 바로가기';
    $('findResults').innerHTML = hits.length ? hits.map((hit, i) =>
      `<button type="button" class="search-hit" role="option" tabindex="-1" id="hit-${i}" data-action="search-hit" data-value="${i}" aria-selected="${i === 0}">${icon(pages[hit.view.split('/')[0]].icon)}<span><strong>${esc(hit.label)}</strong>${hit.shortcut ? '' : `<small>${esc(searchPath(hit))}</small>`}</span></button>`).join('') : '<p class="empty">일치하는 항목이 없습니다. 다른 이름이나 기술 용어로 검색해 보세요.</p>';
    if (hits.length) $('findInput').setAttribute('aria-activedescendant','hit-0');
    else $('findInput').removeAttribute('aria-activedescendant');
  }
  function openFinder() {
    showDialog('설정과 작업 검색', `<div class="search-box">${icon('search')}<input id="findInput" role="combobox" aria-label="설정과 작업 검색어" aria-autocomplete="list" aria-expanded="true" aria-controls="findResults" placeholder="예: 토큰, Top-K, 재색인" autocomplete="off"></div><div id="findResults" class="search-results" role="listbox" aria-label="검색 결과"></div>`,
      '<small class="hint" id="resultCount" role="status"></small>', { finder: true, focus: '#findInput' });
    renderHits();
  }
  function pickHit(index) {
    const hit = hits[index];
    if (!hit) return;
    closeDialog();
    navigate(hit.view, hit.target);
  }
  actions['search-hit'] = value => pickHit(Number(value));
  function recordInput(node) {
    const field = fieldMap.get(node.id);
    if (!field || field.readonly) return;
    const value = node.type === 'checkbox' ? node.checked : node.value;
    change(field, value);
    const issue = valid(field, value);
    $(field.id + '-error').textContent = issue;
    $(field.id + '-error').hidden = !issue;
    node.setAttribute('aria-invalid', String(Boolean(issue)));
    node.closest('.field').classList.toggle('changed', drafts.has(keyOf(field, editorModel)));
    renderDraftbar();
  }
  document.addEventListener('input', event => {
    const node = event.target;
    if (node.id === 'findInput') renderHits();
    else if (node.matches('[data-setting]')) recordInput(node);
    else resources.input(node);
  });
  document.addEventListener('change', event => {
    const node = event.target;
    if (node.id === 'editModel') { editorModel = node.value; renderContent('settings'); $('editModel').focus(); }
    else if (node.id === 'adminModelSelect') { editorModel = node.value; renderContent('settings'); $('adminModelSelect').focus(); }
    else resources.onChange(node);
  });
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-view]');
    if (link && !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      if (link.id === 'backToPage' && history.state?.from === page) history.back();
      else navigate(link.dataset.view);
      return;
    }
    const node = event.target.closest('button');
    if (!node) return;
    if (node.dataset.action) {
      const { action, value } = node.dataset;
      if (actions[action]) actions[action](value, node);
      else resources.act(action, value, node);
    }
  });
  document.addEventListener('keydown', event => {
    const editing = event.target.matches('input, textarea, select, [contenteditable="true"]');
    if (dialog.open) {
      if (event.target.id !== 'findInput' || event.isComposing || !hits.length) return;
      if (event.key === 'Enter') { event.preventDefault(); pickHit(activeHit); return; }
      if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      $('hit-' + activeHit).setAttribute('aria-selected','false');
      activeHit = (activeHit + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
      const active = $('hit-' + activeHit);
      active.setAttribute('aria-selected','true');
      $('findInput').setAttribute('aria-activedescendant',active.id);
      active.scrollIntoView({block:'nearest'});
    } else if (((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') || (event.key === '/' && !editing)) {
      event.preventDefault(); openFinder();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault(); saveAll();
    }
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeDialog(); });
  $('openSearch').addEventListener('click', openFinder);
  $('reviewDraft').addEventListener('click', showDrafts);
  $('saveDraft').addEventListener('click', saveAll);
  $('discardDraft').addEventListener('click', () => showDialog('변경을 되돌릴까요?', `<p>저장 전 설정 ${drafts.size}개를 마지막 저장값으로 되돌립니다.</p>`, cancel() + button('모두 되돌리기', 'discard', 'primary')));
  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const label = theme === 'dark' ? '밝은 테마로 전환' : '어두운 테마로 전환';
    $('themeToggle').innerHTML = icon(theme === 'dark' ? 'sun' : 'moon');
    $('themeToggle').setAttribute('aria-label', label);
    $('themeToggle').title = label;
  }
  $('themeToggle').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  $('nav').innerHTML = Object.entries(pages).map(([key, meta]) =>
    `<a href="#${key}" data-view="${key}">${esc(meta.title)}</a>`).join('');
  $('searchIcon').innerHTML = icon('search');
  setTheme(document.documentElement.dataset.theme);
  const viewFromHash = () => Object.hasOwn(renderView, location.hash.slice(1)) ? location.hash.slice(1) : 'settings';
  history.scrollRestoration = 'manual';
  window.addEventListener('hashchange', () => {
    if (dialog.open) closeDialog();
    navigate(viewFromHash(), '', '', { push: false });
  });
  document.querySelector('.skip').addEventListener('click', event => {
    event.preventDefault();
    window.scrollTo(0, 0);
    $('pageTitle').focus({ preventScroll: true });
  });
  navigate(viewFromHash(), '', '', { push: false, focus: false });
})();
