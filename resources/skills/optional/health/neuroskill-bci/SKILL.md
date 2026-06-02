---
name: neuroskill-bci
description: "Private Agent에서 neuroskill-bci 관련 작업을 돕는 선택 스킬입니다."
  Connect to a running NeuroSkill instance and incorporate the user's real-time
  cognitive and emotional state (focus, relaxation, mood, cognitive load, drowsiness,
  heart rate, HRV, sleep staging, and 40+ derived EXG scores) into responses.
  Requires a BCI wearable (Muse 2/S or OpenBCI) and the NeuroSkill desktop app
  running locally.
platforms: [linux, macos, windows]
version: 1.0.0
author: Private Agent + Nous Research
license: MIT
metadata:
  private:
    tags: [BCI, neurofeedback, health, focus, EEG, cognitive-state, biometrics, neuroskill]
    category: health
    related_skills: []
---

# health/neuroskill-bci

이 파일은 Private Agent의 선택 스킬 정의입니다. 스킬 loader는 이 파일의 frontmatter와 본문을 읽어 사용자의 요청이 해당 작업과 맞는지 판단합니다.

## 사용 범위

- `health/neuroskill-bci`와 관련된 요청을 처리할 때 사용합니다.
- 스킬 내부에 script나 reference가 있으면 먼저 해당 파일을 확인하고 재사용합니다.
- 사용자가 다른 도구나 provider를 명시하면 그 지시를 우선합니다.

## 포함 자료

스크립트:

- 없음

참조 문서:

- `optional-skills/health/neuroskill-bci/references/api.md`
- `optional-skills/health/neuroskill-bci/references/metrics.md`
- `optional-skills/health/neuroskill-bci/references/protocols.md`

## 작업 원칙

- 저장소의 현재 구조와 설정 방식을 따릅니다.
- secret은 코드나 문서에 쓰지 않고 사용자 환경의 안전한 위치를 사용합니다.
- 결과물을 만들거나 수정한 뒤에는 실행 가능한 검증 명령을 남깁니다.
- 이 스킬은 project-shipped content이므로 경로 변경 시 catalog와 문서도 함께 갱신합니다.
