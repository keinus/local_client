# Wiki Materialize Markdown 재구성 설계

## 배경

현재 `LLM으로 Wiki 생성`은 LLM이 제목, 요약, 태그와 섹션 경계만 반환하고 애플리케이션이 Raw Source 블록을 그대로 조립한다. 이 방식은 원문 보존에는 강하지만, 일반 텍스트를 검색하기 좋은 Markdown 문서로 요약·재구성하지 못한다. 변경 검토 화면도 제안 본문을 `<pre>`로 표시해 유효한 Markdown을 렌더링하지 않으며, 실제 materialize 경로에서는 초안 본문을 편집할 수 없다.

Raw Source는 revision과 content hash로 별도 보존되므로 Wiki가 원문을 byte-for-byte 복제할 필요는 없다. Wiki는 RAG 검색용 정리 지식으로 동작해야 하며, 읽기 좋은 Markdown 재구성과 주요 내용 보존을 함께 만족해야 한다.

## 목표

- Raw Source 하나에서 Wiki 문서 하나만 생성하거나 갱신한다.
- LLM이 제목, 요약, 태그와 완성된 `bodyMarkdown`을 생성한다.
- 산문은 요약·통합·재배치할 수 있지만 주요 사실과 검색에 필요한 정확한 값은 보존한다.
- 수치, 날짜, 고유명사, 제품명, ID, 버전, URL, 파일 경로, 명령, 코드, 설정값, 표 셀, 조건, 예외, 부정 표현, 결정 사항의 손실을 검사한다.
- coverage 누락이 남아도 Wiki 초안을 생성하고 사용자에게 누락 내용을 알린다.
- 탐색 메뉴, 광고, 완전 중복처럼 허용된 제외 항목은 자동으로 제거하고 사용자에게 제외 내용과 사유를 알린다.
- Wiki 초안은 자동 적용하지 않는다. 사용자가 제목, 요약, 태그와 Markdown 본문을 검토·편집한 뒤 `반영` 버튼으로 생성 또는 전체 교체한다.
- 기존 Wiki 갱신 시 별도 사용자 영역을 합치지 않고 검토된 초안으로 문서 전체를 교체한다.

## 비목표

- 하나의 Raw Source를 여러 Wiki 문서로 분할하지 않는다.
- Raw Source 본문, revision, hash를 materialize 과정에서 변경하지 않는다.
- coverage 경고만으로 초안 생성이나 반영을 차단하지 않는다.
- 기존 Wiki와 새 초안의 자동 3-way 병합을 제공하지 않는다.
- LLM이 반환한 source revision, hash 또는 evidence quote를 신뢰하지 않는다. 근거 메타데이터는 애플리케이션이 현재 Raw Source에서 결합한다.

## 핵심 결정

### 의미 무손실 정리

Wiki 본문은 Raw Source의 복사본이 아니라 검색과 읽기에 적합한 파생 문서다. LLM은 문단을 합치고 순서를 재구성하며 제목, 목록, 표, 인용문, 코드 블록을 사용할 수 있다. 각 source unit은 다음 중 하나로 분류된다.

- `covered`: Wiki 본문과 활성 claim에 반영됐다.
- `missing`: 반영 근거가 없거나 정확 보존 대상이 Wiki 본문에서 사라졌다.
- `omitted`: `boilerplate`, `duplicate`, `navigation`, `advertisement`, `unrelated` 중 하나의 사유로 자동 제외됐다.

`missing`과 `omitted`는 모두 초안에 저장하고 검토 화면에서 사용자에게 알린다. 어느 상태도 단독으로 `반영`을 막지 않는다.

### 정확 보존 대상

기존 source block 분석에서 추출하는 `exactLiterals`를 확장해 다음 값을 보존 대상으로 사용한다.

- 백틱으로 감싼 값과 fenced code 내용
- 숫자, 백분율, 단위, 날짜와 시간
- URL, 이메일이 아닌 URI, 파일 경로
- 버전, CVE·MITRE·UUID·해시와 유사한 식별자
- 명령행과 설정 키·값
- Markdown 표의 셀 값

로컬 검증기는 LLM의 coverage 선언과 별도로 최종 `bodyMarkdown`에 정확 보존 값이 존재하는지 검사한다. 산문의 의미 동등성은 source unit과 연결된 claim 및 본문 excerpt를 이용해 검사하고, 정확 보존 값은 문자열 기준으로 검사한다.

### 사용자 검토 우선

coverage는 품질 경고이며 적용 권한을 대신하지 않는다. 구조적으로 유효한 초안은 누락 여부와 관계없이 생성한다. 사용자는 누락 목록과 제외 목록을 확인하고 본문을 직접 보완할 수 있다. 최종 반영 시 서버가 편집된 초안의 구조와 크기를 다시 검사하지만 coverage 경고 때문에 적용을 거절하지 않는다.

