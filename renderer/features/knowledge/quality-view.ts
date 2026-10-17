const {esc} = require('../../shared/format');
const labels={covered:'반영됨',partial:'일부 누락',changed:'의미 변경',uncertain:'판단 불가',unreviewed:'미검수',excluded:'저장 제외'};
function qualityLabel(quality,item) {
  if (item?.included===false) return '저장 제외';
  if (!quality || quality.status==='unreviewed') return '편집 후 재검수 필요';
  return quality.status==='reviewed' ? '전 구간 대조 완료' : '확인할 항목 있음';
}
function qualityIssues(item) {
  const report=item?.qualityReport || {},issues=[];
  for (const row of report.coverage || []) {
    const facts=(row.facts || []).filter(f=>f.status!=='covered');
    if (facts.length) issues.push(...facts.map(f=>({...f,elementId:row.id,label:labels[f.status],start:f.wikiEvidence?.[0]?.startUtf16})));
    else if (row.status!=='covered') issues.push({...row,elementId:row.id,label:labels[row.status],start:row.wikiStart});
  }
  for (const row of report.support || []) if (row.status!=='supported') issues.push({...row,label:'근거 확인'});
  for (const row of report.independence?.issues || []) issues.push({...row,label:'독립성 확인',wikiQuote:row.quote});
  for (const row of report.editorial?.issues || []) issues.push({...row,label:'편집 품질 확인',wikiQuote:row.quote,start:row.startUtf16});
  for (const row of report.sourceChecklist || []) if (row.review?.status!=='complete') {
    issues.push({elementId:row.id,label:'원문 검사 목록 확인',reason:row.review?.reason || '검사 목록 확인을 완료하지 못했습니다.'});
    for (const fact of row.review?.missing || []) issues.push({elementId:row.id,label:'검사 목록 누락',reason:fact.statement,sourceQuote:fact.sourceQuote});
  }
  if (report.metadataStatus && report.metadataStatus!=='supported') issues.push({label:'문서 정보 확인',reason:'제목·요약의 근거를 다시 확인하세요.'});
  return issues;
}
function qualityAnchor(item,issue) {
  const body=item?.body || '',quote=issue?.wikiQuote;
  if (!quote) return -1;
  if (Number.isInteger(issue.start) && body.slice(issue.start,issue.start+quote.length)===quote) return issue.start;
  const at=body.indexOf(quote);
  return at>=0 && body.indexOf(quote,at+1)<0 ? at : -1;
}
function qualityBadgeLabel(quality,item) {
  const label=qualityLabel(quality,item);
  if (item?.included===false) return label;
  if (quality?.status==='unreviewed') return label+' · '+Number(quality.statuses?.unreviewed || item?.primaryElementIds?.length || 1)+'구간';
  const count=quality?.status==='needs_review' ? qualityIssues(item).length : 0;
  return label+(count ? ' · '+count+'건' : '');
}
function renderQualitySummary(quality,item) {
  return `<button type="button" class="secondary wiki-quality-summary" data-rich-action="toggle-quality">내용 검수 · ${esc(qualityLabel(quality,item))}</button>`;
}
function renderQualityPanel({item,quality,readOnly=false,source=null}:any) {
  const stale=!quality || quality.status==='unreviewed',issues=qualityIssues(item);
  return `<p role="status">${esc(qualityLabel(quality,item))}</p><p class="wiki-quality-counts">현재 Wiki · ${Object.entries(quality?.statuses || {}).filter(([,n])=>Number(n)>0).map(([key,n])=>esc(labels[key] || key)+' '+Number(n)).join(' · ')}</p>
    ${stale ? '<p class="wiki-composer-notice">아래 내용은 이전 검수 결과입니다. 현재 본문에 대한 판정이 아닙니다.</p>' : ''}
    ${item?.qualityReport?.reviewedAt ? `<p>마지막 검수: ${esc(new Date(item.qualityReport.reviewedAt).toLocaleString())}</p>` : ''}
    ${!readOnly ? `<button type="button" data-rich-action="recheck" ${item?.included===false ? 'disabled' : ''}>이 Wiki 다시 검수</button><p>원래 자료와 현재 내용을 대조합니다. 본문은 바뀌지 않으며, 확인할 항목이 있어도 저장할 수 있습니다.</p>` : ''}
    <div class="wiki-quality-findings">${issues.map((issue,index)=>`<article class="wiki-quality-finding"><h4>${esc(issue.label || '확인 필요')}</h4><p>${esc(issue.reason)}</p>${issue.sourceQuote ? `<blockquote><strong>원문</strong>${esc(issue.sourceQuote)}</blockquote>` : ''}${issue.wikiQuote ? `<blockquote><strong>Wiki${stale ? ' · 이전 내용' : ''}</strong>${esc(issue.wikiQuote)}</blockquote>` : ''}<div class="wiki-composer-actions">${!readOnly && qualityAnchor(item,issue)>=0 ? `<button type="button" class="secondary" data-rich-quality-jump="${index}">본문 위치로</button>` : ''}${issue.elementId ? `<button type="button" class="secondary" data-rich-quality-source="${index}">근거 보기</button>` : ''}</div>${source?.index===index ? `<div class="wiki-quality-source" tabindex="0"><strong>원문 구간</strong><pre>${esc(source.body)}</pre></div>` : ''}</article>`).join('') || '<p>기록된 확인 항목이 없습니다.</p>'}</div>`;
}
module.exports={qualityLabel,qualityBadgeLabel,qualityIssues,qualityAnchor,renderQualitySummary,renderQualityPanel};
