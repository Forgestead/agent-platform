# 변경 기록

0.x 동안은 minor 가 호환을 깰 수 있습니다. 깨는 버전에는 「올릴 때 고칠 것」을 적습니다.

## 0.1.2 (2026-12-13)

호환을 깨지 않습니다. 새 파일만 더했습니다. 제품은 태그를 올리고, 전환 메뉴를 쓸 제품만 아래를 붙입니다.

### 새로 내보내는 것: 떠 있는 플랫폼 찾기

제품(dev, research, video)이 서로 떠 있는지 알아 화면에서 옮겨 다닐 수 있게 하는 서버 쪽 공통 부분입니다.
화면 컴포넌트는 core 에 없습니다. 붙이는 법은 README 「떠 있는 플랫폼 찾기」에 있습니다.

- `api/peers.ts`: 플랫폼 표 `PLATFORMS`(dev 8777, research 8780, video 8790), `PlatformId`, `PlatformIdentity`,
  `PlatformStatus`(`id`, `name`, `label`, `current`, `running`, `url`, `port`, `version`), `PlatformsResponse`,
  경로 `PLATFORMS_PATH`, `PLATFORM_SELF_PATH`. 아무것도 가져오지 않아 화면이 함께 쓴다.
- `platform/peers.ts`
  - `announcePlatform(self, opts): { close(), written }`: `<runDir>/<id>.json` 에
    `{ id, name, version, url, pid, startedAt, token }` 을 쓴다. 바로 돌아오고 쓰기는 뒤에서 한다(`written` 이 결과).
    같은 제품이 이미 살아서 답하면 덮어쓰지 않는다(먼저 뜬 것이 남는다). `close()` 는 pid 와 토큰이 같을 때만 지운다.
    쓰지 못해도 던지지 않는다.
  - `listPlatforms(self, opts): Promise<PlatformStatus[]>`: 표의 셋을 모두 돌려준다. 자기는 확인 없이 `current`, `running`.
    다른 제품은 알림의 pid 가 살아 있을 때만 그 포트로 `GET /api/platforms/self` 를 부르고(동시에, 기본 700ms)
    응답의 `id` 가 맞을 때만 `running`. 알림 파일이 없으면 부르지 않는다.
  - `platformIdentity(self)`: `{ id, name, version }`. `peerOptionsFromEnv(env, home?)`: `FORGESTEAD_RUN_DIR`(절대 경로,
    기본 `~/.forgestead/run`), `FORGESTEAD_PEERS`(`off`, `false`, `no`, `0` 이면 끔)에서 `{ runDir, enabled }` 를 만든다.
  - 잘못된 `self`(표에 없는 id, 범위 밖 포트)는 던진다. 파일과 네트워크의 실패는 던지지 않는다.
- `platform/peer-file.ts`: `readAnnouncement(id, runDir)`, `peerUrl(raw)`(`http://127.0.0.1:<1~65535>/` 꼴만, URL 해석기를
  거치지 않는 정규식 하나), `runDirUsable(runDir)`(진짜 폴더, POSIX 에서 내 것이고 그룹과 남이 못 씀), `pidAlive(pid)`,
  `writeFileAtomic(file, text)`(무작위 임시 이름에 `wx`, 이름 바꾸기가 잠금으로 실패하면 세 번까지 다시).
- `platform/loopback-http.ts`: `loopbackGet(port, path, signal)`. 127.0.0.1 의 포트에 소켓으로 보내는 GET 이다.
  Bun 의 `fetch` 와 `node:http` 는 `HTTP_PROXY` 가 있으면 127.0.0.1 로 가는 요청도 프록시로 보냈다(Bun 1.3.14,
  macOS 실측과 세 OS CI). 응답은 16KB 까지, 조각 전송은 읽지 않는다.
- `http/peer-routes.ts`: `peerRoutes(app, { self, opts })` 가 Hono 앱에 `GET /api/platforms`(`{ platforms }`, 2초 동안 두고
  동시 요청은 조회 하나를 함께 쓴다), `GET /api/platforms/self`(자기 소개, 꺼 둔 인스턴스에는 달지 않아 404) 를 단다.
  dev 의 `GET /api/platform`(연동 상태)과 겹치지 않는 경로다.

## 0.1.1 (2026-12-13)

호환을 깨지 않습니다. 내보내는 이름을 옮기거나 지우지 않았고 테이블도 그대로입니다. 제품은 태그만 올리면 됩니다.

