# Research Agent - Claude 작업 가이드

Research Agent 는 연구 폴더 하나를 프로젝트로 등록해, Claude 가 문헌 분석, 비교, 검색, 실험 계획과 실행을 하고
그 결과를 구조화된 기록으로 남기는 로컬 앱이다. 사용법, 화면, 권한은 `README.md` 에 있다.
구현 계획은 `docs/plans/2026-12-12-early-model.md` 에 있다.

## 배치

- `server/`: Bun, Hono, SQLite(drizzle). 포트 8780. 홈은 서버를 띄운 폴더(`process.cwd()`)다.
- `web/`: React, Vite. `bun run build` 결과는 `server/static/app/` 에 놓이고 커밋하지 않는다.
- 화면은 응답 타입을 `@api/*` 로 `server/src/api/` 에서 가져온다. `server/src/api/` 의 파일은 같은 폴더의 파일과
  core `api/` 의 응답 파일만 가져온다(`server/test/api-contract.test.ts`). 그래서 화면 빌드에 서버 코드가 딸려 가지 않는다.
- 화면의 타입 검사, 시험, 빌드는 core 를 `server/node_modules` 에서 읽는다. `server` 에서 `bun install` 을 먼저 한다.
- 「플랫폼 관리」(렌치, Alt+M)와 재시작은 core `maintain/` 을 조립만 한다. 상세: `.claude/rules/operations.md`
- 「새 연구 시작하기」(`/start`)의 단계와 기준 문서 틀은 `server/src/setup/` 이다. 상세: `.claude/rules/setup.md`
- 「선행연구 찾기」의 단계와 자동 추가는 `server/src/reference/literature-run.ts` 다. 상세: `.claude/rules/literature.md`
- 상단바의 「플랫폼 전환」 메뉴는 세 플랫폼이 함께 쓰는 부품(`packages/ui`)이다. 상세: `.claude/rules/platform-switcher.md`

## 확인 명령

```bash
cd server && bun run typecheck && bun run test
cd server && bun test --no-env-file test/job-kinds.test.ts
cd web && bun run typecheck && bun run test && bun run build
cd server && bun run product:check                       # 제품 틀 점검(core product-check, CI 도 돌린다)
cd server && bun run lint && cd ../web && bun run lint   # 포맷, 린트(core lint/ 한 벌). 고치기는 bun run format
```

- `bun run research:smoke` 는 실제 Claude(haiku)로 돌아 토큰을 쓴다. CI 에 넣지 않는다. 권한 표(`KINDS`),
  `RESEARCH.md` 경로 규칙, 대화의 편집 금지 자리, 샌드박스 설정을 바꾼 뒤에 한 번 돌린다. `chatrun` 은 홈에 가짜 git
  자격 증명 파일(없을 때만)과 macOS 키체인 가짜 항목(`.invalid` 호스트)을 심는다. 지우는 것은 `cleanZone` 한 곳이고
  끝, 실패, SIGINT, SIGTERM 에서 부른다. 진짜 자격 증명을 조회하는 검사는 넣지 않는다.
- CI 는 저장소 루트의 `.github/workflows/ci.yml` 이다(Ubuntu, 위 명령과 같다).

## 공통 코어

- `@forgestead/agent-core` 는 이 저장소의 `packages/core/` 다(`workspace:*`). 함께 쓸 것은 core 에 더하고, 공개 API 를
  바꾸면 쓰는 곳을 같은 PR 에서 고친다. 다른 플랫폼(`apps/`)의 코드는 가져오지 않는다.
- core 함정을 따른다.
  - 서버는 core `listen` 으로만 띄운다(127.0.0.1, 유휴 끊기 없음). `Bun.serve` 를 직접 부르지 않는다.
  - 자식 프로세스 환경은 core `cleanEnv()` 로 만든다.
  - 기다리는 타이머에 `unref` 나 `AbortSignal.timeout()` 을 쓰지 않는다. Windows 의 Bun 이 그 기다림을 풀지 않았다.
  - `.ts` 를 실행하는 명령은 모두 `bun --no-env-file` 로 돌린다. 앱이 `.env` 를 직접 읽고 OS 환경변수를 먼저 쓰는데,
    Bun 이 `.env` 를 자동으로 읽으면 그 순서가 깨진다. `package.json` 스크립트에는 이미 붙어 있다.
  - 경로 비교는 글자로 하지 않고 core `sameFile`, `realPath` 를 쓴다.
