---
name: one-three-one-rule
description: "Private Agent에서 one-three-one-rule 관련 작업을 돕는 선택 스킬입니다."
  Structured decision-making framework for technical proposals and trade-off analysis.
  When the user faces a choice between multiple approaches (architecture decisions,
  tool selection, refactoring strategies, migration paths), this skill produces a
  1-3-1 format: one clear problem statement, three distinct options with pros/cons,
  and one concrete recommendation with definition of done and implementation plan.
  Use when the user asks for a "1-3-1", says "give me options", or needs help
  choosing between competing approaches.
platforms: [linux, macos, windows]
version: 1.0.0
author: Willard Moore
license: MIT
category: communication
metadata:
  private:
    tags: [communication, decision-making, proposals, trade-offs]
---

# communication/one-three-one-rule

이 파일은 Private Agent의 선택 스킬 정의입니다. 스킬 loader는 이 파일의 frontmatter와 본문을 읽어 사용자의 요청이 해당 작업과 맞는지 판단합니다.

## 사용 범위

- `communication/one-three-one-rule`와 관련된 요청을 처리할 때 사용합니다.
- 스킬 내부에 script나 reference가 있으면 먼저 해당 파일을 확인하고 재사용합니다.
- 사용자가 다른 도구나 provider를 명시하면 그 지시를 우선합니다.

## 포함 자료

스크립트:

- 없음

참조 문서:

- 없음

## 작업 원칙

- 저장소의 현재 구조와 설정 방식을 따릅니다.
- secret은 코드나 문서에 쓰지 않고 사용자 환경의 안전한 위치를 사용합니다.
- 결과물을 만들거나 수정한 뒤에는 실행 가능한 검증 명령을 남깁니다.
- 이 스킬은 project-shipped content이므로 경로 변경 시 catalog와 문서도 함께 갱신합니다.
