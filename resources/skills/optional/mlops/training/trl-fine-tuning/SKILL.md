---
name: fine-tuning-with-trl
description: "Private Agent에서 trl-fine-tuning 관련 작업을 돕는 선택 스킬입니다."
version: 1.0.0
author: Orchestra Research
license: MIT
dependencies: [trl, transformers, datasets, peft, accelerate, torch]
platforms: [linux, macos, windows]
metadata:
  private:
    tags: [Post-Training, TRL, Reinforcement Learning, Fine-Tuning, SFT, DPO, PPO, GRPO, RLHF, Preference Alignment, HuggingFace]
---

# mlops/training/trl-fine-tuning

이 파일은 Private Agent의 선택 스킬 정의입니다. 스킬 loader는 이 파일의 frontmatter와 본문을 읽어 사용자의 요청이 해당 작업과 맞는지 판단합니다.

## 사용 범위

- `mlops/training/trl-fine-tuning`와 관련된 요청을 처리할 때 사용합니다.
- 스킬 내부에 script나 reference가 있으면 먼저 해당 파일을 확인하고 재사용합니다.
- 사용자가 다른 도구나 provider를 명시하면 그 지시를 우선합니다.

## 포함 자료

스크립트:

- `optional-skills/mlops/training/trl-fine-tuning/templates/basic_grpo_training.py`

참조 문서:

- `optional-skills/mlops/training/trl-fine-tuning/references/dpo-variants.md`
- `optional-skills/mlops/training/trl-fine-tuning/references/grpo-training.md`
- `optional-skills/mlops/training/trl-fine-tuning/references/online-rl.md`
- `optional-skills/mlops/training/trl-fine-tuning/references/reward-modeling.md`
- `optional-skills/mlops/training/trl-fine-tuning/references/sft-training.md`

## 작업 원칙

- 저장소의 현재 구조와 설정 방식을 따릅니다.
- secret은 코드나 문서에 쓰지 않고 사용자 환경의 안전한 위치를 사용합니다.
- 결과물을 만들거나 수정한 뒤에는 실행 가능한 검증 명령을 남깁니다.
- 이 스킬은 project-shipped content이므로 경로 변경 시 catalog와 문서도 함께 갱신합니다.
