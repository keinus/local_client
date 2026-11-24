---
title: 웹 입력 처리의 방어 기준
summary: SQL 입력 처리와 브라우저 출력의 보안 검토 기준을 정리합니다.
tags: [OWASP, application security, secure coding]
source: https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html
---

# 웹 입력 처리의 방어 기준

SQL을 호출하는 곳은 쿼리 구조와 값 전달 경계를 검토합니다. 값은 드라이버의 파라미터 바인딩을 사용합니다. 정렬 컬럼처럼 바인딩할 수 없는 식별자는 앱이 가진 허용 목록에서 선택합니다. 서비스 계정에 필요한 데이터 접근 권한을 제한하고 오류 출력이 내부 쿼리를 드러내지 않는지 확인합니다. [OWASP SQL Injection Prevention](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html)

브라우저에 데이터를 출력할 때는 HTML 본문, 속성, URL 등 삽입 위치에 맞는 인코딩 또는 검증을 선택합니다. 리치 텍스트에는 유지보수되는 HTML 정화기를 적용합니다. 텍스트 영역에는 프레임워크의 이스케이프나 안전한 DOM 쓰기 API를 사용합니다. [OWASP XSS Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html)

검토 기록에는 신뢰 경계, 보호가 적용되는 함수, 테스트가 검증한 정상 문자열과 거부 조건을 남깁니다. 사용자가 전송한 데이터가 여러 화면에 표시될 때는 화면별 출력 위치도 점검합니다.
