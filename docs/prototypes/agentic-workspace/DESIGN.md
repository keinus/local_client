---
name: "개인 기록 · Agentic"
description: "대화 옆에서 변경 코드와 Wiki 원문을 검토하는 작업 공간의 밝은 테마와 어두운 테마."
colors:
  primary: "#4054c2"
  primary-foreground: "#ffffff"
  hover: "#3244aa"
  selected: "#dfe5ff"
  selected-text: "#2d419d"
  soft: "#eef1fc"
  secondary: "#e8edfc"
  secondary-foreground: "#354991"
  marker: "#ffedb9"
  ring: "#5266d8"
  background: "#ffffff"
  sidebar: "#f4f5f9"
  panel: "#fafbfd"
  card: "#ffffff"
  foreground: "#1d2130"
  body: "#303544"
  muted-foreground: "#5e6679"
  border: "#e2e5ed"
  input: "#c5cad8"
  warning: "#8c500b"
  destructive: "#b33650"
  added: "#175d9c"
  removed: "#b13754"
  plus-row: "#e5f2ff"
  minus-row: "#fdebf0"
  primary-dark: "#a6b6ff"
  primary-foreground-dark: "#151e40"
  hover-dark: "#bdc9ff"
  selected-dark: "#303858"
  selected-text-dark: "#c4cfff"
  soft-dark: "#282d40"
  secondary-dark: "#303652"
  secondary-foreground-dark: "#c5d0ff"
  marker-dark: "#544323"
  ring-dark: "#8fa3ff"
  background-dark: "#191a20"
  sidebar-dark: "#121318"
  panel-dark: "#16171d"
  card-dark: "#22242d"
  foreground-dark: "#f1f2f7"
  body-dark: "#d9dce6"
  muted-foreground-dark: "#a6adbf"
  border-dark: "#30323d"
  input-dark: "#484b5c"
  warning-dark: "#f4bf73"
  destructive-dark: "#ff9aa8"
  added-dark: "#8dccff"
  removed-dark: "#ffa0b4"
  plus-row-dark: "#1c334a"
  minus-row-dark: "#412532"
typography:
  headline:
    fontFamily: "Pretendard, Malgun Gothic, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 690
    lineHeight: 1.45
    letterSpacing: "-0.024em"
  wiki:
    fontFamily: "Pretendard, Malgun Gothic, sans-serif"
    fontSize: "1.4rem"
    fontWeight: 690
    lineHeight: 1.45
    letterSpacing: "-0.024em"
  title:
    fontFamily: "Pretendard, Malgun Gothic, sans-serif"
    fontSize: "1rem"
    fontWeight: 650
    lineHeight: 1.5
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Pretendard, Malgun Gothic, sans-serif"
    fontSize: "1rem"
    fontWeight: 440
    lineHeight: 1.75
    letterSpacing: "-0.01em"
  source:
    fontFamily: "Pretendard, Malgun Gothic, sans-serif"
    fontSize: "0.94rem"
    fontWeight: 450
    lineHeight: 1.8
  label:
    fontFamily: "Pretendard, Malgun Gothic, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 580
    lineHeight: 1.5
  code:
    fontFamily: "Cascadia Mono, Consolas, monospace"
    fontSize: "0.8rem"
    fontWeight: 400
    lineHeight: 1.9
rounded:
  citation: "5px"
  control: "0.55rem"
  send: "11px"
  diff: "12px"
  composer: "17px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 10px"
  button-primary-dark:
    backgroundColor: "{colors.primary-dark}"
    textColor: "{colors.primary-foreground-dark}"
  button-primary-hover:
    backgroundColor: "{colors.hover}"
  button-primary-hover-dark:
    backgroundColor: "{colors.hover-dark}"
  button-outline:
    backgroundColor: "{colors.background}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 10px"
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.secondary-foreground}"
    height: "28px"
  button-ghost:
    textColor: "{colors.muted-foreground}"
    height: "31px"
    padding: "0 6px 0 3px"
  button-link:
    textColor: "{colors.primary}"
    height: "28px"
    padding: "0"
  thread-current:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.selected-text}"
    height: "39px"
    rounded: "{rounded.control}"
  thread-current-dark:
    backgroundColor: "{colors.selected-dark}"
    textColor: "{colors.selected-text-dark}"
  input-search:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.control}"
    height: "38px"
  input-composer:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.composer}"
    padding: "3px"
  button-send:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.send}"
    size: "35px"
  citation:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.primary}"
    size: "21px"
    rounded: "{rounded.citation}"
  citation-selected:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
  citation-selected-dark:
    backgroundColor: "{colors.primary-dark}"
    textColor: "{colors.primary-foreground-dark}"
  diff:
    backgroundColor: "{colors.background}"
    rounded: "{rounded.diff}"
    typography: "{typography.code}"
  quote:
    backgroundColor: "{colors.marker}"
    textColor: "{colors.foreground}"
    padding: "2px"
  quote-dark:
    backgroundColor: "{colors.marker-dark}"
    textColor: "{colors.foreground-dark}"
---

# Design System: 개인 기록 · Agentic

## Overview

**Creative North Star: "서울의 지하철 환승 안내"**

