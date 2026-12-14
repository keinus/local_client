# 개인 기록 · Agentic 프로토타입

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

한국어로 코딩을 맡기고, 바뀐 파일과 검증 결과를 직접 확인하는 사용자. 문서와 지식을 검색해 출처를 바탕으로 Wiki 문서도 작성한다.

## Product Purpose

프로젝트의 한 대화에서 요청을 이어가며 작업 내용을 검토한다. 코딩의 완료 기준은 실제 변경 내용과 검사 결과를 확인할 수 있는 것이다. 문서 작업에서는 원문을 대조하고 초안을 검토한 뒤 등록 여부를 결정한다.

## Operating Context

기존 제품은 Electron 앱이다. Agentic은 로컬 또는 SSH 작업공간에서 대화별로 실행한다. 모델은 첫 요청 뒤 대화에 고정하며 후속 요청, 중지, 명령 승인, 변경 비교, 검증과 실행 기록을 지원한다.

## Capabilities and Constraints

이 독립 제안은 샘플로 동작한다. 실제 Codex, SSH, 파일 변경, Git, KB 등록, 검색 서버를 호출하지 않는다. 개인 기록의 다른 화면과 기본 설정은 유지한다. 문서 대조와 초안 편집을 대화 옆에서 수행하는 것은 이 제안에서 평가할 부분이다.

## Evidence on Hand

프로젝트 루트의 `README.md` 중 Agentic과 Knowledge, `renderer/features/agentic/`, `renderer/styles-v3/96-agentic-prototype.css`, `design.md`를 기준으로 한다. 예제의 코드, 문서, 실행 결과는 디자인 검토용이다.