## LLM 응답 계약

materialize 프롬프트는 strict JSON 하나를 요구한다.

```json
{
  "title": "문서 제목",
  "summary": "검색 결과와 문서 상단에 사용할 요약",
  "tags": ["tag"],
  "bodyMarkdown": "# 문서 제목\n\n완성된 Markdown 본문",
  "claims": [
    {
      "claimId": "claim-1",
      "text": "Wiki에 반영된 주장",
      "type": "assertion",
      "confidence": 0.9,
      "status": "active",
      "sourceUnitIds": ["source-block-..."],
      "bodyExcerpt": "Wiki 본문에 실제로 존재하는 짧은 구절"
    }
  ],
  "omissions": [
    {
      "unitId": "source-block-...",
      "reason": "navigation",
      "note": "사이트 탐색 메뉴"
    }
  ]
}
```

애플리케이션이 다음 값을 소유한다.

- target path와 create/update 판단
- source identity, revision, content hash
- evidence quote, locator와 source link
- coverage 최종 상태

LLM이 target path나 여러 문서를 반환하더라도 사용하지 않는다. 기존 연결 Wiki가 있으면 그 stable path를 사용하고, 없으면 `wiki/sources/<title-slug>.md` 하나를 생성한다.

기존 연결 Wiki가 여러 개면 `type=source_summary` 또는 `wiki/sources/` 경로인 현재 primary target 하나만 갱신한다. 그 외 연결 Wiki는 이 materialize 작업에서 수정하거나 삭제하지 않는다.

## 생성 데이터 흐름

1. 현재 Raw Source와 연결된 Wiki, source block, exact literal을 읽는다.
2. 프롬프트에 source block ID와 원문 Markdown을 전달한다.
3. LLM에서 단일 문서 JSON을 받는다.
4. 응답을 파싱하고 빈 본문, 크기 초과, 잘못된 claim·omission 형태를 검사한다.
5. 로컬에서 claim을 현재 Raw Source evidence에 결합한다.
6. coverage를 계산한다.
7. `missing` unit이 있으면 현재 전체 초안과 누락 unit만 포함한 보정 요청을 한 번 수행한다.
8. 보정 결과가 구조적으로 유효하면 다시 정규화하고 coverage를 계산한다. 보정 호출 실패 또는 보정 후 누락은 원래 구조적으로 유효한 초안을 폐기하지 않는다.
9. 단일 item change set을 저장하고 renderer에 반환한다.
10. 사용자가 초안을 편집하고 `반영`을 누르면 편집된 필드와 본문을 apply 요청에 함께 전달한다.
11. main process는 편집된 본문을 기준으로 body excerpt와 exact literal coverage를 다시 계산해 최종 change set audit 정보에 기록한다. 이 재검사는 LLM을 다시 호출하지 않고 반영을 차단하지 않는다.
12. main process는 source 및 target revision 충돌, 빈 본문, 최대 크기와 안전한 path를 확인한 뒤 Wiki를 전체 교체하고 vector sync를 예약한다.

## 기존 Wiki 갱신

- 기존 source-summary Wiki가 있으면 path와 document identity를 유지한다.
- 기존 `bodyMarkdown`, title, summary, tags, claims와 evidence는 사용자가 검토한 새 초안 값으로 일괄 교체한다.
- 기존 Wiki에 있던 수동 작성 영역도 자동 보존하거나 병합하지 않는다.
- 초안 생성 이후 Raw Source나 대상 Wiki revision이 변경되면 기존 conflict 검사를 유지하고 반영을 차단한다. 사용자는 최신 상태에서 초안을 다시 생성해야 한다.

## 검토 및 편집 UI

변경 검토 화면은 단일 문서에 맞게 구성한다.

- 상단: 제목, 요약, 태그, readonly Wiki path
- 본문: Markdown textarea와 렌더링된 미리보기
- 비교: 기존 Wiki 본문은 접을 수 있는 별도 영역으로 제공
- coverage: 반영률, 누락 unit, 빠진 exact literal을 경고 색상으로 표시
- 자동 제외: 제외된 unit, 사유와 원문 preview를 정보 영역으로 표시
- 하단: `초안 거절`과 `반영`

omission 승인 checkbox와 문서 포함 checkbox는 제거한다. 문서가 하나뿐이므로 선택 적용을 지원하지 않는다. `반영`은 편집된 초안을 apply 요청으로 전달하며 coverage가 `incomplete` 또는 `omitted`여도 활성 상태를 유지한다. conflict, 빈 본문 또는 크기 초과일 때만 비활성화하거나 서버 오류를 표시한다.