- core 의 작업 기록 스키마(`job`, `job_event`, `job_queue_pause`)는 `server/src/db/schema.ts` 가 다시 내보낸다.

## 작업과 권한

- 작업 14종의 도구, 권한, 상한, 세션은 `server/src/jobs/kinds.ts` 의 `KINDS` 한 곳에서 정한다. 바꾸면
  `server/test/job-kinds.test.ts`, `server/test/handlers-requests.test.ts`, `README.md` 의 표를 함께 고친다.
- 셸(`Bash`)은 샌드박스 작업(`SANDBOX_KINDS`: 대화의 「실행」 `CHAT_RUN`, `EXP_RUN`, `EXP_VERIFY`)에만 준다. 샌드박스 작업에는
  `WebSearch`, `WebFetch` 를 주지 않는다(`disallowedTools` 가 `spec.sandbox` 로 넣는다). 한 실행에 셸과 웹을 같이 두지
  않는다(`job-kinds.test.ts` 가 모든 종류를 검사). 실험 화면의 「실행한 명령」과 대화 답의 「명령 N」은 그 작업의
  `job_event` 를 `commandTimeline` 으로 읽는다(종료 코드는 결과 머리의 `Exit code N`).
- 대화의 두 모드는 작업 종류 둘이다: 「실행」 `CHAT_RUN`(기본), 「웹」 `CHAT`(`CHAT_MODE_KINDS`). 같은 프로젝트 대화
  세션(`session: 'project'`)을 이어 쓴다. 대화 목록은 `CHAT_KINDS` 로 읽는다. 「실행」은 Windows 와 샌드박스 도구가 없는
  Linux 에서 거부한다(`ExperimentService.chatRunBlockedReason`, 처리기와 `JobService.chat` 둘 다, 화면은 시스템 상태의
  `chatRunBlocked`). 도구 찾기는 `sandbox-deps.ts` 의 `missingSandboxTools`(Linux 의 `bwrap`, `socat`, 접수 때마다 `PATH`)다.
  샌드박스를 띄우지 못한 실패는 `sandboxFailureHint` 가 안내를 붙인다.
- 셸이 있는 종류에는 서버가 나중에 받은 URL 로 내려받는 기록 도구(`SERVER_FETCH_TOOLS`: `add_candidate`)를 주지 않는다.
  셸이 읽은 것을 URL 쿼리에 실어 샌드박스 밖으로 내보내는 길이다(`job-kinds.test.ts`).
- 파일을 고치는 작업은 `CHAT_RUN`, `CHAT`(`acceptEdits`)과 `EXP_RUN` 이다. `OVERVIEW` 는 `Edit(/RESEARCH.md)`,
  `Write(/RESEARCH.md)` 만 쓴다(`/` 는 작업 폴더 기준, smoke 실측). 나머지는 읽기만 한다.
