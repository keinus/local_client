# Local RAG Electron 사용자 매뉴얼

Local RAG Electron을 처음 실행하는 분도 차근차근 사용할 수 있도록 만든 한국어 매뉴얼입니다. 화면에서 어떤 버튼을 눌러야 하는지, 데이터가 어디에 저장되는지, 검색 결과가 왜 그렇게 나오는지까지 친절하게 안내합니다.

- 기준 버전: `local-rag-electron 0.5.4`
- 문서 기준일: `2026-05-17`
- 관련 문서: [README](./README.md), [PRD](./prd.md)

## 목차

- [개발 환경 구축](#개발-환경-구축)
- [처음 시작하기](#처음-시작하기)
- [화면 둘러보기](#화면-둘러보기)
- [Admin 설정하기](#admin-설정하기)
- [Knowledge에 자료 넣기](#knowledge에-자료-넣기)
- [Workspace에서 질문하기](#workspace에서-질문하기)
- [KB 답변 문서 만들기](#kb-답변-문서-만들기)
- [검색이 동작하는 방식](#검색이-동작하는-방식)
- [Semantic Vector와 Local Rerank](#semantic-vector와-local-rerank)
- [로컬 Provider 사용하기](#로컬-provider-사용하기)
- [Diagnostics 보기](#diagnostics-보기)
- [문제 해결](#문제-해결)

## 개발 환경 구축

소스에서 직접 실행하려면 아래 순서로 환경을 준비합니다. Windows에서는 네이티브 모듈을 Electron ABI에 맞춰 다시 준비해야 하므로, 처음 설치할 때 인터넷 연결이 필요할 수 있습니다.

### 1. 필수 도구 확인

- Node.js 20 이상과 npm을 설치합니다. 이 문서는 `node v22.19.0`, `npm 10.9.3` 환경에서 확인했습니다.
- 네이티브 모듈 prebuild를 내려받지 못하는 환경이라면 Python 3와 Visual Studio Build Tools의 C++ 빌드 도구를 설치합니다.
- 저장소 루트가 `package.json`이 있는 위치인지 확인합니다.

```bash
node -v
npm -v
```

### 2. 의존성 설치

저장소 루트에서 아래 명령을 실행합니다.

```bash
npm install
```

`postinstall` 단계에서 TypeScript 빌드와 `better-sqlite3` 네이티브 모듈 재빌드가 함께 수행됩니다. 설치가 정상 완료되면 `node_modules/`, `build/`, `.npm-cache/`, `.electron-gyp/`가 생성될 수 있습니다. 이들은 로컬 실행을 위한 산출물이며 커밋 대상이 아닙니다.

### 3. 네이티브 모듈 재빌드 확인

설치 후 Electron ABI 오류가 의심되거나 `postinstall`이 중간에 실패했다면 아래 명령을 다시 실행합니다.

```bash
npm run rebuild:native
```

정상 상태에서는 다음과 비슷한 메시지가 표시됩니다.

```text
[native-deps] better-sqlite3 already matches Electron ABI
```

Python을 찾지 못한다는 오류가 나오면 Python 3 설치 여부와 PATH 등록을 확인하세요. GitHub 다운로드가 막힌 네트워크에서는 `better-sqlite3` prebuild를 받을 수 없어 로컬 빌드 도구가 필요합니다.

### 4. 빌드 검증

실행 전에 전체 빌드를 한 번 확인합니다.

```bash
npm run build
```

렌더러 마크다운 뷰어만 수정한 경우에는 아래 명령으로 해당 번들을 갱신할 수 있습니다.

```bash
npm run build:chat-viewer
```

### 5. 개발 실행

아래 명령은 먼저 빌드를 수행한 뒤 Electron 앱을 엽니다.

```bash
npm run start
```

처음 실행 시 임베딩이나 rerank 모델 파일을 내려받을 수 있습니다. 완전 오프라인 환경에서 사용하려면 모델 캐시를 미리 준비하고 Admin 설정에서 remote download를 끄세요.

## 처음 시작하기

### 1. 설치

터미널에서 저장소 루트로 이동한 뒤 실행합니다.

```bash
npm install
```

설치 중 네이티브 모듈 빌드가 함께 수행됩니다. 설치 후 Electron 실행에서 네이티브 모듈 오류가 보이면 아래 명령을 한 번 실행하세요.

```bash
npm run rebuild:native
```

### 2. 실행

```bash
npm run start
```

실행 명령은 자동으로 빌드를 먼저 수행합니다.

### 3. 첫 실행 후 할 일

처음에는 업스트림 모델 연결이 비어 있을 수 있습니다. 아래 순서를 추천합니다.

1. `Admin`으로 이동합니다.
2. 업스트림 `Base URL`을 입력합니다.
3. 필요한 경우 token을 저장합니다.
4. `모델 동기화`를 누릅니다.
5. 기본 모델을 선택합니다.
6. `설정 저장`을 누릅니다.
7. `Knowledge`에 자료를 넣습니다.
8. `Workspace`에서 질문합니다.

업스트림 모델을 아직 연결하지 않아도 앱 자체는 열립니다. 다만 실제 LLM 답변은 업스트림 chat completion 서버가 있어야 자연스럽게 나옵니다.

## 화면 둘러보기

현재 사이드바 메뉴는 세 개다.

- `Workspace`: 질문하고 답변을 받는 곳입니다.
- `Knowledge`: Wiki 문서와 raw source를 관리하는 곳입니다.
- `Admin`: 모델 연결, 검색 설정, 진단 정보를 관리하는 곳입니다.

각 화면은 역할이 분명합니다. 자료를 넣고 정리할 때는 `Knowledge`, 답변을 받을 때는 `Workspace`, 설정과 상태를 확인할 때는 `Admin`을 사용하면 됩니다.

## Admin 설정하기

Admin은 앱의 운영 설정을 관리합니다.

### 1. 업스트림 연결

`연결` 영역에서 Base URL을 입력합니다.

예:

```text
http://127.0.0.1:11434
https://openwebui.example.com
```

앱은 OpenAI-compatible chat completions endpoint 후보를 내부적으로 구성합니다.

### 2. Token 저장

Bearer token이 필요한 서버라면 `토큰` 영역에서 Secret을 입력하고 저장합니다.

중요한 점:

- token은 `app-config.json`에 저장되지 않습니다.
- token은 로컬 secret file로 암호화 저장됩니다.
- token은 Git에 커밋하면 안 됩니다.

### 3. 모델 동기화

`모델 동기화`를 누르면 업스트림 모델 목록을 가져옵니다. 모델을 선택한 뒤 `설정 저장`을 누르면 기본 모델로 저장됩니다.

### 4. 기본 RAG 설정

Admin의 기본 RAG 값은 외부 Provider 요청과 기본 정책에 가까운 값입니다. Workspace 대화 화면은 현재 Wiki RAG를 기본으로 켠 상태로 동작합니다.

주요 값:

- Wiki Top-K
- 총 context budget
- Wiki context budget
- final context chunk count
- reverse packing
- source diversity cap

### 5. Semantic Vector

Semantic search는 기본 enabled이고, embedding provider는 기본 disabled다. provider가 disabled이면 vector 검색은 실행되지 않는다.

사용하려면 다음을 설정합니다.

1. `Semantic search` 체크
2. `Score cutoff` 확인
3. Provider를 `openai_compatible`로 선택
4. embedding model 입력
5. dimensions 입력
6. embedding Base URL 입력
7. token env 입력
8. 설정 저장
9. `Vector 재색인` 실행

`Score cutoff` 기본값은 `0.7`입니다. Vector hit의 relevance score가 이 값보다 낮으면 top-k 안에 들어와도 버립니다. `0`으로 설정하면 cutoff를 끕니다.

embedding 호출은 내부 검색 색인을 위한 것입니다. 이 앱이 외부 `/v1/embeddings` endpoint를 제공한다는 뜻은 아닙니다.

### 6. Local Rerank

Local rerank는 BM25/trigram/semantic으로 모은 후보를 로컬 CPU 모델로 다시 정렬하는 기능입니다.

기본값은 꺼져 있습니다. 켜려면 `Semantic Vector` 영역의 `Local rerank`를 체크합니다.

추천 시작값:

- Model: `woxpas-ai/bge-reranker-v2-m3-onnx`
- Candidates: `24`
- Batch: `8`
- Max tokens: `512`
- Timeout: `20000`
- Weight: `0.8`
- Dtype: `q8`

처음 켜면 모델 파일을 내려받을 수 있습니다. 완전 오프라인 환경에서는 미리 모델 캐시를 준비하고 `Remote model download`를 끄세요.

실제 기본 모델 다운로드와 추론을 확인하려면 다음 명령을 사용합니다.

```bash
npm run smoke:wiki-reranker-real
```

첫 실행은 q8 ONNX 모델을 내려받기 때문에 시간이 걸리고 네트워크가 필요합니다. 이후에는 같은 캐시에서 원격 다운로드를 끈 상태로도 실행되는지 함께 확인합니다.

오프라인 배포판에 모델을 포함하려면 `resources/models/transformers/woxpas-ai/bge-reranker-v2-m3-onnx/`에 모델 파일을 준비한 뒤 패키징합니다. 앱은 패키지의 `resources/models/transformers`와 `LOCAL_RAG_TRANSFORMERS_MODEL_PATH`를 로컬 모델 위치로 인식합니다. 모델 파일은 약 560MB이므로 일반 배포판에는 포함하지 않는 것을 기본 정책으로 둡니다.

라이선스는 배포 전에 꼭 확인하세요. ONNX export repo는 MIT로 표시되어 있고, 원본 BAAI 모델은 Apache-2.0로 표시되어 있습니다. 둘 다 재배포가 가능한 permissive 라이선스이지만, 배포물에는 [resources/THIRD_PARTY_MODELS.md](./resources/THIRD_PARTY_MODELS.md)의 출처와 고지 내용, [resources/licenses/MIT.txt](./resources/licenses/MIT.txt), [resources/licenses/Apache-2.0.txt](./resources/licenses/Apache-2.0.txt)를 함께 포함하는 것이 안전합니다.

### 7. Wiki System

Admin의 Wiki System 영역에서는 시스템 문서를 다룹니다.

- `schema.md`: Wiki 문서 작성 규칙
- `log.md`: Wiki 변경/질의/승인 이벤트 로그

`schema.md`는 편집할 수 있고, `log.md`는 조회 중심으로 사용합니다.

## Knowledge에 자료 넣기

Knowledge는 자료를 정리하는 화면입니다.

### Wiki 탭

Wiki 탭은 승인된 Wiki page를 관리합니다.

할 수 있는 일:

- Wiki page 검색
- Wiki page 생성
- Wiki page 수정
- Wiki page 삭제
- folder 생성/이름 변경/삭제
- page 이동과 정렬
- tag/category/source 관리
- Wiki link 확인

Workspace RAG는 기본적으로 이 Wiki page들을 검색합니다.

### Sources 탭

Sources 탭은 raw source를 관리합니다.

raw source는 원본 자료입니다. 아직 검토된 답변 근거가 아니므로 기본 Workspace RAG에는 직접 들어가지 않습니다.

할 수 있는 일:

- raw source 추가
- raw source replace
- raw source 삭제
- raw source에서 Wiki page 직접 만들기
- LLM materialize로 Wiki 초안 만들기

### Markdown 폴더 가져오기

Markdown 자료가 폴더로 있다면 가져오기를 사용할 수 있습니다.

설정할 것:

- 가져올 폴더
- 대상 Wiki path
- 충돌 정책

충돌 정책:

- 기존 문서 유지
- 기존 Wiki 덮어쓰기
- 새 이름으로 가져오기

가져오기가 끝나면 Wiki index가 재생성되고, semantic vector가 설정되어 있다면 vector sync가 예약됩니다.

## Workspace에서 질문하기

Workspace의 `대화` 모드는 Wiki RAG 채팅입니다.

### 1. 모델 고르기

상단 모델 선택에서 현재 세션에 사용할 모델을 고릅니다. 모델 목록은 Admin에서 가져온 catalog를 기반으로 합니다.

### 2. 프리셋 고르기

프리셋은 Wiki Top-K를 빠르게 바꿉니다.

- `Balanced`: 일반적인 질문
- `Deep Wiki`: 근거를 넓게 찾기
- `Fast`: 빠르게 답변 받기

### 3. 질문 보내기

질문을 입력하고 전송합니다. 앱은 다음 순서로 동작합니다.

1. Wiki에서 관련 문서를 찾습니다.
2. context budget에 맞게 근거를 조립합니다.
3. citation ID를 붙입니다.
4. 업스트림 모델에 보냅니다.
5. 답변을 렌더링합니다.
6. trace와 citation metadata를 저장합니다.

### 4. Citation 확인하기

답변에 `[D1]`, `[D2]` 같은 표시가 있으면 해당 근거 문서를 열 수 있습니다. 답변이 이상할 때는 citation이 가리키는 문서를 먼저 확인하세요.

### 5. 응답 중단하기

응답 중에는 전송 버튼이 중단 역할을 합니다. 중단하면 Provider에 abort 요청이 전달됩니다.

## KB 답변 문서 만들기

KB 생성 모드는 선택한 문서 또는 전체 문서를 더 넓게 읽어 하나의 답변 문서를 만드는 기능입니다.

추천 사용 상황:

- 여러 문서를 바탕으로 정리된 보고서가 필요할 때
- 한 번의 채팅 답변보다 긴 결과가 필요할 때
- raw source와 Wiki를 함께 훑어야 할 때

사용 순서:

1. Workspace에서 `KB 생성` 모드로 전환합니다.
2. 대상 레이어를 고릅니다.
3. 문서를 선택하거나 전체 범위를 선택합니다.
4. 질의를 입력합니다.
5. 실행합니다.
6. 결과 Markdown을 검토합니다.
7. 필요하면 Wiki 답변 문서로 저장합니다.

결과 파일은 다음 위치에 저장됩니다.

```text
data/bulk_query/<jobId>/
```

주요 파일:

- `plan.json`
- `trace.jsonl`
- `units.jsonl`
- `result.json`
- `result.md`

## 검색이 동작하는 방식

앱은 질문을 받으면 여러 검색 신호를 조합합니다.

### 1. 키워드 추출

질문에서 다음을 뽑습니다.

- 따옴표로 감싼 phrase
- UUID
- CVE
- MITRE ATT&CK ID
- STIX-like ID
- 특수문자 포함 token
- 한글/영문/숫자 단어

### 2. BM25

SQLite FTS5로 Wiki 문서를 검색합니다. `title`, `summary`, `body_text`, `body_markdown`, `tags_text`를 모두 봅니다.

### 3. Trigram

특수문자가 섞인 문자열은 일반 tokenizer가 놓칠 수 있습니다. 그래서 `body_markdown`을 trigram으로도 검색합니다.

### 4. Semantic Vector

설정되어 있으면 embedding vector 검색을 추가합니다. 꺼져 있거나 실패해도 BM25/trigram은 계속 동작합니다.

### 5. Graph Expansion

연결된 Wiki link, backlink, shared evidence, tag 기반으로 가까운 문서를 조금 더 확장할 수 있습니다.

### 6. Local Rerank

켜져 있으면 상위 후보를 로컬 cross-encoder 모델로 다시 정렬합니다.

### 7. Context 조립

마지막으로 context budget, source diversity, final context chunk count를 적용해 모델에게 전달할 근거를 만듭니다.

## Semantic Vector와 Local Rerank

이 두 기능은 검색 품질을 높일 수 있지만, 설정이 필요하고 비용도 있습니다.

### Semantic Vector를 켜면 좋은 경우

- 문서 표현과 질문 표현이 다를 때
- 정확한 단어는 다르지만 의미가 가까운 문서를 찾고 싶을 때
- BM25만으로 recall이 부족할 때

주의:

- embedding backend가 필요합니다.
- vector rebuild가 필요합니다.
- embedding model/dimensions가 바뀌면 재색인이 필요합니다.
- `Score cutoff`를 높이면 비연관 자료가 줄지만 결과가 top-k보다 적거나 0개일 수 있습니다.

### Local Rerank를 켜면 좋은 경우

- 검색 후보는 잘 잡히지만 순서가 아쉬울 때
- title/tag/path boost보다 실제 query-document 관련성을 더 보고 싶을 때
- Top-K가 넓고 최종 순서가 중요한 질문일 때

주의:

- CPU 추론이므로 후보 수가 많으면 느려질 수 있습니다.
- 첫 실행 시 모델 다운로드가 필요할 수 있습니다.
- 실패하면 기존 search score로 fallback합니다.

## 로컬 Provider 사용하기

외부 도구에서 이 앱의 Provider를 사용할 수 있습니다.

기본 주소:

```text
http://127.0.0.1:17373
```

### 모델 목록

```bash
curl http://127.0.0.1:17373/v1/models \
  -H "Authorization: Bearer <providerKey>"
```

### Chat completions

```bash
curl http://127.0.0.1:17373/v1/chat/completions \
  -H "Authorization: Bearer <providerKey>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "local-mvp-model",
    "messages": [
      { "role": "user", "content": "Wiki 내용을 바탕으로 요약해줘" }
    ],
    "stream": false,
    "metadata": {
      "rag": { "enabled": true, "doc_top_k": 20 }
    }
  }'
```

### Agentic mode

외부 클라이언트는 metadata로 agentic mode를 켤 수 있습니다.

```json
{
  "metadata": {
    "agentic": { "enabled": true },
    "rag": { "enabled": true, "doc_top_k": 20 }
  }
}
```

agentic 도구는 읽기 전용입니다. 파일을 수정하거나 shell을 실행하지 않습니다.

## Diagnostics 보기

Admin diagnostics에서는 앱 상태를 점검할 수 있습니다.

확인 가능한 것:

- active/failed/completed job
- job progress
- job 취소
- history snapshot
- runtime status
- raw config diagnostics
- raw job diagnostics

Job queue는 메모리 기반입니다. 앱을 재시작하면 job 목록은 초기화될 수 있습니다. 다만 KB 생성 결과처럼 파일로 저장되는 산출물은 남습니다.

## 검증 명령

문제가 있을 때는 먼저 관련 smoke를 실행해 보세요.

전체:

```bash
npm run smoke:all
```

설정:

```bash
npm run smoke:config
```

Wiki 검색:

```bash
npm run smoke:wiki-query
```

Semantic vector:

```bash
npm run smoke:wiki-vector-sync
```

Local rerank 실제 모델:

```bash
npm run smoke:wiki-reranker-real
```

Agentic 도구:

```bash
npm run smoke:agentic-tool-validation
```

RAG 평가:

```bash
npm run smoke:rag-eval-suite
```

문서와 Admin 진단:

```bash
npm run smoke:admin-diagnostics-ui
```

## 문제 해결

### 업스트림 모델 목록이 안 보여요

Base URL이 맞는지 확인하세요. 서버가 OpenAI-compatible `/models` 계열 endpoint를 제공해야 합니다. token이 필요한 서버라면 token 저장 상태도 확인하세요.

### 답변이 mock처럼 보여요

업스트림 Base URL이나 token이 비어 있거나, 업스트림 호출이 실패했을 수 있습니다. Admin의 runtime status와 로그를 확인하세요.

### 검색 결과가 부족해요

먼저 Wiki 문서가 active인지 확인하세요. 그다음 Wiki Top-K를 늘리거나 Semantic Vector 설정과 vector rebuild 상태를 확인하세요. Vector 검색에서만 부족하면 Admin의 `Score cutoff`를 낮춰보세요.

### 특수문자가 포함된 ID가 검색되지 않아요

`npm run smoke:wiki-query`를 실행해 FTS/trigram 색인이 정상인지 확인하세요. 문서 본문이 `body_markdown`에 들어가 있는지도 확인하면 좋습니다.

### Semantic Vector가 동작하지 않아요

다음을 확인하세요.

- Semantic search 체크 여부
- Provider가 `openai_compatible`인지
- embedding model 입력 여부
- dimensions 입력 여부
- Base URL 입력 여부
- token env가 실제 환경 변수와 맞는지
- vector rebuild 실행 여부
- `Score cutoff`가 너무 높지 않은지

### Local Rerank가 너무 느려요

후보 수와 입력 길이를 줄여보세요.

- `Rerank candidates` 낮추기
- `Rerank max tokens` 낮추기
- `Rerank dtype`를 `q8`로 설정
- 필요 없을 때는 Local rerank 끄기

### raw source가 답변 근거로 안 쓰여요

정상입니다. raw source는 미승인 원본 레이어입니다. 기본 Workspace RAG는 approved Wiki page만 검색합니다. raw source를 먼저 Wiki page로 정리한 뒤 질문하세요.

### `README.md` 또는 문서 smoke가 실패해요

문서 smoke는 README, manual, PRD에 현재 제품 구조가 설명되어 있는지 확인합니다. 문서 파일이 삭제되었거나 필수 문구가 사라졌을 수 있습니다.

### 네이티브 모듈 버전 오류가 나요

Electron과 Node의 ABI가 맞지 않을 때 생길 수 있습니다.

```bash
npm run rebuild:native
```

### 로그는 어디에 있나요?

일반 로그:

```text
data/logs/app.log
```

부팅 중 오류:

```text
data/logs/bootstrap-error.log
```

개발 실행에서는 Electron 실행 파일 옆의 `data/` 아래를 확인해야 할 수 있습니다.

## 작은 팁

- 처음에는 BM25/trigram 기본 검색만으로 시작하세요.
- 검색 recall이 부족할 때 Semantic Vector provider를 설정하고 vector rebuild를 실행하세요.
- 검색 순서가 아쉬울 때 Local Rerank를 켜세요.
- raw source는 바로 답변에 쓰기보다 Wiki page로 정리하세요.
- 문서를 많이 넣은 뒤에는 smoke와 RAG eval을 같이 돌려보면 변화가 더 잘 보입니다.
