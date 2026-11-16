const {renderDocumentEntry, renderImportHistory} = require('./rich-import-view');
const {renderWikiWorkspace: renderImportWorkspace} = require('./wiki-workspace-view');
const { esc } = require('../../shared/format');
const {renderGenerationActivity} = require('./generation-activity-view');
const {qualityBadgeLabel,qualityIssues,qualityAnchor,renderQualitySummary,renderQualityPanel} = require('./quality-view');
const ERROR_LABELS = {
  knowledge_wiki_agent_provider_unsupported: '이 서버에서 Wiki 자동 작성 도구를 실행할 수 없습니다. Admin의 Agentic 연결과 Responses 지원을 확인하세요.',
  knowledge_wiki_agent_size_unverified: '완료한 초안의 크기를 확인하지 못했습니다. 내용을 줄이거나 최초 모델의 토크나이저 연결을 확인하세요.',
  knowledge_wiki_size_unverified: '편집한 문서의 크기를 확인하지 못했습니다. 내용을 줄이거나 최초 모델의 토크나이저 연결을 확인하세요.',
  knowledge_wiki_size_over_limit: '편집한 문서가 20,000토큰을 넘었습니다. 내용을 나누거나 줄여주세요.',
  knowledge_wiki_agent_no_progress: '작성 도구 오류가 반복되어 작업을 보관했습니다. 원문과 완료한 초안을 확인하고 이어서 진행하세요.',
  knowledge_wiki_agent_request_limit: '이번 실행의 모델 요청 한도에 도달했습니다. 완료한 내용은 보관되며 이어서 진행할 수 있습니다.',
  knowledge_review_busy: '이 자료의 원문 대조가 이미 진행 중입니다.',
  knowledge_wiki_body_required: 'AI가 정리할 내용을 입력하세요.',
  knowledge_wiki_too_large: '문서가 너무 깁니다. AI로 여러 Wiki로 정리하거나 본문을 줄여주세요.',
  knowledge_invalid_collection_path: '저장할 컬렉션 경로가 올바르지 않습니다. 컬렉션을 다시 선택해 주세요.',
  knowledge_image_model_required: '선택된 모델이 이미지 입력을 지원하지 않습니다. Admin에서 이미지 입력 모델을 선택하거나 문서 정보의 이미지 읽기를 끄세요.',
  knowledge_image_analysis_invalid: '모델의 이미지 설명이 올바른 형식이 아니거나 잘렸습니다. 모델 설정을 확인하고 다시 시도하세요.',
  knowledge_image_analysis_failed: '이미지를 분석하지 못했습니다. 이미지 입력 모델과 서버 연결을 확인하고 이어서 진행하세요.',
  knowledge_image_analysis_timeout: '이미지 분석 시간이 초과되었습니다. 완료한 이미지 결과는 재사용할 수 있습니다.',
  knowledge_image_analysis_unsupported: '모델에 전달할 수 없는 이미지 형식입니다. PNG·JPEG·WebP·GIF로 다시 가져오세요.',
  knowledge_image_model_context: '이미지와 설명이 모델의 입력 한도를 넘었습니다. 더 큰 입력을 지원하는 모델을 선택하세요.',
  knowledge_image_request_limit: '이미지 요청 용량 한도를 넘었습니다. 이미지를 나누거나 wiki.imageAnalysisMaxRequestBytes 설정을 확인하세요.',
  knowledge_image_analysis_output_limit: '이미지 설명을 합친 문서가 한도를 넘었습니다. 내용을 나누어 생성하세요.',
  knowledge_invalid_pdf: '유효한 PDF 파일이 아닙니다. 원본 파일을 확인하세요.',
  knowledge_pdf_password_required: '암호로 보호된 PDF입니다. 암호를 해제한 사본을 가져오세요.',
  knowledge_pdf_render_limit: 'PDF의 전체 이미지 처리 한도를 넘었습니다. 파일을 나누어 가져오세요.',
  knowledge_pdf_complexity: 'PDF 페이지가 너무 복잡합니다. 단순화하거나 페이지를 나누어 가져오세요.',
  knowledge_pdf_page_size: 'PDF 페이지 크기가 올바르지 않습니다. 파일을 다시 저장해 주세요.',
  knowledge_pdf_geometry_missing: 'PDF 그림의 위치를 읽지 못했습니다. 파일을 다시 저장해 주세요.',
  knowledge_pdf_parse_failed: 'PDF를 읽거나 그림을 추출하지 못했습니다. 손상 여부를 확인하거나 PDF로 다시 저장해 주세요.',
  knowledge_download_url: 'HTTP 또는 HTTPS 문서 주소를 입력하세요. 주소 안의 사용자명·비밀번호는 지원하지 않습니다.',
  knowledge_download_private_address: '로컬·사설 네트워크 주소는 다운로드할 수 없습니다. 파일을 직접 선택해 가져오세요.',
  knowledge_download_size_limit: '다운로드 한도를 넘었습니다. PDF·DOCX는 50 MiB, 텍스트는 4 MiB까지 지원합니다.',
  knowledge_download_timeout: '다운로드 시간이 초과되었습니다. 연결 상태를 확인하고 다시 시도하세요.',
  knowledge_download_network: '주소에 연결하지 못했습니다. 공개된 다운로드 주소인지 확인하세요.',
  knowledge_download_format_mismatch: '주소의 파일 형식과 실제 응답이 다릅니다. 로그인 화면 대신 문서 파일의 직접 주소를 입력하세요.',
  knowledge_download_unsupported_type: '지원하지 않는 응답 형식입니다. PDF·DOCX·텍스트 또는 HTML 주소를 입력하세요.',
  knowledge_download_redirect_limit: '주소가 너무 많이 이동됩니다. 최종 다운로드 주소를 입력하세요.',
  knowledge_download_redirect: '안전하지 않거나 잘못된 이동 주소입니다. 최종 HTTPS 다운로드 주소를 입력하세요.',
  knowledge_download_encoding: '서버가 지원하지 않는 압축 응답을 보냈습니다. 파일을 내려받아 직접 가져오세요.',
  knowledge_download_incomplete: '다운로드가 완료되지 않았습니다. 다시 시도하세요.',
  knowledge_download_busy: '다른 다운로드가 진행 중입니다. 완료하거나 중지한 뒤 다시 시도하세요.',
  knowledge_download_http_401: '로그인이 필요한 주소입니다. 파일을 내려받아 직접 가져오세요.',
  knowledge_download_http_403: '다운로드 권한이 없거나 링크가 만료되었습니다. 새 공개 주소를 사용하세요.',
  knowledge_download_http_404: '주소에서 문서를 찾을 수 없습니다.',
  knowledge_feature_disabled: '설정에서 문서 가져오기를 비활성화했습니다. 기존 문서와 초안은 계속 확인할 수 있습니다.',
  knowledge_import_empty: '지원하는 문서가 없습니다. PDF·Word·Markdown·HTML·텍스트·이미지를 선택하세요.',
  knowledge_archive_restore_required: 'KB ZIP은 관리 → 백업 복원에서 원본 그대로 복원하세요.',
  knowledge_import_document_limit: '한 번에 최대 200개 자료를 가져올 수 있습니다. 폴더를 나누어 가져오세요.',
  knowledge_import_entry_limit: '폴더의 항목 수가 너무 많습니다. 필요한 자료가 있는 하위 폴더를 선택하세요.',
  knowledge_import_size_limit: '폴더 자료의 합계가 512MB를 초과합니다. 하위 폴더별로 가져오세요.',
  knowledge_resume_required: '중단된 작업입니다. 원문과 완료된 내용을 보관했으므로 이어서 진행을 선택하세요.',
  knowledge_capture_quota: '임시 업로드 한도에 도달했습니다. 10분 뒤 다시 시도하세요.',
  knowledge_capture_not_found: '붙여넣은 임시 데이터가 만료되었습니다. 원문을 다시 복사해 붙여넣으세요.',
  knowledge_invalid_rtf: 'Word 클립보드의 이미지 데이터를 읽지 못했습니다. 다시 복사하거나 DOCX 원본을 가져오세요.',
  knowledge_invalid_rtf_image: 'Word 클립보드의 이미지 데이터가 손상되었습니다. 다시 복사하거나 DOCX 원본을 가져오세요.',
  knowledge_block_count_limit: '원문 블록이 50,000개를 넘습니다. 문서를 나누어 가져오세요.',
  knowledge_llm_not_configured: 'Admin에서 LLM 서버와 모델을 선택한 뒤 다시 생성하세요. 작성한 내용은 초안으로 보관됩니다.',
  knowledge_llm_connection_failed: '모델 서버 연결에 실패했습니다. 서버와 네트워크 연결을 확인한 뒤 이어서 진행하세요. 원문과 완료한 초안은 보관됩니다.',
  knowledge_composition_context: '원문 구간의 요청 크기 제한에 도달했습니다. 원문과 완료한 단계는 보관되며, 이어서 진행하면 구간을 다시 나누어 처리합니다.',
  knowledge_request_budget: '요청의 토큰 또는 전송 크기 제한에 도달했습니다. 완료한 Wiki는 보관됩니다. 이어서 진행할 수 있습니다.',
  knowledge_element_budget: '한 원문 요소와 필수 설명을 요청 한도 안에 넣을 수 없습니다. 요청 크기 설정을 확인하세요. 완료한 Wiki는 보관됩니다.',
  knowledge_invalid_audit_ids: '일부 원문 요소의 검수 결과가 없어 다시 확인해야 합니다. 완료한 초안은 보관됩니다.',
  knowledge_composition_failed: '모델 응답을 검증하지 못해 생성을 멈췄습니다. 생성 과정의 요청과 응답을 확인한 뒤 이어서 진행하세요.',
  knowledge_composition_output_limit: '모델 응답이 출력 한도에서 잘렸습니다. 모델 설정을 확인한 뒤 이어서 진행하세요.',
  knowledge_model_degenerate_output: '모델이 의미 없는 문자를 반복해 생성을 중지했습니다. 모델 서버 상태를 확인한 뒤 이어서 진행하세요. 원문과 완료한 단계는 보관됩니다.',
  knowledge_llm_timeout: '모델 응답을 기다리다 시간이 초과되었습니다. 원문과 완료한 단계는 보관되며 이어서 진행할 수 있습니다.',
  knowledge_llm_overall_timeout: '모델 요청의 전체 시간이 초과되었습니다. 완료한 단계부터 이어서 진행할 수 있습니다.',
  knowledge_atomic_block_too_large: '문단·표·코드가 모델 또는 페이지 한도를 넘습니다. 내용을 줄이거나 문단을 나눈 뒤 다시 시도하세요.',
  knowledge_plan_validation_failed: '모델의 분할 결과가 원문 범위를 충족하지 못했습니다. 다시 시도하세요.',
  knowledge_call_budget_exhausted: '이번 실행의 LLM 호출 한도에 도달했습니다. 다시 시작하면 저장된 분석 결과부터 이어집니다.',
  knowledge_review_quote_mismatch: '모델이 인용한 내용이 원문과 일치하지 않아 생성을 멈췄습니다. 원문은 보관되어 있으며 이어서 진행하면 해당 단계를 다시 검토합니다.',
  knowledge_boundary_evidence: '분할 지점 양쪽의 원문 근거를 확인하지 못했습니다. 이어서 진행해 분할 검토를 다시 시도하세요.',
  knowledge_outline_missing: '모델의 문서 구성에서 일부 원문이 빠져 생성을 멈췄습니다. 이어서 진행하면 누락 범위를 포함해 다시 구성합니다.',
  knowledge_composition_missing: '모델의 Wiki 구성에 배정되지 않은 원문이 있습니다. 이어서 진행하면 누락 범위를 다시 검토합니다.',
  knowledge_source_review_required: '모델의 수정안을 검증할 수 있는 형식으로 받지 못했습니다. 이어서 진행하면 해당 검토를 다시 시도합니다.',
  knowledge_metadata_context: '제목과 요약을 작성하는 데 필요한 본문이 모델 입력 한도를 넘었습니다. 입력 한도가 더 큰 모델을 선택해 다시 생성하세요.',
  knowledge_revision_conflict: '다른 작업에서 초안이 변경되었습니다. 다시 열어 최신 내용을 확인하세요.',
  knowledge_source_changed: '원문이 변경되거나 삭제되어 저장을 중단했습니다. 변경된 원문으로 새로 가져오세요.',
  knowledge_destination_exists: '같은 위치에 다른 Wiki가 생겼습니다. 내용을 복사해 새 Wiki로 저장하세요.',
  knowledge_writer_busy: '이전 문서 작업의 종료를 확인하고 있습니다. 잠시 후 다시 열어 주세요.',
  knowledge_canceled: '작업을 중지했습니다. 저장된 원문과 초안은 이어서 검토할 수 있습니다.',
  knowledge_process_exited: '문서 처리 프로세스가 종료되었습니다. 저장된 작업을 다시 열어 이어갈 수 있습니다.',
  knowledge_extraction_confirmation_required: '변환 경고와 연결되지 않은 이미지를 확인해 주세요.',
  knowledge_split_edited_body: '본문을 편집한 페이지는 원문 블록 기준으로 나눌 수 없습니다. 편집 전에 분할해 주세요.',
  knowledge_review_changed: '저장할 초안이 바뀌었습니다. 검토 결과를 새로 확인해 주세요.'
};
function readableError(error) {
  const raw = String(error?.message || error || '');
  if (raw.includes('wiki_update_conflict:')) return '다른 창에서 Wiki가 수정되었습니다. 작성한 내용은 초안에 보관됩니다. 최신 문서와 비교한 뒤 다시 편집하세요.';
  if (raw.includes('UNIQUE constraint failed: wiki_docs.path')) return '같은 제목의 Wiki가 있습니다. 제목을 바꾸어 저장하세요.';
  const code = raw.match(/knowledge_[a-z0-9_]+/)?.[0] || '';
  if (code.startsWith('knowledge_download_')) {
    let details: any = {};
    const start = raw.indexOf('{', raw.indexOf(code) + code.length);
    if (start >= 0) {
      try { details = JSON.parse(raw.slice(start, raw.lastIndexOf('}') + 1)) || {}; } catch {}
    }
    const status = Number(details.httpStatus || code.match(/_http_(\d+)/)?.[1]);
    const networkLabels = {
      ENOTFOUND: '서버 주소를 찾을 수 없습니다. 도메인 이름과 DNS 연결을 확인하세요.',
      EAI_AGAIN: 'DNS 조회가 일시적으로 실패했습니다. 잠시 후 다시 시도하세요.',
      ECONNREFUSED: '서버가 연결을 거부했습니다. 서버 주소와 포트를 확인하세요.',
      ECONNRESET: '서버가 연결을 중간에 끊었습니다. 다시 시도하세요.',
      ETIMEDOUT: '서버 연결 시간이 초과되었습니다.',
      CERT_HAS_EXPIRED: '서버의 HTTPS 인증서가 만료되었습니다.',
      DEPTH_ZERO_SELF_SIGNED_CERT: '서버가 신뢰할 수 없는 자체 서명 인증서를 사용합니다.',
      UNABLE_TO_VERIFY_LEAF_SIGNATURE: '서버의 HTTPS 인증서 발급자를 확인할 수 없습니다.',
      ERR_TLS_CERT_ALTNAME_INVALID: 'HTTPS 인증서의 도메인이 입력한 주소와 다릅니다.'
    };
    const summary = networkLabels[details.networkCode] || ERROR_LABELS[code]
      || (status === 429 ? '요청이 너무 많아 서버가 다운로드를 제한했습니다. 잠시 후 다시 시도하세요.'
        : status >= 500 ? '문서 서버에서 오류가 발생했습니다. 잠시 후 다시 시도하세요.'
          : status ? '서버가 문서 다운로드 요청을 처리하지 못했습니다.' : '주소에서 문서를 가져오지 못했습니다.');
    const stages = {validation:'주소 확인',connection:'서버 연결 · DNS/HTTPS 확인',redirect:'이동 주소 확인',response:'서버 응답 확인',download:'문서 다운로드',format:'파일 형식 확인'};
    return [summary,
      stages[details.stage] ? '실패 단계: ' + stages[details.stage] : '',
      details.requestedUrl ? '요청 주소: ' + details.requestedUrl : '',
      details.resolvedUrl ? '최종 주소: ' + details.resolvedUrl : '',
      status ? 'HTTP 상태: ' + status : '',
      details.contentType ? '응답 형식: ' + details.contentType : '',
      details.networkCode ? '연결 오류: ' + details.networkCode : '',
      details.timeoutSeconds ? '제한 시간: ' + details.timeoutSeconds + '초' : '',
      details.message ? '상세 원인: ' + details.message : '',
      '오류 코드: ' + code
    ].filter(Boolean).join('\n');
  }
  return ERROR_LABELS[code] || (code ? '처리하지 못했습니다: ' + code : '작업을 완료하지 못했습니다. 다시 시도해 주세요.');
}
function progressLabel(value) {
  const labels = {capturing:'파일을 가져오고 있습니다',extracting:'본문과 이미지를 추출하고 있습니다',input_review:'Wiki 생성을 준비하고 있습니다',
    source_saved:'원문을 보관했습니다',planning:'문서를 의미 단위로 나누고 있습니다',boundary_review:'분할 경계를 확인하고 있습니다',
    reviewing:'검토할 초안을 준비하고 있습니다',committed:'저장을 마무리하고 있습니다'};
  return labels[value] || (/[가-힣]/.test(String(value || '')) ? value : '문서를 처리하고 있습니다');
}
async function textHash(text) {
  const value = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
async function uploadKnowledgeFile(api, file, kind) {
  const {captureId} = await api.knowledgeCaptureBegin({name: file.name || '붙여넣기', size: file.size, kind});
  let sequence = 0;
  for (let offset = 0; offset < file.size; offset += 1024 * 1024) {
    const bytes = new Uint8Array(await file.slice(offset, offset + 1024 * 1024).arrayBuffer());
    await api.knowledgeCaptureAppend({captureId, sequence: sequence++, bytes});
  }
  await api.knowledgeCaptureFinish({captureId});
  return captureId;
}
function createKnowledgeRichImport(dependencies: any = {}) {
  const api = () => dependencies.getAppApi?.() || window.appApi;
  let dialog = null, session = null, selected = '', error = '', busy = false, timer = null, polling = null, cancelOperation = false;
  let paste: any = {text: '', html: '', files: [], warnings: []}, title = '', accepted = false, granularity = 'standard', mode = 'auto';
  let sessions = [], source = null, applyRequest = null, returnFocus = null;
  let pending = new Map<string, any>(), saving = null;
  let clipboardImages = [];
  let downloadUrl = '', downloadId = '';
  let sourceTags = '', imageMode = 'auto';
  let inputMethod = 'file', wikiView = 'edit', mobilePane = 'wiki', metadataOpen = false, paneRatio = 50;
  let sourceScope = 'item', sourceKey = '', sourceLoadingKey = '', sourceBusy = false, sourceRequest = 0, lastRenderKey = '';
  let boundHost = null;
  let entryVisible = false, pendingDocuments = [];
  let generatingBatch = false, cancelBatch = false, batchProgress = null;
  let entryTitles = {paste:'', url:''}, starting = false, staging = false, cancelStaging = false;
  let pasteTags = '';
  let wikiListOpen = false;
  let importCollectionPath = '';
  let manualDraft = null, inputDraft = {}, instructions = '', undoGeneration = null;
  let sourceVisible = false, showImportEntry = false, draftStorageError = '', aiOpen = false;
  let importReturnDraft = null;
  let inputDirty = false;
  let qualityOpen = false, qualitySource = null, rechecking = false, fieldErrors: any = {};
  const dirtyQuality = new Set();
  function itemQualities() {
    const result={...(session?.coverage?.itemQuality || {})};
    for (const itemId of dirtyQuality) result[String(itemId)]={status:'unreviewed',statuses:{unreviewed:session?.draft?.items?.find(item=>item.id===itemId)?.primaryElementIds?.length || 1}};
    return result;
  }
  function updateQuality() {
    if (!dialog?.open || session?.state!=='reviewing' || ![3,4,5].includes(session?.draft?.compositionVersion)) return;
    const item=currentItem(),shown={...item,...pending.get(item?.id)},qualities=itemQualities(),quality=qualities[item?.id];
    const summary=dialog.querySelector('[data-wiki-quality-summary]');
    if (summary) summary.innerHTML=session.draft.compositionVersion===5 ? '' : renderQualitySummary(quality,shown);
    const panel=dialog.querySelector('[data-wiki-quality-panel]');
    if (panel) panel.innerHTML=renderQualityPanel({item:shown,quality,source:qualitySource,rechecking,agentDraft:session?.draft?.compositionVersion===5});
    dialog.querySelectorAll('[data-wiki-quality-item]').forEach(el=>{
      const page=session.draft.items.find(p=>p.id===el.dataset.wikiQualityItem);
      el.textContent=qualityBadgeLabel(qualities[page?.id],page);
    });
    const total=dialog.querySelector('[data-wiki-quality-total]'),included=session.draft.items.filter(p=>p.included!==false);
    if (total) total.textContent=`전체 저장 대상 ${included.length}개 · 확인 필요 ${included.filter(p=>qualities[p.id]?.status!=='reviewed').length}개`;
  }
  const draftStorageKey = 'knowledge.wikiComposerDrafts.v1';
  function savedDrafts() {
    try {
      const value = JSON.parse(localStorage.getItem(draftStorageKey) || '{}');
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  function persistManual(remove = false) {
    if (!manualDraft) return;
    try {
      const drafts = savedDrafts();
      const doc = manualDraft.doc;
      const unchanged = doc && manualDraft.title === doc.title && manualDraft.body === doc.body_markdown
        && manualDraft.summary === (doc.summary || '') && JSON.stringify(manualDraft.tags) === JSON.stringify(doc.tags || []);
      remove ||= !instructions && (unchanged || (!doc && !manualDraft.title.trim() && !manualDraft.body.trim()));
      if (remove) delete drafts[manualDraft.key];
      else drafts[manualDraft.key] = {...manualDraft, instructions};
      localStorage.setItem(draftStorageKey, JSON.stringify(drafts));
      draftStorageError = '';
    } catch { draftStorageError = '초안을 자동 보관하지 못했습니다. 창을 닫기 전에 Wiki를 저장하세요.'; }
  }
  async function openWiki(doc = null, resumeKey = '') {
    if (busy || starting) return;
    await flush(); persistManual();
    const key = resumeKey || (doc?.id ? 'doc:' + doc.id : crypto.randomUUID());
    manualDraft = savedDrafts()[key] || {key,doc,title:doc?.title || '',body:doc?.body_markdown || '',tags:doc?.tags || [],summary:doc?.summary || '',
      collectionPath:doc?.path ? doc.path.split('/').slice(0,-1).join('/') : dependencies.getCollectionPath?.() || 'wiki'};
    session = null; selected = ''; inputDraft = {}; instructions = manualDraft.instructions || ''; undoGeneration = null;
    pendingDocuments = []; importCollectionPath = manualDraft.collectionPath;
    resetSource(); sourceVisible = false; aiOpen = false; wikiView = 'edit'; metadataOpen = false; error = ''; showImportEntry = false;
    await open(); render(); dialog.querySelector('[data-wiki-draft-field="title"]')?.focus();
  }
  async function saveManual() {
    fieldErrors={};
    if (!manualDraft?.title.trim()) fieldErrors.title='제목을 입력하세요.';
    if (!manualDraft?.body.trim()) fieldErrors.body='본문을 입력하세요.';
    if (Object.keys(fieldErrors).length) {
      error='';render();dialog.querySelector('[data-wiki-draft-field="'+Object.keys(fieldErrors)[0]+'"]')?.focus();return;
    }
    persistManual();
    let saved;
    await withProgress(async () => {
      const doc = manualDraft.doc;
      const payload = {title:manualDraft.title.trim(),bodyMarkdown:manualDraft.body,tags:manualDraft.tags,summary:manualDraft.summary,
        managementMode:'human_curated',freshnessStatus:'current',status:'active',editOrigin:'human_edit',changeSummary:'Wiki 편집기에서 저장'};
      saved = doc ? await api().wikiUpdateDoc({...payload,id:doc.id,path:doc.path,expectedPath:doc.path,expectedRevision:doc.revision,baseContentHash:doc.content_hash})
        : await api().wikiCreateDoc({...payload,layer:'wiki',type:'concept',path:manualDraft.collectionPath + '/' + dependencies.slugify(manualDraft.title) + '.md'});
      if (saved?.status === 'split_required') throw new Error('knowledge_wiki_too_large');
      if (!saved?.path) throw new Error('Wiki 저장 결과를 확인하지 못했습니다.');
      persistManual(true); manualDraft = null; undoGeneration = null;
      session = {state:'committed',title:saved.title,receipt:{kind:'wiki_batch',paths:[saved.path]}};
    });
    await dependencies.refresh?.(session.receipt);
  }
  async function generateFromEditor() {
    await flush(); persistManual();
    const previous = {manualDraft:manualDraft ? {...manualDraft} : null, session, selected, inputDraft:{...inputDraft}};
    const target = manualDraft?.doc || session?.targetWiki;
    const body = manualDraft?.body || session?.draft?.items?.filter((item) => item.included !== false).map((item) => item.body).join('\n\n');
    if (!body?.trim()) throw new Error('knowledge_wiki_body_required');
    const draftTitle = manualDraft?.title || session?.title || '새 Wiki';
    const assetOwner = session?.id ? {sessionId:session.id} : target?.id ? {docId:target.id} : undefined;
    try {
      await withProgress(async () => {
        session = await api().knowledgeCreateWikiDraft({requestId:crypto.randomUUID(),title:draftTitle,bodyMarkdown:body,assetOwner,
          tags:manualDraft?.tags || currentItem()?.tags || [],summary:manualDraft?.summary || currentItem()?.summary || '',
          collectionPath:manualDraft?.collectionPath || session?.collectionPath || 'wiki',docId:target?.id,expectedRevision:target?.revision});
        manualDraft = null; inputDraft = {}; resetSource();
        session = await api().knowledgePrepareImportSnapshot({sessionId:session.id,expectedRevision:session.revision,acceptExtraction:true});
        session = await api().knowledgePlan({sessionId:session.id,expectedRevision:session.revision,mode:'auto',imageMode,instructions});
        session = await api().knowledgeReview({sessionId:session.id});
        selected = session.draft.items[0]?.id; wikiView = 'edit'; aiOpen = false;
      });
      undoGeneration = previous;
    } catch (err) {
      // The failed job remains resumable, and the edited text stays immediately available.
      session = previous.session; manualDraft = previous.manualDraft; selected = previous.selected; inputDraft = previous.inputDraft;
      throw err;
    } finally {render();}
  }
  const activityFolds = new Map();
  let activityRenderKey = '';
  function updateActivityHost() {
    const host = dialog?.querySelector('[data-rich-activity]');
    if (!host) return;
    const key = JSON.stringify([session?.id,session?.activity,busy,busy ? Math.floor(Date.now()/5000) : 0]);
    if (key === activityRenderKey && host.childElementCount) return;
    const scroller = host.closest('.wiki-composer-scroll');
    const following = scroller && scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight < 80;
    const scrollTop = scroller?.scrollTop || 0;
    const innerScrolls = Array.from(host.querySelectorAll('pre')).map((el: any) => el.scrollTop);
    host.innerHTML = renderGenerationActivity(session?.activity,busy,Boolean(session?.error));
    host.querySelectorAll('[data-rich-activity-key]').forEach((el: any) => {
      const foldKey = session?.id + ':' + busy + ':' + el.dataset.richActivityKey;
      if (activityFolds.has(foldKey)) el.open = activityFolds.get(foldKey);
    });
    host.querySelectorAll('pre').forEach((el: any,index) => {el.scrollTop = innerScrolls[index] || 0;});
    if (scroller) scroller.scrollTop = following ? scroller.scrollHeight : scrollTop;
    activityRenderKey = key;
  }
  const currentItem = () => session?.draft?.items?.find((item) => item.id === selected) || session?.draft?.items?.[0];
  const viewer = () => window.ChatMarkdownViewer;
  function unmount() {
    dialog?.querySelectorAll('[data-rich-preview], [data-rich-source-preview]').forEach((host) => viewer()?.unmountMarkdown?.(host));
  }
  function showError(err) { error = readableError(err); render(); }
  function canStart(method) {
    if (busy || starting) return false;
    return method === 'url' ? Boolean(downloadUrl.trim()) : Boolean(paste.text.trim() || paste.html || paste.imageHtml || paste.rtf || paste.files.length);
  }
  function renderEntry(method) {
    return renderDocumentEntry({esc, inputMethod: method, paste, title:entryTitles[method] || '', downloadUrl, error, pasteTags});
  }
  function resetEntry() {
    paste = {text:'',html:'',files:[],warnings:[]}; title = ''; downloadUrl = ''; sourceTags = '';
    entryTitles = {paste:'',url:''}; pasteTags = ''; error = '';
  }

  async function openAddData(showDrafts = false) {
    try {
      if (!busy && !starting && !showDrafts) return await openWiki();
      if (!busy && !starting) {
        await flush(); persistManual(); manualDraft = null; session = null; selected = ''; inputDraft = {}; undoGeneration = null;
        resetSource(); sourceVisible = false; aiOpen = false; metadataOpen = false; showImportEntry = false; error = ''; wikiView = 'edit';
      }
      await open(); render();
      sessions = await api().knowledgeListImports(); render();
    } catch (err) {showError(err);}
  }
  async function loadSession(id, restoreQueue = true) {
    await flush();
    session = await api().knowledgeGetImport({sessionId: id});
    manualDraft = null; inputDraft = session.inputMetadata || {}; inputDirty = false; instructions = session.draft?.generationOptions?.instructions || ''; undoGeneration = null;
    importCollectionPath = session.collectionPath || '';
    const options = session.draft?.generationOptions;
    mode = options?.mode || 'auto'; granularity = options?.granularity || 'standard'; imageMode = options?.imageMode || 'auto';
    wikiListOpen = false;
    sourceTags = '';
    if (session.snapshotId && session.sourceDocId && session.state !== 'reviewing') {
      const doc = await api().wikiGetDoc({id:session.sourceDocId}).catch(() => null);
      if (Array.isArray(doc?.tags)) sourceTags = doc.tags.join(', ');
    }
    if (session.state === 'reviewing') session = await api().knowledgeReview({sessionId: id});
    selected = session.draft?.items?.[0]?.id || '';
    if(restoreQueue && session.importBatch && !generatingBatch) {
      const batch=await api().knowledgeListImports({batchId:session.importBatch.id});
      pendingDocuments=batch.filter(row=>row.id!==session.id && row.state!=='committed').map(row=>({id:row.id,tags:row.inputMetadata?.tags || []}));
    }
    resetSource(); applyRequest = null; error = ''; accepted = false; wikiView = 'edit'; metadataOpen = false; aiOpen = false; sourceVisible = false;
    render();
  }
  async function open() {
    if (dialog?.open) return;
    if (!session) importCollectionPath = dependencies.getCollectionPath?.() || '';
    entryVisible = false;
    returnFocus = document.querySelector('[data-knowledge-add-data]') || document.activeElement;
    dependencies.beforeOpen?.();
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'wiki-composer-dialog';
      dialog.setAttribute('aria-label', 'Wiki 편집기');
      document.body.appendChild(dialog);
      dialog.addEventListener('click', (event) => { void click(event).catch(showError); });
      dialog.addEventListener('input', input);
      dialog.addEventListener('change', (event) => { void change(event).catch(showError); });
      dialog.addEventListener('paste', pasted);
      dialog.addEventListener('dragover', (event) => {
        if (event.target.closest('[data-rich-drop]') && !busy) {event.preventDefault(); event.dataTransfer.dropEffect = 'copy';}
      });
      dialog.addEventListener('drop', (event) => {
        if (event.target.closest('[data-rich-drop]') && !busy) {
          event.preventDefault();
          const files = Array.from(event.dataTransfer.files);
          if (files.length) void openFiles(files.map((file: any) => ({file,title:file.name.replace(/\.[^.]+$/, '')}))).catch(showError);
        }
      });
      dialog.addEventListener('keydown', (event) => {
        const wikiItem = event.target.closest('[data-rich-item]');
        if (wikiItem && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) {
          event.preventDefault();
          const items = session.draft.items, index = items.findIndex((item) => item.id === wikiItem.dataset.richItem);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length-1 : Math.max(0,Math.min(items.length-1,index + (['ArrowDown','ArrowRight'].includes(event.key) ? 1 : -1)));
          void selectWiki(items[next].id,true).catch(showError);
        }
        const method = event.target.closest('[data-rich-method]');
        if (method && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
          event.preventDefault();
          const keys = ['file','url','paste'], index = keys.indexOf(inputMethod);
          inputMethod = keys[event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (index + (event.key === 'ArrowRight' ? 1 : 2)) % 3];
          render(); dialog.querySelector('[data-rich-method="' + inputMethod + '"]')?.focus();
        }
        if (event.target.matches('[data-rich-divider]') && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
          event.preventDefault(); resizePane(event.key === 'Home' ? 30 : event.key === 'End' ? 70 : paneRatio + (event.key === 'ArrowLeft' ? -5 : 5));
        }
      });
      dialog.addEventListener('pointerdown', (event) => {
        if (!event.target.matches('[data-rich-divider]')) return;
        const divider = event.target, bounds = divider.parentElement.getBoundingClientRect();
        divider.setPointerCapture(event.pointerId);
        const move = (next) => resizePane((next.clientX - bounds.left) / bounds.width * 100);
        const done = () => {divider.removeEventListener('pointermove',move); divider.removeEventListener('pointerup',done); divider.removeEventListener('lostpointercapture',done);};
        divider.addEventListener('pointermove',move); divider.addEventListener('pointerup',done); divider.addEventListener('lostpointercapture',done);
      });
      dialog.addEventListener('focusout', () => { void flush().catch((err) => { error = readableError(err); updateStatus(); }); });
      dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        if (!busy && !starting && (sourceVisible || aiOpen || metadataOpen || qualityOpen)) {
          sourceVisible = false; aiOpen = false; metadataOpen = false; qualityOpen=false; render();
          dialog.querySelector('.wiki-composer-body textarea, [data-rich-preview]')?.focus({preventScroll:true});
        } else void close().catch(showError);
      });
    }
    dialog.showModal();
    render();
    try { sessions = await api().knowledgeListImports(); } catch (err) { error = readableError(err); }
    render();
    dialog.querySelector('input,textarea,button')?.focus();
  }

  async function close() {
    await flush(); persistManual();
    if (draftStorageError) {error = draftStorageError; render(); return;}
    unmount(); dialog.close();
    sourceRequest++; sourceLoadingKey = ''; sourceBusy = false;
    (document.querySelector('[data-knowledge-add-data]') || returnFocus)?.focus?.();
  }
  function statusLabel() {
    return busy ? '처리 중…' : error ? error.split('\n')[0] : saving || pending.size ? '초안 저장 중…' : session ? '진행 상태 저장됨' : '';
  }
  function resetSource() {sourceRequest++; source = null; sourceKey = ''; sourceLoadingKey = ''; sourceBusy = false; sourceScope = 'item';qualityOpen=false;qualitySource=null;fieldErrors={};dirtyQuality.clear();}
  function resizePane(value) {
    paneRatio = Math.max(30,Math.min(70,Math.round(value)));
    dialog.querySelector('.knowledge-rich-workbench')?.style.setProperty('--rich-source-width',paneRatio + '%');
    dialog.querySelector('[data-rich-divider]')?.setAttribute('aria-valuenow',String(paneRatio));
  }
  function desiredSourceKey() {
    const item = session?.state === 'reviewing' && sourceScope === 'item' ? currentItem() : null;
    return [session?.id,session?.snapshotId || session?.revision,item?.id,item?.first,item?.last,JSON.stringify(item?.sourceRanges || []),sourceScope].join(':');
  }
  async function loadSource(offset = 0) {
    if (!session || (!session.snapshotId && !session.draft?.body)) return;
    const request = ++sourceRequest, key = desiredSourceKey(), sessionId = session.id;
    const itemId = session.state === 'reviewing' && sourceScope === 'item' ? currentItem()?.id : undefined;
    sourceLoadingKey = key; sourceBusy = true;
    try {
      const next = await api().knowledgeSourcePreview({sessionId,itemId,offset});
      if (request !== sourceRequest || key !== desiredSourceKey()) return;
      const changedPage = source?.offset !== next.offset;
      source = next; sourceKey = key; sourceBusy = false; render();
      if (changedPage) dialog?.querySelector('.wiki-composer-tools-body')?.scrollTo(0,0);
    } catch (err) {
      if (request !== sourceRequest) return;
      sourceBusy = false; error = readableError(err); render();
    }
  }
  function updateStatus() {
    const status = dialog?.querySelector('[data-rich-status]');
    if (status) status.textContent = statusLabel();
  }
  async function flush() {
    clearTimeout(timer);
    if (manualDraft) {persistManual(); return;}
    if (saving) { await saving; if (pending.size || inputDirty) return flush(); return; }
    if (inputDirty && session?.state === 'input_review') {
      inputDirty = false;
      saving = api().knowledgePatchInput({sessionId:session.id,expectedRevision:session.revision,...inputDraft});
      try {session = await saving; error = '';}
      catch (err) {inputDirty = true; throw err;}
      finally {saving = null; updateStatus();}
      if (inputDirty) return flush();
    }
    if (!pending.size || session?.state !== 'reviewing') return;
    const edits = pending; pending = new Map();
    saving = (async () => {
      const operations = [];
      for (const [itemId, fields] of edits) {
        const item = session.draft.items.find((row) => row.id === itemId);
        if (!item) continue;
        const {body, included, ...metadata} = fields;
        if (Object.keys(metadata).length) operations.push({type: 'metadata', itemId, ...metadata});
        if (body != null && body !== item.body) operations.push({type: 'body', itemId, body, expectedBodyHash: await textHash(item.body)});
        if (included != null) operations.push({type: 'included', itemId, included});
      }
      if (!operations.length) return;
      const result = await api().knowledgePatchDraft({sessionId: session.id, expectedDraftRevision: session.draft.draftRevision, operations});
      session = result; applyRequest = null; error = '';
      for (const itemId of edits.keys()) if (!pending.has(itemId)) dirtyQuality.delete(itemId);
    })();
    try { await saving; }
    catch (err) {
      for (const [itemId, fields] of edits) pending.set(itemId, {...fields, ...pending.get(itemId)});
      throw err;
    } finally {
      saving = null; updateStatus(); updateQuality();
      // Autosave must preserve the textarea's cursor, scroll and native undo stack.
      dialog?.querySelectorAll('[data-rich-item]').forEach((button) => {
        const index = session?.draft?.items?.findIndex((item) => item.id === button.dataset.richItem);
        const label = button.querySelector('span');
        if (index >= 0 && label) label.textContent = (index + 1) + '. ' + session.draft.items[index].title;
      });
    }
    if (pending.size) return flush();
  }
  function queueEdit(field, value) {
    const item = currentItem();
    if (!item) return;
    pending.set(item.id, {...pending.get(item.id), [field]: value});
    if (field!=='included') dirtyQuality.add(item.id);
    updateQuality();
    clearTimeout(timer);
    timer = setTimeout(() => { void flush().catch((err) => {error = readableError(err); updateStatus();}); }, 500);
    updateStatus();
  }
  async function patch(operations) {
    await flush();
    session = await api().knowledgePatchDraft({sessionId: session.id, expectedDraftRevision: session.draft.draftRevision, operations});
    applyRequest = null; error = ''; render();
  }
  async function withProgress(operation) {
    busy = true; cancelOperation = false; error = ''; render();
    let inFlight = false;
    const operationId = Symbol();
    polling = operationId;
    const update = async () => {
      if (inFlight || polling !== operationId) return;
      inFlight = true;
      try {
        let label = '';
        if (downloadId) {
          const current = await api().knowledgeDownloadStatus({requestId:downloadId});
          label = '다운로드 ' + (current.received/1024/1024).toFixed(1) + ' MiB' +
            (current.total ? ' / ' + (current.total/1024/1024).toFixed(1) + ' MiB' : '');
        } else if (session?.id) {
          const sessionId = session.id;
          const current = await api().knowledgeGetImport({sessionId,progressOnly:true});
          if (polling !== operationId || session?.id !== sessionId) return;
          session.activity = current.activity;
          const heading=dialog?.querySelector('[data-rich-progress-title]');
          if (heading) heading.textContent=rechecking ? '원문과 Wiki를 다시 검수하고 있습니다' : current.snapshotId ? 'AI가 Wiki를 정리하고 있습니다' : '자료를 준비하고 있습니다';
          const completed=dialog?.querySelector('[data-rich-completed-count]');
          if (completed) completed.textContent=current.generationProgress?.version===5
            ? `완료한 Wiki ${current.completedCount || 0}개 · 원문 ${current.generationProgress.processedElements || 0}/${current.generationProgress.totalElements || 0}자 처리`
            : current.generationProgress?.stage==='writing'
            ? `작성 범위 ${current.generationProgress.completedUnits || 0}/${current.generationProgress.totalPlanned || 0}개 완료 · 최종 Wiki 편수는 작성 후 결정됩니다.`
            : `완료한 초안 ${current.completedCount || 0}개 보관 · 아직 KB에 저장되지 않았습니다.`;
          label = current.activity?.phase || (current.progress ? progressLabel(current.progress.phase) : progressLabel(current.phase));
          updateActivityHost();
        }
        if (polling !== operationId) return;
        const status = dialog?.querySelector('[data-rich-progress]');
        if (status) status.textContent = label;
      } catch {
        if (polling === operationId) {
          const status = dialog?.querySelector('[data-rich-progress]');
          if (status) status.textContent = '진행 상태를 가져오지 못했습니다. 연결을 다시 확인하고 있습니다.';
        }
      } finally {inFlight = false;}
    };
    const interval = setInterval(() => {void update();},500);
    // Start the operation before polling, so download/import IDs exist first.
    try { await operation(); }
    catch (error) {
      if (session?.id) session = await api().knowledgeGetImport({sessionId: session.id}).catch(() => session);
      throw error;
    }
    finally { clearInterval(interval); polling = null; busy = false; render(); }
  }
  async function createFromCapture(captureId, attachments = []) {
    resetSource(); accepted = false;
    inputDraft = {};
    session = await api().knowledgeCreateImport({requestId: crypto.randomUUID(), title, captureId, attachments, collectionPath:importCollectionPath, wikiOnly:true});
    await withProgress(generateCurrentImport);
  }
  async function generateCurrentImport(resume = false) {
    if(cancelOperation) {
      await api().knowledgeCancelImport({sessionId:session.id});
      throw new Error('knowledge_canceled');
    }
    const importedTags = sourceTags.split(',').map(tag=>tag.trim()).filter(Boolean);
    session=await api().knowledgeGenerateImport({sessionId:session.id,expectedRevision:session.revision,
      acceptExtraction:accepted,resume,imageMode,instructions,
      ...(inputDraft.body !== undefined ? {bodyMarkdown:inputDraft.body} : {}),
      ...(inputDraft.title !== undefined ? {title:inputDraft.title} : {}),
      tags:inputDraft.tags ?? (importedTags.length ? importedTags : session.inputMetadata?.tags || [])});
    selected=session.draft?.items?.[0]?.id || '';
    manualDraft=null;aiOpen=false;sourceVisible=false;metadataOpen=false;
    render();
  }
  async function importPaste() {
    const captured = paste;
    if (!captured.text.trim() && !captured.html && !captured.imageHtml && !captured.files.length && !captured.rtf) throw new Error('knowledge_empty_document');
    if (!title) title = (paste.text.split(/\r?\n/).find((line) => line.trim()) || '붙여넣은 문서').trim().replace(/^#{1,6}\s+/, '').slice(0, 120);
    resetSource(); accepted = false;
    await withProgress(async () => {
      const supplement = captured.supplement ? await captured.supplement : {attachments: []};
      const attachments = [...supplement.attachments];
      const warnings = [...captured.warnings, ...(supplement.warning || supplement.changed ? ['clipboard_native_unavailable'] : [])];
      if (captured.rtf && !attachments.some((attachment) => attachment.key === 'clipboard-rtf')) {
        const captureId = await uploadKnowledgeFile(api(), new File([captured.rtf], 'clipboard.rtf'), 'rtf');
        attachments.push({key: 'clipboard-rtf', captureId});
      }
      if (captured.imageHtml) {
        const captureId = await uploadKnowledgeFile(api(), new File([captured.text || '\n'], 'edited-clipboard.txt'), 'text');
        attachments.push({key: 'clipboard-text', captureId});
      }
      let html = captured.html || captured.imageHtml;
      if (!html && (captured.files.length || attachments.length)) {
        html = '<p>' + esc(captured.text).replace(/\r?\n/g, '<br>') + '</p>' +
          captured.files.map((_file, index) => '<p><img src="clipboard-image:' + (index + 1) + '"></p>').join('');
      }
      if (html) {
        clipboardImages = attachments.filter((item) => item.kind === 'image').map((item) => ({captureId:item.captureId,name:'클립보드 이미지'}));
        for (let index = 0; index < captured.files.length; index++) {
          const captureId = await uploadKnowledgeFile(api(), captured.files[index], 'image');
          const key = 'clipboard-image:' + (index + 1);
          attachments.push({key, captureId});
          clipboardImages.push({captureId, name: '클립보드 이미지 ' + (index + 1)});
        }
        // HTML and RTF correspondence is resolved only in the isolated parser.
      }
      const file = new File([html || captured.text], html ? 'clipboard.html' : 'clipboard.txt', {type: 'text/plain'});
      const captureId = await uploadKnowledgeFile(api(), file, html ? 'html' : 'text');
      inputDraft = {};
      session = await api().knowledgeCreateImport({requestId: crypto.randomUUID(), title, captureId, attachments, captureWarnings: warnings, collectionPath:importCollectionPath, wikiOnly:true});
      render();
      await generateCurrentImport();
    });
  }
  function pasted(event) {
    if (busy || !event.target.matches('[data-rich-paste]') || !event.clipboardData) return;
    const html = event.clipboardData.getData('text/html');
    const text = event.clipboardData.getData('text/plain');
    const files = Array.from(event.clipboardData.files || []).filter((file: any) => file.type.startsWith('image/'));
    for (const item of Array.from(event.clipboardData.items || []) as any[]) {
      if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
      const file = item.getAsFile();
      if (file && !files.some((known: any) => known === file || (known.name === file.name && known.size === file.size && known.type === file.type && known.lastModified === file.lastModified))) files.push(file);
    }
    const rtf = event.clipboardData.getData('text/rtf') || event.clipboardData.getData('application/rtf');
    const native = event.isTrusted && typeof api().knowledgeCaptureClipboard === 'function';
    // Plain-text pastes keep the textarea's normal insertion and selection.
    if (!html && !files.length && !rtf) return;
    const warnings = [];
    if (!html && files.length) warnings.push('clipboard_image_positions_unknown');
    const fallback = files.length ? '<p>' + esc(text).replace(/\r?\n/g, '<br>') + '</p>' +
      files.map((_file, index) => '<p><img src="clipboard-image:' + (index + 1) + '"></p>').join('') : '';
    const supplement = native ? Promise.all([
      text ? textHash(text.replace(/\r\n?/g, '\n').replace(/\0+$/, '')) : '',
      html ? textHash((html.match(/<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/i)?.[1] || html)
        .replace(/\r\n?/g, '\n').replace(/\0+$/, '').replace(/^\s*<meta\s+charset=[^>]+>/i, '').trim()) : ''
    ]).then(([textHash, htmlHash]) => api().knowledgeCaptureClipboard({textHash, htmlHash, includeImage: !files.length}))
      .catch(() => ({attachments: [], warning: true})) : null;
    event.preventDefault();
    paste = {text, html: html || fallback, files, rtf, warnings, supplement};
    render();
  }
  function input(event) {
    const target = event.target;
    if (target.matches('[data-wiki-instructions]')) {instructions = target.value; persistManual();}
    if (target.dataset.wikiDraftField && manualDraft) {
      const field = target.dataset.wikiDraftField;
      delete fieldErrors[field];target.removeAttribute('aria-invalid');target.closest('label')?.querySelector('.wiki-field-error')?.remove();
      manualDraft[field] = field === 'tags' ? target.value.split(',').map((value) => value.trim()).filter(Boolean) : target.value;
      persistManual(); return;
    }
    if (target.dataset.wikiInputField) {
      const field = target.dataset.wikiInputField;
      inputDraft[field] = field === 'tags' ? target.value.split(',').map((value) => value.trim()).filter(Boolean) : target.value;
      inputDirty = true; clearTimeout(timer);
      timer = setTimeout(() => {void flush().catch(showError);},500);
      return;
    }
    if (target.matches('[data-rich-title]')) {
      title = target.value;
      const method = target.closest('[data-rich-entry-method]')?.dataset.richEntryMethod;
      if (method === 'paste' || method === 'url') entryTitles[method] = target.value;
    }
    if (target.matches('[data-rich-url]')) downloadUrl = target.value;
    if (target.matches('[data-rich-entry-tags]')) pasteTags = target.value;
    if (target.matches('[data-rich-source-tags]')) sourceTags = target.value;
    if (target.matches('[data-rich-paste]')) {
      // Editing text must not discard image bytes captured by the paste event.
      paste = {...paste, text: target.value, imageHtml: paste.imageHtml || paste.html, html: '', warnings: paste.html || paste.rtf || paste.files.length
        ? [...new Set([...paste.warnings, 'clipboard_image_positions_unknown'])] : paste.warnings};
    }
    if (entryVisible && boundHost) {
      boundHost.querySelectorAll('[data-rich-action="paste"], [data-rich-action="url"]').forEach((button) => {button.disabled = !canStart(button.dataset.richAction);});
    }
    const field = target.dataset.richField;
    if (field) queueEdit(field, field === 'tags' ? target.value.split(',').map((tag) => tag.trim()).filter(Boolean) : target.value);
  }
  async function change(event) {
    const target = event.target;
    if (target.matches('[data-rich-extraction-accept]')) accepted = target.checked;
    if (target.matches('[data-rich-image-mode]')) imageMode = target.checked ? 'auto' : 'off';
    if (target.matches('[data-rich-source-scope]')) {sourceScope = target.value; source = null; sourceKey = ''; sourceLoadingKey = ''; render();}
    if (target.matches('[data-rich-image-mode]')) render();
    if (target.matches('[data-rich-included]')) { queueEdit('included', target.checked); await flush(); render(); }
    if (target.matches('[data-rich-file]') && target.files?.[0]) {
      await openFiles(Array.from(target.files).map((file: any) => ({file,title:file.name.replace(/\.[^.]+$/, '')})));
    }
    if (target.dataset.richResolve && target.files?.[0]) {
      await flush();
      const file = target.files[0], occurrenceId = target.dataset.richResolve;
      await withProgress(async () => {
        const captureId = await uploadKnowledgeFile(api(), file, 'image');
        session = await api().knowledgeResolveImage({sessionId: session.id, expectedRevision: session.revision, occurrenceId, captureId});
        inputDraft = session.inputMetadata || {};
      });
    }
    if (target.dataset.richClipboardResolve && target.value) {
      session = await api().knowledgeResolveImage({sessionId: session.id, expectedRevision: session.revision, occurrenceId: target.dataset.richClipboardResolve, captureId: target.value});
      render();
    }
  }
  async function importFile(file) {
    if (busy) return;
    resetSource(); accepted = false;
    await withProgress(async () => {
      if (!title) title = file.name.replace(/\.[^.]+$/, '');
      const captureId = await uploadKnowledgeFile(api(), file, fileKind(file.name));
      inputDraft = {};
      session = await api().knowledgeCreateImport({requestId: crypto.randomUUID(), title, captureId, attachments: [], collectionPath:importCollectionPath, wikiOnly:true});
      render(); await generateCurrentImport();
    });
  }
  function fileKind(name) {
    if (/\.zip$/i.test(name)) throw new Error('knowledge_archive_restore_required');
    return /\.pdf$/i.test(name) ? 'pdf' : /\.docx$/i.test(name) ? 'docx' : /\.html?$/i.test(name) ? 'html' : /\.(png|jpe?g|webp|gif)$/i.test(name) ? 'image' : 'text';
  }
  async function generateDocuments(rows) {
    const completed=[];
    let failed='',waiting='';
    generatingBatch=true;cancelBatch=false;
    try {
      for(let index=0;index<rows.length;index++) {
        if(cancelBatch)break;
        const row=rows[index];
        batchProgress={current:index+1,total:rows.length};
        await loadSession(row.id,false);
        inputDraft={tags:row.tags || session.inputMetadata?.tags || []};
        if(!['reviewing','committed'].includes(session.state)) {
          try {await withProgress(()=>generateCurrentImport(false));}
          catch(err) {failed=readableError(err);waiting=session.id;break;}
        }
        if(session.state==='input_review' && !waiting)waiting=session.id;
        completed.push(row);
      }
    } finally {
      generatingBatch=false;batchProgress=null;
      const first=waiting || completed[0]?.id || session?.id;
      pendingDocuments=rows.filter(row=>row.id!==first);
      if(first)await loadSession(first,false);
      if(failed)error=failed;
      else if(cancelBatch)error='가져오기를 중지했습니다. 원문과 완료된 Wiki는 초안 목록에 보관했습니다.';
      render();
    }
  }
  async function openSource(kind) {
    if(busy || starting)return;
    starting=true;cancelStaging=false;
    try {
      await flush();persistManual();session=null;manualDraft=null;pendingDocuments=[];
      importCollectionPath=dependencies.getCollectionPath?.() || 'wiki';
      await open();staging=true;
      let result;
      await withProgress(async()=>{result=await api().knowledgeChooseImportSource({kind,requestId:crypto.randomUUID(),collectionPath:importCollectionPath});});
      staging=false;
      if(!result?.canceled && result?.sessions?.length) {
        pendingDocuments=result.sessions;
        if(!cancelStaging)await generateDocuments(result.sessions);
        else {await loadSession(result.sessions[0].id);error='원문을 초안에 보관했습니다. 초안 목록에서 생성을 이어갈 수 있습니다.';}
      } else showImportEntry=true;
    } catch(err) {showError(err);}
    finally {starting=false;staging=false;render();}
  }
  async function openFiles(rows, options: any = {}) {
    if (busy || starting || !rows?.length) return;
    starting = true;
    try {
      await flush();
      pendingDocuments = [];
      session = null; manualDraft=null; error = ''; resetSource();
      importCollectionPath=dependencies.getCollectionPath?.() || 'wiki';
      await open();
      staging = true; cancelStaging = false;
      const batchId=crypto.randomUUID(),batchFolder=importCollectionPath+'/import-'+batchId.slice(0,12);
      if(rows.length>200)throw new Error('knowledge_import_document_limit');
      await withProgress(async () => {
        for (const [index,row] of rows.entries()) {
          if (cancelStaging) break;
          title = row.title || '';
          const file = row.file || new File([row.bodyMarkdown], (row.title || '문서') + '.md', {type:'text/markdown'});
          const captureId = await uploadKnowledgeFile(api(), file, fileKind(file.name));
          if (cancelStaging) break;
          const created = await api().knowledgeCreateImport({requestId:crypto.randomUUID(), title, captureId, attachments:[], collectionPath:importCollectionPath, wikiOnly:true,
            importBatch:{id:batchId,label:'선택한 파일',index,targetPath:batchFolder+'/'+String(index+1).padStart(3,'0')+'.md'}});
          pendingDocuments.push({id:created.id, tags:row.tags || []});
          session = created;
        }
      });
      staging = false;
      if (!cancelStaging) await generateDocuments([...pendingDocuments]);
      else {error = '파일 가져오기를 중지했습니다. 이미 가져온 문서는 작업 목록에서 이어갈 수 있습니다.'; render();}
    } catch (err) {showError(err);}
    finally {starting = false; staging = false; render();}
  }
  async function nextDocument() {
    const next = pendingDocuments[0];
    if (!next) return;
    await loadSession(next.id,false);
    pendingDocuments.shift();
    sourceTags = (next.tags || []).join(', ');
    if(!['reviewing','committed','input_review'].includes(session.state))await withProgress(generateCurrentImport);
    render();
  }
  async function saveAndGenerate() {
    await flush();
    await withProgress(generateCurrentImport);
    await dependencies.refresh?.(session?.receipt);
  }
  async function selectWiki(id, focus = false) {
    await flush(); selected = id; qualitySource=null; wikiView = 'edit'; metadataOpen = false; aiOpen = false; sourceVisible = false; wikiListOpen = false; render();
    if (focus) {
      const button = dialog.querySelector('[data-rich-item="' + CSS.escape(id) + '"]');
      const target = button?.getClientRects().length ? button : dialog.querySelector('[data-rich-field=title]');
      target?.focus({preventScroll:true});
    }
  }
  async function click(event) {
    const details = event.target.closest('summary')?.parentElement;
    if (details?.dataset.richActivityKey) activityFolds.set(session?.id + ':' + busy + ':' + details.dataset.richActivityKey,!details.open);
    const target = event.target.closest('button');
    if (!target) return;
    const action = target.dataset.richAction;
    if (action === 'close') return close();
    if (action === 'entry' && !busy && !starting) return openAddData(true);
    if (['toggle-quality','toggle-source','toggle-ai','toggle-metadata','close-tools'].includes(action) && !busy && !starting) {
      await flush();
      const nextSource = action === 'toggle-source' && !sourceVisible;
      const nextAi = action === 'toggle-ai' && !aiOpen;
      const nextMetadata = action === 'toggle-metadata' && !metadataOpen;
      qualityOpen = action === 'toggle-quality' && !qualityOpen;
      sourceVisible = nextSource; aiOpen = nextAi; metadataOpen = nextMetadata;
      render();
      const focus = qualityOpen || nextSource || nextAi || nextMetadata
        ? '.wiki-composer-tools-body input, .wiki-composer-tools-body textarea, .wiki-composer-tools-body button'
        : '.wiki-composer-body textarea, [data-rich-preview]';
      (dialog.querySelector(focus) || dialog.querySelector('[data-rich-action="close-tools"]'))?.focus({preventScroll:true});
      return;
    }
    if (action === 'original' && session?.original) return api().knowledgeDownloadAsset({owner: {sessionId: session.id}, blobId: session.original.blobId});
    if (action === 'cancel') {
      cancelBatch=true;cancelOperation=true;
      if (staging) {cancelStaging = true; return;}
      if (downloadId) await api().knowledgeCancelDownload({requestId:downloadId});
      else if (session?.id) await api().knowledgeCancelImport({sessionId: session.id});
      return;
    }
    // Reading is safe while the model is running; only draft mutations wait.
    if (action === 'mobile-source' || action === 'mobile-wiki') {mobilePane = action === 'mobile-source' ? 'source' : 'wiki'; render(); return;}
    if (action === 'retry-source') {if (!sourceBusy) {error = ''; await loadSource(source?.offset || 0);} return;}
    if (action === 'source-next' || action === 'source-prev') {
      if (sourceBusy || !source) return;
      const offset = Math.max(0,Math.min(Math.floor((source.total-1)/20000)*20000,source.offset + (action === 'source-next' ? 20000 : -20000)));
      if (offset === source.offset) return;
      const loading = loadSource(offset);
      render();
      await loading;
      dialog?.querySelector('[data-rich-action="' + action + '"]')?.focus({preventScroll:true});
      return;
    }
    if (busy || starting) return;
    if (target.dataset.richQualityJump!=null) {
      await flush();const item=currentItem(),issue=qualityIssues(item)[Number(target.dataset.richQualityJump)];
      const at=qualityAnchor(item,issue);if (at<0) return;
      wikiView='edit';render();
      const body=dialog.querySelector('[data-rich-field="body"]');
      body?.focus();body?.setSelectionRange(at,at+issue.wikiQuote.length);return;
    }
    if (target.dataset.richQualitySource!=null) {
      const item=currentItem(),index=Number(target.dataset.richQualitySource),issue=qualityIssues(item)[index];
      const result=await api().knowledgeSourcePreview({sessionId:session.id,itemId:item.id,elementId:issue.elementId});
      if (item.id===currentItem()?.id) {qualitySource={index,body:result.body};updateQuality();dialog.querySelector('.wiki-quality-source')?.focus();}return;
    }
    if (action==='recheck') {
      if (rechecking) return;
      if (manualDraft?.doc?.sizePolicy || session?.draft?.compositionVersion===5) {
        let sessionId=session?.id;
        rechecking=true;qualityOpen=true;render();
        try {
          if (manualDraft?.doc?.sizePolicy) {
            await flush();
            const current=manualDraft;
            const restored=await api().knowledgeCreateWikiDraft({requestId:crypto.randomUUID(),reviewExisting:true,
              docId:current.doc.id,expectedRevision:current.doc.revision,title:current.title,bodyMarkdown:current.body,
              tags:current.tags,summary:current.summary,collectionPath:current.collectionPath});
            if (manualDraft!==current) return;
            session=restored;sessionId=session.id;selected=session.draft.items[0]?.id;
            // Preserve edits made while the original-source draft was being prepared.
            pending.set(selected,{title:current.title,body:current.body,tags:current.tags,summary:current.summary});
            persistManual(true);manualDraft=null;inputDraft={};resetSource();qualityOpen=true;render();
          }
          await flush();
          if (session?.id!==sessionId || session.state!=='reviewing') return;
          const itemId=currentItem().id;
          await api().knowledgeRecheck({sessionId,itemId,expectedDraftRevision:session.draft.draftRevision});
          if (session?.id===sessionId) {
            await flush();
            if (session?.id===sessionId && session.state==='reviewing') {
              const reviewed=await api().knowledgeReview({sessionId});
              if (session?.id===sessionId && session.state==='reviewing') session=reviewed;
            }
          }
        } finally {
          rechecking=false;
          if (session?.id===sessionId) {qualitySource=null;render();}
          else dialog?.querySelectorAll('[data-rich-action="recheck"]').forEach(button=>{button.disabled=false;});
        }
        return;
      }
      await flush();rechecking=true;session={...session,activity:null};
      try {await withProgress(async()=>{session=await api().knowledgeRecheck({sessionId:session.id,itemId:currentItem().id,expectedDraftRevision:session.draft.draftRevision});});}
      catch(err) {session=await api().knowledgeReview({sessionId:session.id});throw err;}
      finally {rechecking=false;qualityOpen=true;qualitySource=null;render();dialog.querySelector('[data-rich-action="recheck"]')?.focus();}return;
    }
    if (target.dataset.richCompleted!=null || target.dataset.richPreviousCompleted!=null) {
      const previous=target.dataset.richPreviousCompleted!=null;
      const index=Number(previous ? target.dataset.richPreviousCompleted : target.dataset.richCompleted);
      const completed=(previous ? session?.draft?.previousCompletedWikis : session?.draft?.completedWikis)?.[index];
      if (!completed) return;
      const parent=session;
      await withProgress(async()=>{session=await api().knowledgeCreateWikiDraft({requestId:crypto.randomUUID(),...(completed.sizePolicy ? {recoverCompleted:{sessionId:parent.id,index,previous}} : {}),title:completed.title,bodyMarkdown:completed.body,
        tags:completed.tags || [],summary:completed.summary || '',collectionPath:parent.collectionPath || 'wiki',assetOwner:{sessionId:parent.id}});});
      manualDraft=null;inputDraft={};selected=session.draft?.items?.[0]?.id || '';resetSource();wikiView='edit';render();dialog.querySelector('[data-wiki-input-field="title"], [data-rich-field="title"]')?.focus();return;
    }
    if (action === 'new-manual' || target.dataset.wikiResumeDraft) return openWiki(null,target.dataset.wikiResumeDraft || '');
    if (action === 'discard-current') {
      if (!window.confirm('작성 중인 초안을 버릴까요? 이미 저장된 Wiki와 첨부 자료는 유지됩니다.')) return;
      await flush();
      if (manualDraft) {persistManual(true); if (draftStorageError) throw new Error(draftStorageError); manualDraft = null;}
      else if (session) await api().knowledgeDiscardImport({sessionId:session.id});
      session = null; inputDraft = {}; undoGeneration = null; return openAddData();
    }
    if (action === 'import-entry') {
      await flush(); persistManual();
      if (draftStorageError) throw new Error(draftStorageError);
      importReturnDraft = manualDraft;
      showImportEntry = true; aiOpen = false; metadataOpen = false; sourceVisible = false;
      error='';fieldErrors={};qualityOpen=false;
      session = null; manualDraft = null; title = ''; inputDraft = {}; render(); return;
    }
    if (action === 'import-back') {
      if (!importReturnDraft) return openWiki();
      manualDraft = importReturnDraft; importReturnDraft = null; showImportEntry = false; render();
      dialog.querySelector('[data-wiki-draft-field="title"]')?.focus();
      return;
    }
    if (action === 'markdown-folder') {await openSource('folder');return;}
    if (action === 'save-manual') {await saveManual(); return;}
    if (action === 'generate-manual' || action === 'regenerate') {await generateFromEditor(); return;}
    if (action === 'undo-generation' && undoGeneration) {
      await flush();
      ({session,manualDraft,selected,inputDraft} = undoGeneration); undoGeneration = null; resetSource(); wikiView = 'edit'; render(); return;
    }
    if (action === 'save-input') {await saveAndGenerate();return;}
    if (target.dataset.richMethod) {inputMethod = target.dataset.richMethod; error=''; render(); return;}
    if (target.dataset.richSession) {
      starting = true;
      try {
        await open();
        await loadSession(target.dataset.richSession);
        pendingDocuments = pendingDocuments.filter((row) => row.id !== session.id);
      } finally {starting = false; render();}
      return;
    }
    if (action === 'next-document') {
      starting = true; render();
      try {await nextDocument();} finally {starting = false; render();}
      return;
    }
    if (action === 'wiki-list') {wikiListOpen = !wikiListOpen; render(); return;}
    if (target.dataset.richItem) {await selectWiki(target.dataset.richItem, true); return;}
    if (action === 'wiki-prev' || action === 'wiki-next') {
      const items = session.draft.items, index = items.findIndex((item) => item.id === currentItem().id);
      const next = items[index + (action === 'wiki-next' ? 1 : -1)];
      if (next) await selectWiki(next.id);
      dialog.querySelector('[data-rich-action="' + action + '"]')?.focus({preventScroll:true});
      return;
    }
    if (action === 'new') return openAddData();
    if (action === 'paste') {
      if (!canStart('paste')) return;
      starting = true;
      try {
        inputMethod = 'paste'; title = entryTitles.paste; sourceTags = pasteTags; session = null; mode = 'auto';
        await open(); await importPaste();
      } finally {starting = false; render();}
    }
    if (action === 'url') {
      if (!canStart('url')) return;
      starting = true;
      inputMethod = 'url';
      title = entryTitles.url; sourceTags = ''; session = null; mode = 'auto';
      try {
        await open();
        resetSource(); accepted = false;
        downloadId = crypto.randomUUID();
        await withProgress(async () => {
          const capture = await api().knowledgeDownloadDocument({requestId:downloadId,url:downloadUrl.trim()});
          downloadId = '';
          if (!title) title = capture.name.replace(/\.[^.]+$/,'');
          inputDraft = {};
          session = await api().knowledgeCreateImport({requestId:crypto.randomUUID(),title,captureId:capture.captureId,attachments:[],collectionPath:importCollectionPath,wikiOnly:true});
          await generateCurrentImport();
        });
      } finally {downloadId = ''; starting = false; render();}
    }
    if (action === 'pick') {
      const capture = await api().knowledgeChooseDocument();
      if (!capture.canceled) { if (!title) title = capture.name.replace(/\.[^.]+$/, ''); await createFromCapture(capture.captureId); }
    }
    if (action === 'prepare-import') {
      await saveAndGenerate();
    }
    if (action === 'resume') {
      if(session?.original || session?.importBatch) {
        await withProgress(()=>generateCurrentImport(true));return;
      }
      await withProgress(async () => {
        session = await api().knowledgeResumeImport({sessionId: session.id});
        if (session.changeSetId) session = await api().knowledgeReview({sessionId: session.id});
        else if (session.snapshotId) {
          session = await api().knowledgePlan({sessionId: session.id, expectedRevision: session.revision, granularity, mode,imageMode,instructions});
          session = await api().knowledgeReview({sessionId: session.id});
        } else if (session.state !== 'input_review') session = await api().knowledgeExtract({sessionId: session.id});
        selected = session.draft?.items?.[0]?.id || '';
      });
    }
    if (action === 'discard') {await api().knowledgeDiscardImport({sessionId:session.id}); session = null; return openAddData();}
    if (action === 'merge') await patch([{type: 'merge', itemId: currentItem().id}]);
    if (action === 'split') await patch([{type: 'split', itemId: currentItem().id, beforeBlock: Number(dialog.querySelector('[data-rich-split-boundary]').value)}]);
    if (action === 'confirm-edit') {
      await patch([{type: 'confirm', itemId: currentItem().id}]);
      const next = session.draft.items.find((item) => session.coverage.issues.some((issue) => issue.itemId === item.id));
      if (next) selected = next.id;
      wikiView = 'preview'; render();
    }
    if (action === 'next-review') {
      await flush();
      selected = session.draft.items.find((item) => session.coverage.issues.some((issue) => issue.itemId === item.id))?.id || selected;
      wikiView = 'preview'; render();
    }
    if (action === 'preview' || action === 'edit') {
      await flush(); wikiView = action === 'edit' ? 'edit' : 'preview';
      sourceVisible = false; aiOpen = false; metadataOpen = false; render();
    }
    if (action === 'apply') {
      await applyWikiDraft();
    }
    if (target.dataset.richOpen || target.dataset.richOpenSource) {
      await close(); await dependencies.openDocument?.(target.dataset.richOpen || target.dataset.richOpenSource);
    }
  }
  async function applyWikiDraft() {
      await flush();
      session = await api().knowledgeReview({sessionId: session.id});
      if (session.draft.compositionVersion===5 && session.state==='reviewing' &&
          session.coverage.issues.some(issue=>issue.code==='wiki_token_limit')) {
        session=await api().knowledgePatchDraft({sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,operations:[]});
      }
      if (!session.wikiOnly) {
        // Saving is the one explicit confirmation for legacy drafts as well.
        session = await api().knowledgePatchDraft({sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,
          operations:session.draft.items.map((item) => ({type:'confirm',itemId:item.id}))});
      }
      if (!session.coverage.valid) { error = '페이지별 안내를 확인하세요. 제목·본문·크기와 변경·제외 확인이 필요합니다.'; render(); return; }
      if (!applyRequest || applyRequest.sessionId !== session.id || applyRequest.expectedDraftRevision !== session.draft.draftRevision
          || applyRequest.reviewDigest !== session.coverage.digest) applyRequest = {
        requestId: crypto.randomUUID(), sessionId: session.id, includedItemIds: session.draft.items.filter((item) => item.included !== false).map((item) => item.id),
        expectedDraftRevision: session.draft.draftRevision, expectedPlanRevision: session.draft.planRevision,
        expectedSnapshotDigest: session.draft.snapshotDigest, reviewDigest: session.coverage.digest
      };
      await withProgress(async () => {
        await api().knowledgeApply(applyRequest);
        session = await api().knowledgeGetImport({sessionId: session.id});
      });
      await dependencies.refresh?.(session?.receipt);
      if (undoGeneration?.manualDraft) {
        const previous = manualDraft; manualDraft = undoGeneration.manualDraft; persistManual(true); manualDraft = previous;
      }
      undoGeneration = null;
  }
  function renderPreview(body, sessionId, selector = '[data-rich-preview]') {
    const host = dialog?.querySelector(selector);
    if (host) viewer()?.renderMarkdown?.(host, {content: body, assetOwner: {sessionId}, messageKey: sessionId + selector});
  }
  function render() {
    if (!dialog?.open) {
      if (entryVisible) dependencies.renderEntry?.();
      return;
    }
    const item = currentItem();
    const renderKey = [session?.id,manualDraft?.key,selected,wikiView].join(':');
    const preserve = lastRenderKey === renderKey;
    const listScroll = dialog.querySelector('.wiki-composer-pages')?.scrollLeft || 0;
    const scrolls = preserve ? Array.from(dialog.querySelectorAll('.wiki-composer-scroll')).map((el: any) => ({top:el.scrollTop,left:el.scrollLeft})) : [];
    const focused: any = dialog.contains(document.activeElement) ? document.activeElement : null;
    const focusAttribute = focused?.getAttributeNames().find((name) => name.startsWith('data-rich-') || name.startsWith('data-wiki-'));
    const focusValue = focusAttribute ? focused.getAttribute(focusAttribute) : '';
    const focusRadioValue = focused?.type === 'radio' ? focused.value : '';
    const selection = typeof focused?.selectionStart === 'number' ? [focused.selectionStart,focused.selectionEnd] : null;
    const shownItem = item ? {...item,...pending.get(item.id)} : null;
    const needsSource = sourceVisible && Boolean(session?.snapshotId || session?.draft?.body) && !['committed','discarded'].includes(session?.state);
    const key = desiredSourceKey();
    const currentSource = sourceKey === key ? source : null;
    unmount();
    dialog.innerHTML = renderImportWorkspace({esc,session,item:shownItem,source:currentSource,busy:busy || starting,error,
      qualityOpen,qualitySource,rechecking,itemQuality:itemQualities(),fieldErrors,
      manualDraft,inputDraft,instructions,undoAvailable:Boolean(undoGeneration),sourceVisible,showImportEntry,draftStorageError,savedDrafts:Object.values(savedDrafts()),
      inputMethod,wikiView,mobilePane,metadataOpen,aiOpen,paneRatio,sourceScope,wikiListOpen,sourceBusy:sourceBusy || (needsSource && !currentSource && sourceLoadingKey !== key),
      sessions,paste,title,pasteTags,downloadUrl,downloadId,sourceTags,granularity,mode,imageMode,accepted,clipboardImages,
      readableError,progressLabel,saving:Boolean(saving || pending.size),statusLabel:statusLabel(),remainingDocuments:pendingDocuments.length,batchProgress});
    activityRenderKey = '';
    updateActivityHost();
    lastRenderKey = renderKey;
    const list = dialog.querySelector('.wiki-composer-pages');
    if (list) {list.scrollLeft = listScroll; if (!preserve) list.querySelector('[aria-current=page]')?.scrollIntoView({block:'nearest',inline:'nearest'});}
    if (currentSource) renderPreview(currentSource.body,session.id,'[data-rich-source-preview]');
    if (session?.state === 'reviewing' && !busy && wikiView === 'preview' && shownItem) renderPreview(shownItem.body,session.id);
    if (wikiView === 'preview' && !busy && (manualDraft || session?.state === 'input_review')) {
      const preview = dialog.querySelector('[data-rich-preview]');
      viewer()?.renderMarkdown?.(preview,{content:manualDraft?.body ?? inputDraft.body ?? session?.draft?.body ?? '',
        assetOwner:manualDraft?.doc ? {docId:manualDraft.doc.id} : session?.id ? {sessionId:session.id} : undefined});
    }
    if (preserve) {
      dialog.querySelectorAll('.wiki-composer-scroll').forEach((el,index) => {
        if (scrolls[index]) {el.scrollTop = scrolls[index].top; el.scrollLeft = scrolls[index].left;}
      });
      if (focusAttribute) {
        const selector = '[' + focusAttribute + '="' + CSS.escape(focusValue) + '"]' + (focusRadioValue ? '[value="' + CSS.escape(focusRadioValue) + '"]' : '');
        const target: any = dialog.querySelector(selector);
        if (target && !target.closest('[hidden]')) {
          target.focus({preventScroll:true});
          if (selection) target.setSelectionRange?.(...selection);
        }
      }
    }
    if (needsSource && !currentSource && sourceLoadingKey !== key) void loadSource();
  }
  function bind(host) {
    if (!host || boundHost === host) return;
    boundHost = host;
    host.addEventListener('click', (event) => {
      if (event.target.closest('[data-rich-action], [data-rich-session]')) {event.preventDefault(); void click(event).catch(showError);}
    });
    host.addEventListener('input', input);
    host.addEventListener('paste', (event) => {
      pasted(event);
      if (event.defaultPrevented && entryVisible) boundHost.querySelector('[data-rich-paste]')?.focus();
    });
  }
  return {bind, open, close, openWiki, openAddData, openFiles, openSource, canStart, renderEntry, resetEntry, renderHistory: () => renderImportHistory({esc,sessions})};
}
module.exports = { createKnowledgeRichImport, uploadKnowledgeFile, readableError };