- 편집 금지 목록은 `kinds.ts` 의 상수 셋이다. 쓰기 금지는 `Edit(경로)` 꼴로만 쓴다(`Write(경로)` 금지는 아무 호출에도
  걸리지 않는다, Claude Code 문서). 폴더는 `Edit(/d)` 와 `Edit(/d/**)` 둘 다 적는다(`folderEdits`): `/**` 는 안만
  가리켜 셸의 `mv d x`, `rm -rf d` 를 막지 못한다.
  - `APP_MANAGED_EDITS`(`references/`, `experiments/`): `CHAT_RUN`, `CHAT`. 노트, bib, `plan.md`, 실험 결과는 서버가
    기록과 짝을 맞춰 쓴다.
  - `AUTORUN_EDITS`(`AUTORUN_PATHS`: `.git/hooks`, `.git/config`, `.git/config.worktree`, `.git/modules/`,
    `.git/worktrees/`, `.claude/`, `.vscode/`, `.idea/`, `.envrc`): 파일을 고치는 세 종류 모두. 편집 도구는 샌드박스
    밖에서 쓰므로, 나중에 사람이 샌드박스 밖에서 저절로 돌리게 되는 자리를 막는다. `modules`, `worktrees` 는 폴더째다
    (Linux 샌드박스의 쓰기 금지는 끝의 `/**` 말고 와일드카드가 듣지 않는다).
  - `NO_SHELL_EDITS`(`.git/` 전체, `.venv/bin/`): 셸이 없는 `CHAT` 만. 셸이 있는 종류는 그 자리를 써야 한다(`git commit`,
    venv 만들기와 설치).
  - 셸 쪽은 `Edit` 금지에 기대지 않는다. 문서는 `Edit` 금지가 샌드박스 쓰기 금지로 합쳐진다고 하지만, SDK 옵션으로 넘긴
    금지는 셸에 닿지 않았다(smoke `chatrun` 실측: 권한 층이 경로를 뽑는 리다이렉트, `mv`, `rm` 만 막히고 python `open()`,
    `os.rename`, `tar -x -C` 는 써졌다). 셸이 있는 종류는 `KindSpec.shellDenyWrites`(「실행」은 `APP_MANAGED_DIRS` 와
    `AUTORUN_PATHS`, `EXP_RUN` 은 `AUTORUN_PATHS`)를 `sandboxDenyWrite` 가 절대 경로(등록한 경로와 실제 경로)로 바꿔
    `sandbox.filesystem.denyWrite` 에 넣는다. Linux 는 시작할 때 있는 자리만 막아서 처리기가 「실행」 앞에 앱 관리 폴더를
    만든다(2.1.353 Linux 는 없는 자리도 막았다). 넣은 뒤 smoke `chatrun`(macOS, Linux)에서 python `open()`, `os.rename`,
    `tar -x -C` 가 모두 OS 층에서 막혔다.
    smoke 는 모델이 하지 않은 단계를 「미시도」로 따로 세고 통과로 치지 않는다.
  - 권한 규칙 비교는 대소문자를 가리지 않는다(Claude Code 가 `ignorecase` 로 맞춘다, smoke `chat` 실측). 막는 자리를
    바꾸면 `bun run research:smoke -- chat chatrun` 으로 다시 잰다.
- core 실행기는 `settingSources: []` 다(SDK 격리 모드). 프로젝트 폴더의 `.claude/settings*.json`, `CLAUDE.md` 와 사용자
  설정을 싣지 않는다. 그래도 `.claude/` 를 막는 까닭은 사람이 그 폴더에서 Claude Code 를 따로 열 때 실리기 때문이다.
- `EXP_RUN` 은 `plan.md` 가 아니라 기록의 승인한 계획(`runPrompt` 의 `<승인한 계획>`, `planBody`)을 따른다. `plan.md` 는
  사본이라 처리기가 실행 직전에 기록에서 다시 쓴다(`rewritePlanMd`).
- `EXP_VERIFY` 의 프롬프트(`recheckPrompt`), 작업 폴더(`blindFolder`), 시스템 프롬프트에 기록한 값, 판정, 결론을 넣지 않는다.
  검증하는 쪽이 만든 쪽의 답을 보면 검증이 아니다. 비교는 서버(`experiment/check.ts`)가 한다(`experiment-check.test.ts`).
- 「웹」(`CHAT`)에 `Bash` 를 주지 않는다. `acceptEdits` 는 폴더 안 `mkdir`, `rm`, `mv` 를 자동 승인하므로 금지 목록의
  `Bash` 가 먼저 걸려야 한다(`job-kinds.test.ts`).
