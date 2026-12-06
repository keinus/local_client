const {esc} = require('../../shared/format');
const labels={covered:'반영됨',partial:'일부 누락',changed:'의미 변경',uncertain:'판단 불가',unreviewed:'미검수',excluded:'저장 제외'};
function qualityLabel(quality,item) {
  if (item?.included===false) return '저장 제외';
  if (!quality || quality.status==='unreviewed') {
    if (item?.qualityReport?.version===4 && item.qualityReport.complete===false) return '원문 대조 미완료';
    if (item?.sizePolicy || item?.doc?.sizePolicy) return item?.qualityReport ? '편집 후 원문 대조 가능' : '원문 대조 미실행';
    return item?.qualityReport ? '편집 후 재검수 필요' : '미검수';
  }
  return quality.status==='reviewed' ? (quality.version===4 ? '원문 대조 완료' : '전 구간 대조 완료') : '확인할 항목 있음';
}
function qualityIssues(item) {
  const report=item?.qualityReport || {},issues=[];
  for (const row of report.issues || []) issues.push({...row,label:({omission:'내용 누락',distortion:'의미·수치 변경',unsupported:'근거 확인',duplication:'내용 중복',uncertain:'판단 확인'})[row.kind] || '확인 필요'});
  if (report.version===4 && report.limited) issues.push({label:'검수 범위 확인',reason:'입력 한도로 원문 또는 Wiki를 나누어 대조했습니다. 전체 내용의 누락·중복·근거 부족 여부는 추가 확인이 필요합니다.'});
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
  if (item?.sizePolicy && (!quality || quality.status==='unreviewed')) return item?.qualityReport ? '편집됨' : '초안';
  if (quality?.status==='unreviewed') return label+' · '+Number(quality.statuses?.unreviewed || item?.primaryElementIds?.length || 1)+'구간';
  const count=quality?.status==='needs_review' ? qualityIssues(item).length : 0;
  return label+(count ? ' · '+count+'건' : '');
}
function renderQualitySummary(quality,item,agentDraft = false) {
  if (agentDraft && quality?.status !== 'needs_review' && item?.qualityReport?.complete !== false) return '';
  return `<button type="button" class="secondary wiki-quality-summary" data-rich-action="toggle-quality">${agentDraft ? '원문 대조' : '내용 검수'} · ${esc(qualityLabel(quality,item))}</button>`;
}
function evidenceNotice(issue) {
  const labels={exact:'일치',normalized:'공백·줄바꿈 차이만 있음',ambiguous:'여러 위치에 있어 특정할 수 없음',not_found:'해당 인용을 찾지 못함',not_provided:'인용 없음'};
  return [['원문',issue.sourceEvidence],['Wiki',issue.wikiEvidence]].filter(([,evidence])=>evidence).map(([name,evidence])=>
    `<p>${esc(name)} 인용: ${esc(labels[evidence.status] || '확인 불가')}</p>`).join('');
}
function renderQualityPanel({item,quality,readOnly=false,source=null,rechecking=false,agentDraft=false}:any) {
  const stale=(!quality || quality.status==='unreviewed') && item?.qualityReport && !(item.qualityReport.version===4 && item.qualityReport.complete===false),issues=qualityIssues(item);
  const counts=item?.qualityReport?.version===4 ? {...labels,covered:'지적 없음'} : labels;
  const countText=Object.entries(quality?.statuses || {}).filter(([,n])=>Number(n)>0).map(([key,n])=>esc(counts[key] || key)+' '+Number(n)).join(' · ');
  return `<p role="status">${esc(qualityLabel(quality,item))}</p>${countText ? `<p class="wiki-quality-counts">${countText}</p>` : ''}
    ${stale ? '<p class="wiki-composer-notice">아래 내용은 이전 검수 결과입니다. 현재 본문에 대한 판정이 아닙니다.</p>' : ''}
    ${item?.qualityReport?.reviewedAt ? `<p>마지막 검수: ${esc(new Date(item.qualityReport.reviewedAt).toLocaleString())}</p>` : ''}
    ${!readOnly ? `<button type="button" data-rich-action="recheck" ${item?.included===false || rechecking ? 'disabled' : ''}>${rechecking ? '원문 대조 중…' : agentDraft ? '원문 대조 실행' : '이 Wiki 다시 검수'}</button><p>원래 자료와 현재 내용을 대조합니다. 본문은 바뀌지 않으며, 확인할 항목이 있어도 저장할 수 있습니다.</p>` : ''}
    ${item?.qualityReport?.version===4 ? '<p>자동 검수는 오류가 없다는 보장이 아닙니다. 인용 일치는 해당 문구의 존재만 확인하며, 지적의 타당성은 원문과 함께 확인해야 합니다.</p>' : ''}
    <div class="wiki-quality-findings">${issues.map((issue,index)=>`<article class="wiki-quality-finding"><h4>${esc(issue.label || '확인 필요')}</h4><p>${esc(issue.reason)}</p>${evidenceNotice(issue)}${issue.sourceQuote ? `<blockquote><strong>원문</strong>${esc(issue.sourceQuote)}</blockquote>` : ''}${issue.wikiQuote ? `<blockquote><strong>Wiki${stale ? ' · 이전 내용' : ''}</strong>${esc(issue.wikiQuote)}</blockquote>` : ''}<div class="wiki-composer-actions">${!readOnly && qualityAnchor(item,issue)>=0 ? `<button type="button" class="secondary" data-rich-quality-jump="${index}">본문 위치로</button>` : ''}${issue.elementId ? `<button type="button" class="secondary" data-rich-quality-source="${index}">근거 보기</button>` : ''}</div>${source?.index===index ? `<div class="wiki-quality-source" tabindex="0"><strong>원문 구간</strong><pre>${esc(source.body)}</pre></div>` : ''}</article>`).join('') || '<p>기록된 확인 항목이 없습니다.</p>'}</div>`;
}
module.exports={qualityLabel,qualityBadgeLabel,qualityIssues,qualityAnchor,renderQualitySummary,renderQualityPanel};
