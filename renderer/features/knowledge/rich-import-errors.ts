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

module.exports = { readableError };