- 대화의 시스템 프롬프트 안내(`chatGuide(kind)`)는 모드마다 권한 표와 같게 적는다. 고친 파일 칩은 `editedFiles` 가 그 작업의
  `Edit`, `Write` 이벤트에서 만든다(셸이 쓴 파일은 들지 않는다). 명령 칩의 「거부」는 `commandTimeline` 의 `denied`(권한
  규칙 거부)일 때만이고, 코드 없이 끝난 다른 실패는 「오류」다. 작업 이벤트는 `JobService.allEvents` 로 나눠 읽는다(core 는
  한 번에 2000개까지).
- 읽기(`Read`, `Grep`, `Glob`)와 `CHAT_RUN`, `CHAT`, `EXP_RUN` 의 편집(`Edit`, `Write`)은 core `inWorkDir` 의 `Tool(./**)` 규칙으로만
  허용한다. 이름만 허용하면 폴더 밖이 읽히고 `EXP_RUN` 이 폴더 밖에 쓴다(Claude Code 2.1.346 실측). 규칙을 바꾸면
  `bun run research:smoke -- rules --baseline` 으로 다시 잰다.
- `EXP_RUN` 은 Windows 와 샌드박스 도구가 없는 Linux 에서 거부한다(`runBlockedReason`). 샌드박스는 기본으로 읽기를 막지 않으므로 `filesystem` 에
  홈 전체를 막고 필요한 자리만 다시 연다. `allowWrite` 는 넣지 않는다. 목록은 `server/src/jobs/shell-reads.ts` 한 곳이다.
  셸이 읽은 것은 같은 세션의 다음 「웹」 차례가 볼 수 있으므로, 「웹」이 `Read` 로 이미 읽는 것(프로젝트 폴더)과 비밀
  없는 도구 자리만 연다.
  - `denyRead`(`SANDBOX_DENY_READ`): `~/`, `SHELL_SECRET_PATHS`(core `HOME_SECRET_PATHS` 와 `SHELL_EXTRA_SECRETS`),
    공용 Claude 임시 폴더(`/tmp/claude-<uid>`, `/private/tmp` 꼴). 설정된 플랫폼 알림 폴더는 `shellDenyPaths` 로
    `denyRead`, `denyWrite` 끝에 붙는다(`main.ts`, 적은 경로와 실제 경로).
  - `allowRead`(`sandboxAllowRead`): 프로젝트 폴더(등록한 경로와 실제 경로), `SHELL_HOME_READS`(파이썬, Node, Rust, JVM,
    Julia, R 도구와 모델 캐시), 프로젝트 설정의 셸 읽기 경로(`project.shell_read_paths`). 비밀이 없는 자리만, 넓은 상위
    폴더(`~/.local`, `~/.cache`, `~/.cargo` 전체) 없이 더한다. 다시 연 자리 안에 비밀이 있으면 `SHELL_EXTRA_SECRETS` 에
    정확한 경로로 적는다(정확한 금지는 넓은 `allowRead` 안에서도 막힌다). 목록을 바꾸면 README 의 표를 함께 고치고
    `bun run research:smoke -- chatrun` 으로 다시 잰다.
  - 프로젝트 설정의 셸 읽기 경로는 `cleanShellReadPaths` 로 고른다: `~/…` 꼴만, 비밀 자리와 같거나 안이거나 품으면 거부.
  - git 설정(`~/.gitconfig`, `~/.config/git`)은 열지 않는다(토큰이 들 수 있다). 처리기가 실행마다 임시 폴더에 작은 설정을
    만들어 `GIT_CONFIG_GLOBAL` 로 준다(`shell-git.ts`: 호스트의 `user.name`, `user.email` 과 임시 폴더를 가리키는
    `core.excludesFile`, `core.attributesFile`).
- 셸의 쓰기 범위는 작업 폴더와 그 실행만의 임시 폴더(`server/src/jobs/run-temp.ts`)다. 이유는 아래 「함정」에 있다.
  샌드박스 작업(`SANDBOX_KINDS`)의 `requestFor` 는 `tempDir` 를 꼭 받는다(타입과 실행 때 검사). denyRead 와 셸 쓰기
  범위는 smoke `rules` 단계(`scripts/smoke-sandbox.ts`)로 2.1.346 에서 실측했다.
