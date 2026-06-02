---
name: baoyu-infographic
description: "Private Agent에서 baoyu-infographic 관련 작업을 돕는 번들 스킬입니다."
version: 1.56.1
author: 宝玉 (JimLiu)
license: MIT
platforms: [linux, macos, windows]
metadata:
  private:
    tags: [infographic, visual-summary, creative, image-generation]
    homepage: https://github.com/JimLiu/baoyu-skills#baoyu-infographic
---

# creative/baoyu-infographic

이 파일은 Private Agent의 번들 스킬 정의입니다. 스킬 loader는 이 파일의 frontmatter와 본문을 읽어 사용자의 요청이 해당 작업과 맞는지 판단합니다.

## 사용 범위

- `creative/baoyu-infographic`와 관련된 요청을 처리할 때 사용합니다.
- 스킬 내부에 script나 reference가 있으면 먼저 해당 파일을 확인하고 재사용합니다.
- 사용자가 다른 도구나 provider를 명시하면 그 지시를 우선합니다.

## 포함 자료

스크립트:

- 없음

참조 문서:

- `skills/creative/baoyu-infographic/PORT_NOTES.md`
- `skills/creative/baoyu-infographic/references/analysis-framework.md`
- `skills/creative/baoyu-infographic/references/base-prompt.md`
- `skills/creative/baoyu-infographic/references/layouts/bento-grid.md`
- `skills/creative/baoyu-infographic/references/layouts/binary-comparison.md`
- `skills/creative/baoyu-infographic/references/layouts/bridge.md`
- `skills/creative/baoyu-infographic/references/layouts/circular-flow.md`
- `skills/creative/baoyu-infographic/references/layouts/comic-strip.md`
- `skills/creative/baoyu-infographic/references/layouts/comparison-matrix.md`
- `skills/creative/baoyu-infographic/references/layouts/dashboard.md`
- `skills/creative/baoyu-infographic/references/layouts/dense-modules.md`
- `skills/creative/baoyu-infographic/references/layouts/funnel.md`
- `skills/creative/baoyu-infographic/references/layouts/hierarchical-layers.md`
- `skills/creative/baoyu-infographic/references/layouts/hub-spoke.md`
- `skills/creative/baoyu-infographic/references/layouts/iceberg.md`
- `skills/creative/baoyu-infographic/references/layouts/isometric-map.md`
- `skills/creative/baoyu-infographic/references/layouts/jigsaw.md`
- `skills/creative/baoyu-infographic/references/layouts/linear-progression.md`
- `skills/creative/baoyu-infographic/references/layouts/periodic-table.md`
- `skills/creative/baoyu-infographic/references/layouts/story-mountain.md`
- 그 밖에 26개 항목

## 작업 원칙

- 저장소의 현재 구조와 설정 방식을 따릅니다.
- secret은 코드나 문서에 쓰지 않고 사용자 환경의 안전한 위치를 사용합니다.
- 결과물을 만들거나 수정한 뒤에는 실행 가능한 검증 명령을 남깁니다.
- 이 스킬은 project-shipped content이므로 경로 변경 시 catalog와 문서도 함께 갱신합니다.
