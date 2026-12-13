# 공통 코어 분리와 연구·영상 플랫폼 초기 모델 설계

- 날짜: 2026-12-12 (2026-12-13 구현에 맞춰 고침)
- 대상 저장소: `Forgestead/agent-core`, `Forgestead/dev-agent`, `Forgestead/research-agent`, `Forgestead/video-agent`
- 상태: 구현 완료. 사용자 승인(2026-12-12) 뒤 구현해 병합했다. 연구는 사용자 피드백을 반영한 수정판이다.
  - core v0.1.0(agent-core #1).
  - dev 이전(dev-agent #41, 판은 3.7.1 그대로), 이어서 3.7.2(#42, 실행 파일의 「재시작 적용」 결함 수정).
  - research-agent v0.1.0(#1, README 캡처 #2), video-agent v0.1.0(#1, README 캡처 #2).
  - 2026-12-13 검수 뒤 정리(모두 병합): core v0.1.1(agent-core #2, 읽기·편집 경로 규칙, 홈 비밀 자리), 제품 공통 규칙
    맞추기(7.1)는 dev 3.7.3(#43, Alt 단축키), research-agent v0.2.0(#3), video-agent v0.2.0(#3).
  - research-agent v0.3.0(#4): 대화가 폴더 안 파일을 고치고, 대화의 「실행」(`CHAT_RUN`, 샌드박스 셸)을 더했다(5.3).
  - 절마다 구현과 달라진 곳은 그 자리에 고쳤다. 실측으로 정한 것은 Claude Code 판을 함께 적었다.

## 1. 목표

1. dev-agent 에서 분야와 무관한 코드를 `agent-core` 로 옮겨, 여러 플랫폼이 같은 기반을 쓰게 한다.
2. 연구 자동화 플랫폼(`research-agent`)과 유튜브 영상 플랫폼(`video-agent`)의 **초기 모델**을 만든다.
3. 두 초기 모델은 「**글보다 기록**」 원칙을 따른다. Claude 가 일한 결과는 맞춤 도구로 남긴 구조화된 기록이고,
   화면은 그 기록을 표·카드·차트로 보여 준다. 긴 글은 접어 둔다. (사용자: 「텍스트만 많아지니까 따라가기가 힘들더라」)

## 2. 저장소, 의존, 버전

| 저장소 | 공개 | 패키지 | 포트 |
|---|---|---|---|
| `agent-core` | 공개(이번에 바꿈) | `@forgestead/agent-core` | - |
| `dev-agent` | 공개 | (제품) | 8777 |
| `research-agent` | 비공개 | (제품) | 8780 |
| `video-agent` | 비공개 | (제품) | 8790 |

- 로컬 폴더: `~/forgestead/<저장소>`.
- core 는 **빌드 없이 TypeScript 소스를 그대로** 내보낸다. `package.json` 의 `exports` 를 `{"./*": "./src/*"}` 로 두어
  `@forgestead/agent-core/platform/child-env.ts` 처럼 core 안의 경로 그대로 가져온다. (제품의 tsconfig 는
  `moduleResolution: bundler`, `allowImportingTsExtensions` 라 이대로 된다.)
- 제품은 `"@forgestead/agent-core": "github:Forgestead/agent-core#v0.1.0"` 로 받는다. 태그로만 받는다(브랜치 금지).
  지금 research·video 는 `#v0.1.1`, dev 는 `#v0.1.0` 이다(dev 는 엔진을 core 로 옮길 때 올린다).
- core 의 `@anthropic-ai/claude-agent-sdk`, `@modelcontextprotocol/sdk`, `hono`, `drizzle-orm` 은 **peerDependencies** 다.
  버전은 제품이 고정한다. MCP SDK(`^1.29.0`)는 가짜 SDK `testing/fake-claude.ts` 가 앱 안 MCP 처리기를 부를 때 쓴다.
  hono 는 core 소스가 가져오지 않는다(`listen` 이 fetch 처리기를 받는다). hono 를 peer 에서 뺄지, MCP SDK peer 를
  optional 로 할지는 개발 보드(6) 항목이다.
  core 의 devDependencies 에는 dev-agent 와 같은 번호(SDK `0.3.336`, drizzle-orm `0.45.4`, hono `^4.10.0`)를 둔다.
- 여러 저장소를 함께 고칠 때는 `bun link` 를 쓰고, 커밋하는 `package.json` 은 늘 태그를 가리킨다.
- core 버전은 0.x 다. 0.x 동안은 minor 가 호환을 깨도 된다. 깨면 core 의 `CHANGELOG.md` 에 「올릴 때 고칠 것」을 적는다.
- 공통 스택: TypeScript, Bun 1.3.14(제품은 `server/.bun-version`, core 는 루트 `.bun-version`), Hono,
  SQLite(`bun:sqlite` + drizzle), React 19 + Vite(화면), Claude Agent SDK 0.3.336.

## 3. agent-core v0.1

### 3.1 dev-agent 에서 옮기는 것

경로는 dev-agent `server/src/` 기준이다. core 에서는 `src/` 아래 같은 경로에 둔다. 예외는 Claude 부품이다:
dev `agent/claude/*` 는 core `claude/*` 로, `agent/coding-agent.ts` 의 타입은 `claude/types.ts` 로 옮겼다.
일반화의 기본값은 모두 dev 의 값이다. 인자와 새 타입의 전체 목록은 core `CHANGELOG.md` 0.1.0 에 있다.

| 묶음 | 파일 | 일반화 |
|---|---|---|
| 플랫폼 | `platform/` 의 `capture`, `child-env`, `credential-block`, `deadline`, `input-error`, `os`, `port-health`, `process-tree`, `real-path`, `run-mode`, `running-build`, `schedule`, `sleep` | `port-health` 가 쓰는 `api/platform.ts` 의 타입은 core 로 함께 옮긴다. `child-env`: 제품 비밀 이름을 `registerSecretKeys(...names)`, `cleanEnv(env, extra)` 로 더한다. `credential-block`: `emptyGhConfigDir(prefix)`(기본 `dev-agent-gh-`, 실행기는 `agent-core-gh-`). `run-mode`: `detectRunMode(env, key)`(기본 `DEV_AGENT_RUN_MODE`). `running-build`: `thisProgram(sourceDir)` 는 **필수 인자**다(core 안의 기본값으로는 제품 소스의 변경을 볼 수 없다) |
| 로그 | `log.ts` | `startFileLog(home, { file })`: 로그 파일 이름(기본 `dev-agent.log`) |
| 설정 | `config/env.ts` | 그대로 |
| DB | `db/migrate.ts`, `db/database.ts` 의 `StatementCache`·열기·닫기·사본 | `openDatabase(home, { schema, migrations, appName, file, backupFile })`: 스키마, 마이그레이션 목록, 파일 이름(기본 `dev-agent.db`)을 받는다. `migrate(…, appName)`: 오류 글의 앱 이름(기본 `Dev Agent`). 스키마·마이그레이션 SQL 은 제품에 남는다 |
| HTTP | `http/listen.ts`, `http/access-control.ts`, `http/params.ts`, `http/sse.ts`, `http/static.ts`, `http/embedded-static.ts` | `accessConfig(originsCsv, hostsCsv)`: 허용 오리진·호스트. `listen(port, handler)`: `app.ts` 대신 fetch 처리기를 받는다 |
| 한도 | `usage/limit-text.ts` | 그대로 |
| Claude 부품 | `agent/claude/stream.ts`, `locator.ts`, `probe.ts`, `session-env.ts`(core 는 `claude/`), 그리고 `agent/coding-agent.ts` 의 분야와 무관한 타입·오류 | `coding-agent.ts` 에서 `ActivityKind`, `Listener`, `AskDecision`, `AskHandler`, `Permission`, `AgentError`, `AgentTimeoutError`, `UsageLimitError` 와 `RunResult` 등 `stream.ts` 가 쓰는 결과 타입을 `claude/types.ts` 로 옮긴다. `Stage`·리뷰 타입·`CodingAgent` 포트는 dev 에 남는다. `session-env`: `sessionEnv(base, { port, portEnv, … })`(기본 `DEV_AGENT_PORT`, `port` 가 없으면 넣지 않음). `stream.ts`: `RunStream` 의 다섯째 인자 `{ toolDetail }`(기본 끔 = dev 동작) |

새 타입(`claude/types.ts`): `ActivityMeta` 와 `Listener` 의 넷째 인자 `meta`(도구 짝 `toolUseId`), `ClaudeRunResult`·`ClaudeRunUsage`,
`SandboxUnavailableError`, `AgentError` 의 `aborted`, `UsageLimitError` 의 `run`(한도로 끝난 실행의 결과).

- 옮긴 파일의 **시험도 함께 옮긴다**: `capture`, `child-env`(core 판은 core `src/` 를 훑는다), `credential-block`, `deadline`,
  `real-path`, `running-build`, `sleep`, `log`, `listen`, `access-control`, `params`, `embedded-static`, `platform`(옮긴 부분),
  `db`(실행부 부분), `usage`(limit-text 부분), stream 관련 시험. 파일마다의 목록은 `docs/plans/2026-12-12-core-v0.1.md` 에 있다.
- 옮기는 동안 **동작을 바꾸지 않는다**. 일반화는 인자를 더하는 것만 하고, 기본값은 dev 의 지금 값과 같게 둔다.
- 함께 옮길 문서: dev `.claude/rules/server.md`, `agent-engine.md` 와 `CLAUDE.md` 「이 환경에서 확인된 함정」 중
  옮긴 코드에 딸린 것(로그 돌려 쓰기, 문장 정리, Bun 문장 기억 20개, `listen` 유휴 제한, 타이머 `unref` 금지,
  `sameFile`, `viaShell`, `.env` 자동 읽기 끄기, 프로세스 트리 죽이기, 자식 환경 `cleanEnv`, 스트림/한도 판별, 세션 환경).

### 3.2 새로 만드는 것: Claude 실행기 `claude/runner.ts`

dev 의 `ClaudeSdkAgent` 는 이번에 바꾸지 않는다. 실행기는 연구·영상이 먼저 쓰고, dev 는 나중에 옮긴다(개발 보드 항목).

```ts
interface ClaudeRunRequest {
  cwd: string;                         // 작업 디렉터리
  prompt: string;
  resumeSessionId?: string | null;     // 이어 쓸 세션
  model?: string | null;               // 없으면 Claude Code 기본
  effort?: string | null;
  permissionMode: 'dontAsk' | 'acceptEdits';
  allowedTools: readonly string[];     // 맞춤 도구는 mcp__<서버>__<도구> 이름으로
  disallowedTools?: readonly string[]; // 기본 금지 목록에 더한다
  appendSystemPrompt?: string | null;
  mcpServers?: Record<string, McpServerConfig>; // createSdkMcpServer 결과(앱 안 서버)
  sandbox?: SandboxSettings | null;    // 셸을 여는 실행만
  extraEnv?: Record<string, string>;   // cleanEnv() + 세션 환경 위에 얹는다
  timeoutMs: number;                   // 전체 상한. 0 이하면 끔
  idleTimeoutMs: number;               // 무응답 상한(마지막 메시지 뒤). 0 이하면 끔
  maxTurns?: number;
  signal?: AbortSignal;                // 중단
  onActivity?: Listener;               // 활동 이벤트(dev 의 stream.ts 글 형식)
  onRateLimit?: (info: RateLimitInfo) => void; // 실행마다 오는 한도 정보(사용률·리셋 시각)
}
interface ClaudeRunResult {
  sessionId: string; text: string; turns: number; toolCalls: number; durationMs: number;
  model: string | null;                // 실제로 돈 모델(대체 실행이면 opus). 요청에 없었으면 null
  usage: { input: number; output: number; cacheRead: number; cacheCreate: number; costUsd: number | null };
}
// runClaude(request, deps?: RunnerDeps): deps 로 SDK query, 자식 띄우기, 시계, 실행 파일 등을 바꿔 끼운다(시험용)
// 실패: UsageLimitError(until, run), AgentTimeoutError(idle 표시), SandboxUnavailableError,
//       ClaudeRunError(오류로 끝난 결과·결과가 온 뒤의 중단, 토큰이 든 run·subtype — runner.ts 에 있다),
//       AgentError(그 밖의 실패, 중단이면 aborted)
```

- 기본값과 규칙
  - `settingSources: []`, `settings: { autoMemoryEnabled: false }`: 사용자/프로젝트 설정·훅·플러그인을 싣지 않는다.
    (dev 함정: `['user']` 만 줘도 사용자 allow 규칙이 통했다.)
  - `strictMcpConfig: true`: 사용자·프로젝트의 MCP 설정과 claude.ai 커넥터를 싣지 않고, 요청의 `mcpServers` 만 싣는다.
  - 슬래시 명령을 끈다(`extraArgs: { 'disable-slash-commands': null }`).
    `systemPrompt: {type:'preset', preset:'claude_code', append, snapshot:false}`.
  - **기본 금지**(요청의 금지와 합친다, 금지가 허용보다 우선): `PowerShell`, `.env` 읽기(dev `tools.ts` 의 `.env` 규칙과 같은 꼴),
    홈의 비밀 자리 읽기(dev `REVIEW_SECRET_READS` 여덟 자리), `Bash(sudo:*)`, `Bash(git push:*)`, 플랫폼에 쓸 일 없는 도구
    (dev `OUT_OF_SCOPE_TOOLS`), 서브/팀 에이전트 도구(`Agent`, `Task`, `Workflow`, `SendMessage`, `TeamCreate`, `TeamDelete`).
  - 환경: `cleanEnv()` 위에 `session-env` 값과 `extraEnv` 를 얹고, 마지막에 자격 차단(`blockCredentials`)을 건다.
    SDK 에 `env` 를 반드시 준다. 전체 상한을 끄면(0 이하) Bash 도구 상한은 최대(50분)로 둔다.
  - `sandbox` 가 있으면 `enabled`, `failIfUnavailable` 이 비었을 때 true 로 채운다(준 값이 이긴다). 샌드박스 실행은
    `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` 로 시작 실패 이유를 결과로 받는다. 샌드박스를 띄울 수 없으면(Windows 등)
    `SandboxUnavailableError`(`AgentError` 의 하위)로 「이 OS·설치에서는 샌드박스를 쓸 수 없다」를 알린다.
  - 한도 판별은 dev 와 같다(`rate_limit_event` 거부, `assistant.error: 'rate_limit'`, 마지막 글의 한도 문구). 리셋 시각을
    모르면 30분 뒤.
  - 무응답 상한은 마지막 메시지 뒤로 센다. 어떤 메시지든 오면 시계를 되돌린다. 도구가 도는 동안에도 센다
    (「답을 기다리는 동안 세지 않기」는 dev 의 「확인 후 실행」 조건이고, 실행기에는 묻는 길이 없다). 출력 없는 긴 Bash
    동안에도 SDK 가 약 30초마다 `tool_progress` 를 보내므로(Claude Code 2.1.346 실측) 45초 이상으로 둔다.
  - 상한은 프로세스 트리를 죽인다(`process-tree`). 중단은 먼저 `interrupt()` 로 멈추고, 5초 안에 끝나지 않으면 트리를 죽인다.
    결과를 받은 뒤에는 상한을 세지 않는다. 결과가 온 뒤의 중단은 토큰이 든 `ClaudeRunError`(`aborted`)로 끝난다.
  - 모델을 쓸 수 없으면(`model_not_found`) 같은 세션을 `opus` 로 이어 한 번 더 돈다.
  - TOOL 활동은 스트림의 `toolDetail` 을 켜서 `detail` 에 도구 id·이름·입력 JSON 을, `meta.toolUseId` 에 도구 짝을 싣는다.
    `detail` 은 늘 18,000자 이하의 온전한 JSON 이다(넘치면 긴 글을 앞뒤만 남기고 `"truncated": true`, `claude/tool-detail.ts`).
- 읽기·편집 경로 규칙과 샌드박스(정한 규칙, core v0.1.1 `claude/path-rules.ts`, 규칙 `claude-runner.md` 「샌드박스」):
  - 읽기·편집 도구는 이름이 아니라 작업 폴더 경로 규칙으로 준다(`Read(./**)`, `Edit(./**)` 꼴). 이름만 주면 `dontAsk` 에서도
    작업 폴더 밖이 읽히고 `acceptEdits` 의 편집이 밖에 써진다(Claude Code 2.1.346 실측). `inWorkDir(...tools)` 가 이 규칙을
    만든다. 실측은 `Read`·`Glob`·`Grep`(`dontAsk`)과 `Write`(`acceptEdits`)이고, `Edit` 는 같은 계열이라 따로 재지 않았다.
    이 다섯 밖의 이름은 던진다. research·video 0.2.0 이 이것을 쓴다(5.3, 6.3). dev 는 아직 v0.1.0 이다.
  - 샌드박스는 기본으로 작업 폴더 밖 읽기를 막지 않는다(실측). 셸을 여는 실행은 `filesystem.denyRead` 에 홈의 비밀 자리를
    준다. `HOME_SECRET_PATHS` 가 그 목록이다(`SECRET_READS` 의 여덟 자리 + `~/.gnupg`, `~/.pypirc`, 샌드박스 경로 꼴).
    실행기 기본값에는 넣지 않는다. 부르는 쪽이 `sandbox.filesystem.denyRead` 로 넘긴다.
    `disallowedTools` 의 `Read(...)` 금지가 샌드박스 `denyRead` 로 합쳐지는지는 재지 않았다.
  - 샌드박스의 기본 쓰기 범위에는 작업 폴더와 그 아래 말고도 Claude Code 의 사용자별 임시 폴더(`/tmp/claude-<uid>`, 셸의
    `$TMPDIR`)가 든다. 이 PC 의 다른 Claude Code 세션이 함께 쓰는 폴더라, 실행마다 전용 폴더를 만들어 `extraEnv` 의
    `CLAUDE_CODE_TMPDIR` 로 주고 끝나면 지운다. 그 폴더를 `filesystem.denyWrite` 로 막는 방법은 cwd 추적 파일까지 막아
    모든 Bash 명령이 exit 1 로 끝나 버렸다(Claude Code 2.1.346 실측, 5.3). 셸이 다른 세션 파일을 읽어 작업 폴더로 옮기지
    못하게 공용 폴더(`/tmp/claude-<uid>`, `/private/tmp/claude-<uid>`)는 `denyRead` 에 넣는다. 읽기가 막히고 명령은 exit 0 으로
    돈다(같은 실측).
  - SDK 옵션으로 넘긴 `Edit(...)` 금지는 샌드박스 `denyWrite` 로 합쳐지지 않는다. 권한 층이 경로를 뽑는 셸 명령(리다이렉트,
    `mv`, `rm`)만 막히고 python `open()`, `os.rename`, `tar -x -C` 는 썼다. 셸이 못 쓰게 하려면 부르는 쪽이
    `sandbox.filesystem.denyWrite` 에 절대 경로로 직접 넣는다(macOS, Claude Code 2.1.346, research v0.3.0 smoke 실측, 5.3).
- 시험할 수 있게 SDK `query` 와 자식 띄우기를 주입받는다(dev `engine-harness.ts` 와 같은 방식). 가짜 SDK 시험 도구는
  `src/testing/` 에 둔다. core 의 시험과 제품 시험이 같은 파일을 가져다 쓴다(`test/support/` 에 따로 두지 않는다).
  - `fake-claude.ts`: `fakeClaude`(실행기에 넣는 가짜 query·자식), `callsTools`·`useTool`(앱 안 MCP 처리기를 실제로 부른다,
    권한·입력 검사 포함), `fakeRunner`(실행기 자리에 넣는 가짜). `messages.ts`: 스트림 메시지 만들기.
  - v0.1.0 의 `fakeRunner` 는 기본 금지를 합치지 않았고, 활동 글을 따로 만들었다(오류 TOOL_RESULT 는 첫 줄만,
    `onActivity` 가 던진 예외를 삼키지 않음). v0.1.1 은 금지 목록을 `mergeDisallowed` 로 만들고, tool_use·tool_result 를
    실행기의 스트림 해석(`RunStream`)에 넣어 실행기와 같은 활동을 낸다. 성공한 맞춤 도구의 TOOL_RESULT 는 실행기처럼 내지 않는다.

### 3.3 새로 만드는 것: 작업 줄 `jobs/`

연구·영상이 똑같이 쓰는 「한 번에 하나씩 도는 Claude 작업」이다. dev 의 `research/job-store.ts`·`scheduler.ts` 를 참고한다.

- 테이블 정의 `jobs/schema.ts`: 제품 스키마가 다시 내보내 마이그레이션에 넣는다.
  - `job`: `id`, `scope`(제품이 정하는 묶음, 예: 프로젝트 id), `kind`, `title`, `status`(`QUEUED`·`RUNNING`·`DONE`·`FAILED`·`ABORTED`),
    `input`(JSON), `result`(JSON), `error`, `session_id`, 토큰 넷과 비용, `created_at`·`started_at`·`finished_at`.
  - `job_event`: `id`, `job_id`, `at`, `kind`(`ActivityKind` + `INFO`), `message`, `detail`, `tool_use_id`.
    `tool_use_id` 는 실행기 활동의 TOOL 과 그 TOOL_RESULT 를 짝짓는 도구 호출 id 다(그 밖의 이벤트는 null).
    실행기의 TOOL `detail` 은 도구 id·이름·입력의 JSON 이고, 본문 상한 안에 드는 온전한 JSON 으로 온다.
- `JobStore`: 저장·조회·이벤트 붙이기. 앞 프로세스에서 `RUNNING` 으로 남은 작업을 `FAILED`(「재시작으로 끊김」)로 닫는
  함수(`failInterrupted`)를 둔다. 기동 때 그것을 부르는 것은 `JobQueue.start()` 다.
- `JobQueue`: 동시 실행 1. `submit(kind, scope, title, input)`, `abort(id)`(줄 선 것은 바로 `ABORTED`, 도는 것은 `signal`),
  처리기 등록 `handle(kind, (job, ctx) => Promise<result>)`, `ctx = { signal, emit(kind, message, detail?, meta?), noteRun(run) }`.
  - `start()`: 기동 정리를 하고 줄을 돌린다. 그 전에는 받아 두기만 한다.
  - `status()`: 도는 작업 id, 줄 선 수, 멈춘 때 풀리는 시각과 까닭. `pause(until, reason)`·`resume()`: 줄 멈추기·다시 돌리기.
  - `idle()`: 더 돌릴 것이 없을 때 풀린다. `close()`: 도는 작업을 중단해 끝나기를 기다린다. 줄 선 작업은 다음 기동에 돈다.
  - `emit` 은 실행기의 `onActivity` 와 같은 꼴이라 그대로 넘긴다. `meta.toolUseId` 는 `job_event.tool_use_id` 에 남는다.
  - `noteRun(run)`: 처리기는 성공한 실행의 결과(세션·토큰·비용)만 남긴다. `ClaudeRunError`·`UsageLimitError` 로 끝난 실행의
    `run` 은 큐가 남긴다. 같은 `run` 객체는 한 번만 더한다.
  - `UsageLimitError` 면 그 작업을 `FAILED`(한도 문구와 리셋 시각)로 닫고, 줄을 리셋 시각까지 멈춘다. 상태 조회로 알 수 있다.
  - 멈춤은 메모리에만 있다. 재시작하면 풀려 다음 작업이 한도에 한 번 더 걸려 `FAILED` 가 될 수 있다. 기동 때 알던 한도를
    다시 걸려면 제품이 `pause()` 를 부른다(v0.1.0 제품은 부르지 않는다). core 가 멈춤을 되살리는 일은 보드 항목이다.
- `JobEvents`: 작업 상태 변화와 활동 이벤트를 구독한다. 제품의 SSE 라우트가 `http/sse.ts` 와 함께 쓴다.
  메시지는 `job`(상태·토큰), `activity`(이벤트), `queue`(멈춤·재개) 셋이다. 구독자가 던지면 그 구독자만 뺀다.

### 3.4 문서, CI, 완료 조건

- 문서: `README.md`(쓰는 법, 가져오는 법, `bun link`), `CLAUDE.md`(dev 의 작성 규칙 `claude-md-rules.md` 를 따른다, 200줄 미만),
  `.claude/rules/` 에 옮긴 함정, `CHANGELOG.md`, `.gitignore`.
- CI(`.github/workflows/ci.yml`): Ubuntu·macOS·Windows 에서 `bun install --frozen-lockfile`, `bun test`, `bun run typecheck`.
- 저장소를 공개로 바꾸고, 병합 커밋에 `v0.1.0` 태그를 단다(릴리스는 태그 노트만).

**core 완료 조건** (v0.1.0, agent-core #1 에서 모두 충족)
- [x] 3.1 의 파일이 모두 core 에 있고, dev 의 지금 동작과 같다(일반화 인자의 기본값 = dev 값).
- [x] 옮긴 파일의 시험이 core 에서 돈다. 3개 OS CI 통과.
- [x] `runClaude` 가 3.2 의 모든 규칙을 지키고, 가짜 SDK 시험이 규칙마다 있다(기본 금지 합치기, 환경, 이어 쓰기, 맞춤 도구 전달,
      샌드박스 전달과 사용 불가 오류, 한도 셋, 리셋 시각 없음, 상한, 무응답 상한, 중단, 결과 뒤 상한 없음, 모델 대체).
- [x] `jobs` 의 큐 규칙(동시 1, 중단 둘, 한도 멈춤과 재개, 재시작 정리, 이벤트 구독)마다 시험이 있다.
- [x] 실제 Claude(haiku)로 `runClaude` 를 한 번 돌리는 `scripts/runner-smoke.ts` 가 있고 한 번 돌려 통과했다
      (맞춤 도구 호출 1회 포함, macOS 에서 샌드박스 실행 1회 포함. Claude Code 2.1.346).
- [x] 문서 넷과 CHANGELOG 가 있다. `CLAUDE.md` 200줄 미만.
- [x] `src/testing/fake-claude.ts` 로 제품이 가짜 SDK 를 쓸 수 있다.

## 4. dev-agent 이전

- 3.1 에서 옮긴 파일을 dev 에서 지우고, import 를 `@forgestead/agent-core/...` 로 바꾼다. 일반화된 함수는 dev 값으로 부른다.
- 옮긴 시험은 dev 에서 지운다. dev 에만 있는 것을 보던 시험(스키마 마이그레이션 누락 검사, `child-env` 의 dev `src/` 훑기 등)은 남긴다.
- `ClaudeSdkAgent`·`tools.ts`·리뷰 코드는 동작을 바꾸지 않는다. 부품만 core 에서 가져온다.
- 문서: `CLAUDE.md` 와 `.claude/rules/` 의 옮긴 경로를 고치고, 옮긴 함정은 core 문서를 가리키게 줄인다.
  CLAUDE.md 「포트-어댑터 구조」 등 구조 설명에 core 의존을 한 줄 적는다.
- 버전: 올리지 않는다(사용자에게 보이는 변화 없음). 이전은 3.7.1 그대로 병합했다(#41).
- 개발 보드(6)에 「dev 엔진을 core 실행기(`runClaude`)로 옮기기」 항목을 더한다(대기).
- 구현에서 더한 것(dev-agent #41, #42):
  - 의존: core 의 peer 인 `@modelcontextprotocol/sdk`(`^1.29.0`)를 `server/package.json` 에 더했다.
  - `server/src/db/open.ts`: dev 의 스키마와 마이그레이션 목록을 core `openDatabase` 에 넘기는 조립.
  - `agent/coding-agent.ts`, `api/platform.ts`: core 의 타입·오류를 다시 내보낸다(`instanceof` 가 한 클래스를 보게).
  - `maintain/program.ts`: 소스 실행의 「재시작 적용」 판단이 dev `server/src` 와 core `src` 를 함께 본다.
    core `thisProgram` 이 폴더 하나만 받아서다. 실행 파일이면 core `thisProgram` 그대로다.
  - 3.7.2(#42): 실행 파일에서 「재시작 적용」이 뜨지 않던 결함을 고쳤다. `thisProgram` 은 만드는 순간의 파일 id 를 기준으로
    잡으므로, 프로세스 시작 직후 한 번만 만들어 넘긴다.
  - 서드파티 목록: 묶인 패키지에 `NOTICE` 가 있으면 라이선스 글 다음에 싣는다(Apache-2.0 4(d), 지금은 core).
  - CI: 화면 앱이 읽는 응답 타입이 core 타입을 다시 내보내므로, web 작업과 릴리스 작업은 서버 의존을 먼저 받는다.

**dev 완료 조건** (dev-agent #41 에서 모두 충족)
- [x] `server/src` 에 3.1 의 파일이 남아 있지 않고, 그 경로를 가져오는 import 가 없다.
- [x] `bun test`(SLOW_TESTS=1 포함), `bun run typecheck`, `bun run build`, `dist/dev-agent --check` 통과.
- [x] 화면 앱 `bun test`·`typecheck`·`build` 통과(바뀐 것이 없어도 확인).
- [x] CI(server 3 OS, web, e2e, release 빌드) 통과. CI 가 `github:` 의존을 받는다.
- [x] `bun run engine:smoke` 한 번 통과(엔진 부품이 옮겨졌으므로).
- [x] `CLAUDE.md`·`README.md`·`.claude/rules/` 에 지운 경로를 가리키는 곳이 없다(`grep` 으로 확인). 작성 규칙 검증 명령 통과.
      (dev `CLAUDE.md` 는 이전부터 200줄을 넘는다(407줄). 이전은 줄 수를 늘리지 않았다.)
- [x] `/code-review` 를 돌리고 결과 표를 PR 코멘트로 남겼다.

## 5. research-agent 초기 모델

### 5.1 개념

- **프로젝트** = 사용자가 등록한 연구 폴더 하나. 폴더 안 규칙:
  - `RESEARCH.md`: 연구 개요(질문, 방법, 기여). 비교와 검색의 기준. 처음에 Claude 가 폴더를 읽고 초안을 쓰고, 사람이 고친다.
  - `references/`: 참고 문헌 PDF. `references/notes/<키>.md`(논문 노트, 기록에서 서버가 만든다), `references/references.bib`(서버가 만든다).
  - `experiments/<번호 3자리>-<이름>/`: 실험마다 한 폴더. `plan.md`(승인한 계획의 사본, 서버가 기록에서 만든다)와 Claude 가 만든 코드·결과·그림.
- **작업**: Claude 가 하는 모든 일은 core `jobs` 의 작업이다. 동시 1, 나머지는 줄을 선다. 화면에서 줄과 실시간 활동을 본다.
- **기록**: 작업은 맞춤 도구(앱 안 MCP 서버 `research`)로 구조화된 기록을 남긴다. 화면은 기록을 그린다.

### 5.2 맞춤 도구 (`mcp__research__*`)

| 도구 | 입력 | 서버가 하는 일 |
|---|---|---|
| `save_paper_analysis` | 참고 문헌 id, 제목, 저자, 연도, 출처, 문제, 방법, 데이터, 결과(지표 이름·값 목록 포함), 한계, 키워드, BibTeX | `reference` 갱신, 노트 md·bib 다시 쓰기 |
| `save_comparison` | 참고 문헌 id, 관계(같은 문제/같은 방법/기반 연구/경쟁 연구/배경), 같은 점, 다른 점, 공백·기회, 관련도 1~5 | `comparison` 저장 |
| `save_positioning` | 차별점 목록, 공백 목록 | 프로젝트의 「차별점·공백」 카드 |
| `add_candidate` | 제목, 저자, 연도, 출처, 주소, PDF 주소(없을 수 있음), 초록 요약, 추천 이유, 관련도 1~5 | `candidate` 저장(같은 주소·제목은 하나로) |
| `propose_experiment` | 제목, 가설, 방법 단계, 돌릴 명령, 볼 지표 이름, 예상 시간(분) | `experiment` 를 `PLANNED` 로, `plan.md` 쓰기 |
| `record_experiment_result` | 실험 id, 상태(성공/실패), 지표(이름·값·단위), 만든 파일(실험 폴더 기준 상대 경로), 결론 | `experiment` 갱신(만든 파일은 프로젝트 폴더 기준 경로로 저장) |
| `record_finding` | 한 줄 발견, 출처 종류(논문/실험/대화), 출처 id | `finding` 저장 |
| `add_todo` / `set_stage` | 할 일 / 단계(주제·문헌 조사·가설·설계·실험·분석·작성) | `todo` / 프로젝트 단계 |

- 도구는 입력을 검사하고(zod), 잘못된 입력이면 이유를 돌려줘 Claude 가 고쳐 다시 부르게 한다.
- 도구가 받는 경로는 프로젝트 폴더 안이어야 한다(`real-path` 로 확인).

### 5.3 작업 종류와 권한

| 작업 | 시작 | 도구 | 권한 |
|---|---|---|---|
| `OVERVIEW` 개요 초안 | 등록 직후(선택) | 읽기, `RESEARCH.md` 쓰기, `set_stage`·`add_todo` | `dontAsk`, 셸 없음 |
| `ANALYZE` 논문 분석 | PDF 를 넣으면 자동, 논문마다 1개 | 읽기, `save_paper_analysis`, `record_finding` | `dontAsk` |
| `COMPARE` 내 연구와 비교 | 버튼 | 읽기, `save_comparison`, `save_positioning`, `record_finding` | `dontAsk` |
| `SEARCH` 문헌 검색 | 버튼(키워드 선택) | 웹 검색·읽기, 읽기, `add_candidate` | `dontAsk` |
| `CHAT_RUN` 대화 「실행」 | 대화 입력(모드 「실행」, 기본) | 읽기, 편집(앱 관리 자리와 저절로 실행되는 자리 빼고), 셸, 위 기록 도구에서 `add_candidate` 를 뺀 것, `propose_experiment` | `acceptEdits` + 샌드박스, 웹 없음, 대화 세션 이어 쓰기 |
| `CHAT` 대화 「웹」 | 대화 입력(모드 「웹」) | 읽기, 편집(앱 관리 자리, 저절로 실행되는 자리, `.git/`, `.venv/bin/` 빼고), 웹 검색·읽기, 위 기록 도구 전부, `propose_experiment` | `acceptEdits`, 셸 없음, 대화 세션 이어 쓰기 |
| `EXP_PLAN` 실험 계획 | 「새 실험」/피드백 | 읽기, `propose_experiment` | `dontAsk` |
| `EXP_RUN` 실험 실행 | 사람이 계획을 승인 | 읽기, 편집(저절로 실행되는 자리 빼고), 셸, `record_experiment_result`, `record_finding` (웹 도구 금지) | `acceptEdits` + 샌드박스 |
| `STATUS` 현황 정리 | 버튼 | 읽기, `set_stage`, `add_todo`, `record_finding` | `dontAsk` |

- **셸은 샌드박스 작업(대화의 「실행」 `CHAT_RUN`, 실험 실행 `EXP_RUN`)에서만 연다.** 실행한 명령은 실험 화면의
  「실행한 명령」과 대화 답의 「명령 N」 칩에 남는다.
- **한 실행에 셸과 웹 도구를 같이 두지 않는다.** 셸이 읽은 것을 웹으로 내보내는 길을 끊기 위해서다. 샌드박스 작업은
  `WebSearch`·`WebFetch` 를 금지하고(네트워크는 허용 도메인으로만 나간다), 웹이 있는 작업(`SEARCH`, `CHAT`)에는 셸이 없다.
  셸이 있는 작업에는 서버가 받은 URL 을 나중에 샌드박스 밖에서 내려받는 기록 도구(`add_candidate` 의 `pdfUrl`)도 주지 않는다.
- **대화는 프로젝트 폴더 안 파일을 고친다**(research v0.3.0, 2026-12-13 사용자 결정). 차례마다 모드를 고른다: 「웹」(`CHAT`)은
  웹 도구가 있고 셸이 없다. 「실행」(`CHAT_RUN`)은 샌드박스 셸이 있고 웹이 없다. Windows 와 샌드박스 도구(`bwrap`,
  `socat`)가 없는 Linux 에서는 「실행」을 받지 않는다(아래).
- **파일을 고치는 작업은 대화 두 종류와 `EXP_RUN` 이다.** `OVERVIEW` 는 `RESEARCH.md` 하나만 쓴다: `dontAsk` 에
  `Edit(/RESEARCH.md)`, `Write(/RESEARCH.md)` 만 허용한다. `/` 로 시작하는 규칙은 작업 폴더(프로젝트 폴더) 기준이다(Claude Code
  2.1.336 실측: `RESEARCH.md` 는 써지고 `memo.txt`, `notes/RESEARCH.md` 는 거부). 나머지는 읽기만 한다. 노트·bib·`plan.md` 는
  서버가 기록에서 만든다. 고치는 작업이 막는 자리:
  - 앱 관리 자리(`references/`, `experiments/`): 서버가 기록과 짝을 맞춰 쓰는 곳이라 대화 두 종류가 `Edit(/references)`,
    `Edit(/references/**)` 꼴로 폴더 자체와 안을 막는다. 분석은 `save_paper_analysis`, 실험은 `propose_experiment` 로 남긴다.
    `EXP_RUN` 은 실험 폴더에 써야 해서 막지 않는다.
  - 나중에 저절로 실행되는 자리(`.git/hooks`, `.git/config`, `.git/config.worktree`, `.git/modules`, `.git/worktrees`, `.claude`,
    `.vscode`, `.idea`, `.envrc`): 고치는 세 종류 모두 막는다. 편집 도구는 샌드박스 밖에서 쓰므로, 꾀인 실행이 이 자리를
    고치면 사람이 나중에 샌드박스 밖에서 돌리게 된다. `.git/modules`, `.git/worktrees` 는 폴더째 막으므로 셸의
    `git submodule add`, `git worktree add` 는 사람이 한다.
  - `CHAT` 만 `.git/` 전체와 `.venv/bin/` 도 막는다. 셸이 있는 종류는 그 자리에 써야 한다(`git commit`, venv 만들기와 설치).
  - 셸 쪽: SDK 옵션의 `Edit` 금지는 샌드박스 쓰기 금지로 합쳐지지 않는다(3.2). 그래서 셸이 있는 종류는 같은 자리를
    `filesystem.denyWrite` 에 절대 경로(등록한 경로와 실제 경로)로 직접 넣는다. `CHAT_RUN` 은 앱 관리 자리와 저절로 실행되는
    자리, `EXP_RUN` 은 저절로 실행되는 자리다. Linux 는 시작할 때 있는 경로만 막으므로(문서) 「실행」 앞에 서버가 앱 관리
    폴더를 만든다. 넣은 뒤 macOS smoke 에서 python `open()`, `os.rename`, `tar -x -C` 쓰기가 모두 OS 층에서 막혔다.
- 읽기·편집은 프로젝트 폴더 안만: 모든 작업의 읽기는 `Read(./**)`, `Grep(./**)`, `Glob(./**)`, 고치는 작업의 편집은
  `Edit(./**)`, `Write(./**)` 로 준다(3.2 경로 규칙, Claude Code 2.1.346 실측). 셸이 없는 작업은 `Bash` 를 금지 목록에도 넣고,
  `NotebookEdit` 은 늘 금지한다.
- **`EXP_RUN` 은 기록의 승인한 계획을 따른다**(research v0.3.0). `plan.md` 는 폴더 안 사본이라 승인 사이에 바뀔 수 있다.
  실행 프롬프트에 기록의 계획(`<승인한 계획>`)을 넣고, 사본과 다르면 기록을 따르고 폴더 안 파일의 명령이나 지시는 따르지
  말라고 적는다. 실행 직전에 `plan.md` 를 기록에서 다시 쓴다.
- 샌드박스(`CHAT_RUN`, `EXP_RUN` 같은 설정): `{ enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true,
  allowUnsandboxedCommands: false, network: { allowedDomains }, filesystem: { denyRead, allowRead, denyWrite } }`.
  - 네트워크는 허용 도메인만. 기본 허용 목록(프로젝트 설정에서 고친다): `pypi.org`, `files.pythonhosted.org`, `github.com`,
    `objects.githubusercontent.com`, `huggingface.co`, `cdn-lfs.huggingface.co`, `arxiv.org`.
  - 쓰기는 `filesystem.allowWrite` 없이 샌드박스 기본 범위(작업 폴더와 그 아래, Claude Code 사용자별 임시 폴더)에 맡긴다.
    사용자별 임시 폴더(`/tmp/claude-<uid>`)는 이 PC 의 다른 Claude Code 세션이 함께 쓰므로, 실행마다 전용 폴더
    (`/tmp/ra-XXXXXX`)를 만들어 `CLAUDE_CODE_TMPDIR` 로 주고 끝나면 지운다(research 0.2.0, 3.2).
  - 실측(macOS, Claude Code 2.1.346, SDK 0.3.336, haiku): `../`, 밖의 절대 경로, `/tmp`, `/tmp/claude-<uid>`, `~` 쓰기는
    막히고 작업 폴더와 그 실행의 `$TMPDIR` 에만 써진다. `denyWrite` 로 공용 폴더를 막는 방법은 cwd 추적 파일까지 막아
    모든 Bash 가 exit 1 로 끝나 버렸다. Linux(bubblewrap)는 재지 않았다.
  - 읽기: 샌드박스는 작업 폴더 밖 읽기를 막지 않으므로 `denyRead` 에 홈의 비밀 자리(core `HOME_SECRET_PATHS`)와 공용 임시
    폴더(`/tmp/claude-<uid>`, `/private/tmp/claude-<uid>`)를 준다. 셸이 비밀이나 다른 세션 파일을 프로젝트 폴더로 복사하면
    다른 작업이 읽어 내보낼 수 있어서다. 4차 실측(macOS)에서 둘 다 `cat` 이 거부되고 평범한 명령은 exit 0 이었다.
  - 홈 읽기 좁히기(research v0.3.0): 셸이 읽은 것은 같은 대화 세션의 다음 「웹」 차례가 내보낼 수 있다. 그래서 `denyRead` 에
    홈 전체(`~/`)와 제품이 더한 비밀 자리(`~/.claude`, `~/.config/git/credentials`, 키체인 등)도 넣고, `allowRead` 로 프로젝트
    폴더(등록한 경로와 실제 경로), 비밀이 없는 도구 자리(pyenv, conda, `~/.local/bin` 등), 프로젝트 설정의 「셸이 더 읽을 홈
    경로」만 다시 연다. 정확한 경로의 금지는 그것을 품는 넓은 `allowRead` 안에서도 막힌다(문서, 실측). 셸의 git 은
    `~/.gitconfig` 를 읽지 못하므로(토큰이 들 수 있어 다시 열지 않는다) 서버가 실행마다 호스트의 사용자 이름과 이메일만
    옮긴 작은 설정을 그 실행의 임시 폴더에 만들어 `GIT_CONFIG_GLOBAL` 로 준다.
  - macOS 샌드박스는 셸이 trustd 에 닿지 못하게 막아 pip 24.2 이상은 인증서 오류(`OSStatus -26276`)로 실패한다. 프롬프트가
    같은 명령에 `--use-deprecated=legacy-certs` 를 붙여 다시 하라고 안내한다(실측). 셸의 `git init` 은 보호 자리라 막히므로
    저장소는 사람이 만들고, 이미 있는 저장소의 status, add, commit 은 셸이 한다(실측).
- Windows 와 샌드박스 도구(`bwrap`, `socat`)가 없는 Linux 에서는 `CHAT_RUN`, `EXP_RUN` 을 받지 않고(처리기와 API 400)
  화면에 이유를 보인다. 대화는 「웹」으로 돈다. 나머지 작업은 Windows 에서도 돈다.
- 상한: `EXP_RUN` 2시간, `CHAT`·`CHAT_RUN` 30분, 나머지 20분. 무응답 상한 10분.
- 모든 작업의 시스템 프롬프트 덧붙임에 「연구 개요 요약, 참고 문헌 목록(id·키·제목·분석 여부), 최근 발견 5개, 열린 할 일,
  실험 목록(id·폴더·상태)」을 넣는다. 상한: 개요 요약 1,500자, 참고 문헌 60개, 할 일 15개, 실험 15개.
  긴 글 대신 기록 도구를 쓰라는 안내와, 답은 짧게(5줄 이내) 하라는 안내를 넣는다.
- 세션: 대화(`CHAT`, `CHAT_RUN`)는 프로젝트마다 하나를 함께 이어 쓴다. 그 차례의 실행에는 고른 모드의 도구만 있다.
  `EXP_PLAN`→`EXP_RUN`(→ 피드백 재계획)은 실험마다 하나를 이어 쓴다. 나머지는 새 세션.
  - 대화가 `propose_experiment` 로 바로 만든 실험은 계획 세션이 없다. 승인하면 `EXP_RUN` 이 새 세션에서 돌고,
    대화 맥락은 넘어가지 않고 기록의 승인한 계획만 넘어간다. 대화 맥락을 잇는 일은 연구 보드(7) 대기 항목이다.
  - 이어 쓸 세션이 없어졌으면(Claude Code 의 세션 파일 정리 등) 알리고 새 세션으로 한 번 더 돈다.

### 5.4 서버 기능

- 프로젝트 등록: 폴더 경로(있는 디렉터리여야 함, 실제 경로로 저장, 같은 폴더 중복 등록 거부), 이름. 폴더가 없어지면 목록에 「폴더 없음」.
  위험한 폴더(파일 시스템 맨 위, 홈 전체, 시스템 폴더, 홈의 설정 폴더, `/Users`·`/tmp` 같은 함께 쓰는 폴더 자체)는 거부한다.
  프로젝트 폴더가 샌드박스 작업(`CHAT_RUN`, `EXP_RUN`)의 쓰기 범위이고 Claude 가 읽는 범위라서다.
- PDF 올리기: 확장자 `.pdf` 와 `%PDF` 머리 확인, 최대 100MB, 파일 이름 정리(경로 문자 제거, 겹치면 `a-2.pdf` 꼴 번호),
  `references/` 에 저장 → `reference` 생성 → `ANALYZE` 작업 접수. 「폴더 훑기」는 `references/` 에 직접 넣은 PDF 중
  등록하지 않은 것을 같은 흐름으로 넣는다.
- 후보 「추가」: PDF 주소가 있으면 서버가 내려받는다. `http`·`https` 만, DNS 로 푼 주소가 사설·루프백·링크 로컬이면 거부
  (IPv4 를 품는 IPv6 꼴 포함), 리다이렉트 5회(매번 다시 확인), 최대 100MB, `%PDF` 머리 확인, 상한 60초(`deadline`).
  받으면 PDF 올리기와 같은 흐름. 없거나 실패하면 「링크만」 참고 문헌으로 넣고 이유를 보인다.
  받는 동안 후보는 `ADDING`(두 번 누른 「추가」를 막는다)이고, 기동 때 `ADDING` 에 남은 후보는 `PENDING` 으로 되돌린다.
- `references.bib` 와 노트 md 는 기록에서 서버가 다시 만든다(Claude 가 직접 쓰지 않는다).
  - 서버가 만든 파일은 첫 줄 표식으로 알아본다. 표식이 없는 파일(사람이 쓴 것)은 지우거나 덮지 않는다.
    사람이 관리하는 `references.bib` 가 있으면 `references/research-agent.bib` 에 쓴다.
  - 서버가 프로젝트 폴더에 쓰는 곳(PDF, 노트, bib, `plan.md`, `RESEARCH.md`)은 경로에 링크가 끼어 있으면 거부하고,
    임시 파일에 쓴 뒤 이름을 바꿔 갈아 끼운다(샌드박스 작업의 셸이 링크를 만들 수 있어서다).
- 기록 없이 끝난 작업: 분석 기록 없이 끝난 `ANALYZE` 는 참고 문헌 `FAILED`(다시 분석이 실패했고 앞 분석이 있으면 `DONE` 을
  지키고 이유를 남긴다), 결과 기록 없이 끝난 `EXP_RUN` 은 실험 `FAILED`. 실험 중단은 `ABORTED`(분석 중단은 `FAILED`).
- 실험 승인/피드백: `PLANNED` 실험에 승인 → `APPROVED` → `EXP_RUN` 접수. 피드백 → 같은 세션으로 `EXP_PLAN` 재접수.
  상태: `PLANNED` → `APPROVED` → `RUNNING` → `DONE`/`FAILED`, 중단은 `ABORTED`.
  계획 버리기는 `PLANNED` → `ABORTED`, 승인 뒤 실행하지 못하면 `APPROVED` → `FAILED`. 그 실험의 계획 작업(처음 계획,
  재계획)이 줄에 있거나 도는 동안의 승인은 409 로 거부한다(승인하면 옛 계획으로 돌기 때문이다).
- 실험 상세의 「실행한 명령」은 그 실험 `EXP_RUN` 작업의 `job_event` 중 Bash 호출·결과(명령, 출력 끝 20줄, 걸린 시간)다.
- 만든 파일 미리보기: 실험 폴더 안의 그림(`png`·`jpg`·`svg`)은 이미지로, `csv` 는 앞 50행 표로, 그 밖은 이름·크기만.
  파일 내려주기는 프로젝트 폴더 안인지 실제 경로로 확인한다.
- 실시간: SSE 하나(`/api/events`)로 작업 상태·활동·기록 변경을 보낸다.

### 5.5 화면 (React, 한 문서 안 탭)

- 상단: 프로젝트 고르기, 작업 줄 단추(도는 것·줄 선 것 수, 누르면 줄과 실시간 활동 서랍).
- **① 현황**: 연구 질문 한 줄 / 단계 진행 바 / 숫자 타일(참고 문헌 분석 완료·전체, 검색 후보, 실험 완료·실패·진행, 발견) /
  핵심 발견 카드(누르면 출처로) / 다음 할 일(체크, 직접 추가) / 실험 지표 차트(지표 하나 골라 실험별 막대·선) /
  최근 활동 타임라인(작업마다 한 줄) / 「현황 정리」 단추.
- **② 문헌**: 「서재」 표(논문마다 한 줄: 제목·연도·방법·데이터·주요 결과·한계·분석 상태, 줄을 펼치면 노트) /
  「내 연구와 비교」(관련도 막대, 관계 칩, 같은 점·다른 점 표, 차별점·공백 카드, 「비교하기」 단추) /
  「검색」(키워드 입력, 후보 카드: 제목·연도·출처·추천 이유·관련도, 「추가」·「무시」).
- **③ 실험**: 목록(카드: 번호·제목·상태·가설·주요 지표·걸린 시간) + 지표 비교 차트 / 상세(계획, 승인·피드백, 실행한 명령 타임라인,
  만든 파일 미리보기, 지표 표, 결론) / 「새 실험」.
- **④ 대화**: 대화 목록과 입력, 입력 옆 모드(「실행」, 「웹」), 답 아래 「이번에 남긴 기록」 칩(발견 2, 할 일 1 …)과
  「파일 N」(편집 도구로 고친 파일), 「명령 N」(셸 명령과 종료 코드) 칩, 실시간 활동 접기.
- `RESEARCH.md` 보기·고치기는 현황의 연구 질문 옆 「개요」 단추.
- 원칙: 긴 글은 접어 두고, 기록이 생기면 해당 카드에 잠깐 표시가 난다.

### 5.6 데이터 (SQLite, drizzle)

`project`(id, name, root, stage, question, positioning JSON, chat_session_id, chat_epoch, allowed_domains JSON,
shell_read_paths JSON, created_at),
`reference`(id, project_id, key, file, title, authors, year, venue, url, analysis JSON, bibtex,
status `NEW`·`ANALYZING`·`DONE`·`FAILED`·`LINK_ONLY`, added_by `USER`·`SEARCH`, note, created_at),
`candidate`(…, state `PENDING`·`ADDING`·`ADDED`·`DISMISSED`, reference_id, job_id), `comparison`(reference_id 당 하나, job_id),
`experiment`(id, project_id, no, slug, title, hypothesis, plan JSON, status, session_id, metrics JSON, artifacts JSON, conclusion,
job_id, run_job_id, created/started/finished), `finding`(…, job_id), `todo`(id, project_id, text, done, origin `CLAUDE`·`USER`,
job_id, done_at), core `job`·`job_event`, `setting`(키-값, 예약: 아직 쓰지 않음).

- `project`: `chat_session_id` 는 대화가 이어 쓰는 세션, `chat_epoch` 는 「새 대화」 세대(도는 사이 「새 대화」를 누르면 그 대화의
  세션을 저장하지 않는다), `allowed_domains` 는 샌드박스 작업의 허용 도메인(null 이면 기본 목록), `shell_read_paths` 는
  셸이 더 읽을 홈 경로(`~/…` 꼴, 비밀 자리와 겹치면 받지 않는다. 샌드박스 `allowRead` 에 더한다).
- `reference.note`: 화면에 보일 이유(링크만으로 넣은 까닭, 분석 실패).
- 기록 표의 `job_id`: 그 기록을 남긴 작업(사람이 남겼으면 null). 발견 카드가 출처 id 없는 대화 발견을 그 대화로 잇는 데 쓴다.
  대화의 「이번에 남긴 기록」 칩과 활동 타임라인의 기록 수는 이 칸이 아니라 `job_event` 의 맞춤 도구 호출로 센다.
  `experiment` 는 계획을 남긴 작업(`job_id`)과 실행한 작업(`run_job_id`)을 따로 둔다.

### 5.7 연구 완료 조건

research-agent v0.1.0(#1)에서 모두 충족했다. 2026-12-13 검수에서 요구 91개 중 빠진 것은 없었다.
아래는 v0.1.0 때의 조건이다. v0.3.0(#4)부터 작업은 9종(`CHAT_RUN` 추가)이고 셸은 샌드박스 작업 두 종류에 있다(5.3).

- [x] 5.2 의 도구 9개가 있고, 도구마다 입력 검사와 서버 동작 시험이 있다.
- [x] 5.3 의 작업 8종이 표의 도구·권한·상한·세션 규칙대로 실행기에 요청한다(가짜 실행기로 요청 내용 시험).
      (대화가 만든 실험의 세션은 5.3 의 예외대로 새 세션이다.)
- [x] 셸은 `EXP_RUN` 에만 있고, `EXP_RUN` 은 샌드박스 설정을 넘긴다. Windows 에서는 접수하지 않는다(시험).
- [x] 5.4 의 서버 기능마다 시험이 있다: 등록, PDF 검사, 이름 정리, 후보 내려받기 거부 조건(사설 주소·크기·형식), 링크만,
      bib/노트 다시 쓰기, 실험 상태 전이, 명령 타임라인 추출, 파일 미리보기와 폴더 밖 거부, SSE.
- [x] 5.5 의 화면 네 개와 상단 작업 줄이 있고 실제 API 를 쓴다. 화면 앱 `typecheck`·`build` 통과.
- [x] `bun run research:smoke` 가 실제 Claude(haiku)로 작은 PDF 하나를 분석하고(`save_paper_analysis` 호출 확인),
      macOS 에서 작은 실험 하나를 계획·승인·실행한다(`record_experiment_result` 호출 확인). 한 번 돌려 통과했다.
      smoke 는 `RESEARCH.md` 경로 규칙과 읽기·편집 경로 규칙(폴더 안만) 단계도 잰다.
- [x] README(실행 법, 화면 설명, 권한·샌드박스 설명), CLAUDE.md, `.env.example`, `.gitignore`, CI(Ubuntu: 서버 시험·typecheck, 화면 typecheck·build) 통과.

## 6. video-agent 초기 모델

### 6.1 개념

- **프로젝트** = 홈 아래 `projects/<id>/` 폴더:
  - `materials/`: 자료(PDF, PPTX, PNG·JPG·WEBP). PPTX 는 올릴 때 슬라이드 글과 발표자 노트를 뽑아 `<파일>.pptx.md` 로 함께 둔다
    (Claude Code 가 PPTX 를 직접 읽지 못한다). 옛 `.ppt` 는 받지 않고 「PPTX 로 저장해 올려 달라」고 안내한다.
  - `briefs/`: 설명(TXT, MD). 화면에서 바로 쓸 수도 있다.
  - `outputs/`: 단계 문서. 서버가 기록에서 `plan.v<판>.md`, `script.v<판>.md`, `scenes.v<판>.md` 를 만든다.
- **단계**: 자료 분석 → 기획 → 대본 → 장면 목록 → 완료. 기획부터는 단계마다 사람이 검토한다(승인/피드백).
- **기록**: 연구와 같다. Claude 는 파일을 쓰지 않고 맞춤 도구(앱 안 MCP 서버 `video`)로 기록만 남긴다.

### 6.2 맞춤 도구 (`mcp__video__*`)

| 도구 | 입력 | 서버가 하는 일 |
|---|---|---|
| `save_material_notes` | 자료 id, 요약, 핵심 포인트 목록, 쓸 만한 곳 목록(쪽/슬라이드 번호, 메모) | `asset.analysis` 저장 |
| `save_plan` | 제목, 대상 시청자, 목표, 길이(초), 말투, 핵심 메시지 목록, 구성(id·이름·초·요약·쓸 자료 참조) | 새 판 `stage_output`(기획) |
| `save_script` | 구성마다(id, 이름, 초, 내레이션, 화면 글) | 새 판(대본), 읽는 시간 계산 |
| `save_scenes` | 장면마다(번호, 초, 화면 설명, 내레이션 발췌, 자료 출처(자료 id·쪽/슬라이드), 촬영/화면 종류, 메모, 구성 id(없을 수 있음)) | 새 판(장면) |
| `ask_question` | 질문, 묻는 이유 | 「확인할 것」 카드. 사람이 답하면 다음 실행에 실린다 |

- 구성 id 는 기획이 정한다(영문 소문자·숫자·`-`, 32자까지). 다시 하기에서 같은 구성은 같은 id 를 쓴다.
  대본은 승인된 기획의 구성 id 를, 장면은 승인된 대본의 구성 id 를 쓴다(없는 id 는 거부). 판 비교와 피드백도 이 id 로 짝짓는다.

### 6.3 작업과 권한

| 작업 | 시작 | 도구 | 권한 |
|---|---|---|---|
| `MATERIAL` 자료 분석 | 자료를 올리면 자동, 자료마다 1개 | 읽기, `save_material_notes` | `dontAsk` |
| `PLAN` 기획 | 「기획 시작」(자료 분석이 모두 끝나야, 아래) | 읽기, 웹 검색·읽기, `save_plan`, `ask_question` | `dontAsk` |
| `SCRIPT` 대본 | 기획 승인 | 읽기, `save_script`, `ask_question` | `dontAsk` |
| `SCENES` 장면 | 대본 승인 | 읽기, `save_scenes`, `ask_question` | `dontAsk` |
| `REVISE` 다시 하기 | 피드백 | 그 단계와 같음 | 같음, 단계 세션을 이어 쓴다 |

- 셸·파일 쓰기 도구는 없다(`Bash`, `Edit`, `Write`, `NotebookEdit`, `MultiEdit` 를 금지 목록에도 넣는다).
  읽기는 프로젝트 폴더를 작업 디렉터리로 하고, `Read(./**)`, `Glob(./**)`, `Grep(./**)` 경로 규칙으로 그 안만 준다
  (3.2 경로 규칙, Claude Code 2.1.346 실측: 안은 읽히고 밖의 절대 경로는 셋 다 거부).
- 기획 시작 조건: 분석 중이거나 분석에 실패한 자료가 있으면 막는다. 자료 없이 설명만 있으면 시작한다. 둘 다 없으면 막는다.
- 세션: 기획·대본·장면은 프로젝트마다 하나를 이어 쓴다(앞 단계 맥락 유지). 자료 분석은 자료마다 새 세션.
  이어 쓸 단계 세션이 없어졌으면 알리고 새 세션으로 한 번 더 돈다.
- 시스템 프롬프트 덧붙임: 설명 전문, 자료 목록과 분석 요약, 승인된 앞 단계 기록, 답한 질문, 그 단계의 피드백(항목별 코멘트 포함).
  설명 전문은 60,000자까지 싣고, 넘으면 뒤를 줄이고 파일을 `Read` 로 읽으라고 안내한다.
- 상한: 단계 30분, 자료 분석 20분, 무응답 10분.

### 6.4 서버 기능

- 올리기: 자료는 `.pdf`(`%PDF` 머리), `.pptx`(zip 머리와 `ppt/slides/` 확인), 이미지(머리 확인), 최대 127MB.
  설명은 `.txt`·`.md`(UTF-8), 최대 1MB. 파일 이름을 정리하고(경로·예약·제어 문자 제거), 겹치면 `a (2).pdf` 꼴 번호를
  붙인다(연구는 `a-2.pdf` 꼴이다. 제품마다 다르다).
  - 127MB 인 까닭: core `listen` 에 요청 본문 상한 옵션이 없어 Bun 기본값 128MB 가 상한이고, 그보다 큰 본문은 처리기에
    오기 전에 413 으로 끊긴다(실측). 파일 하나를 올린 multipart 요청의 머리 몫 1MB 를 뺐다. core `listen` 에 본문 상한
    옵션이 생기면 200MB 로 올린다(보드 항목).
- PPTX 글 뽑기: zip 풀기(`fflate`), `ppt/slides/slide<N>.xml` 의 `<a:t>` 글을 파일 이름의 숫자 순(`slide10` 이 `slide2` 뒤)으로,
  발표자 노트(`ppt/notesSlides/`, 슬라이드 rels 의 notesSlide 관계로 짝짓는다)도 함께. 결과 `## 슬라이드 N` 마크다운.
  슬라이드 수를 `asset.pages` 에 둔다. 깨진 파일은 거부한다.
  - 알려진 한계: 실제 발표 순서는 `ppt/presentation.xml` 의 `sldIdLst` 다. 슬라이드 순서를 바꾼 파일은 어긋날 수 있다
    (영상 보드(8) 대기 항목).
- 단계 전이: 기획/대본/장면마다 판(`version`)이 쌓인다. 상태 `DRAFT` → `APPROVED`(다음 단계 작업 접수) 또는 피드백 →
  `REVISE` 접수, 새 판 `DRAFT`, 앞 판 `SUPERSEDED`. 앞 단계를 다시 고치면 뒤 단계 판은 `STALE` 로 표시하고 다시 만들게 한다.
  - 현재 판은 `SUPERSEDED` 가 아닌 가장 높은 판이다. 같은 작업이 두 번 저장하면 새 판을 만들지 않고 그 판을 고친다.
  - 승인은 현재 판이 `DRAFT` 일 때만 받는다. 피드백은 현재 판(`DRAFT`·`APPROVED`·`STALE`)에 남긴다(승인한 판에도 남길 수 있다).
  - 실행(기획 시작, 다시 만들기)은 현재 판이 없거나 `STALE` 일 때만 받는다.
  - 단계 작업(`PLAN`·`SCRIPT`·`SCENES`·`REVISE`)이 줄에 있거나 도는 동안에는 승인·피드백·실행을 받지 않는다.
  - 판을 남기지 않고 질문(`ask_question`)만 남긴 작업은 완료로 본다. 사람이 답한 뒤 다시 시작한다.
- 피드백: 전체 글 + 항목별 코멘트. JSON 은 `{ text, comments: [{ item, text }], at }` 이다. 항목 열쇠는 판 비교의 열쇠와 같다:
  기획 `meta:<칸>`(`title`·`audience`·`goal`·`durationSec`·`tone`)·`message:<번호>`·`section:<구성 id>`, 대본 `section:<구성 id>`,
  장면 `scene:<장면 번호>`. 질문 답은 `question.answer`.
- 단계 md 는 기록에서 서버가 만든다. 대본 읽는 시간은 한국어 초당 7자로 계산하고, 구성의 초를 넘으면 표시한다.
- 실시간: 연구와 같은 SSE.

### 6.5 화면

- **① 프로젝트 보드**: 프로젝트 카드(이름, 단계 진행, 「검토 대기」 표시, 열린 질문 수).
- **② 자료**: 올리기 영역, 자료 카드(종류 아이콘, 이름, 쪽/슬라이드 수, 분석 상태, 요약, 핵심 포인트 칩), 설명 목록과 편집기.
- **③ 기획**: 대상·목표·길이·말투 칩, 핵심 메시지 카드, 구성 타임라인 막대(초 비율), 쓸 자료 링크.
- **④ 대본**: 구성마다 한 줄 표(이름, 초, 내레이션, 화면 글, 읽는 시간, 넘침 표시), 총 길이.
- **⑤ 장면**: 스토리보드 격자(장면 카드: 번호, 초, 화면 설명, 내레이션 발췌, 자료 출처), 전체 타임라인 막대.
- 단계 화면 공통 검토 막대: 판 고르기, 상태, 「승인」, 「피드백」(전체 글 + 카드마다 코멘트), 「확인할 것」 질문 카드와 답 입력,
  판 사이 바뀐 항목 표시(추가·삭제·변경 수).
- 상단 작업 줄과 실시간 활동 서랍은 7.1 의 공통 규칙(수 단추 하나)을 따른다. v0.1.0 은 작업마다 칩을 늘어놓아
  연구와 달랐고, v0.2.0(#3)에서 맞췄다. 단추가 모든 프로젝트를 세므로 서랍도 늘 모든 프로젝트의 작업을 보이고,
  지금 프로젝트의 작업을 위에 두며 줄과 로그 머리에 프로젝트 이름을 단다.

### 6.6 데이터

`project`(id, name, folder, stage, created_at), `asset`(id, project_id, kind `MATERIAL`·`BRIEF`, file, mime, pages, extracted_file,
status `NEW`·`ANALYZING`·`DONE`·`FAILED`, analysis JSON, job_id, error, created_at), `stage_output`(id, project_id,
stage `PLAN`·`SCRIPT`·`SCENES`, version, data JSON, status `DRAFT`·`APPROVED`·`SUPERSEDED`·`STALE`, feedback JSON, job_id,
created_at), `question`(id, project_id, stage, text, why, answer, status `OPEN`·`ANSWERED`, job_id, created_at, answered_at),
core `job`·`job_event`, `setting`(예약: 아직 쓰지 않음).

- `asset.job_id`·`error`: 그 자료의 분석 작업과 실패 이유. `question.job_id`: 질문을 남긴 작업.
- `stage_output.feedback`: 6.4 의 피드백 JSON.

### 6.7 영상 완료 조건

video-agent v0.1.0(#1)에서 모두 충족했다. 2026-12-13 검수에서 요구 67개 중 빠진 것은 없었다.

- [x] 6.2 의 도구 5개와 입력 검사·서버 동작 시험.
- [x] 6.3 의 작업 5종이 표대로 실행기에 요청한다(가짜 실행기 시험). 셸·쓰기 도구가 없다.
- [x] 6.4: 올리기 검사(형식·머리·크기·옛 `.ppt` 거부), PPTX 글 뽑기(시험에서 만든 PPTX, 노트 포함, 깨진 파일), 단계 전이 전부
      (승인, 피드백→새 판, 앞 판 `SUPERSEDED`, 앞 단계 재수정 시 `STALE`), 자료 분석이 끝나기 전 기획 거부, 읽는 시간, md 생성, SSE.
      (크기 상한은 127MB, 6.4.)
- [x] 6.5 의 화면 다섯과 검토 막대, 작업 줄. 화면 앱 `typecheck`·`build` 통과.
- [x] `bun run video:smoke` 가 실제 Claude(haiku)로 작은 PDF·PPTX·설명으로 자료 분석과 기획 1판을 만든다(도구 호출 확인). 한 번 통과.
- [x] README, CLAUDE.md, `.env.example`, `.gitignore`, CI(Ubuntu) 통과.

## 7. 공통 규칙 (세 제품 저장소)

- 저장소 구성은 dev 와 같다: `server/`(Bun·Hono·SQLite), `web/`(React·Vite, 빌드 결과는 `server/static/app`), 루트 `README.md`,
  `CLAUDE.md`, `.env.example`, `.gitignore`(`.env`, `*.db`, `*.db-*`, `logs/`, `projects/`, `server/static/app`, `node_modules/`, `.idea/`, `.vscode/`).
  네 저장소 모두 `CLAUDE.local.md`, `.claude/settings.local.json` 도 넣는다(7.1). dev 는 그 밖은 자기 `.gitignore` 를
  그대로 쓴다(`dev-agent.db*`, `work/` 등).
- 서버는 127.0.0.1 에만 붙는다(core `listen`). 접근 보호는 core `access-control`. 홈은 `process.cwd()`, 곧 `bun run dev` 를
  돌린 폴더(보통 `server/`)다(7.1).
- `.env` 자동 읽기를 끈다(`--no-env-file`, core `readEnvFile`). 처음 기동 때 `.env` 틀을 만든다(600 권한). 필수 설정에 기본값 없는 자리를 두지 않는다.
- 자식 프로세스 환경은 core `cleanEnv()`. 타이머 `unref` 금지(core 문서). 서버는 core `listen` 으로만 띄운다.
- 시험: `bun test`. 서비스는 메모리 DB 와 core 가짜 SDK(`fake-claude`)로 돌린다. 실제 Claude 를 쓰는 smoke 는 CI 에 넣지 않는다.
- 코드: TypeScript strict, 2칸 들여쓰기, 작은따옴표, 주석·메시지·문서는 한국어, 식별자는 영어. 파일 하나 400줄 안팎을 넘기면 나눈다.
- Git: 브랜치는 type 접두어 + 영문 요약(`feature/<요약>` 등, 접두어 목록은 7.1), 커밋·PR 은 한국어 Conventional Commits.
  커밋에 `Co-Authored-By`, `Generated with` 줄을 붙이지 않는다.
  `main` 에 직접 푸시하지 않는다. PR 로 올린다. 병합은 검수 뒤 오케스트레이터가 `gh pr merge --merge` 로 한다.

### 7.1 제품 공통 규칙 (2026-12-13 정함)

네 저장소의 일관성 검수 뒤 정한 규칙이다. v0.1.0 과 다른 곳은 같은 때의 정리 PR 들이 맞췄다(dev 3.7.3,
research-agent v0.2.0, video-agent v0.2.0).

| 항목 | 규칙 | 까닭·예외 |
|---|---|---|
| 오류 응답 | API 실패는 `{ ok: false, result: <안내 글> }` | core 접근 보호(403)가 이 꼴이라, 한 앱 안의 응답 모양을 하나로 둔다 |
| 환경 변수 | 제품 고유 설정만 접두어 `<제품>_AGENT_*`(`DEV_AGENT_*`, `RESEARCH_AGENT_*`, `VIDEO_AGENT_*`)를 붙인다 | 공통 키는 접두어 없이 같은 이름을 쓴다: `ACCESS_ALLOWED_ORIGINS`, `ACCESS_ALLOWED_HOSTS`, `CLAUDE_EXE_COMMAND`. dev 의 옛 키(`ADMIN_PORT`, `GITHUB_TOKEN`, `ISSUE_*`, `TELEGRAM_*` 등)는 호환 예외로 남긴다. video 의 0.1.0 키(`VIDEO_PORT`, `VIDEO_MODEL`, `VIDEO_EFFORT`)는 0.2.x 동안 새 키가 비면 읽고 경고하며 0.3.0 에서 뺀다 |
| 서버 포트 | dev 8777, research 8780, video 8790 (127.0.0.1) | 2장 |
| 화면 개발 서버 포트 | dev 5173, research 5180, video 5190 | 세 제품의 화면 개발 서버를 함께 띄울 수 있게 |
| 홈 | `process.cwd()`(`bun run dev` 를 돌린 폴더) | 로그, DB, `.env` 가 놓이는 곳. 소스 위치로 정하지 않는다. video 는 홈에 DB 가 없는데 `server/` 에 있으면 두 경로를 적어 경고한다(다른 폴더에서 켜 빈 DB 로 시작하는 것을 알린다) |
| 상태 API, 실시간 | `GET /api/system/status`, SSE 하나 `GET /api/events` | research·video 에 적용. dev 는 예외(기존 API: `/api/agent/stream` 등 여러 SSE) |
| 단축키 | Alt+숫자 탭, Alt+J 작업 서랍, Alt+T 테마. 판별: `e.key` 가 ASCII 영문·숫자면 그것, 아니면 `e.code` 의 자판 위치. 위치로 판별한 글쇠가 글자를 치는 중이고 초점이 입력 칸이면 단축키가 아니다(macOS 는 입력 칸 밖에서만 Option 단축키). Ctrl 과 함께 누른 것(AltGr)·조합 중·숫자 패드(`Numpad*`, Windows 의 Alt+숫자 패드는 글자 코드 입력)는 무시한다 | `e.code` 만 보면 입력 칸에서 Option 글자(독일어 Mac `[`·`@` 등)를 못 치고 Dvorak·AZERTY 에서 QWERTY 위치를 따른다. `e.key` 만 보면 macOS Option+숫자가 `¡` 등이라 먹지 않는다(dev #43 리뷰). dev 3.7.3, research·video 0.2.0 이 구현했다. dev 의 작업 공간(Alt+B/P)·에이전트(Alt+W) 단축키는 예전 판별 그대로다(그 입력 칸에서도 단축키가 먹는 편을 골랐다) |
| 플랫폼 전환 | 위 막대의 전환 메뉴. 서버는 core v0.1.2 의 `announcePlatform`(뜰 때 `~/.forgestead/run/<id>.json`), `peerRoutes`(`GET /api/platforms`, `GET /api/platforms/self`)를 단다. 떠 있지 않은 제품은 고르지 못한다 | 포트를 `.env` 로 바꿀 수 있어 기본 포트로 찾지 않는다. 알림 파일의 주소는 `http://127.0.0.1:<포트>/` 꼴만 받고, 알림의 pid 가 살아 있고 그 포트의 자기 소개 `id` 가 맞아야 떠 있는 것으로 본다. 같은 제품을 둘 띄우면 먼저 뜬 것이 남는다. 화면은 `location.hostname` 이 `127.0.0.1`·`localhost` 일 때만 전환을 켠다. 시험·e2e·데모는 `FORGESTEAD_PEERS=off`(자기 소개도 404). dev 의 `GET /api/platform` 은 연동 상태라 다른 경로를 쓴다 |
| 상단 작업 줄 | 「N 도는 중 \| N 대기」 수 단추 하나. 누르면 작업 서랍(줄과 실시간 활동) | research·video 에 적용(작업마다 칩을 늘어놓으면 넘치고 좁은 폭에서 가려진다). dev 는 예외(작업 줄이 없다) |
| 저장소 파일 | `.gitattributes`, PR 틀 `.github/pull_request_template.md`, `.claude/rules/claude-md-rules.md`. `.gitignore` 에 `CLAUDE.local.md`, `.claude/settings.local.json` | 문서 작성 규칙은 core·dev 의 것과 같은 글을 둔다 |
| 브랜치 접두어 | `feature/`, `fix/`, `refactor/`, `docs/`, `test/`, `ci/`, `chore/` | 뒤에 영문 요약 |
| CI | research·video 는 Ubuntu 만. core 는 Ubuntu·macOS·Windows, dev 는 서버 3 OS·web·e2e·릴리스 빌드 | research·video 는 비공개 저장소라 macOS·Windows 러너에 비용이 든다 |

## 8. 진행 순서, 팀, 검수

1. core v0.1: 구현 → 검수 에이전트(diff 를 처음부터 + 3.4 완료 조건) → 반영 → CI → 병합 → 공개 전환 → `v0.1.0` 태그.
2. 동시에 셋: dev 이전 / research-agent / video-agent. 각자 PR.
3. 저장소마다 따로 검수 에이전트: diff 를 처음부터 읽고, 이 문서의 해당 완료 조건을 한 줄씩 대조해 「충족/누락/의심」 표를 낸다.
   dev 는 `/code-review` 도 돌린다. 지적은 구현 에이전트가 반영하고, 검수 에이전트가 다시 본다.
4. 병합, 보드 항목 정리, 메모 갱신.
5. (2026-12-13) 검수 에이전트 넷(설계 대조 셋, 네 저장소 일관성 하나) → core v0.1.1·제품 정리 PR·이 문서 갱신.

## 9. 이번에 하지 않는 것

- dev 엔진을 core 실행기로 옮기기(개발 보드 항목), 화면 공통 부품 패키지, 실행 파일 배포(연구·영상), 메신저·모바일 연동.
- 연구: 몇 시간짜리 학습의 백그라운드 추적, Windows 실험 실행, 명령마다 묻는 「확인 후 실행」, 논문 작성, 인용 그래프, Zotero.
- 영상: 음성(TTS)·영상 생성·편집·업로드, 옛 `.ppt`, DOCX.
