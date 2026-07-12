# Chat · Knowledge · Agentic UI prototype

이 폴더는 실제 제품 코드를 변경하지 않고 세 화면의 개선된 정보 구조와 상호작용을 검토하기 위한 독립 프로토타입입니다.

## 실행

PowerShell에서 저장소 루트를 기준으로 실행합니다.

```powershell
python -m http.server 4173 --directory .\docs\prototypes\chat-kb-agentic
```

브라우저에서 `http://127.0.0.1:4173/`을 엽니다. 별도 빌드와 외부 의존성은 없습니다.

## 확인할 흐름

- Chat: 대화 선택, RAG 모드 전환, 세부 설정, 출처 상세, 샘플 메시지 전송
- Knowledge: Wiki/Raw 전환, 문서 검색·선택, 관련 문서, 유지보수 메뉴
- Agentic: 맥락 섹션 접기/펼치기, 실행 선택, 승인/거절, 최신 기록으로 이동
- Responsive: 760px 이하에서 메뉴 열기/닫기와 단일 열 재배치

## 범위

- `index.html`, `styles.css`, `app.js`만으로 동작하는 프런트엔드 시뮬레이션입니다.
- `window.appApi`나 실제 저장소 데이터, 모델, Wiki 인덱스, Agentic 런타임은 호출하지 않습니다.
- `concepts/`의 이미지는 현재 화면을 참고해 만든 시각 방향이며, 최종 UI는 코드 기반입니다.
