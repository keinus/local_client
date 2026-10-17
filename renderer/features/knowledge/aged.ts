const { esc } = require('../../shared/format');
const { confirmWikiDelete } = require('./confirm-delete');

function createAgedKnowledge({ state, getAppApi, callbacks }: any) {
  const model = state.knowledgeAged = {
    days: 90, query: '', queryDraft: '', rows: [], total: 0, totalAged: 0,
    limit: 100, offset: 0, selected: {}, loading: false, busy: false,
    loaded: false, error: '', message: '', ...state.knowledgeAged
  };
  const bound = new WeakSet();
  let request = 0;
  const api = () => getAppApi?.() || window.appApi;
  const active = () => state.knowledgeNavKey === 'aged';
  const selected = () => Object.values(model.selected) as any[];
  const paint = () => {
    callbacks.render();
    const checkbox = document.querySelector('[data-aged-select-all]') as HTMLInputElement;
    if (checkbox) checkbox.indeterminate = selected().length > 0 && selected().length < model.rows.length;
  };
  const date = (value) => new Date(value).toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const collection = (path) => path.split('/').slice(1, -1).join(' / ') || '기본 컬렉션';

  async function refresh({ render = true }: any = {}) {
    if (typeof api()?.knowledgeListAged !== 'function') return;
    const ticket = ++request;
    model.loading = true;
    model.error = '';
    if (render) paint();
    try {
      const result = await api().knowledgeListAged({ days: model.days, query: model.query, limit: model.limit, offset: model.offset });
      if (ticket !== request) return;
      Object.assign(model, result, { loaded: true });
      callbacks.onRows?.(model.rows);
      const current = new Map(model.rows.map((row) => [row.id, row.revision]));
      for (const item of selected()) if (current.get(item.id) !== item.revision) delete model.selected[item.id];
    } catch (error) {
      if (ticket !== request) return;
      model.error = '목록을 불러오지 못했습니다. 새로고침으로 다시 시도해 주세요.';
      model.loaded = true;
    } finally {
      if (ticket === request) {
        model.loading = false;
        if (render) paint();
      }
    }
  }

  function ensureLoaded() {
    if (!model.loaded && !model.loading) void refresh();
  }

  async function apply(action) {
    if (model.busy || model.loading || !selected().length) return;
    const docs = selected();
    // Freeze the selected IDs and revisions while the confirmation dialog is open.
    model.busy = true;
    model.error = '';
    model.message = '';
    let committed = false;
    try {
      if (action === 'delete' && !await confirmWikiDelete(docs)) return;
      paint();
      const input = { items: docs.map(({ id, revision }) => ({ id, revision })) };
      if (action === 'review') {
        const result = await api().knowledgeReviewAged(input);
        committed = true;
        model.message = `${result.reviewedCount}개 문서를 현재 유효한 지식으로 확인했습니다.`;
      } else {
        const result = await api().knowledgeDeleteAged(input);
        committed = true;
        model.message = `${result.deletedCount}개 문서를 삭제했습니다.`;
        model.selected = {};
        await callbacks.onDeleted(result.deleted.map((row) => row.path));
      }
      model.selected = {};
      await refresh({ render: false });
    } catch (error) {
      const changed = /knowledge_aged_document_changed/.test(String(error?.message || error));
      if (changed) {
        model.selected = {};
        await refresh({ render: false });
      }
      model.error = committed
        ? '문서 처리는 완료했지만 목록을 갱신하지 못했습니다. 새로고침해 주세요.'
        : changed
        ? '선택한 문서가 수정되거나 삭제되어 처리하지 않았습니다. 새 목록에서 확인 후 다시 선택해 주세요.'
        : '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
    } finally {
      model.busy = false;
      paint();
    }
  }

  function render() {
    const count = selected().length;
    const disabled = model.loading || model.busy;
    const allChecked = model.rows.length && model.rows.every((row) => model.selected[row.id]);
    return `<section class="knowledge-catalog knowledge-aged" aria-labelledby="knowledgeCatalogTitle" aria-busy="${disabled}">
      <header class="knowledge-catalog-head"><div><h2 id="knowledgeCatalogTitle" tabindex="-1">오래된 지식 <span>${model.total}</span></h2>
        <p>마지막 유효 확인 후 ${model.days}일이 지난 문서입니다. 확인 이력이 없으면 수정일을 기준으로 합니다.</p></div>
        <button type="button" class="secondary" data-aged-refresh ${disabled ? 'disabled' : ''}>새로고침</button></header>
      <form class="knowledge-aged-filters" data-aged-filter>
        <label>기간 <select data-aged-days ${disabled ? 'disabled' : ''}>${[30, 90, 180, 365].map((days) => `<option value="${days}" ${model.days === days ? 'selected' : ''}>${days}일 이상</option>`).join('')}</select></label>
        <label class="knowledge-aged-search"><span class="sr-only">오래된 지식 제목 또는 경로 검색</span><input data-aged-query value="${esc(model.queryDraft)}" placeholder="제목 또는 경로 검색" maxlength="300" ${disabled ? 'disabled' : ''}></label>
        <button type="submit" class="secondary" ${disabled ? 'disabled' : ''}>검색</button>
      </form>
      <div class="knowledge-aged-actions"><span>${count ? `${count}개 선택` : '검토할 문서를 선택하세요'}</span>
        <button type="button" data-aged-review ${!count || disabled ? 'disabled' : ''}>선택한 문서 현재 유효함</button>
        <button type="button" class="danger" data-aged-delete ${!count || disabled ? 'disabled' : ''}>선택한 문서 삭제</button></div>
      ${model.error ? `<p class="knowledge-aged-error" role="alert">${esc(model.error)}</p>` : ''}
      ${model.message ? `<p class="knowledge-aged-message" role="status">${esc(model.message)}</p>` : ''}
      <div class="knowledge-catalog-scroll"><table class="knowledge-aged-table" aria-label="오래된 지식 목록">
        <thead><tr><th class="knowledge-aged-check"><input type="checkbox" data-aged-select-all aria-label="현재 페이지 전체 선택" ${allChecked ? 'checked' : ''} ${!model.rows.length || disabled ? 'disabled' : ''}></th><th>문서 제목</th><th>컬렉션</th><th>마지막 확인 · 수정</th><th>경과 일수</th></tr></thead>
        <tbody>${model.rows.map((row) => `<tr${model.selected[row.id] ? ' class="is-selected"' : ''}>
          <td class="knowledge-aged-check"><input type="checkbox" data-aged-select="${esc(row.id)}" aria-label="${esc(row.title)} 선택" ${model.selected[row.id] ? 'checked' : ''} ${disabled ? 'disabled' : ''}></td>
          <td><button type="button" class="knowledge-aged-title" data-aged-open="${esc(row.path)}" ${model.busy ? 'disabled' : ''}>${esc(row.title || row.path)}</button><small>${esc(row.path)}</small></td>
          <td>${esc(collection(row.path))}</td><td><time>${esc(date(row.review_baseline_at))}</time><small>${row.last_reviewed_at ? '유효 확인일' : '수정일 기준'}</small></td>
          <td>${row.age_days}일</td></tr>`).join('')}</tbody></table>
        ${!model.rows.length ? `<div class="knowledge-catalog-empty" role="status">${model.loading ? '오래된 지식을 불러오는 중입니다.' : model.error ? '목록을 표시할 수 없습니다.' : model.query ? '검색 조건에 맞는 문서가 없습니다.' : `${model.days}일 이상 지난 문서가 없습니다.`}</div>` : ''}
      </div>
      <footer class="knowledge-aged-pagination"><span>${model.total ? `${model.offset + 1}–${Math.min(model.offset + model.limit, model.total)} / ${model.total}개` : '0개'} · 오래된 순</span>
        <button type="button" class="secondary" data-aged-page="-1" ${!model.offset || disabled ? 'disabled' : ''}>이전</button>
        <button type="button" class="secondary" data-aged-page="1" ${model.offset + model.limit >= model.total || disabled ? 'disabled' : ''}>다음</button></footer>
    </section>`;
  }

  function bind(host) {
    if (!host || bound.has(host)) return;
    bound.add(host);
    const reset = () => { model.offset = 0; model.selected = {}; model.message = ''; };
    host.addEventListener('input', (event) => {
      if (event.target.matches('[data-aged-query]')) model.queryDraft = event.target.value;
    });
    host.addEventListener('submit', (event) => {
      if (!event.target.matches('[data-aged-filter]')) return;
      event.preventDefault();
      if (model.busy || model.loading) return;
      model.query = model.queryDraft.trim(); reset(); void refresh();
    });
    host.addEventListener('keydown', (event) => {
      if (!event.target.matches('[data-aged-query]') || event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.target.closest('form').requestSubmit();
    });
    host.addEventListener('change', (event) => {
      const target = event.target;
      if (model.busy || model.loading) return;
      if (target.matches('[data-aged-days]')) {
        model.days = Number(target.value); reset(); void refresh(); return;
      }
      if (target.matches('[data-aged-select-all]')) {
        model.selected = target.checked ? Object.fromEntries(model.rows.map((row) => [row.id, row])) : {};
      } else if (target.matches('[data-aged-select]')) {
        const row = model.rows.find((row) => row.id === target.dataset.agedSelect);
        if (row && target.checked) model.selected[row.id] = row;
        else delete model.selected[target.dataset.agedSelect];
      } else return;
      const id = target.dataset.agedSelect;
      paint();
      const controls = [...host.querySelectorAll(id ? '[data-aged-select]' : '[data-aged-select-all]')];
      controls.find((control: any) => !id || control.dataset.agedSelect === id)?.focus();
    });
    host.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button || model.busy) return;
      if (button.dataset.knowledgeNav === 'aged') { queueMicrotask(() => void refresh()); return; }
      if (button.matches('[data-aged-open]')) { callbacks.openDocument(button.dataset.agedOpen); return; }
      if (model.loading) return;
      if (button.matches('[data-aged-review]')) void apply('review');
      if (button.matches('[data-aged-delete]')) void apply('delete');
      if (button.matches('[data-aged-refresh]')) void refresh();
      if (button.matches('[data-aged-page]')) {
        model.offset = Math.max(0, model.offset + Number(button.dataset.agedPage) * model.limit);
        model.selected = {}; model.message = ''; void refresh();
      }
    });
  }

  return { active, render, bind, refresh, ensureLoaded };
}

module.exports = { createAgedKnowledge };
