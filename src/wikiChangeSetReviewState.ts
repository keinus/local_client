function changeSetItems(changeSet) {
  return Array.isArray(changeSet?.items) ? changeSet.items : [];
}

function isSingleMaterializeChangeSet(changeSet) {
  return Number(changeSet?.coverage?.version || 0) === 1 && changeSetItems(changeSet).length === 1;
}

function wikiChangeSetSelectionKey(changeSet) {
  return String(changeSet?.id || `${changeSet?.sourcePath || 'change-set'}:${changeSet?.createdAt || ''}`);
}

function ensureWikiChangeSetSelections(includedById, changeSet) {
  const current = includedById && typeof includedById === 'object' ? includedById : {};
  const key = wikiChangeSetSelectionKey(changeSet);
  if (current[key]) return current;
  return {
    ...current,
    [key]: Object.fromEntries(changeSetItems(changeSet).map((item) => [String(item?.itemId || ''), true]))
  };
}

function wikiChangeSetItemIncluded(includedById, changeSet, itemId) {
  const key = wikiChangeSetSelectionKey(changeSet);
  return includedById?.[key]?.[String(itemId || '')] !== false;
}

function setWikiChangeSetItemIncluded(includedById, changeSet, itemId, included) {
  const current = ensureWikiChangeSetSelections(includedById, changeSet);
  const key = wikiChangeSetSelectionKey(changeSet);
  return {
    ...current,
    [key]: {
      ...(current[key] || {}),
      [String(itemId || '')]: Boolean(included)
    }
  };
}

function includedWikiChangeSetItemIds(includedById, changeSet) {
  return changeSetItems(changeSet)
    .filter((item) => wikiChangeSetItemIncluded(includedById, changeSet, item?.itemId))
    .map((item) => String(item?.itemId || ''))
    .filter(Boolean);
}

function wikiChangeSetOmissionAccepted(acceptedOmissionsById, changeSet, unitId) {
  const key = wikiChangeSetSelectionKey(changeSet);
  return acceptedOmissionsById?.[key]?.[String(unitId || '')] === true;
}

function setWikiChangeSetOmissionAccepted(acceptedOmissionsById, changeSet, unitId, accepted) {
  const current = acceptedOmissionsById && typeof acceptedOmissionsById === 'object' ? acceptedOmissionsById : {};
  const key = wikiChangeSetSelectionKey(changeSet);
  return {
    ...current,
    [key]: {
      ...(current[key] || {}),
      [String(unitId || '')]: Boolean(accepted)
    }
  };
}

function acceptedWikiChangeSetOmissionUnitIds(acceptedOmissionsById, changeSet) {
  const units = Array.isArray(changeSet?.coverage?.units) ? changeSet.coverage.units : [];
  return units
    .filter((unit) =>
      String(unit?.status || '') === 'omitted'
      && wikiChangeSetOmissionAccepted(acceptedOmissionsById, changeSet, unit?.unitId)
    )
    .map((unit) => String(unit?.unitId || ''))
    .filter(Boolean);
}

function wikiChangeSetCoverageBlockReason(changeSet, options: any = {}) {
  const coverage = changeSet?.coverage || {};
  if (Number(coverage.version || 0) !== 1) return '';
  const units = Array.isArray(coverage.units) ? coverage.units : [];
  if (Number(coverage.missingCount || 0) > 0 || units.some((unit) => unit?.status === 'missing')) {
    return '원본에서 빠진 항목이 있어 적용할 수 없습니다.';
  }
  const includedById = options.includedById || {};
  const selectedPaths = new Set(changeSetItems(changeSet)
    .filter((item) => wikiChangeSetItemIncluded(includedById, changeSet, item?.itemId))
    .map((item) => String(item?.targetPath || '')));
  const selectedCoverageMissing = units.some((unit) =>
    unit?.status === 'covered'
    && !(Array.isArray(unit?.coveredBy) ? unit.coveredBy : [])
      .some((row) => selectedPaths.has(String(row?.targetPath || row?.target_path || '')))
  );
  if (selectedCoverageMissing) return '선택 해제한 Wiki에만 있는 원본 정보가 있습니다.';
  if (units.some((unit) =>
    unit?.status === 'omitted'
    && !wikiChangeSetOmissionAccepted(options.acceptedOmissionsById || {}, changeSet, unit?.unitId)
  )) {
    return '제외 후보를 모두 확인하고 승인해야 적용할 수 있습니다.';
  }
  return '';
}

