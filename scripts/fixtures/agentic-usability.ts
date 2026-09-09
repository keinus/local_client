const fixture = {
  "threadId": "audit-thread-a",
  "activeRunId": "audit-run-a",
  "selectedRunId": "audit-run-a",
  "runs": [
    {
      "runId": "audit-run-a",
      "threadId": "audit-thread-a",
      "status": "completed",
      "prompt": "검색 결과 정렬을 유지하고 키보드 이동을 개선해줘.",
      "startedAt": "2026-09-08T15:10:00Z",
      "completedAt": "2026-09-08T15:12:38Z",
      "finalText": "## 검색 결과 정렬을 유지하도록 수정했습니다\n\n검색어를 바꾸거나 자료를 다시 불러와도 사용자가 선택한 정렬 기준이 유지됩니다. 목록을 키보드로 이동하는 동안 포커스가 사라지던 동작도 함께 수정했습니다.\n\n### 바뀐 동작\n\n- 검색어 변경 후에도 최근 수정일 정렬을 유지합니다.\n- 결과가 줄어들면 가장 가까운 행으로 포커스를 옮깁니다.\n- 입력 중인 질문과 첨부 자료는 화면 이동 후에도 유지합니다.\n\n| 변경 파일 | 역할 | 확인 결과 |\n|---|---|---|\n| controller.ts | 정렬 상태 보존 | 통과 |\n| view.ts | 포커스 복원 | 통과 |\n| smoke-search.ts | 회귀 확인 | 12개 통과 |\n\n### 수정한 핵심 코드\n\n```typescript\nconst sort = state.searchSort;\nconst next = refreshSearchResults(query, sort);\nrestoreFocusedRow(next, previousFocus);\n```\n\n### 검증과 남은 확인\n\n빌드와 검색 회귀 검사를 통과했습니다. 실제 스크린리더에서 결과 변경 안내가 자연스럽게 읽히는지는 추가 확인이 필요합니다.\n\n### 검토 메모 1\n\n검색 결과가 많을 때에도 사용자가 현재 정렬 기준과 선택 위치를 쉽게 파악하도록 표시를 유지했습니다. 변경 파일과 검증 결과를 함께 검토한 다음 후속 작업을 지시할 수 있습니다.\n\n### 검토 메모 2\n\n검색 결과가 많을 때에도 사용자가 현재 정렬 기준과 선택 위치를 쉽게 파악하도록 표시를 유지했습니다. 변경 파일과 검증 결과를 함께 검토한 다음 후속 작업을 지시할 수 있습니다.\n\n### 검토 메모 3\n\n검색 결과가 많을 때에도 사용자가 현재 정렬 기준과 선택 위치를 쉽게 파악하도록 표시를 유지했습니다. 변경 파일과 검증 결과를 함께 검토한 다음 후속 작업을 지시할 수 있습니다.\n\n### 검토 메모 4\n\n검색 결과가 많을 때에도 사용자가 현재 정렬 기준과 선택 위치를 쉽게 파악하도록 표시를 유지했습니다. 변경 파일과 검증 결과를 함께 검토한 다음 후속 작업을 지시할 수 있습니다.",
      "agenticEvents": [
        {
          "type": "todo_snapshot",
          "output": {
            "todos": [
              {
                "id": "a",
                "content": "현재 검색과 정렬 동작 확인",
                "status": "completed"
              },
              {
                "id": "b",
                "content": "정렬 상태 유지와 키보드 동작 수정",
                "status": "completed"
              },
              {
                "id": "c",
                "content": "빌드와 검색 회귀 검사 실행",
                "status": "completed"
              }
            ]
          }
        },
        {
          "type": "step_start",
          "step": 1
        },
        {
          "type": "reasoning_delta",
          "step": 1,
          "reasoning": "검색어 입력 후 목록이 갱신될 때 정렬 상태가 초기화되는 경로를 확인합니다."
        },
        {
          "type": "tool_start",
          "step": 1,
          "tool": "read_file",
          "callId": "read-audit",
          "input": {
            "path": "renderer/features/search/controller.ts"
          }
        },
        {
          "type": "tool_result",
          "step": 1,
          "tool": "read_file",
          "callId": "read-audit",
          "output": {
            "ok": true,
            "content": "검색 결과 갱신 시 기본 정렬로 돌아가는 상태 처리 확인"
          }
        },
        {
          "type": "step_finish",
          "step": 1
        },
        {
          "type": "step_start",
          "step": 2
        },
        {
          "type": "text_delta",
          "step": 2,
          "text": "정렬 상태를 별도로 보존하도록 수정했습니다. 이제 검색과 키보드 이동을 검증합니다."
        },
        {
          "type": "tool_start",
          "step": 2,
          "tool": "terminal",
          "callId": "build-audit",
          "input": {
            "command": "npm run build",
            "cwd": "D:/Study/local_client"
          }
        },
        {
          "type": "tool_result",
          "step": 2,
          "tool": "terminal",
          "callId": "build-audit",
          "input": {
            "command": "npm run build"
          },
          "output": {
            "ok": true,
            "command": "npm run build",
            "stdout": "TypeScript compilation completed."
          }
        },
        {
          "type": "verification",
          "title": "검색·정렬 회귀 검사",
          "output": {
            "ok": true,
            "summary": "검색어 수정 후 정렬 상태 유지 · 키보드 이동 12개 항목 통과"
          }
        },
        {
          "type": "step_finish",
          "step": 2
        }
      ]
    },
    {
      "runId": "audit-run-b",
      "threadId": "audit-thread-b",
      "status": "completed",
      "prompt": "자료 가져오기 오류 메시지를 정리해줘.",
      "finalText": "오류 안내 문구와 재시도 동작을 정리했습니다.",
      "startedAt": "2026-09-08T14:30:00Z",
      "completedAt": "2026-09-08T14:31:08Z"
    }
  ],
  "gitStatus": {
    "ok": true,
    "isRepo": true,
    "branch": "main",
    "counts": {
      "dirty": 3,
      "staged": 0,
      "unstaged": 3,
      "untracked": 0
    },
    "files": [
      {
        "path": "renderer/features/search/controller.ts",
        "xy": " M"
      },
      {
        "path": "renderer/features/search/view.ts",
        "xy": " M"
      },
      {
        "path": "scripts/smoke-search.ts",
        "xy": " M"
      }
    ]
  },
  "gitDiff": {
    "diff": "diff --git a/renderer/features/search/controller.ts b/renderer/features/search/controller.ts\n--- a/renderer/features/search/controller.ts\n+++ b/renderer/features/search/controller.ts\n@@ -42,4 +42,5 @@ async function refreshSearch() {\n-  state.searchSort = DEFAULT_SORT;\n-  renderResults(results);\n+  const sort = state.searchSort;\n+  renderResults(results, sort);\n+  restoreFocusedRow(results, previousFocus);\n }"
  }
};
const longDraft = Array.from({ length: 16 }, (_, i) => `요구사항 ${i + 1}: 키보드로 이동하고 결과의 정렬 상태를 유지해 주세요.`).join("\n");
module.exports = { fixture, longDraft };
