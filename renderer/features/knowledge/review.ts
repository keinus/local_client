const reviewState = require('../../../src/wikiChangeSetReviewState');

function createKnowledgeReview(dependencies: any = {}) {
  const {
    state,
    esc,
    escAttr,
    formatNumber,
    buildMarkdownCitationMap,
    parseTags,
    getAppApi
  } = dependencies;
  const callbacks = dependencies.callbacks || {};
  const typeFromPath = (...args) => callbacks.typeFromPath(...args);
  const docByPath = (...args) => callbacks.docByPath(...args);
  const isStackMode = (...args) => callbacks.isStackMode(...args);
  const setMobilePane = (...args) => callbacks.setMobilePane(...args);
  const {
    isSingleMaterializeChangeSet,
    ensureWikiChangeSetSelections,
    wikiChangeSetItemIncluded,
    includedWikiChangeSetItemIds,
    wikiChangeSetOmissionAccepted,
    wikiChangeSetCoverageBlockReason,
    materializeDraftForChangeSet,
    rememberMaterializeDraft
  } = reviewState;

  function activeMaterializedDocForRaw(rawPath) {
    const key = String(rawPath || '').trim();
    if (!key || !state.wikiMaterializedDocs || typeof state.wikiMaterializedDocs !== 'object') return null;
    return state.wikiMaterializedDocs[key] || null;
  }

  function activeMaterializeStreamForRaw(rawPath) {
    const key = String(rawPath || '').trim();
    if (!key || !state.wikiMaterializeStreamDrafts || typeof state.wikiMaterializeStreamDrafts !== 'object') return null;
    return state.wikiMaterializeStreamDrafts[key] || null;
  }

  function normalizeWikiChangeSetItem(item, index = 0) {
    const row = item && typeof item === 'object' ? item : {};
    const targetPath = String(row.targetPath || row.target_path || row.path || '').trim();
    return {
      ...row,
      itemId: String(row.itemId || row.item_id || row.id || `item-${index + 1}`),
      targetDocId: String(row.targetDocId || row.target_doc_id || row.docId || row.doc_id || ''),
      targetPath,
      changeType: String(row.changeType || row.change_type || (row.baseContentHash || row.base_content_hash ? 'update' : 'create')).trim() || 'update',
      baseContentHash: String(row.baseContentHash || row.base_content_hash || ''),
      baseRevision: Number(row.baseRevision || row.base_revision || row.base?.revision || row.baseSnapshot?.revision || row.base_snapshot?.revision || 0),
      basePath: String(row.basePath || row.base_path || row.base?.path || row.baseSnapshot?.path || row.base_snapshot?.path || targetPath),
      baseSnapshot: row.base || row.baseSnapshot || row.base_snapshot || null,
      baseBodyMarkdown: String(row.baseBodyMarkdown || row.base_body_markdown || row.base?.bodyMarkdown || row.base?.body_markdown || row.baseSnapshot?.bodyMarkdown || row.baseSnapshot?.body_markdown || row.base_snapshot?.bodyMarkdown || row.base_snapshot?.body_markdown || ''),
      title: String(row.title || targetPath || `Wiki ${index + 1}`),
      type: String(row.type || typeFromPath(targetPath)),
      category: String(row.category || row.type || typeFromPath(targetPath)),
      summary: String(row.summary || ''),
      tags: Array.isArray(row.tags) ? row.tags.filter(Boolean) : [],
      bodyMarkdown: String(row.bodyMarkdown || row.body_markdown || row.content || ''),
      claims: Array.isArray(row.claims) ? row.claims : [],
      evidence: Array.isArray(row.evidence) ? row.evidence : [],
      sourcePath: String(row.sourcePath || row.source_path || ''),
      sourceRevision: Number(row.sourceRevision || row.source_revision || 0),
      sourceHash: String(row.sourceHash || row.source_hash || '')
    };
  }

  function normalizeWikiChangeSet(value) {
    const candidate = value?.changeSet || value?.change_set || value;
    if (!candidate || typeof candidate !== 'object') return null;
    const rawItems = Array.isArray(candidate.items)
      ? candidate.items
      : Array.isArray(value?.documents)
        ? value.documents
        : [];
    const items = rawItems.map(normalizeWikiChangeSetItem).filter((item) => item.targetPath);
    const id = String(candidate.id || candidate.changeSetId || candidate.change_set_id || '');
    if (!items.length && !id) return null;
    const rawCoverage = candidate.coverage || value?.coverage || {};
    const coverageUnits = Array.isArray(rawCoverage?.units) ? rawCoverage.units.map((unit, index) => ({
      ...unit,
      unitId: String(unit?.unitId || unit?.unit_id || `source-unit-${index + 1}`),
      status: String(unit?.status || ''),
      text: String(unit?.text || ''),
      omissionReason: String(unit?.omissionReason || unit?.omission_reason || ''),
      omissionNote: String(unit?.omissionNote || unit?.omission_note || ''),
      coveredBy: Array.isArray(unit?.coveredBy || unit?.covered_by) ? (unit.coveredBy || unit.covered_by) : []
    })) : [];
    const coverage = {
      ...(rawCoverage && typeof rawCoverage === 'object' ? rawCoverage : {}),
      version: Number(rawCoverage?.version || 0),
      status: String(rawCoverage?.status || ''),
      sourceUnitCount: Number(rawCoverage?.sourceUnitCount || rawCoverage?.source_unit_count || coverageUnits.length || 0),
      coveredCount: Number(rawCoverage?.coveredCount || rawCoverage?.covered_count || coverageUnits.filter((unit) => unit.status === 'covered').length || 0),
      omittedCount: Number(rawCoverage?.omittedCount || rawCoverage?.omitted_count || coverageUnits.filter((unit) => unit.status === 'omitted').length || 0),
      missingCount: Number(rawCoverage?.missingCount || rawCoverage?.missing_count || coverageUnits.filter((unit) => unit.status === 'missing').length || 0),
      coveragePercent: Number(rawCoverage?.coveragePercent ?? rawCoverage?.coverage_percent ?? 0),
      units: coverageUnits
    };
    return {
      ...candidate,
      id,
      status: String(candidate.status || 'draft'),
      summary: String(candidate.summary || value?.summary || ''),
      sourcePath: String(candidate.sourcePath || candidate.source_path || items[0]?.sourcePath || ''),
      createdAt: candidate.createdAt || candidate.created_at || '',
      coverage,
      items
    };
  }

  function rememberWikiChangeSet(changeSet) {
    const normalized = normalizeWikiChangeSet(changeSet);
    if (!normalized) return null;
    const rows = Array.isArray(state.wikiChangeSets) ? state.wikiChangeSets : [];
    state.wikiChangeSets = [normalized, ...rows.filter((row) => String(row?.id || '') !== String(normalized.id || ''))].slice(0, 50);
    if (!isSingleMaterializeChangeSet(normalized)) {
      state.wikiChangeSetIncludedById = ensureWikiChangeSetSelections(state.wikiChangeSetIncludedById, normalized);
    }
    return normalized;
  }

  async function hydrateWikiChangeSetCurrentDocs(changeSet, options = {}) {
    const normalized = normalizeWikiChangeSet(changeSet);
    if (!normalized || typeof getAppApi()?.wikiGetDoc !== 'function') return;
    const paths = [...new Set(normalized.items.map((item) => item.targetPath).filter(Boolean))];
    const rows = await Promise.all(paths.map(async (targetPath) => {
      const cached = options.force ? null : docByPath(targetPath);
      if (cached?.body_markdown != null || cached?.bodyMarkdown != null) return [targetPath, cached];
      try {
        return [targetPath, await getAppApi().wikiGetDoc({ path: targetPath })];
      } catch {
        return [targetPath, null];
      }
    }));
    state.wikiChangeSetCurrentDocs = {
      ...(state.wikiChangeSetCurrentDocs || {}),
      ...Object.fromEntries(rows)
    };
  }

  function resetToRawSourceDetail(rawPath) {
    const path = String(rawPath || '').trim();
    state.knowledgeTab = 'raw';
    if (path) state.wikiSelectedPath = path;
    state.wikiEditorMode = 'view';
    state.wikiEditingPath = '';
    state.wikiCreateDraft = null;
    if (path && state.wikiMaterializedDocs && typeof state.wikiMaterializedDocs === 'object') {
      delete state.wikiMaterializedDocs[path];
    }
    if (path && state.wikiMaterializeStreamDrafts && typeof state.wikiMaterializeStreamDrafts === 'object') {
      delete state.wikiMaterializeStreamDrafts[path];
    }
    if (isStackMode()) setMobilePane('detail');
  }

  function renderWikiChangeSetPreview(host) {
    if (!host) return;
    const review = host.closest('[data-wiki-change-set-review]');
    const markdown = String(review?.querySelector('[data-wiki-change-set-body]')?.value || '');
    if (window.ChatMarkdownViewer?.renderMarkdown) {
      window.ChatMarkdownViewer.renderMarkdown(host, {
        content: markdown,
        emptyText: '본문이 없습니다.',
        citations: buildMarkdownCitationMap(markdown),
        messageKey: `wiki-change-set:${host.dataset.wikiChangeSetPreview || ''}`
      });
      return;
    }
    host.innerHTML = markdown.trim()
      ? `<pre class="knowledge-code-block wiki-markdown-fallback">${esc(markdown)}</pre>`
      : '<p class="empty-note">본문이 없습니다.</p>';
  }

  function wikiChangeBodyPreview(value, maxChars = 24000) {
    const text = String(value || '');
    if (text.length <= maxChars) return text;
    return `${text.slice(0, maxChars).trimEnd()}\n\n... ${formatNumber(text.length - maxChars)} chars omitted ...`;
  }

  function wikiChangeLineStats(beforeValue, afterValue) {
    const before = String(beforeValue || '').split(/\r?\n/);
    const after = String(afterValue || '').split(/\r?\n/);
    const beforeSet = new Set(before);
    const afterSet = new Set(after);
    const added = after.filter((line) => !beforeSet.has(line)).length;
    const removed = before.filter((line) => !afterSet.has(line)).length;
    return { added, removed };
  }

  function renderWikiLegacyCoverageReview(changeSet) {
    const coverage = changeSet?.coverage || {};
    if (Number(coverage.version || 0) !== 1) return '';
    const units = Array.isArray(coverage.units) ? coverage.units : [];
    const missingUnits = units.filter((unit) => unit.status === 'missing');
    const omittedUnits = units.filter((unit) => unit.status === 'omitted');
    const percent = Number.isFinite(Number(coverage.coveragePercent)) ? Number(coverage.coveragePercent) : 0;
    const tone = missingUnits.length ? 'danger' : omittedUnits.length ? 'warning' : 'good';
    const statusLabel = missingUnits.length ? '누락 있음' : omittedUnits.length ? '제외 검토 필요' : '원본 보존 완료';
    const missingHtml = missingUnits.length ? `
      <section class="wiki-coverage-exceptions danger" aria-label="원본 누락 항목">
        <h5>반영되지 않은 원본 ${esc(formatNumber(missingUnits.length))}개</h5>
        ${missingUnits.map((unit) => `<article class="wiki-coverage-unit"><code>${esc(unit.unitId)}</code><pre>${esc(wikiChangeBodyPreview(unit.text, 600))}</pre></article>`).join('')}
      </section>
    ` : '';
    const omittedHtml = omittedUnits.length ? `
      <section class="wiki-coverage-exceptions warning" aria-label="원본 제외 후보">
        <div class="wiki-coverage-section-head">
          <div><h5>제외 후보 ${esc(formatNumber(omittedUnits.length))}개</h5><p>메뉴·중복·광고처럼 Wiki에 넣지 않을 항목만 개별 승인하세요.</p></div>
        </div>
        ${omittedUnits.map((unit) => {
          const accepted = wikiChangeSetOmissionAccepted(state.wikiChangeSetAcceptedOmissionsById, changeSet, unit.unitId);
          return `<label class="wiki-coverage-omission ${accepted ? 'accepted' : ''}">
            <input type="checkbox" data-wiki-coverage-omission="${escAttr(unit.unitId)}" data-wiki-change-set-id="${escAttr(changeSet.id)}" ${accepted ? 'checked' : ''} />
            <span class="wiki-coverage-omission-copy">
              <strong>${esc(unit.omissionReason || '제외 후보')}</strong>
              ${unit.omissionNote ? `<small>${esc(unit.omissionNote)}</small>` : ''}
              <code>${esc(unit.unitId)}</code>
              <span>${esc(wikiChangeBodyPreview(unit.text, 500))}</span>
            </span>
          </label>`;
        }).join('')}
      </section>
    ` : '';
    const exceptionCount = missingUnits.length + omittedUnits.length;
    const exceptionHtml = exceptionCount ? `
      <details class="wiki-coverage-exception-details ${tone}" ${missingUnits.length ? 'open' : ''}>
        <summary>
          <span>${esc(missingUnits.length ? `누락 ${formatNumber(missingUnits.length)}개 확인` : `제외 후보 ${formatNumber(omittedUnits.length)}개 검토`)}</span>
          <span class="wiki-status-badge ${escAttr(tone)} compact">${esc(formatNumber(exceptionCount))}</span>
        </summary>
        <div class="wiki-coverage-exception-body">
          ${missingHtml}
          ${omittedHtml}
        </div>
      </details>
    ` : '';
    return `
      <section class="wiki-coverage-review ${tone}" data-wiki-coverage-status="${escAttr(coverage.status || '')}">
        <div class="wiki-coverage-head">
          <div class="wiki-coverage-summary-copy">
            <span class="wiki-coverage-status-dot" aria-hidden="true"></span>
            <div>
              <h4>${esc(statusLabel)}</h4>
              <p class="panel-copy">원본 블록 ${esc(formatNumber(coverage.coveredCount || 0))}/${esc(formatNumber(coverage.sourceUnitCount || units.length))} 보존</p>
            </div>
          </div>
          <span class="wiki-status-badge ${escAttr(tone)}">${esc(`${percent}%`)}</span>
        </div>
        ${exceptionHtml}
      </section>
    `;
  }

  function renderWikiCoverageReview(changeSet) {
    const coverage = changeSet?.coverage || {};
    if (Number(coverage.version || 0) !== 1) return '';
    const units = Array.isArray(coverage.units) ? coverage.units : [];
    const missingUnits = units.filter((unit) => unit.status === 'missing');
    const literalMissing = units.flatMap((unit) => (Array.isArray(unit.literalMissing) ? unit.literalMissing : [])
      .map((literal) => ({ unitId: unit.unitId, literal })));
    const omittedUnits = units.filter((unit) => unit.status === 'omitted');
    const status = String(coverage.status || '').toLowerCase();
    const tone = status === 'incomplete' || missingUnits.length ? 'warning' : status === 'omitted' || omittedUnits.length ? 'neutral' : 'good';
    const statusLabel = tone === 'warning' ? '누락 가능 내용 안내' : tone === 'neutral' ? '자동 제외 내용 안내' : '원본 반영 검사 완료';
    const missingHtml = missingUnits.length ? `
      <section class="wiki-coverage-exceptions warning" aria-label="누락 가능 내용">
        <h5>누락 가능 내용</h5>
        ${missingUnits.map((unit) => `<article class="wiki-coverage-unit"><code>${esc(unit.unitId)}</code><span>${esc(wikiChangeBodyPreview(unit.text, 600))}</span></article>`).join('')}
      </section>
    ` : '';
    const literalMissingHtml = literalMissing.length ? `
      <section class="wiki-coverage-exceptions warning" aria-label="정확한 값 누락">
        <h5>정확한 값 누락</h5>
        ${literalMissing.map((row) => `<article class="wiki-coverage-literal-missing"><code>${esc(row.unitId)}</code><span>${esc(row.literal)}</span></article>`).join('')}
      </section>
    ` : '';
    const omissionHtml = omittedUnits.length ? `
      <section class="wiki-coverage-exceptions neutral" aria-label="자동 제외 내용">
        <div class="wiki-coverage-section-head">
          <div><h5>자동 제외 내용</h5><p>탐색·중복·광고처럼 Wiki 본문에 넣지 않은 원본 단위입니다.</p></div>
        </div>
        ${omittedUnits.map((unit) => `<article class="wiki-coverage-auto-omission">
          <span class="wiki-coverage-omission-copy">
            <strong>${esc(unit.omissionReason || '자동 제외')}</strong>
            ${unit.omissionNote ? `<small>${esc(unit.omissionNote)}</small>` : ''}
            <code>${esc(unit.unitId)}</code>
            <span>${esc(wikiChangeBodyPreview(unit.text, 500))}</span>
          </span>
        </article>`).join('')}
      </section>
    ` : '';
    const percent = Number.isFinite(Number(coverage.coveragePercent)) ? Number(coverage.coveragePercent) : 0;
    return `
      <section class="wiki-coverage-review ${tone}" data-wiki-coverage-status="${escAttr(coverage.status || '')}">
        <div class="wiki-coverage-head">
          <div class="wiki-coverage-summary-copy">
            <span class="wiki-coverage-status-dot" aria-hidden="true"></span>
            <div>
              <h4>${esc(statusLabel)}</h4>
              <p class="panel-copy">원본 블록 ${esc(formatNumber(coverage.coveredCount || 0))}/${esc(formatNumber(coverage.sourceUnitCount || units.length))} 보존 · 안내는 반영을 막지 않습니다.</p>
            </div>
          </div>
          <span class="wiki-status-badge ${escAttr(tone)}">${esc(`${percent}%`)}</span>
        </div>
        ${missingHtml}
        ${literalMissingHtml}
        ${omissionHtml}
      </section>
    `;
  }

  function renderWikiMaterializeChangeSetReview(changeSet, options = {}) {
    const item = changeSet.items[0];
    const draft = materializeDraftForChangeSet(changeSet, state.wikiMaterializeDraftsById);
    const status = String(changeSet.status || 'draft').toLowerCase();
    const sourcePath = String(changeSet.sourcePath || options.sourcePath || '').trim();
    const current = state.wikiChangeSetCurrentDocs?.[item.targetPath] || null;
    const currentBody = String(current?.body_markdown || current?.bodyMarkdown || '');
    const statusTone = status === 'conflict' ? 'danger' : status === 'applied' ? 'good' : 'accent';
    const applyBlocked = status === 'conflict';
    return `
      <section class="wiki-materialize-pane wiki-change-set-review" data-wiki-change-set-review="${escAttr(changeSet.id)}">
        <div class="wiki-materialize-head">
          <div>
            <p class="eyebrow">변경 검토</p>
            <h3>${esc(changeSet.summary || item.title || 'Wiki 초안')}</h3>
            ${sourcePath ? `<p class="panel-copy">Source: ${esc(sourcePath)}</p>` : ''}
          </div>
          <span class="wiki-status-badge ${escAttr(statusTone)}" data-wiki-freshness="${escAttr(status === 'conflict' ? 'conflict' : 'draft_ready')}">${esc(status === 'conflict' ? '충돌' : '초안 준비')}</span>
        </div>
        ${renderWikiCoverageReview(changeSet)}
        <article class="wiki-change-set-editor" data-wiki-change-set-editor="${escAttr(changeSet.id)}">
          <div class="wiki-change-set-fields">
            <label class="field"><span>제목</span><input data-wiki-change-set-title value="${escAttr(draft.title)}" /></label>
            <label class="field"><span>요약</span><input data-wiki-change-set-summary value="${escAttr(draft.summary)}" /></label>
            <label class="field"><span>태그</span><input data-wiki-change-set-tags value="${escAttr(draft.tags.join(', '))}" /></label>
            <div class="field wiki-change-set-target"><span>대상 Wiki</span><code>${esc(item.targetPath)}</code></div>
          </div>
          <div class="wiki-change-set-editor-grid">
            <label class="field knowledge-body-field wiki-change-set-body-editor">
              <span>Markdown 본문</span>
              <textarea data-wiki-change-set-body="${escAttr(draft.itemId)}" spellcheck="false">${esc(draft.bodyMarkdown)}</textarea>
            </label>
            <section class="wiki-change-set-preview-panel" aria-label="Markdown 미리보기">
              <div class="knowledge-markdown-head"><span>Markdown 미리보기</span><span class="pill subtle">Preview</span></div>
              <div class="wiki-change-set-preview" data-wiki-change-set-preview="${escAttr(changeSet.id)}"></div>
            </section>
          </div>
        </article>
        <details class="wiki-change-existing">
          <summary><span>기존 Wiki 내용</span><code>${esc(item.targetPath)}</code></summary>
          <pre>${esc(wikiChangeBodyPreview(currentBody || '(새 Wiki 문서)'))}</pre>
        </details>
        <div class="wiki-change-set-footer">
          <p class="panel-copy">${status === 'conflict' ? '기준 revision이 달라 반영할 수 없습니다. 새 초안을 만들어 다시 검토하세요.' : '제목, 요약, 태그, 본문을 편집한 뒤 반영하세요. 원본 반영 검사의 누락·제외 안내는 참고용입니다.'}</p>
          <div class="toolbar wrap wiki-materialize-actions">
            <button type="button" class="secondary danger-outline" data-wiki-reject-change-set="${escAttr(changeSet.id)}">전체 거절</button>
            <button type="button" data-wiki-apply-change-set="${escAttr(changeSet.id)}" ${applyBlocked ? 'disabled' : ''}>${status === 'conflict' ? '새 초안 필요' : '반영'}</button>
          </div>
        </div>
      </section>
    `;
  }

  function renderWikiLegacyChangeSetReview(changeSet, options = {}) {
    const status = String(changeSet.status || 'draft').toLowerCase();
    const sourcePath = String(changeSet.sourcePath || options.sourcePath || '').trim();
    const itemsHtml = changeSet.items.map((item) => {
      const current = state.wikiChangeSetCurrentDocs?.[item.targetPath] || null;
      const currentBody = String(current?.body_markdown || current?.bodyMarkdown || '');
      const baseBody = String(item.baseBodyMarkdown || '');
      const showThreeWay = status === 'conflict' && item.changeType !== 'create' && Boolean(item.baseSnapshot || item.baseRevision || item.baseContentHash);
      const beforeBody = showThreeWay ? baseBody : currentBody;
      const afterBody = String(item.bodyMarkdown || '');
      const stats = wikiChangeLineStats(beforeBody, afterBody);
      const included = wikiChangeSetItemIncluded(state.wikiChangeSetIncludedById, changeSet, item.itemId);
      return `
        <article class="wiki-change-set-item ${included ? 'included' : 'excluded'}" data-wiki-change-set-item="${escAttr(item.itemId)}" data-wiki-change-set-id="${escAttr(changeSet.id)}">
          <header class="wiki-change-set-item-head">
            <label class="wiki-change-set-include-label">
              <input type="checkbox" data-wiki-change-set-include="${escAttr(item.itemId)}" data-wiki-change-set-id="${escAttr(changeSet.id)}" ${included ? 'checked' : ''} />
              <span>이번 적용에 포함</span>
            </label>
            <div class="wiki-change-set-item-title">
              <strong>${esc(item.title || item.targetPath)}</strong>
              <code>${esc(item.targetPath)}</code>
            </div>
            <div class="toolbar wrap wiki-change-set-item-meta">
              <span class="wiki-status-badge neutral compact">${esc(item.changeType)}</span>
              <span class="wiki-diff-stat added">+${esc(formatNumber(stats.added))}</span>
              <span class="wiki-diff-stat removed">-${esc(formatNumber(stats.removed))}</span>
              ${item.claims.length ? `<span class="pill subtle">claims ${esc(formatNumber(item.claims.length))}</span>` : ''}
              ${item.evidence.length ? `<span class="pill subtle">evidence ${esc(formatNumber(item.evidence.length))}</span>` : ''}
            </div>
          </header>
          <div class="wiki-change-compare ${showThreeWay ? 'three-way' : ''}" role="group" aria-label="${escAttr(`${item.title || item.targetPath} 변경 비교`)}">
            <section class="wiki-change-version current">
              <div class="wiki-change-version-head"><span>${showThreeWay ? '초안 기준 Wiki' : '기존 Wiki'}</span><span class="pill subtle">${esc(showThreeWay ? `revision ${item.baseRevision || '?'}` : current ? `revision ${current.revision || 1}` : '새 문서')}</span></div>
              <pre>${esc(wikiChangeBodyPreview(beforeBody || '(기존 문서 없음)'))}</pre>
            </section>
            ${showThreeWay ? `<section class="wiki-change-version latest">
              <div class="wiki-change-version-head"><span>현재 Wiki</span><span class="pill warning">revision ${esc(formatNumber(current?.revision || 0))}</span></div>
              <pre>${esc(wikiChangeBodyPreview(currentBody || '(현재 문서 없음)'))}</pre>
            </section>` : ''}
            <section class="wiki-change-version proposed">
              <div class="wiki-change-version-head"><span>제안 Wiki</span><span class="pill accent">LLM draft</span></div>
              <pre>${esc(wikiChangeBodyPreview(afterBody || '(빈 제안)'))}</pre>
            </section>
          </div>
        </article>
      `;
    }).join('');
    const statusTone = status === 'conflict' ? 'danger' : status === 'applied' ? 'good' : 'accent';
    const coverageBlockReason = wikiChangeSetCoverageBlockReason(changeSet, {
      includedById: state.wikiChangeSetIncludedById,
      acceptedOmissionsById: state.wikiChangeSetAcceptedOmissionsById
    });
    const applyBlocked = status === 'conflict' || Boolean(coverageBlockReason);
    return `
      <section class="wiki-materialize-pane wiki-change-set-review" data-wiki-change-set-review="${escAttr(changeSet.id)}">
        <div class="wiki-materialize-head">
          <div>
            <p class="eyebrow">변경 검토</p>
            <h3>${esc(changeSet.summary || `${changeSet.items.length}개 Wiki 변경`)}</h3>
            ${sourcePath ? `<p class="panel-copy">Source: ${esc(sourcePath)}</p>` : ''}
          </div>
          <span class="wiki-status-badge ${escAttr(statusTone)}" data-wiki-freshness="${escAttr(status === 'conflict' ? 'conflict' : 'draft_ready')}">${esc(status === 'conflict' ? '충돌' : '초안 준비')}</span>
        </div>
        ${renderWikiLegacyCoverageReview(changeSet)}
        <div class="wiki-change-set-items">${itemsHtml}</div>
        <div class="wiki-change-set-footer">
          <p class="panel-copy">${status === 'conflict' ? '기준 revision이 달라 적용할 수 없습니다. 충돌한 초안은 거절하고 Source 또는 AI 편집에서 새 초안을 생성하세요.' : coverageBlockReason || '원본 반영 검사를 통과한 선택 문서만 원자적으로 적용합니다.'}</p>
          <div class="toolbar wrap wiki-materialize-actions">
            <button type="button" class="secondary danger-outline" data-wiki-reject-change-set="${escAttr(changeSet.id)}">전체 거절</button>
            <button type="button" data-wiki-apply-change-set="${escAttr(changeSet.id)}" ${applyBlocked ? 'disabled' : ''}>${status === 'conflict' ? '새 초안 필요' : coverageBlockReason ? '검토 완료 필요' : '변경 적용'}</button>
          </div>
        </div>
      </section>
    `;
  }

  function renderWikiChangeSetReview(materialized, options = {}) {
    const changeSet = normalizeWikiChangeSet(materialized);
    if (!changeSet?.id || !changeSet.items.length) return '';
    return isSingleMaterializeChangeSet(changeSet)
      ? renderWikiMaterializeChangeSetReview(changeSet, options)
      : renderWikiLegacyChangeSetReview(changeSet, options);
  }

  function collectMaterializedDoc(rawPath) {
    const host = Array.from(document.querySelectorAll('[data-wiki-materialized-doc]'))
      .find((node) => String(node.dataset.wikiMaterializedDoc || '') === String(rawPath || ''));
    if (!host) return null;
    const bodyEditor = host.querySelector('[data-wiki-materialized-body]');
    return {
      targetPath: host.querySelector('.wiki-materialize-target')?.value?.trim() || '',
      title: host.querySelector('.wiki-materialize-title')?.value?.trim() || '',
      type: host.querySelector('.wiki-materialize-type')?.value?.trim() || '',
      category: host.querySelector('.wiki-materialize-category')?.value?.trim() || '',
      summary: host.querySelector('.wiki-materialize-summary')?.value || '',
      tags: parseTags(host.querySelector('.wiki-materialize-tags')?.value || ''),
      bodyMarkdown: bodyEditor?.value || ''
    };
  }

  function findWikiChangeSet(changeSetId) {
    const id = String(changeSetId || '').trim();
    if (!id) return null;
    const candidates = [
      ...(state.wikiChangeSets || []),
      ...Object.values(state.wikiMaterializedDocs || {}).map(normalizeWikiChangeSet).filter(Boolean),
      ...Object.values(state.wikiAiDrafts || {}).map(normalizeWikiChangeSet).filter(Boolean)
    ];
    return candidates.find((row) => String(row?.id || '') === id) || null;
  }

  function collectWikiChangeSetDraft(changeSetId) {
    const host = Array.from(document.querySelectorAll('[data-wiki-change-set-editor]'))
      .find((node) => String(node.dataset.wikiChangeSetEditor || '') === String(changeSetId || ''));
    const changeSet = findWikiChangeSet(changeSetId);
    if (!host) return changeSet
      ? materializeDraftForChangeSet(changeSet, state.wikiMaterializeDraftsById)
      : null;
    const draftDocument = {
      itemId: host.querySelector('[data-wiki-change-set-body]')?.dataset?.wikiChangeSetBody || '',
      title: host.querySelector('[data-wiki-change-set-title]')?.value?.trim() || '',
      summary: host.querySelector('[data-wiki-change-set-summary]')?.value || '',
      tags: parseTags(host.querySelector('[data-wiki-change-set-tags]')?.value || ''),
      bodyMarkdown: host.querySelector('[data-wiki-change-set-body]')?.value || ''
    };
    if (changeSet && isSingleMaterializeChangeSet(changeSet)) {
      state.wikiMaterializeDraftsById = rememberMaterializeDraft(
        state.wikiMaterializeDraftsById,
        changeSet,
        draftDocument
      );
    }
    return draftDocument;
  }

  return {
    activeMaterializedDocForRaw,
    activeMaterializeStreamForRaw,
    normalizeChangeSetItem: normalizeWikiChangeSetItem,
    normalizeChangeSet: normalizeWikiChangeSet,
    rememberChangeSet: rememberWikiChangeSet,
    hydrateCurrentDocs: hydrateWikiChangeSetCurrentDocs,
    resetToRawSourceDetail,
    renderChangeSetPreview: renderWikiChangeSetPreview,
    renderChangeSetReview: renderWikiChangeSetReview,
    collectMaterializedDoc,
    findChangeSet: findWikiChangeSet,
    collectChangeSetDraft: collectWikiChangeSetDraft,
    hasDirtyDrafts: reviewState.hasDirtyMaterializeDrafts,
    clearDirtyDrafts: reviewState.clearDirtyMaterializeDrafts,
    setItemIncluded: reviewState.setWikiChangeSetItemIncluded,
    includedItemIds: reviewState.includedWikiChangeSetItemIds,
    setOmissionAccepted: reviewState.setWikiChangeSetOmissionAccepted,
    acceptedOmissionIds: reviewState.acceptedWikiChangeSetOmissionUnitIds,
    coverageBlockReason: reviewState.wikiChangeSetCoverageBlockReason,
    buildApplyPayload: reviewState.buildWikiChangeSetApplyPayload,
    clearDraft: reviewState.clearMaterializeDraft,
    isSingleMaterializeChangeSet: reviewState.isSingleMaterializeChangeSet
  };
}

module.exports = { createKnowledgeReview };