대화에서 검토할 대상을 찾는 법은 환승 안내를 읽는 방식과 닮았다. 짧은 세로선이 작업 순서를 잇고, 단계 끝의 화살표가 해당 파일이나 검사 결과로 안내한다.

한글 설명을 읽다가 파일명이나 출처 번호를 누르면 검토 영역에 해당 내용이 열린다. 밝은 화면과 어두운 화면에서 위치와 선택 표시를 유지한다.

**Key Characteristics:**

- 오른쪽에 모은 질문과 왼쪽에 정렬한 답변
- 상태 아이콘과 짧은 동작 설명을 묶은 작업 단계
- 대화와 검토 영역에서 함께 강조되는 출처 번호

## Colors

기본 토큰은 밝은 테마에 쓴다. 어두운 테마에서는 같은 이름에 `-dark`가 붙은 색으로 바꾼다. 첫 방문에는 시스템 테마를 따르고 이후에는 사용자가 선택한 테마를 우선한다.

- **강조** 새 대화, 전송, 선택한 출처 번호에는 잉크 블루를 채운다. 어두운 테마에서는 밝은 페리윙클 블루 바탕에 짙은 남색 글자를 쓴다.
- **선택** 현재 대화는 푸른 회색으로 표시한다. 파일과 자료는 선택한 행을 옅게 채우고, 원문의 인용 구절에는 따뜻한 노란색을 쓴다.
- **바탕** 흰색 또는 차콜색 본문 양옆에 명도가 조금 다른 목록과 검토 영역을 둔다. 시간과 경로는 본문보다 옅게 쓴다.

**The State Rule.** 승인 대기와 실패는 아이콘과 문구를 함께 바꾼다. 코드의 추가는 하늘색과 + 기호로, 삭제는 로즈색과 − 기호로 구분한다.

## Typography

Pretendard로 한글을 어절 단위로 줄바꿈한다. 답변은 넉넉한 행간으로 읽히게 하고, 결론과 Wiki 제목은 크기와 굵기로 구분한다. 파일 참조와 코드에는 Cascadia Mono 또는 Consolas를 쓴다. 시간과 증감 수에는 폭이 일정한 숫자를 쓴다.

## Layout

대화와 하단 입력창은 중심선과 최대 너비(750px)를 공유한다. 큰 화면(1800px 이상)에서는 둘 다 810px까지 넓어진다. 대화와 검토 영역은 따로 스크롤한다.

| 창 너비 | 기본 배치 |
| --- | --- |
| 1160px 이상 | 왼쪽 프로젝트 목록, 가운데 대화, 오른쪽 검토 |
| 920px 이상 1160px 미만 | 대화와 검토를 나란히 두고 목록은 왼쪽에서 연다. |
| 920px 미만 | 대화를 유지하면서 목록과 검토 중 하나를 옆에서 연다. |

좁은 화면(650px 이하)에서는 상단에 대화 제목과 도구를 남기고 본문 좌우 여백을 줄인다(17px).

## Elevation & Depth

고정 영역은 배경 명도와 얇은 경계선(1px)으로 나눈다. 드롭다운에는 옅은 그림자를 쓴다. 입력창에 초점이 오면 테두리 색을 바꾸고 바깥쪽에 연한 파란색 선을 더한다.

## Shapes

출처 번호는 모서리를 살짝 둥글게 다듬은 정사각형이다. 코드 비교와 입력창은 너비에 맞춰 모서리를 더 둥글게 한다. 질문은 오른쪽 아래 모서리만 좁게 접어 발화 방향을 표시한다.

## Components

- **버튼** 승인과 저장은 색을 채우고 편집과 취소는 테두리로 구분한다. 키보드로 이동하면 초점선(2px)이 보인다.
- **작업 단계** 선 아이콘과 짧은 설명을 한 버튼으로 묶는다. 선택하면 연결된 검토 내용이 아래에서 살짝 올라온다(3px, 180ms). 동작 줄이기 설정에서는 전환을 생략한다.
- **검토 탭** 현재 탭에는 굵은 글씨와 밑줄(2px)을 쓴다. 변경과 검증, 출처의 개수는 탭 이름 바로 옆에 둔다.
- **코드 비교** 파일별 증감을 오른쪽에 맞춘다. 좁은 비교 영역에서는 줄 번호 한 열만 남기고, 확대하면 변경 전후 번호를 모두 보여 준다.
- **Wiki** 문단 끝 번호와 원문 목록의 번호를 맞춘다. 선택한 구절은 줄마다 배경색이 이어지도록 강조한다.
- **입력창** 요청 아래에 첨부, 모델, 권한을 모은다. 응답 중에는 전송 버튼 자리에 중지 버튼이 나타난다.

## Do's and Don'ts

- **Do** 선택한 문단의 출처 번호를 목록에서도 강조하고, 원문 앞뒤를 함께 보여 준다.
- **Do** 긴 코드가 줄바꿈돼도 줄 번호와 증감 부호는 각 열에 맞춘다.
- **Don't** 검토 탭을 대화 상단에 한 번 더 배치하지 않는다.
- **Don't** 생략한 검사에 통과 표시를 붙이지 않는다.
