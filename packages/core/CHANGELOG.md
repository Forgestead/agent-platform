# 변경 기록

0.x 동안은 minor 가 호환을 깰 수 있습니다. 깨는 버전에는 「올릴 때 고칠 것」을 적습니다.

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
- `detectRunMode(env, key)`, `thisProgram(sourceDir)`

### 새로 만든 것

- `claude/runner.ts`: `runClaude(request, deps?)`
- `claude/denied-tools.ts`: 기본 금지 목록
- `claude/child.ts`: 자식 프로세스 추적
- `claude/types.ts`: `SandboxUnavailableError`, `AgentError` 의 `aborted`
- `jobs/`: `job`, `job_event` 테이블, `JobStore`, `JobEvents`, `JobQueue`
- `testing/fake-claude.ts`, `testing/messages.ts`: 제품 시험용 가짜 SDK
- `scripts/runner-smoke.ts`: 실제 Claude(haiku) 확인
