---
paths:
  - "src/claude/**"
  - "src/testing/**"
  - "src/usage/**"
  - "scripts/runner-smoke.ts"
  - "test/runner*.test.ts"
  - "test/fake-claude.test.ts"
  - "test/path-rules.test.ts"
  - "test/stream.test.ts"
  - "test/tool-detail.test.ts"
---

# Claude 실행기 (`src/claude/runner.ts`)

`runClaude(request, deps?)` 는 이 PC 에 설치된 Claude Code 를 Claude Agent SDK 로 한 번 돌린다.
세 제품이 쓴다. 단계, PR 리뷰의 차례, 사용량 기록은 제품에 남는다.
옵션 만들기와 두 문(범위 지킴 `guard`, 확인 후 실행 `ask`)은 `runner-options.ts`, 요청과 결과 타입은 `runner-types.ts` 다.

- `runClaudeOnce` 는 모델 대체, 한도 판정 없이 한 번 돌고 오류 결과, 한도, 끼어들기 중단을 던지지 않는다(dev 엔진이 쓴다).
- dev 용 옵션은 주지 않으면 연구, 영상의 동작 그대로다(`test/runner-once.test.ts`). `guard` 와 `ask` 는 함께 주면 던진다.
  `ask` 는 허용 목록을 비우고 훅이 「묻기」를 돌려준다. 이름만 적은 허용 항목과 읽기 전용 셸 명령이 묻지 않고 돌기 때문이다.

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
- `.env` 읽기(`Read` 와 `cat`, `grep` 같은 셸 명령), 홈의 비밀 자리 열두 곳의 `Read`(`SECRET_READS`).
  샌드박스 읽기 금지 `HOME_SECRET_PATHS` 와 같은 자리를 같은 차례로 덮는다. 한쪽에 더하면 다른 쪽에도 더한다.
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

파일 도구는 이름만 허용하지 않고 `inWorkDir('Read', 'Grep')`(`claude/path-rules.ts`)로 작업 폴더 안에 묶는다.
이름만 허용하면 밖도 읽히고 써졌다(`dontAsk` 의 Read, Glob, Grep 과 `acceptEdits` 의 Write, macOS, Claude Code 2.1.346).
`Tool(./**)` 는 `../` 와 밖의 절대 경로를 거부했고 `/**` 도 같았다. Edit 는 같은 규칙 계열이고 따로 재지 않았다.

## 환경

환경은 `cleanEnv(osEnv)` 위에 `sessionEnv` 값과 `request.extraEnv` 를 얹고, 마지막에 `blockCredentials` 를 건다.
SDK 에 `env` 를 늘 준다. 주지 않으면 `process.env` 를 통째로 넘긴다.

- `sessionEnv` 값: Gradle 데몬 끄기, Bash 도구 상한(실행 상한에 맞춰 10분부터 50분), 팀 기능 끄기.
  전체 상한을 끄면(0 이하) Bash 도구 상한은 최대(50분)다.
  실행기는 포트 변수(`DEV_AGENT_PORT`)를 넣지 않는다.
- 샌드박스를 켜면 `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` 을 넣는다. 샌드박스를 띄울 수 없을 때
  stderr 만 남기지 않고 `startup_failure_reason` 이 든 결과를 내게 한다.

## 맞춤 도구

- 앱 안 MCP 서버(`createSdkMcpServer`)의 한 인스턴스를 두 실행에 차례로 넘겨도 둘째 실행의 도구가 돈다.
  실행이 끝나면 SDK 가 연결을 닫기 때문이다. 2026-12-12 smoke(`reuse`)에서 실측했다.
  MCP 서버 인스턴스는 한 번에 한 연결만 받으므로, 동시에 도는 두 실행에는 넘기지 않는다(동시 재사용은 재지 않았다).
  가장 안전한 것은 실행마다 새로 만드는 것이다.
- 허용 목록에는 `mcp__<서버>__<도구>` 또는 서버 전체 `mcp__<서버>` 로 넣는다.
- Claude Code 2.1.346 은 MCP 도구 정의를 미뤄 싣고 `ToolSearch` 로 불러온다. 그 호출도 `toolCalls` 에 든다.
  `dontAsk` 에서도 막히지 않는다. 2026-12-12 smoke 에서 실측했다.

## 샌드박스

