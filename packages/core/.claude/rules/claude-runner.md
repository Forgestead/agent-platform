---
paths:
  - "src/claude/**"
  - "src/testing/**"
  - "src/usage/**"
  - "scripts/runner-smoke.ts"
  - "test/runner*.test.ts"
  - "test/fake-claude.test.ts"
  - "test/stream.test.ts"
---

# Claude 실행기 (`src/claude/runner.ts`)

`runClaude(request, deps?)` 는 이 PC 에 설치된 Claude Code 를 Claude Agent SDK 로 한 번 돌린다.
dev-agent `agent/claude/sdk-agent.ts` 의 실행부에서 단계, 리뷰, 확인 후 실행, 사용량 기록을 뺀 것이다.
아래 계약은 SDK 0.3.336, Claude Code 2.1.336 에서 실측한 것이다. 공식 문서에 없다.

## SDK 버전

- SDK 는 정확한 번호로 고정한다. SDK `0.3.N` 은 Claude Code `2.1.N` 과 짝이다.
- 새 SDK 옵션은 `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts` 에서 확인한 뒤 쓴다.
- SDK 나 실행기 옵션을 바꾸면 `bun run smoke` 를 한 번 돌린다.

## 격리

- `settingSources: []` 로 사용자, 프로젝트의 설정, 훅, 플러그인, `CLAUDE.md` 를 싣지 않는다.
  dev 에서 `['user']` 만 줘도 사용자 allow 규칙이 `dontAsk` 에서 통해 허용 목록 밖의 `git add -A` 가 돌았다.
- `settings: { autoMemoryEnabled: false }`, `strictMcpConfig: true`, `extraArgs: { 'disable-slash-commands': null }`.
- `systemPrompt` 는 `{ type: 'preset', preset: 'claude_code', append, snapshot: false }` 다.
  `snapshot: false` 여야 이어 쓴 세션이 새 덧붙임을 쓴다.

## 기본 금지

기본 금지 목록은 `claude/denied-tools.ts` 의 `DEFAULT_DISALLOWED_TOOLS` 한 곳이다.
요청의 `disallowedTools` 는 여기에 더한다. 금지가 허용보다 우선한다.

- `PowerShell`: Bash 권한 패턴을 우회한다.
- `.env` 읽기(`Read` 와 `cat`, `grep` 같은 셸 명령), 홈의 비밀 자리 여덟 곳의 `Read`.
- `Bash(sudo:*)`, `Bash(git push:*)`.
- `OUT_OF_SCOPE_TOOLS`: 예약, 원격 실행, 알림, 게시, worktree 이동, `AskUserQuestion`.
  Claude Code 에 새 도구가 생기면 이 목록을 본다.
- 서브, 팀 에이전트 도구: `Agent`, `Task`, `Workflow`, `SendMessage`, `TeamCreate`, `TeamDelete`.

Bash 패턴에 URL(`http://...:8777`)을 넣지 않는다. `:` 때문에 매칭이 깨진다. `Bash(curl:*)` 처럼 접두만 쓴다.

## 권한 방식

| 실행 | 권한 방식 |
|---|---|
| 읽기 전용(분석, 질의) | `dontAsk`: 허용 목록 밖은 모두 거부 |
| 파일을 고치는 실행 | `acceptEdits` |

`acceptEdits` 면 편집 도구를 금지해도 `touch`, `rm` 같은 파일 명령이 돈다. 읽기 전용 실행을 `acceptEdits` 로 돌리지 않는다.

## 환경

환경은 `cleanEnv(osEnv)` 위에 `sessionEnv` 값과 `request.extraEnv` 를 얹고, 마지막에 `blockCredentials` 를 건다.
SDK 에 `env` 를 늘 준다. 주지 않으면 `process.env` 를 통째로 넘긴다.

- `sessionEnv` 값: Gradle 데몬 끄기, Bash 도구 상한(실행 상한에 맞춰 10분부터 50분), 팀 기능 끄기.
  실행기는 포트 변수(`DEV_AGENT_PORT`)를 넣지 않는다.
- 샌드박스를 켜면 `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` 을 넣는다. 샌드박스를 띄울 수 없을 때
  stderr 만 남기지 않고 `startup_failure_reason` 이 든 결과를 내게 한다.

## 맞춤 도구

- 앱 안 MCP 서버(`createSdkMcpServer`)는 실행마다 새로 만든다. 한 인스턴스는 한 연결만 받는다.
- 허용 목록에는 `mcp__<서버>__<도구>` 또는 서버 전체 `mcp__<서버>` 로 넣는다.
- Claude Code 2.1.346 은 MCP 도구 정의를 미뤄 싣고 `ToolSearch` 로 불러온다. 그 호출도 `toolCalls` 에 든다.
  `dontAsk` 에서도 막히지 않는다. 2026-12-12 smoke 에서 실측했다.

