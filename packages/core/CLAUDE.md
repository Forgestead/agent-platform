# agent-core: Claude 작업 가이드

agent-core 는 Forgestead 제품(dev-agent, research-agent, video-agent)이 함께 쓰는 공통 코어다.
빌드 없이 TypeScript 소스를 그대로 내보낸다. 제품은 `@forgestead/agent-core/<src 아래 경로>.ts` 로 가져온다.

쓰는 법과 모듈 목록은 `README.md`, 설계는 `docs/specs/2026-12-12-core-split-and-early-platforms.md` 에 있다.

## 명령

저장소 루트에서 돌린다.

```bash
bun install --frozen-lockfile
bun test                     # 전체. 오래 걸리는 시험까지는 SLOW_TESTS=1 bun test
bun test test/runner.test.ts # 파일 하나
bun run typecheck
bun run lint                 # ESLint, Prettier 검사. 고치기는 bun run format
bun run smoke                # 실제 Claude Code(haiku). 토큰을 쓴다
```

- `bun test` 는 `package.json` 의 스크립트로 돌린다. 스크립트가 `--no-env-file` 을 붙인다.
- `bun run smoke` 는 SDK 나 Claude Code 를 올렸을 때, 실행기의 옵션을 바꿨을 때 한 번 돌린다. CI 에는 없다.
- CI 는 Ubuntu, macOS, Windows 에서 `bun test`(`SLOW_TESTS=1`)와 `bun run typecheck` 를, Ubuntu 에서 `bun run lint` 를 돌린다.
- 포맷, 린트 설정은 `src/lint/` 한 곳이고 네 저장소(core, dev, research, video)가 함께 쓴다. 규칙을 바꾸면 판을 올린다.

## 경로

| 표기 | 내용 |
|---|---|
| `src/claude/` | 실행기 `runner.ts` 와 그 부품(스트림, 세션 환경, 기본 금지, 경로 규칙, 자식 추적) |
| `src/jobs/` | 작업 줄(테이블, 저장, 구독, 큐) |
| `src/auto/` | 자동 진행의 공통 규칙(`rules.ts`), 플랫폼의 시간대와 하루 한도(`limits.ts`), 통합 화면의 배분을 읽는 문(`pace.ts`) |
| `src/team/` | 에이전트와 팀: 기본 에이전트(`builtin.ts`), 점검(`parse.ts`), 통합 화면이 플랫폼에 전달하는 파일(`file.ts`) |
| `src/maintain/` | 「플랫폼 관리」: 소스 저장소를 고치는 Claude 세션(테이블, 저장소 상태, 세션 권한) |
| `src/events/` | 구독자 여럿에게 알리기(`ChangeFeed`) |
| `src/testing/` | 제품 시험이 가져다 쓰는 가짜 SDK. 제품 코드가 쓰는 공개 모듈이다 |
| `src/platform/`, `src/http/`, `src/db/`, `src/log.ts`, `src/config/` | dev-agent 에서 옮긴 부품 |
| `src/boot/` | 제품 진입점이 함께 쓰는 기동 부품(`.env` 틀, 포트와 DB 열기, 끄기, `--check`) |
| `src/product/` | 제품 틀(`template/`), 제품 CI 가 돌리는 점검 `product-check.ts`, 실행 파일 빌드 `build-executable.ts` |
| `test/support/` | 이 저장소 시험만 쓰는 도구 |
| `scripts/runner-smoke.ts` | 실제 Claude 확인 |

## 공개 API 다루기

`src/` 의 모든 파일은 제품이 경로로 가져오는 공개 API 다.

- 파일을 옮기거나 이름을 바꾸거나 내보내는 이름을 지우면 호환을 깬다.
  그러면 `CHANGELOG.md` 의 그 버전에 「올릴 때 고칠 것」을 적는다.
- 플랫폼은 core 를 `workspace:*` 로 쓴다. 공개 API 를 바꾸면 쓰는 곳(`apps/`)을 같은 PR 에서 고친다.
- 버전은 `package.json` 의 `version` 한 곳이다. core 는 따로 태그와 릴리스를 만들지 않는다.
- peerDependencies(SDK, MCP SDK, drizzle-orm, hono)는 제품이 버전을 고정한다.
  devDependencies 에는 dev-agent 와 같은 번호를 둔다.

## dev-agent 에서 옮긴 코드