function materializeDocumentFromItem(item) {
  const row = item && typeof item === 'object' ? item : {};
  return {
    itemId: String(row.itemId || ''),
    title: String(row.title || ''),
    summary: String(row.summary || ''),
    tags: Array.isArray(row.tags) ? row.tags.map((tag) => String(tag || '')).filter(Boolean) : [],
    bodyMarkdown: String(row.bodyMarkdown || '')
  };
}

function materializeDraftKey(changeSet) {
  return String(changeSet?.id || '');
}

function materializeDraftForChangeSet(changeSet, draftsById) {
  const item = changeSetItems(changeSet)[0] || {};
  const baseline = materializeDocumentFromItem(item);
  const stored = draftsById?.[materializeDraftKey(changeSet)];
  if (!stored || String(stored?.document?.itemId || '') !== baseline.itemId) return baseline;
  return materializeDocumentFromItem(stored.document);
}

function rememberMaterializeDraft(draftsById, changeSet, document) {
  if (!isSingleMaterializeChangeSet(changeSet)) return draftsById && typeof draftsById === 'object' ? draftsById : {};
  const current = draftsById && typeof draftsById === 'object' ? draftsById : {};
  const baseline = materializeDocumentFromItem(changeSetItems(changeSet)[0]);
  const nextDocument = materializeDocumentFromItem(document);
  return {
    ...current,
    [materializeDraftKey(changeSet)]: {
      document: nextDocument,
      dirty: JSON.stringify(nextDocument) !== JSON.stringify(baseline)
    }
  };
}

function clearMaterializeDraft(draftsById, changeSetId) {
  const current = draftsById && typeof draftsById === 'object' ? draftsById : {};
  const key = String(changeSetId || '');
  if (!key || !Object.prototype.hasOwnProperty.call(current, key)) return current;
  const next = { ...current };
  delete next[key];
  return next;
}

function clearDirtyMaterializeDrafts(draftsById) {
  return Object.fromEntries(Object.entries(draftsById && typeof draftsById === 'object' ? draftsById : {})
    .filter(([, draft]: any) => !draft?.dirty));
}

function hasDirtyMaterializeDrafts(draftsById) {
  return Object.values(draftsById && typeof draftsById === 'object' ? draftsById : {})
    .some((draft: any) => Boolean(draft?.dirty));
}

function buildWikiChangeSetApplyPayload(changeSet, options: any = {}) {
  const changeSetId = String(changeSet?.id || '');
  if (isSingleMaterializeChangeSet(changeSet)) {
    return {
      changeSetId,
      document: materializeDocumentFromItem(options.document),
      reviewNote: 'reviewed materialize draft'
    };
  }
  return {
    changeSetId,
    includedItemIds: includedWikiChangeSetItemIds(options.includedById || {}, changeSet),
    acceptedOmissionUnitIds: acceptedWikiChangeSetOmissionUnitIds(options.acceptedOmissionsById || {}, changeSet)
  };
}

module.exports = {
  isSingleMaterializeChangeSet,
  wikiChangeSetSelectionKey,
  ensureWikiChangeSetSelections,
  wikiChangeSetItemIncluded,
  setWikiChangeSetItemIncluded,
  includedWikiChangeSetItemIds,
  wikiChangeSetOmissionAccepted,
  setWikiChangeSetOmissionAccepted,
  acceptedWikiChangeSetOmissionUnitIds,
  wikiChangeSetCoverageBlockReason,
  materializeDraftForChangeSet,
  rememberMaterializeDraft,
  clearMaterializeDraft,
  clearDirtyMaterializeDrafts,
  hasDirtyMaterializeDrafts,
  buildWikiChangeSetApplyPayload
};