`request.sandbox` 가 있으면 그대로 넘기되, `enabled`, `failIfUnavailable` 이 비어 있으면(없음, `undefined`) `true` 로 채운다.
펼치기(`{ enabled: true, ...given }`)만 하면 `undefined` 가 기본값을 덮으므로 칸마다 `??` 로 채운다.

- 띄울 수 없으면(Windows, Linux 의 bubblewrap 없음) `SandboxUnavailableError` 를 던진다. 판정은 아래 셋이다.
  - `startup_failure_reason: 'sandbox_required_unavailable'`.
  - 시작하기 전에 끝난 0턴 오류 결과의 샌드박스 글. 시작 전은 init(Claude Code 버전)도 도구 호출도 오지 않은 것이다.
  - 시작하기 전에 결과 없이 끝난 실행의 stderr 의 샌드박스 글.
- 실행 중의 샌드박스 차단 기록이나 경고(init 뒤)는 이 판정에 쓰지 않는다. 일반 실패다.
- Windows 에서 셸 실행을 막을지는 제품이 정한다. core 는 오류만 알린다.
- `allowUnsandboxedCommands: false` 면 `dangerouslyDisableSandbox` 를 무시한다.
- 샌드박스는 기본으로 작업 폴더 밖 읽기를 막지 않는다(research smoke 실측). 셸 실행은 denyRead 에 `HOME_SECRET_PATHS` 를 넣는다.
  꼴은 `~/` 홈 기준, `/` 절대 경로다(`~/` 꼴 거부 실측). 금지 목록 `Read(...)` 가 denyRead 로 합쳐지는지는 재지 않았다.
- 기본 쓰기 범위는 작업 폴더와 Claude Code 사용자별 임시 폴더(셸 `$TMPDIR`, `/tmp/claude-<uid>`)다. `../`, 밖 절대 경로,
  `/tmp`, `~` 는 막힌다. 임시 폴더에는 같은 PC 의 다른 Claude Code 세션 파일이 있어 셸이 읽고 덮어쓸 수 있다.
  그 폴더를 `filesystem.denyWrite` 로 막지 않는다. 명령마다 쓰는 cwd 추적 파일까지 막혀 모든 Bash 가 exit 1 로 끝난다.
  실행마다 짧은 전용 폴더(`mkdtemp('/tmp/<접두어>-')`)를 `extraEnv` 의 `CLAUDE_CODE_TMPDIR` 로 주고 finally 에서 지운다.
  공용 폴더는 denyRead 에 넣는다(`/tmp/claude-<uid>`, `/private/tmp/claude-<uid>`). 쓰기와 읽기가 막히고 명령은 exit 0 이다.
  셸 `$TMPDIR` 은 `<그 폴더>/claude-<uid>`. macOS, Claude Code 2.1.346, research-agent 0.2.0 smoke 실측, Linux 는 재지 않았다.
- SDK 옵션 `disallowedTools` 의 `Edit(...)` 금지는 샌드박스 `denyWrite` 로 합쳐지지 않는다. 권한 층이 경로를 뽑는 셸 명령
  (리다이렉트, `mv`, `rm`)만 막히고 python `open()`, `os.rename`, `tar -x -C` 는 썼다. 셸이 못 쓰게 하려면
  `sandbox.filesystem.denyWrite` 에 절대 경로로 직접 넣는다. 넣은 뒤 셋 다 막혔다(`PermissionError`, `tar` 는 「Operation not permitted」).
- macOS 샌드박스는 셸이 trustd 에 닿지 못하게 막아 pip 24.2 이상이 인증서 오류(`OSStatus -26276`)로 실패한다.
  명령에 `--use-deprecated=legacy-certs` 를 붙인다. 환경 변수 `PIP_USE_DEPRECATED` 로 주면 24.2 미만 pip 가 exit 3 이다.
- 셸의 `git init` 은 막힌다(「.git: Operation not permitted」, Claude Code 가 스스로 막는 자리). 저장소는 사람이 만든다.
- 위 셋은 macOS, Claude Code 2.1.346, research-agent 0.3.0 smoke 실측이다.

## 실패의 모양

- 오류로 끝나면 SDK 가 result 를 준 다음에 예외를 던진다. result 가 있으면 그 예외는 무시한다.
- 오류 결과(턴 상한 등)는 `ClaudeRunError` 다. 그때까지의 세션과 토큰이 `run` 에 있다.
- 없는 세션을 이으면 `errors` 에 `No conversation found with session ID` 가 온다.
  `AgentError` 글에 그대로 싣고, 부르는 쪽은 `isSessionMissing(e)` 로 알아본다.