- 맞춤 도구(`server/src/tools/`)는 실행마다 새 MCP 서버로 만든다. 도구가 받는 경로는 실제 경로로 프로젝트
  폴더 안인지 확인한다.
- 기록 도구 없이 끝난 작업은 `server/src/jobs/job-service.ts` 의 맞추기(`#reconcile`)가 상태를 바꾼다. 처리기에서
  상태를 따로 맞추지 않는다.
  - 분석: 참고 문헌을 `FAILED` 로(중단도 같다). 앞 분석이 있으면(다시 분석) `DONE` 을 지키고 이유를 남긴다.
  - 실행: 실험을 `FAILED` 로, 중단이면 `ABORTED` 로.

## DB

- 스키마를 고치면 `cd server && bun run db:generate` 로 `server/src/db/migrations/` 의 SQL 과 `index.ts` 를 만들고
  함께 커밋한다. 마이그레이션 파일을 손으로 고치지 않는다.

## 시험

- 서버 시험은 메모리 DB 와 core `fakeRunner` 로 돈다. 실제 Claude 를 부르지 않는다.
- 공용 준비 코드는 `server/test/support/jobs.ts`(`jobRig`), `server/test/support/http.ts`(`httpRig`)다.
- `fakeRunner` 는 도구가 오류일 때만 `TOOL_RESULT` 를 낸다. 성공한 Bash 결과가 필요한 시험은 이벤트를 직접 넣는다.
- HTTP 시험의 Host 헤더는 `127.0.0.1:8780` 이다. 다른 Host 는 core `checkAccess` 가 403 으로 막는다.
- 앱을 띄우는 시험, 스크립트, 화면 확인 인스턴스를 만들 때는 `.claude/rules/platform-switcher.md` 의
  「사람이 쓰지 않는 인스턴스」를 따른다.

## 함정

실측으로 확인한 것이다(SDK 0.3.336, Claude Code 2.1.346, haiku, macOS, smoke `rules`). 다시 겪지 않는다.

- 샌드박스의 기본 쓰기 범위에는 작업 폴더 말고 Claude Code 의 사용자별 임시 폴더(`/tmp/claude-<uid>`, 셸의
  `$TMPDIR`)도 있다. 그 폴더에는 이 PC 의 다른 Claude Code 세션 파일(작업 출력, scratchpad)이 있어 실험 셸이 고칠 수
  있었다. 그래서 샌드박스 실행마다 짧은 임시 폴더(`/tmp/ra-XXXXXX`)를 `CLAUDE_CODE_TMPDIR` 로 넘기고 `finally` 에서
  지운다. 경로가 길면 셸은 그 아래가 아닌 짧은 대체 `$TMPDIR` 을 받으므로 짧게 둔다.
- 공용 임시 폴더를 `filesystem.denyWrite` 로 막지 않는다. Claude Code 가 명령마다 쓰는 작업 폴더 추적 파일(`cwd-*`)도
  막혀 모든 Bash 명령이 exit 1 로 끝났다.
- 공용 임시 폴더는 쓰기만이 아니라 읽기도 기본으로 열려 있다. `denyRead` 로 막는다. 셸의 `$TMPDIR` 이 그 실행만의
  폴더라 명령은 exit 0 으로 돈다(4차 실측).
- 홈을 `denyRead` 로 막으면 git 은 `~/.gitconfig` 를 못 읽어(EPERM) 모든 명령이 exit 128 로 멈춘다(없는 파일은 괜찮지만
  읽기 거부는 치명). `GIT_CONFIG_GLOBAL` 을 주면 git 은 `~/.gitconfig` 와 XDG 설정(`~/.config/git/config`)을 읽지
  않는다. 다만 XDG 의 `ignore`, `attributes` 기본 자리는 그대로 읽으려다 경고를 내므로, 만든 설정의 `core.excludesFile`,
  `core.attributesFile` 을 임시 폴더로 돌린다(sandbox-exec 재현, smoke `chatrun`).