옮긴 코드는 dev-agent `server/src/` 의 같은 경로에서 왔다.

- 동작을 바꾸지 않는다. 일반화는 인자를 더하는 것만 하고, 기본값은 dev 의 값과 같게 둔다.
  예: 로그 파일 `dev-agent.log`, DB 파일 `dev-agent.db`, 포트 변수 `DEV_AGENT_PORT`.
- dev 의 시험도 함께 옮겼다. 고친 파일 옆의 시험을 `bun test test/<이름>.test.ts` 로 돌린다.
- 분야 코드(이슈, 리뷰, 단계, 메신저)는 넣지 않는다. 제품에 남는다.

## 코드 규칙

- 주석, 오류 글, 문서는 한국어로 쓴다. 식별자는 영어로 쓴다.
- TypeScript strict, 2칸 들여쓰기, 작은따옴표를 쓴다. 파일 하나가 400줄 안팎을 넘으면 나눈다.
- 시험 파일은 다른 시험 파일을 가져오지 않는다. bun 이 가져온 파일의 시험을 다시 등록한다.
  함께 쓰는 도구는 `test/support/` 에 둔다.
- 자식 프로세스 환경은 `cleanEnv()` 로 만든다. `test/child-env.test.ts` 가 `src/`, `scripts/` 를 확인한다.
- 기다림을 푸는 타이머를 `unref()` 하지 않고 `AbortSignal.timeout()` 을 쓰지 않는다.
  Windows 의 Bun 이 그 기다림을 풀지 않았다. 자세한 것은 `.claude/rules/platform.md` 에 있다.
- 서버는 `src/http/listen.ts` 의 `listen` 으로만 띄운다. `Bun.serve` 를 직접 부르지 않는다.

## 문자열 리터럴이 든 코드 고치기

Bash 의 heredoc 이나 sed 로 소스의 문자열 리터럴에 `\n`, `\\` 를 쓰면 이스케이프가 한 단계 벗겨진다.
실제 개행이나 단일 백슬래시가 소스에 들어간다. dev-agent 에서 여러 번 실측했다.

- 문자열 리터럴이 든 줄은 Edit 나 Write 도구로 넣는다.
- 여러 파일을 스크립트로 고칠 때는 스크립트를 Write 도구로 파일에 쓴 뒤 실행한다.

## Git

- 브랜치는 `feature/<요약>` 처럼 영문으로 짓는다. `main` 에 직접 푸시하지 않고 PR 로 올린다.
- 커밋과 PR 은 한국어 Conventional Commits 로 쓴다. 예: `feat(runner): 샌드박스 전달 추가`.
- 커밋 메시지에 `Co-Authored-By` 줄과 `Generated with` 줄을 넣지 않는다.
- 강제 푸시와 rebase 를 하지 않는다.
- 커밋 전에 `git status` 로 `.env` 와 토큰이 없는지 본다. 파일은 경로를 지정해 올린다.

## 규칙 파일

주제별 함정과 규칙은 `.claude/rules/` 에 있고, 그 경로의 파일을 다룰 때 실린다.

| 파일 | 주제 |
|---|---|
| `platform.md` | 자식 환경, 자격 차단, 프로세스 트리, OS 차이, 같은 경로, 타이머 |
| `log.md` | 로그 파일 돌려 쓰기와 실패 처리 |
| `db.md` | SQLite 열기, 문장 정리, 마이그레이션, macOS 의 SQLite |
| `http.md` | `listen` 유휴 제한, 접근 보호, 정적 파일, SSE |
| `env-file.md` | Bun 의 `.env` 자동 읽기 끄기 |
| `claude-runner.md` | 실행기 규칙, 샌드박스 실측, 스트림과 한도 판별 |
| `fake-sdk.md` | 제품 시험이 쓰는 가짜 SDK(`src/testing/`) |
| `jobs.md` | 작업 줄 규칙 |
| `maintain.md` | 플랫폼 관리 세션의 권한, 재시작, 실행 파일 빌드 |
| `peers.md` | 떠 있는 플랫폼 찾기: 알림 파일, 주소 검사, 확인 호출 |
| `api.md` | 화면과 함께 쓰는 응답 모양 파일(`src/api/`)의 가져오기 규칙 |
| `claude-md-rules.md` | 이 파일과 규칙 파일의 작성 규칙. 고치면 `src/product/template/` 의 같은 파일도 고친다 |
