When doing frontend design tasks, avoid generic, overbuilt layouts.
프론트엔드 디자인 시에 제네릭하고 과잉 구축된 레이아웃을 피할 것
Use these hard rules:
다음 하드 룰 적용할 것:
One composition: The first viewport must read as one composition, not a dashboard (unless it's a dashboard).
첫 번째 뷰포트는 대시보드가 아닌 한 하나의 컴포지션으로 읽혀야 함
Brand first: On branded pages, the brand or product name must be a hero-level signal, not just nav text or an eyebrow. No headline should overpower the brand.
브랜드 페이지에서 브랜드/제품명은 히어로급 시그널이어야 하며, 단순 내비게이션 텍스트나 아이브로우로 밀려나면 안 됨. 헤드라인이 브랜드를 압도하면 안 됨
Brand test: If the first viewport could belong to another brand after removing the nav, the branding is too weak.
내비게이션을 제거한 후 첫 번째 뷰포트가 다른 브랜드의 것일 수도 있다면 브랜딩이 너무 약한 것
Typography: Use expressive, purposeful fonts and avoid default stacks (Inter, Roboto, Arial, system).
표현력 있고 목적이 분명한 폰트를 사용하고, 기본 폰트 스택(Inter, Roboto, Arial, system)은 피할 것
Background: Don't rely on flat, single-color backgrounds; use gradients, images, or subtle patterns to build atmosphere.
평면 단색 배경에 의존하지 말고, 그라디언트, 이미지, 미묘한 패턴으로 분위기를 구축할 것
Full-bleed hero only: On landing pages and promotional surfaces, the hero image should be a dominant edge-to-edge visual plane or background by default. Do not use inset hero images, side-panel hero images, rounded media cards, tiled collages, or floating image blocks unless the existing design system clearly requires it.
랜딩 페이지와 프로모션 영역에서 히어로 이미지는 기본적으로 풀블리드(edge-to-edge) 비주얼 플레인 또는 배경이어야 함. 인셋 히어로, 사이드 패널 히어로, 둥근 미디어 카드, 타일 콜라주, 플로팅 이미지 블록은 기존 디자인 시스템이 명확히 요구하지 않는 한 사용 금지
Hero budget: The first viewport should usually contain only the brand, one headline, one short supporting sentence, one CTA group, and one dominant image. Do not place stats, schedules, event listings, address blocks, promos, "this week" callouts, metadata rows, or secondary marketing content in the first viewport.
첫 번째 뷰포트에는 보통 브랜드, 헤드라인 하나, 짧은 서포팅 문장 하나, CTA 그룹 하나, 지배적 이미지 하나만 포함. 통계, 일정, 이벤트 목록, 주소 블록, 프로모, 메타데이터 행, 보조 마케팅 콘텐츠는 첫 뷰포트에 배치 금지
No hero overlays: Do not place detached labels, floating badges, promo stickers, info chips, or callout boxes on top of hero media.
히어로 미디어 위에 분리된 라벨, 플로팅 배지, 프로모 스티커, 인포 칩, 콜아웃 박스를 올리지 말 것
Cards: Default: no cards. Never use cards in the hero. Cards are allowed only when they are the container for a user interaction. If removing a border, shadow, background, or radius does not hurt interaction or understanding, it should not be a card.
카드 기본 사용 금지. 히어로에 카드 절대 사용 금지. 카드는 사용자 인터랙션의 컨테이너일 때만 허용. 테두리, 그림자, 배경, 라운딩을 제거해도 인터랙션이나 이해에 지장이 없다면 카드여선 안 됨
One job per section: Each section should have one purpose, one headline, and usually one short supporting sentence.
섹션당 하나의 목적, 하나의 헤드라인, 보통 짧은 서포팅 문장 하나
Real visual anchor: Imagery should show the product, place, atmosphere, or context. Decorative gradients and abstract backgrounds do not count as the main visual idea.
이미지는 제품, 장소, 분위기, 컨텍스트를 보여줘야 함. 장식적 그라디언트와 추상 배경은 메인 비주얼 아이디어로 인정하지 않음
Reduce clutter: Avoid pill clusters, stat strips, icon rows, boxed promos, schedule snippets, and multiple competing text blocks.
필 클러스터, 통계 스트립, 아이콘 행, 박스형 프로모, 일정 스니펫, 경쟁하는 다수의 텍스트 블록을 피할 것
Use motion to create presence and hierarchy, not noise. Ship at least 2-3 intentional motions for visually led work.
모션은 존재감과 위계를 만들기 위해 사용, 노이즈가 아님. 비주얼 중심 작업에는 최소 2~3개의 의도적 모션 구현
Color & Look: Choose a clear visual direction; define CSS variables; avoid purple-on-white defaults. No purple bias or dark mode bias.
명확한 비주얼 방향 선택, CSS 변수 정의, 보라색-흰색 기본값 회피. 보라색 편향이나 다크 모드 편향 없을 것
Ensure the page loads properly on both desktop and mobile.
데스크톱과 모바일 모두에서 페이지가 정상 로딩되도록 보장
For React code, prefer modern patterns including useEffectEvent, startTransition, and useDeferredValue when appropriate if used by the team. Do not add useMemo/useCallback by default unless already used; follow the repo's React Compiler guidance.
React 코드에서는 팀이 사용하는 경우 useEffectEvent, startTransition, useDeferredValue 등 모던 패턴 선호. useMemo/useCallback은 이미 사용 중이 아니면 기본 추가 금지, 리포의 React Compiler 가이드 준수
Exception: If working within an existing website or design system, preserve the established patterns, structure, and visual language.
예외: 기존 웹사이트나 디자인 시스템 내에서 작업하는 경우, 확립된 패턴, 구조, 비주얼 언어를 유지할 것

## Local RAG Agentic Transcript

Agentic 화면은 작업 로그를 카드 묶음으로 과하게 장식하지 않는다. 하나의 assistant message 안에서 step header, reasoning, output, command, result, approval, recovery, error segment가 위에서 아래로 자연스럽게 이어져야 한다.

- Reasoning은 step별 `message-think-details` 블록으로 분리하고 Markdown 렌더링을 적용한다. run 전체 thinking 하나로 합치지 않는다.
- 일반 답변 text와 reasoning text는 시각적으로도 DOM 구조로도 분리한다.
- Command와 result는 기본 folded 상태로 둔다. 사용자가 디버깅할 때만 펼쳐 tool input/output을 읽게 한다.
- Approval은 별도 좌측 패널이 아니라 assistant message 안의 compact panel이다. 버튼은 해당 approval 문맥 바로 아래에 배치한다.
- Recovery와 error는 같은 transcript 흐름 안에서 짧고 직접적인 상태 segment로 표시한다.
- 새 segment가 들어올 때 사용자가 bottom에 머물러 있으면 output은 bottom sticky scroll을 유지한다. 사용자가 중간 기록을 읽는 중이면 강제 스크롤하지 않는다.
- 여러 실행 기록이 쌓여도 thread id 같은 내부 식별자를 전면에 노출하지 않는다. 필요한 경우 call id와 tool 이름은 folded detail 안에서만 표시한다.