### 새로 내보내는 것

- `claude/path-rules.ts`: `inWorkDir(...tools)`. 파일 도구(`Read`, `Glob`, `Grep`, `Edit`, `Write`)를 작업 폴더 안으로 묶는
  허용 규칙(`Read(./**)` 꼴)을 만든다. 이름만 넣으면 작업 폴더 밖도 읽히고 써졌다(`dontAsk` 의 Read, Glob, Grep 과
  `acceptEdits` 의 Write 를 macOS, Claude Code 2.1.346 에서 실측. Edit 는 같은 규칙 계열이라 넣었고 따로 재지 않았다).
  다섯 밖의 이름은 던진다. `WORK_DIR_RULE`(`./**`), `WORK_DIR_TOOLS` 도 내보낸다.
- `claude/path-rules.ts`: `HOME_SECRET_PATHS`. 샌드박스 `filesystem.denyRead` 에 넣을 홈의 비밀 자리 10곳이다
  (`SECRET_READS` 의 자리 + `~/.gnupg`, `~/.pypirc`, research-agent `SANDBOX_DENY_READ` 와 같은 목록).
  샌드박스는 기본으로 작업 폴더 밖 읽기를 막지 않는다(research smoke 실측). 금지 목록의 `Read(...)` 가 denyRead 로
  합쳐지는지는 재지 않았다. 실행기의 샌드박스 기본값(`sandboxOf`)에는 넣지 않았다 — 제품이 넘긴다.

### 바뀐 동작: `testing/fake-claude.ts`

`fakeRunner` 를 실행기와 같게 맞췄습니다. 제품 시험의 활동 이벤트가 달라질 수 있습니다.

- 금지 목록에 기본 금지(`DEFAULT_DISALLOWED_TOOLS`)를 더해 판단한다(`mergeDisallowed`). 기본 금지 도구(`PowerShell`, `Agent` 등)는
  허용 목록에 넣어도 거부되어 거부의 TOOL_RESULT 가 더 나온다(전에는 통과해 처리기를 찾다 던졌다).
  허용 목록에 없던 것은 거부 글이 `허용 목록에 없음` 에서 `금지 목록` 으로 바뀐다.
- 도구 호출을 가짜 SDK 와 같은 메시지로 실행기의 스트림 해석기(`RunStream`)에 넣어 활동을 낸다.
  오류 TOOL_RESULT 의 글이 첫 줄에서 첫 두 줄(` | ` 로 이음, 200자)로 바뀌고, 처리기 오류의 `detail` 끝에 줄바꿈이 붙는다.
  `onActivity` 가 던진 예외는 실행기처럼 삼킨다.
- 도구 id(`tool-N`)를 부를 때 바로 정한다. 동시에 부른 호출이나 `fakeClaude` 의 `call.useTool` 을 먼저 여럿 만든 호출의
  기본 id 가 겹치지 않는다(0.1.0 의 `useTool` 도 겹쳤다).
- 성공한 맞춤 도구(MCP)의 결과는 전처럼 TOOL_RESULT 를 내지 않는다. 실행기도 내지 않는다(성공 결과는 `Bash` 와 서브 에이전트만 알린다).

### 문서

- `JobQueue.pause(until, reason)` 와, 한도 멈춤이 메모리에만 있어 재시작하면 풀린다는 것(README, `.claude/rules/jobs.md`).
  되살리기는 core 가 하지 않는다.
- `ClaudeRunError` 가 `claude/runner.ts` 에 있다는 것(README 모듈 표, 아래 0.1.0 기록).
- 실행기의 무응답 감시 조건 `stream.waiting === 0` 은 core 에서 늘 참이다(`runner.ts` 주석).
- 샌드박스의 기본 쓰기 범위에 작업 폴더 말고 Claude Code 사용자별 임시 폴더(`/tmp/claude-<uid>`, 같은 PC 의 다른 세션
  파일이 있는 곳)도 든다는 함정과 대처(`.claude/rules/claude-runner.md` 「샌드박스」). `denyWrite` 로 막으면 모든 Bash 가
  exit 1 로 끝나므로, 실행마다 짧은 전용 폴더를 `extraEnv` 의 `CLAUDE_CODE_TMPDIR` 로 주고 끝나면 지운다. 그러면 공용 폴더
  쓰기는 `operation not permitted` 로 막히고 명령은 exit 0 으로 돈다(macOS, Claude Code 2.1.346, research-agent 0.2.0 smoke
  실측. Linux 의 bubblewrap 은 재지 않았다).
