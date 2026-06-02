---
name: powerpoint
description: "Private Agent에서 powerpoint 관련 작업을 돕는 번들 스킬입니다."
license: Proprietary. LICENSE.txt has complete terms
platforms: [linux, macos, windows]
---

# productivity/powerpoint

이 파일은 Private Agent의 번들 스킬 정의입니다. 스킬 loader는 이 파일의 frontmatter와 본문을 읽어 사용자의 요청이 해당 작업과 맞는지 판단합니다.

## 사용 범위

- `productivity/powerpoint`와 관련된 요청을 처리할 때 사용합니다.
- 스킬 내부에 script나 reference가 있으면 먼저 해당 파일을 확인하고 재사용합니다.
- 사용자가 다른 도구나 provider를 명시하면 그 지시를 우선합니다.

## 포함 자료

스크립트:

- `skills/productivity/powerpoint/scripts/__init__.py`
- `skills/productivity/powerpoint/scripts/add_slide.py`
- `skills/productivity/powerpoint/scripts/clean.py`
- `skills/productivity/powerpoint/scripts/office/helpers/__init__.py`
- `skills/productivity/powerpoint/scripts/office/helpers/merge_runs.py`
- `skills/productivity/powerpoint/scripts/office/helpers/simplify_redlines.py`
- `skills/productivity/powerpoint/scripts/office/pack.py`

참조 문서:

- `skills/productivity/powerpoint/editing.md`
- `skills/productivity/powerpoint/pptxgenjs.md`

## 작업 원칙

- 저장소의 현재 구조와 설정 방식을 따릅니다.
- secret은 코드나 문서에 쓰지 않고 사용자 환경의 안전한 위치를 사용합니다.
- 결과물을 만들거나 수정한 뒤에는 실행 가능한 검증 명령을 남깁니다.
- 이 스킬은 project-shipped content이므로 경로 변경 시 catalog와 문서도 함께 갱신합니다.