- 시작 실패를 결과로 받는 실행(샌드박스)은 `startup_failure_reason: 'resume_target_not_found'` 로도 온다.
  근거는 sdk.d.ts 의 `SDKStartupFailureReason` 이다.
  글에 `No conversation found` 가 없으면 `No conversation found (resume_target_not_found): ` 를 앞에 붙인다.
  그래서 부르는 쪽은 같은 `isSessionMissing(e)` 로 알아본다.
- 한도로 끝난 `UsageLimitError` 의 `run` 에도 그 실행의 세션과 토큰이 있다(result 를 받았을 때). 작업 줄이 기록한다.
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

### 무응답 상한과 도는 도구

무응답 시계는 SDK 의 메시지가 올 때마다(종류와 무관하게) 되돌린다.
도구가 결과를 기다리는 동안이라고 시계를 멈추지 않는다.

출력 없는 긴 Bash 동안에도 SDK 가 메시지를 보낸다. 2026-12-12 smoke(`idle`, Claude Code 2.1.346)에서 실측했다.

- 75초 도는 파이썬 명령에 무응답 상한 45초를 걸어도 끊기지 않았다.
- 도는 동안 `system/task_started`, 약 30초마다 `tool_progress`, 끝날 때 `system/task_notification` 이 왔다. 가장 긴 사이는 약 30초였다.
- 그래서 무응답 상한은 30초보다 넉넉히(45초 이상) 둔다. 연구 실험처럼 오래 도는 명령은 전체 상한과 Bash 도구 상한이 맡는다.
- 단독 `sleep N` 은 Claude Code 가 막는다(`Blocked: standalone sleep`). 기다리는 명령을 시험할 때는 다른 명령으로 기다린다.

## 활동 이벤트의 글

활동 이벤트의 글은 화면 계약이다. 글은 `claude/stream.ts` 가 만든다.

- Claude Code 는 파일 경로를 링크를 푼 실제 경로로 알려 준다(macOS `/var` 는 `/private/var`).
  그래서 작업 디렉터리의 두 표기를 모두 본다.
- 화면이 서브 에이전트의 시작 글과 끝 글을 짝짓는다. 글의 형식을 바꾸면 제품 화면이 깨진다.

### 도구 상세(`toolDetail`)

`RunStream` 의 다섯째 인자 `{ toolDetail: true }` 로 켠다. 실행기(`runClaude`)는 켠다. 기본은 끔이고 dev 가 쓰는 꼴이다.

| | 끔(기본, dev) | 켬(`runClaude`) |
|---|---|---|
| TOOL 의 `detail` | `null` | `{"toolUseId","name","input"}` JSON(`claude/tool-detail.ts`) |
| TOOL 과 TOOL_RESULT 의 넷째 인자 `meta` | 넘기지 않는다(인자 셋) | `{ toolUseId }` |
| TOOL_RESULT 의 `detail` | 도구 출력 | 도구 출력(그대로) |

- 한 줄 글(`message`)은 켜도 그대로 줄인 글이다(화면 계약).
- TOOL 의 `detail` 은 어떤 입력이든 18,000자(`TOOL_DETAIL_MAX`) 이하의 온전한 JSON 이다.
  작업 이벤트 본문 상한(20,000자)을 넘으면 저장 때 앞과 끝만 남아 JSON 이 깨지기 때문이다.
- 상한을 넘으면 `"truncated": true` 를 붙이고 아래 차례로 줄인다. 시험은 `test/tool-detail.test.ts` 다.
  1. 입력의 긴 글을 칸마다 앞과 끝만 남긴다(`…(N자 중 가운데 M자 줄임)…`). 남길 길이는 2,000자부터 100자까지 줄인다.
     Bash 의 `input.command` 는 상한 안이면 줄이지 않는다.
  2. 그래도 넘으면 Bash 명령을 남은 자리만큼 앞과 끝을 남겨 줄인다.
  3. 그래도 넘으면 `input` 을 빼고 `inputChars`(원래 길이)와 `inputPreview`(입력 JSON 의 앞 2,000자)를 남긴다.
- TOOL_RESULT 의 짝은 `detail` 이 아니라 `meta.toolUseId` 로 넘긴다.
  출력 본문을 JSON 으로 감싸면 본문 자르기(앞과 끝 남기기)에서 깨진다.
  작업 줄은 이것을 `job_event.tool_use_id` 에 남긴다.