## 샌드박스

`request.sandbox` 가 있으면 `{ enabled: true, failIfUnavailable: true, ...request.sandbox }` 로 넘긴다.

- 띄울 수 없으면(Windows, Linux 의 bubblewrap 없음) `SandboxUnavailableError` 를 던진다.
  판정은 `startup_failure_reason: 'sandbox_required_unavailable'`, 0턴 오류 결과의 샌드박스 글,
  결과 없이 끝난 실행의 stderr 의 샌드박스 글이다.
- Windows 에서 셸 실행을 막을지는 제품이 정한다. core 는 오류만 알린다.
- `allowUnsandboxedCommands: false` 면 `dangerouslyDisableSandbox` 를 무시한다.
  smoke 에서 macOS 샌드박스가 홈 아래 쓰기를 `operation not permitted` 로 막았다.

## 실패의 모양

- 오류로 끝나면 SDK 가 result 를 준 다음에 예외를 던진다. result 가 있으면 그 예외는 무시한다.
- 오류 결과(턴 상한 등)는 `ClaudeRunError` 다. 그때까지의 세션과 토큰이 `run` 에 있다.
- 없는 세션을 이으면 `errors` 에 `No conversation found with session ID` 가 온다.
  `AgentError` 글에 그대로 싣고, 부르는 쪽은 `isSessionMissing(e)` 로 알아본다.
- 이미 있는 세션 id 로 새로 시작하면 result 없이 exit 1 로 끝난다(`Session ID ... is already in use`).
- 모델을 쓸 수 없으면(`model_not_found`) 같은 세션을 `resume` 으로 `opus` 에 한 번 더 돌린다.
  거부된 실행도 세션 파일을 만들어 같은 id 로 새로 시작할 수 없기 때문이다.

## 사용량 한도

아래 신호 중 하나를 보고, 결과가 오류, 빈 글, 0턴이면 `UsageLimitError` 다.

- `rate_limit_event` 의 `status: 'rejected'`. 리셋 시각 `resetsAt` 은 초 단위다.
- `assistant.error: 'rate_limit'`.
- 한도 안내 문구(`usage/limit-text.ts` 의 `isLimitText`). 실행의 마지막 글일 때만 본다.

잘못 읽지 않게 하는 규칙이다.

- 추가 사용량으로 계속 쓰는 중의 거부는 한도가 아니다(`isUsingOverage`).
- 거부 뒤에 허용 이벤트가 오면 푼다.
- 서브 에이전트 안의 글과 모델 오류(`parent_tool_use_id` 가 있는 메시지)는 본 실행의 신호로 보지 않는다.
- 리셋 시각을 모르거나 이미 지났으면 30분 뒤로 본다(`UNKNOWN_RESET_MS`).
- 문구의 시각은 이 PC 의 시간대로 읽는다.

## 중단과 상한

| 끝내는 이유 | 동작 |
|---|---|
| `signal` 중단 | `interrupt` 를 보내고, 5초 안에 안 끝나면 프로세스 트리를 죽인다 |
| 전체 상한, 무응답 상한 | 바로 프로세스 트리를 죽인다 |

- `interrupt` 로 멈추면 토큰이 든 result 가 온다. 그러면 `aborted: true` 인 `ClaudeRunError` 를 던진다.
- 결과를 받은 뒤에는 상한을 세지 않는다. 30초 안에 프로세스가 끝나지 않으면 정리만 하고 결과를 돌려준다.
- 끝난 뒤에는 남은 자손을 `killOrphansOf` 로 정리한다.
- 상한이 0 이하면 끈다.

## 활동 이벤트의 글

활동 이벤트의 글은 화면 계약이다. 글은 `claude/stream.ts` 가 만든다.

- Claude Code 는 파일 경로를 링크를 푼 실제 경로로 알려 준다(macOS `/var` 는 `/private/var`).
  그래서 작업 디렉터리의 두 표기를 모두 본다.
- 화면이 서브 에이전트의 시작 글과 끝 글을 짝짓는다. 글의 형식을 바꾸면 제품 화면이 깨진다.

## 가짜 SDK

제품 시험은 `src/testing/fake-claude.ts` 를 쓴다. 이 파일은 공개 API 다.

- `fakeClaude(scripts)` 의 `deps` 를 `runClaude` 에 넘긴다. 실행기가 SDK 에 넘긴 옵션은 `calls[i].options` 에 있다.
- `useTool`, `callsTools` 는 앱 안 MCP 서버의 처리기를 MCP 클라이언트로 실제로 부른다.
  권한 판단(`deniedReason`)과 입력 검사를 거친다.
- 실행기를 함수로 받는 서비스는 `fakeRunner` 를 쓴다.
- 스트림 메시지는 `src/testing/messages.ts` 로 만든다.