- 저장소: `.gitattributes`, PR 틀, `.gitignore` 의 `CLAUDE.local.md`, `.claude/settings.local.json`.

## 0.1.0 (2026-12-12)

첫 판입니다. dev-agent 3.x 의 공통 부품을 옮기고, 연구, 영상 제품이 먼저 쓸 실행기와 작업 줄을 새로 만들었습니다.

### 옮긴 것 (dev-agent `server/src/` 에서, 동작은 그대로)

- `platform/`: `capture`, `child-env`, `credential-block`, `deadline`, `input-error`, `os`, `port-health`,
  `process-tree`, `real-path`, `run-mode`, `running-build`, `schedule`, `sleep`
- `log.ts`, `config/env.ts`, `db/database.ts`, `db/migrate.ts`
- `http/`: `listen`, `access-control`, `params`, `sse`, `static`, `embedded-static`
- `usage/limit-text.ts`, `claude/`: `stream`, `locator`, `probe`, `session-env`
- `claude/types.ts`: dev `agent/coding-agent.ts` 의 분야와 무관한 타입과 오류
- `api/platform.ts`: 연동 상태 타입(`HealthStatus`, `PortHealth`, `TestResult`)

### 일반화 (인자를 더했고, 기본값은 dev 의 값)

- `startFileLog(home, { file })`: 로그 파일 이름(기본 `dev-agent.log`)
- `registerSecretKeys(...names)`, `secretKeys()`, `cleanEnv(env, extra)`: 제품의 비밀 이름
- `emptyGhConfigDir(prefix)`: 빈 gh 설정 폴더 접두어(기본 `dev-agent-gh-`)
- `openDatabase(home, { schema, migrations, appName, file, backupFile })`, `openMemoryDatabase({ schema, migrations })`
- `migrate(sqlite, migrations, backupFile, appName)`: 오류 글의 앱 이름(기본 `Dev Agent`)
- `listen(port, handler)`: Hono 앱 대신 fetch 처리기
- `accessConfig(originsCsv, hostsCsv)`: 허용 오리진, 호스트
- `sessionEnv(base, { port, portEnv, ... })`: 포트 변수(기본 `DEV_AGENT_PORT`, `port` 가 없으면 넣지 않음)
- `detectRunMode(env, key)`
- `thisProgram(sourceDir)`: 소스 실행에서 볼 폴더. **필수 인자**(기본값 없음 — core 안의 기본값으로는 제품 소스의 변경을 볼 수 없다).
  dev 는 `thisProgram(resolve(import.meta.dir, '..'))` 처럼 자기 `server/src` 를 넘긴다

### 새로 만든 것

- `claude/runner.ts`: `runClaude(request, deps?)`, `ClaudeRunError`(오류로 끝난 결과와 결과가 온 뒤의 중단, 토큰이 `run` 에 있음.
  `claude/types.ts` 가 아니라 여기서 가져온다 — 0.1.1 에서 이 줄을 더했다)
- `claude/denied-tools.ts`: 기본 금지 목록
- `claude/child.ts`: 자식 프로세스 추적
- `claude/types.ts`: `SandboxUnavailableError`, `AgentError` 의 `aborted`, `UsageLimitError` 의 넷째 인자·`run`(한도로 끝난 실행의 결과, 없으면 null),
  `ClaudeRunResult`·`ClaudeRunUsage`(실행기에서 옮김, `runner.ts` 가 다시 내보낸다), `ActivityMeta` 와 `Listener` 의 넷째 인자 `meta`(선택)
- `claude/stream.ts`: `RunStream` 의 다섯째 인자 `{ toolDetail }`(기본 끔 — dev 동작 그대로)
- `claude/tool-detail.ts`: `toolInputDetail`(늘 `TOOL_DETAIL_MAX` 18,000자 이하의 온전한 JSON), `cutString`
- `jobs/`: `job`, `job_event`(도구 짝 `tool_use_id` 포함) 테이블, `JobStore`(`appendEvent` 의 다섯째 인자 `toolUseId`), `JobEvents`, `JobQueue`
- `testing/fake-claude.ts`, `testing/messages.ts`: 제품 시험용 가짜 SDK
- `scripts/runner-smoke.ts`: 실제 Claude(haiku) 확인
