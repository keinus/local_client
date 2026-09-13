# v0.6.44 배포 검증 — 2026-09-13

현재 작업 트리 전체를 포함한 패치 버전 배포다. TypeScript·렌더러 빌드는 통과했지만 전체 스모크는 통과하지 않았다.

## 실행 결과

- `npm.cmd run smoke:all`의 빌드는 통과했다. 기존 슬래시 명령 기능에서 누락됐던 렌더러 함수·의존성 계약을 검증 스크립트에 반영하고, 두 렌더러 검증을 통과시켰다.
- 갱신된 빌드로 `node build/scripts/smoke-all.js`를 실행했다. 100번째 `smoke-agentic-terminal-process`에서 실패하여 중단됐고, 원래 목록의 101~172번째 검사를 순서대로 이어 실행했다. 합계 **172개 중 166개 통과, 6개 실패**다. 단일 `smoke:all` 전체 성공을 의미하지 않는다.
- 추가로 검색 벤치마크, 검색 시간 제한, 별도 프로세스 인덱스 가시성, Wiki RAG 워커 검증을 통과했다.
- 코드 블록의 표시 모드별 복사 위치와 standalone assistant 본문 복사 검증을 현재 동작에 맞추고, Node 빌드 후 `smoke-markdown-copy-placement`를 통과했다.
- 새 긴 입력·컨텍스트 예산·복구, Wiki LLM 구성·인용 검토, 저장·검색 검증은 통과했다. 실제 모델의 장시간 평가나 실제 PDF 생성은 이번 배포 과정에서 재실행하지 않았다. 해당 결과와 한계는 기존 QA 문서를 참고한다.

## 남은 실패

| 검사 | 관측된 실패 |
| --- | --- |
| `smoke-agentic-terminal-process` | 즉시 취소한 자식 프로세스가 1초 후 marker를 쓰기 전에 종료되지 않음. 단독 재실행에서도 동일 실패. |
| `smoke-agentic-approval-safety` | approval replay timeout 후 descendant marker 쓰기를 막지 못함. |
| `smoke-agentic-process-lifecycle` | execute_code의 취소 리스너 등록 경합 검사에서 marker 쓰기를 막지 못함. |
| `smoke-knowledge-rich-import-ui` | 모의 LLM 서버가 이전 요청 형태의 `prompt.core.length`를 읽다가 예외 발생. 새 구성 요청과 fixture가 맞지 않음. |
| `smoke-knowledge-library-reader-ui` | 문서 검사에서 이전 명칭 `데이터 추가`를 요구하지만 README의 현재 명칭은 `지식 추가`. |
| `smoke-knowledge-kb-lifecycle-ui` | 붙여넣기 제목 입력을 기다리는 `add_data_paste_title` 단계에서 timeout. |

프로세스 종료 관련 세 테스트와 공용 종료 구현은 v0.6.43 이후 변경되지 않았다. 현재 Windows 호스트에서 공용 종료 함수를 별도로 측정한 두 실행은 약 1,933ms와 2,108ms가 걸렸으며, 자식의 1초 marker가 먼저 기록됐다. 이것은 테스트가 요구하는 시점 이전에 취소되지 않았다는 관측이며, 실패를 성공으로 취급하지 않았다. 종료 코드나 시간 조건을 변경하여 검사를 우회하지 않았다.

로컬 상세 로그는 `output/release-0.6.44/`에 보관한다. 배포에는 이 여섯 검증 실패가 남아 있다.
