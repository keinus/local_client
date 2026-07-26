# Admin Vector Queue Progress Design

## Goal

Admin의 Semantic Vector `Queue` 카드에서 전체 queue 수와 임베딩 write가 끝나 finalize를 기다리는 수를 함께 표시한다. `finalize_pending`은 완전 완료가 아니라 staged 상태이므로 화면에서도 `staged`로 표현한다.

## Display

- 기본 형식: `<total> / <staged>`
- 보조 설명: `total / staged · <failed> failed`
- 예시: `11,269 / 4,128`
- queue가 비어 있으면 `0 / 0`

명시적 vector drain job이 실행 중이면 job progress의 최신 `staged` 값을 우선 사용하고, 그렇지 않으면 SQLite에 저장된 durable staged 수를 사용한다. 전체 수는 `vector_sync_queue`의 durable row count를 사용한다.

## Data Flow

1. `vectorQueueSummary()`가 각 queue row의 `finalize_pending` 값을 읽어 `staged` 수를 집계한다.
2. 기존 `wikiStats.vectorQueue` 응답에 `staged`를 추가한다.
3. Admin renderer는 durable `staged`를 기본값으로 사용하고 active drain progress가 있으면 최신 값으로 대체한다.
4. Queue 카드의 주 값은 `total / staged`로 렌더링한다.

기존 IPC를 추가하거나 queue 처리 동작을 변경하지 않는다.

## Semantics

- `total`: 아직 `vector_sync_queue`에 남아 있는 전체 row 수
- `staged`: 임베딩/vector write 후 `finalize_pending=1`인 row 수
- `failed`: 기존 vector failure 수

`staged`는 검색 가능한 최종 완료 수로 해석하지 않는다. LanceDB finalize와 SQLite commit이 끝나야 queue row가 제거되고 문서가 `synced`가 된다.

## Verification

- durable finalize marker가 있는 fixture에서 `wikiStats.vectorQueue.staged`가 정확한지 검증한다.
- Admin renderer smoke에서 Queue 카드가 `total / staged`와 의미 설명을 렌더링하는지 검증한다.
- 관련 vector queue smoke와 Admin UI smoke를 실행한다.