Markdown 미리보기는 `ChatMarkdownViewer.renderMarkdown`을 사용해 Wiki 본문과 동일한 보안·링크·코드 렌더링 규칙을 적용한다. textarea 입력 시 기존 renderer lifecycle을 지키면서 미리보기를 갱신한다.

## 오류 처리

다음 오류는 초안 생성을 차단한다.

- upstream URL 또는 model 누락
- LLM 요청 실패·취소·timeout
- JSON 파싱 실패
- 제목 또는 `bodyMarkdown` 누락
- Wiki 최대 크기 초과
- 안전하지 않은 target path
- 현재 Raw Source가 호출 도중 변경됨

다음 상태는 초안을 생성하고 경고만 표시한다.

- 보정 후에도 source unit 누락
- exact literal 누락
- 허용 사유에 따른 자동 제외
- 보정 호출만 실패했지만 최초 초안은 구조적으로 유효함

다음 오류는 반영을 차단한다.

- 초안 생성 후 Raw Source revision/hash 변경
- 초안 생성 후 대상 Wiki revision/hash 변경
- 사용자가 본문을 비움
- 편집된 본문이 Wiki 최대 크기를 초과함
- evidence가 현재 Raw Source와 일치하지 않음

## 테스트 전략

### Store와 LLM 계약

- plain text Source가 제목, 목록과 표를 포함한 LLM `bodyMarkdown`으로 저장되는지 검사한다.
- LLM 본문이 무시되지 않고 change set item에 그대로 들어가는지 검사한다.
- 응답에 여러 문서나 path가 있어도 stable 단일 target만 생성하는지 검사한다.
- 누락 없는 coverage가 `complete`가 되는지 검사한다.
- 보정 호출이 최대 한 번만 수행되는지 검사한다.
- 보정 후 누락이 남아도 `incomplete` change set이 생성되는지 검사한다.
- 허용된 omission이 자동으로 `omitted`가 되고 apply를 차단하지 않는지 검사한다.
- 수치, ID, URL, 명령, 코드와 표 셀 누락이 `literalMissing`에 기록되는지 검사한다.
- 기존 Wiki 갱신 시 이전 수동 본문이 남지 않고 전체 교체되는지 검사한다.

### Apply와 IPC

- 편집된 title, summary, tags, `bodyMarkdown`이 apply 요청에서 원자적으로 반영되는지 검사한다.
- coverage가 `incomplete`여도 편집된 초안을 적용할 수 있는지 검사한다.
- omission 승인 ID 없이도 적용할 수 있는지 검사한다.
- source 또는 target conflict, 빈 본문과 크기 초과는 계속 차단되는지 검사한다.
- materialize, apply, cancel IPC payload 크기와 타입 제한을 검사한다.

### Renderer

- 단일 초안 editor와 Markdown preview가 표시되는지 검사한다.
- preview가 공용 Markdown renderer를 사용하고 script와 inline event handler를 실행하지 않는지 검사한다.
- 누락·exact literal·자동 제외 경고가 각각 표시되는지 검사한다.
- coverage 때문에 `반영` 버튼이 비활성화되지 않는지 검사한다.
- omission 승인 checkbox와 문서 선택 checkbox가 제거되는지 검사한다.
- 사용자가 편집한 값을 `반영` 요청에 전달하는지 검사한다.

### 회귀 검증

- `npm run smoke:wiki-materialize`
- `npm run smoke:knowledge-wiki-ui`
- `npm run smoke:markdown-security`
- `npm run smoke:wiki-lifecycle`
- `npm run smoke:ipc-contract`

## 문서 변경

`README.md`와 `manual.md`에서 materialize를 다음과 같이 설명한다.

- 원본당 하나의 RAG용 Wiki 초안을 생성한다.
- LLM이 주요 내용을 보존하면서 Markdown으로 요약·재구성한다.
- coverage 누락과 자동 제외는 경고로 제공되며 사용자가 본문을 편집할 수 있다.
- 사용자가 `반영`을 눌러야 Wiki가 생성되거나 전체 교체된다.
- Raw Source는 변경되지 않고 별도 revision으로 유지된다.

## 완료 기준

- 일반 텍스트 Raw Source가 LLM이 작성한 구조화된 Markdown 초안으로 나타난다.
- 하나의 Raw Source에서 change set item이 정확히 하나 생성된다.
- 주요 내용과 exact literal 누락을 검토 화면에서 확인할 수 있다.
- 누락 또는 자동 제외가 있어도 사용자가 편집 후 반영할 수 있다.
- 기존 Wiki는 검토된 초안으로 전체 교체된다.
- 적용 전에는 Wiki와 vector index가 변경되지 않는다.
- 관련 스모크 테스트가 모두 통과한다.