- 셸의 `git init` 은 샌드박스의 보호 자리(작업 폴더 `.git` 의 `config`, `hooks`)에 막힌다. `allowWrite` 로 풀 수 없다.
  저장소는 사람이 만든다(`chatGuide` 안내).
- macOS 샌드박스는 trustd 를 막아 pip 24.2 이상(truststore)이 `OSStatus -26276` 으로 실패한다. 프롬프트의
  `PIP_CERT_HINT`(`--use-deprecated=legacy-certs`)로 푼다. 이 값을 env(`PIP_USE_DEPRECATED`)로 주지 않는다: 24.2 미만
  pip 가 모든 명령을 exit 3 으로 멈춘다. `enableWeakerNetworkIsolation` 도 쓰지 않는다(trustd 를 통한 유출 길).

## 코드 관례

- TS strict, 2칸 들여쓰기, 작은따옴표를 쓴다. 주석, 메시지, 문서는 한국어, 식별자는 영어로 쓴다.
- 400줄이 넘는 파일은 나눈다.
- 문자열 리터럴이 든 코드는 heredoc, `sed` 대신 Edit, Write 도구로 쓴다. 한국어와 따옴표가 깨진다.
- 상태, 출처, 기록 도구의 화면 라벨은 `server/src/api/research.ts` 의 `*_LABELS` 를 쓴다. 화면에 따로 적지 않는다.
- 화면의 CSS(`web/src/styles/`)는 전역이다. 새 클래스 이름은 `grep` 으로 겹치지 않는지 본 뒤 쓴다(`.turn` 이 겹쳤다).
- 화면의 계산(표의 줄, 알림 글, 주소)은 순수 함수로 떼어 `web/test/` 에서 시험하고, 컴포넌트는 그 결과만 그린다.
- 입력 오류는 core `InputError` 나 `ParamError`(400), 없는 대상은 `server/src/errors.ts` 의 `NotFoundError`(404),
  지금 상태와 부딪치는 요청은 `ConflictError`(409)로 던진다. `server/src/http/respond.ts` 가 응답으로 바꾼다.
- 오류 응답 본문은 core 접근 거부(403)와 같은 `{ ok: false, result }`(`ErrorBody`)다. 500 은 고정 글을 보내고 원문은
  로그에만 남긴다. 라우트에서 오류 본문을 직접 만들지 않고 던진다.

## Git

- 브랜치는 `feature/`, `fix/`, `refactor/`, `docs/`, `test/`, `ci/`, `chore/` 뒤에 영문 요약을 붙여 짓는다.
  `main` 에 직접 푸시하지 않고 PR 로 올린다.
- 커밋과 PR 은 한국어 Conventional Commits 로 쓴다. 예: `feat(jobs): 실험 재계획 추가`.
  PR 본문은 `.github/pull_request_template.md` 를 따른다.
- 커밋 메시지에 `Co-Authored-By` 줄과 `Generated with` 줄을 넣지 않는다.
- 강제 푸시와 rebase 를 하지 않는다.
- 커밋 전에 `git status` 로 `.env` 와 토큰이 없는지 본다. 파일은 경로를 지정해 올린다. `.env`, `*.db`, `logs/` 는
  커밋하지 않는다.

## 이 문서를 고칠 때

`CLAUDE.md` 와 `.claude/rules/` 는 `.claude/rules/claude-md-rules.md` 를 따른다. 고친 뒤 저장소 루트에서 아래를 돌린다.
첫 명령은 200 미만, 나머지는 출력이 없어야 한다.

```bash
wc -l < CLAUDE.md
perl -CSD -Mutf8 -ne 'chomp; print "$.: ", length($_), "\n" if length($_) > 120 && !/^\s*\|/' CLAUDE.md
grep -nP '[\x{00B7}\x{2013}\x{2014}\x{2018}\x{2019}\x{201C}\x{201D}\x{2190}-\x{21FF}]' CLAUDE.md
git diff --check
```
