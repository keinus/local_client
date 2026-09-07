# Agentic 컨텍스트 정책

## 스킬 출처와 선택

런타임이 탐색하는 출처는 다음 네 곳이다. 같은 이름이면 아래 순서로 우선한다.

1. 선택한 workspace의 `.agentic/skills`
2. 앱 data의 `agentic/skills`에 설치한 스킬
3. 앱 data의 `agentic/skill-packs`에 설치한 팩
4. 앱에 포함된 `resources/skills/bundled`

호스트의 `~/.agents/skills`, `~/.codex/skills`, `~/.codex/plugins/cache`는 탐색하지 않는다. 이전 호출의 `includeExternal: true`도 이 정책을 바꾸지 못한다. `resources/skills/optional`은 설치 전에는 제외한다. 출처 밖으로 연결된 스킬 루트·지원 파일도 읽지 않는다. 이 정책은 스킬 탐색/조회 경로의 제한이다. 파일·터미널 도구의 접근 권한은 workspace policy가 별도로 관리한다.

추천과 검색은 로컬의 이름·설명·키워드 별칭을 사용한다. 검색을 위해 외부 카탈로그나 임베딩 서비스를 호출하지 않는다. `skills_list`는 기본 8개, 최대 100개를 반환하며 전체 일치 수와 잘림 여부를 표시한다. 초기 추천은 현재 요청에 맞는 최대 8개/2,000자이다. 일치하는 스킬이 없으면 사용을 강제하지 않는다. 같은 이름의 출처는 `id`로 구분할 수 있다.

`skill_view`는 기본 20,000자, 최대 60,000자를 반환한다. `offset`과 `nextOffset`은 **문자 위치**이며, `totalChars`, `contentHash`, `truncated`를 함께 제공한다. `bootstrapSkillNames`의 기본값은 빈 배열이다. 기존 설정도 본문을 자동 주입하지 않고 보조 스킬 이름만 표시한다. `/debug`, `/plan` 등의 명시적 명령은 설치된 해당 스킬을 사용할 수 있다. 대화 재개 시 초기 스킬 안내는 현재 출처와 질의에 맞게 갱신한다.

등록된 MCP 서버의 연결·사용과 Admin의 수동 원격 팩 설치·업데이트 기능은 유지한다. 외부 참조 제한은 다른 앱의 스킬 폴더·캐시 탐색과 스킬 자동 다운로드에 적용한다. 스킬 검색이 설치 버튼을 자동 실행하지 않으며, 사용자가 수동으로 설치한 팩은 이후 로컬 설치 스킬로 사용할 수 있다.

## 입력 예산

| 설정 | 기본값 | 동작 |
| --- | ---: | --- |
| `agentic.context.adaptiveTools` | `true` | 기본 private Agentic에서 질의에 따라 추가 toolset을 노출한다. 명시적인 toolset 선택은 유지한다. |
| `agentic.context.toolHistoryTokens` | 16,000 | 오래된 도구 결과의 추정 토큰 예산. 알려진 모델 용량의 20%가 더 작으면 그 값을 사용한다(최소 2,000). |
| `agentic.context.memoryMaxChars` | 12,000 | USER/profile/workspace 메모리에 각각 1/3씩 배정한다. |
| `agentic.context.projectMaxChars` | 24,000 | 자동 주입되는 project context 본문 합계의 문자 한도. |
| `agentic.mcp.maxRevealedTools` | 12 | 검색으로 로딩한 MCP 도구의 최대 누적 수. |
| `agentic.mcp.maxSchemaTokens` | 6,000 | 로딩한 MCP 스키마의 추정 토큰 합계 한도. |

`toolset_select`는 추가 도구 그룹을 교체하고 기본 파일·터미널·TODO·스킬은 유지한다. 처음 숨겨진 Git/RAG/memory 등도 필요할 때 다시 선택할 수 있다. RAG를 켠 Provider 요청이나 long-form 계획에는 RAG 도구를 미리 노출한다. `tool_search`는 기본 3개를 반환하고, UI 리뷰와 보안 리뷰의 검색 영역을 구분한다. 스키마 예산이 차면 최근 사용하지 않은 도구부터 제외한다. 제외된 도구는 정확한 이름으로 다시 검색할 수 있다. 단일 스키마가 전체 예산보다 크면 로딩하지 않고 그 이유를 반환한다. 검색 결과와 실제 `loaded` 목록을 구분해야 한다.

오래된 도구 본문은 로컬 파일로 보관한 뒤 짧은 preview와 `resultId`로 교체한다. `read_tool_result`로 근거를 다시 조회할 수 있으며 이 도구의 offset은 **행 번호**이다. 최근 네 결과와 최신 tool-call 배치는 보존하므로 이력 예산은 절대 상한이 아니다. 이미지나 이미 보관된 결과를 중복 저장하지 않는다. 모델 용량을 모르는 경우에도 이 정리는 동작하며, 기존 전체 컨텍스트 압축/오류 복구는 유지한다.

## 사용량 확인과 한계

Private Agentic 실행 이벤트에 `context_usage`가 요청별 입력 추정치, 역할별 메시지, 스킬 안내, 도구 스키마, 모델 용량 인지 여부를 기록한다. 스킬 안내는 system 메시지의 부분집합이므로 역할별 합계에 다시 더하지 않는다. 문자 기반 저장소 추정기를 사용하며 모델 토크나이저의 실측값이 아니다. 용량을 알 수 없으면 비율은 `null`이다.

`model_usage`는 응답에서 확인한 provider usage와 캐시 입력 토큰을 기록한다. 사용량이 없는 응답은 `available: false`와 `null`로 표시한다. 확인된 입력/출력 토큰은 세션 DB에 누적하며 완료/재개 시 0으로 덮어쓰지 않는다. 요약의 `usage.status`는 `reported`, `partial`, `unavailable`이다. provider가 사용량을 보내지 않은 요청, 과거 로그, 내부 전송 재시도 비용까지 복원한 과금 수치로 해석해서는 안 된다.

## 검증

`npm.cmd run smoke:agentic-context-policy`는 외부 출처 배제, 연결 경로 우회, 한국어/다중 키워드 검색, 문서 페이지 복원, 기본 도구 지연 노출, MCP 예산과 검색 영역, 이력 복원, 스트림 usage 보존, DB 누적을 검증한다. 모델과 MCP 응답은 로컬 fixture/mock을 사용하며 외부 서비스에 접속하지 않는다.

2026-09-07 로컬 개발 설치 상태에서 같은 새 대화 조건을 비교한 결과는 다음과 같다. 질의는 `이 프로젝트의 컨텍스트 사용량을 분석해`, 모델은 `qwen3.8-27b@q4_k_s`이며, 이 저장소의 project context와 빈 대화 이력/메모리를 사용했다. MCP 서버 연결 없이 최초 요청을 직렬화했다.

| 항목 | 수정 전 | 수정 후 |
| --- | ---: | ---: |
| 탐색 대상 스킬 | 214 | 55 |
| 외부 호스트 스킬 | 120 | 0 |
| 미설치 optional 스킬 | 39 | 0 |
| 최초 도구 스키마 수 | 41 | 13 |
| 최초 입력 추정 토큰 | 11,454 | 6,737 |

추정 입력은 약 41% 감소했다. 실제 모델의 context 사용률이나 과금 절감률은 아니다. 이후 질의, RAG 선택, toolset 추가, 메모리와 도구 결과에 따라 수치는 달라진다. 측정 원본은 로컬 `output/context-audit/runtime-metrics.json`과 `after-metrics.json`이다.
