---
paths:
  - "src/testing/**"
  - "test/fake-claude.test.ts"
---

# 가짜 SDK (`src/testing/`)

제품 시험은 `src/testing/fake-claude.ts` 를 쓴다. 이 파일은 공개 API 다.

- `fakeClaude(scripts)` 의 `deps` 를 `runClaude` 에 넘긴다. 실행기가 SDK 에 넘긴 옵션은 `calls[i].options` 에 있다.
- `useTool`, `callsTools` 는 앱 안 MCP 서버의 처리기를 MCP 클라이언트로 실제로 부른다.
  권한 판단(`deniedReason`)과 입력 검사를 거친다.
- 실행기를 함수로 받는 서비스는 `fakeRunner` 를 쓴다. 빈 세션 id, 모델은 실행기처럼 없는 것으로 본다.
  도구 호출은 `RunStream` 을 거쳐 실행기와 같은 활동을 내고(성공한 맞춤 도구는 TOOL 만), 기본 금지를 더해 거부를 판단한다.
- `call.spawn(pid)` 는 그 호출에만 적용된다. 없으면 다음 번호, 숫자면 그 pid, `null` 이면 pid 없음이다.
- 가짜 SDK 는 이 파일 하나다. 시험 쪽(`test/support/`)에 따로 두지 않는다.
- 스트림 메시지는 `src/testing/messages.ts` 로 만든다.
