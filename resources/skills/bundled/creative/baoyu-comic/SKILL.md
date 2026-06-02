---
name: baoyu-comic
description: "Private Agent에서 baoyu-comic 관련 작업을 돕는 번들 스킬입니다."
version: 1.56.1
author: 宝玉 (JimLiu)
license: MIT
platforms: [linux, macos, windows]
metadata:
  private:
    tags: [comic, knowledge-comic, creative, image-generation]
    homepage: https://github.com/JimLiu/baoyu-skills#baoyu-comic
---

# creative/baoyu-comic

이 파일은 Private Agent의 번들 스킬 정의입니다. 스킬 loader는 이 파일의 frontmatter와 본문을 읽어 사용자의 요청이 해당 작업과 맞는지 판단합니다.

## 사용 범위

- `creative/baoyu-comic`와 관련된 요청을 처리할 때 사용합니다.
- 스킬 내부에 script나 reference가 있으면 먼저 해당 파일을 확인하고 재사용합니다.
- 사용자가 다른 도구나 provider를 명시하면 그 지시를 우선합니다.

## 포함 자료

스크립트:

- 없음

참조 문서:

- `skills/creative/baoyu-comic/PORT_NOTES.md`
- `skills/creative/baoyu-comic/references/analysis-framework.md`
- `skills/creative/baoyu-comic/references/art-styles/chalk.md`
- `skills/creative/baoyu-comic/references/art-styles/ink-brush.md`
- `skills/creative/baoyu-comic/references/art-styles/ligne-claire.md`
- `skills/creative/baoyu-comic/references/art-styles/manga.md`
- `skills/creative/baoyu-comic/references/art-styles/minimalist.md`
- `skills/creative/baoyu-comic/references/art-styles/realistic.md`
- `skills/creative/baoyu-comic/references/auto-selection.md`
- `skills/creative/baoyu-comic/references/base-prompt.md`
- `skills/creative/baoyu-comic/references/character-template.md`
- `skills/creative/baoyu-comic/references/layouts/cinematic.md`
- `skills/creative/baoyu-comic/references/layouts/dense.md`
- `skills/creative/baoyu-comic/references/layouts/four-panel.md`
- `skills/creative/baoyu-comic/references/layouts/mixed.md`
- `skills/creative/baoyu-comic/references/layouts/splash.md`
- `skills/creative/baoyu-comic/references/layouts/standard.md`
- `skills/creative/baoyu-comic/references/layouts/webtoon.md`
- `skills/creative/baoyu-comic/references/ohmsha-guide.md`
- `skills/creative/baoyu-comic/references/partial-workflows.md`
- 그 밖에 14개 항목

## 작업 원칙

- 저장소의 현재 구조와 설정 방식을 따릅니다.
- secret은 코드나 문서에 쓰지 않고 사용자 환경의 안전한 위치를 사용합니다.
- 결과물을 만들거나 수정한 뒤에는 실행 가능한 검증 명령을 남깁니다.
- 이 스킬은 project-shipped content이므로 경로 변경 시 catalog와 문서도 함께 갱신합니다.
