# 변경 기록

0.x 동안은 minor 가 호환을 깰 수 있습니다. 깨는 버전에는 「올릴 때 고칠 것」을 적습니다.

## 0.18.0 (2027-01-02)

- `api/teams.ts`: 팀을 목적별로 모으는 구역(`TeamBook.zones`)과 팀이 든 구역(`TeamSpec.zone`)을 더했습니다. 자리(`at`)는 음수도 받습니다.
  없는 파일은 구역이 없는 것으로 읽고, 플랫폼에 전달하는 파일에는 구역을 적지 않습니다.
- 올릴 때 고칠 것: `TeamBook` 이나 `TeamSpec` 을 직접 만드는 곳은 두 칸을 채웁니다.

## 0.17.0 (2027-01-02)

- `api/teams.ts`: 에이전트에 `look`(아이콘과 무늬), 팀에 `at`(화면에서 옮겨 둔 자리)을 더했습니다. 없는 파일은 기본값으로 읽습니다.
- 올릴 때 고칠 것: `AgentSpec` 이나 `TeamSpec` 을 직접 만드는 곳은 두 칸을 채웁니다.

## 0.16.0 (2027-01-01)

- `api/teams.ts`, `team/`: 에이전트와 팀의 모양, 기본 에이전트, 점검, 통합 화면이 플랫폼에 전달하는 파일(`<알림 폴더>/agents.json`).
  더하기만 해 호환을 깨지 않습니다.
- `platform/small-json.ts`: 알림 폴더의 파일을 안전하게 읽는 함수. `auto/pace.ts` 에서 꺼냈습니다.

## 0.15.0 (2026-12-26)

- `auto/limits.ts`: 플랫폼 하나의 자동 진행 한도(도는 시간대, 하루 횟수). 개발과 영상이 함께 씁니다. 더하기만 해 호환을 깨지 않습니다.

## 0.14.0 (2026-12-25)

- `auto/rules.ts`: 자동 진행의 공통 규칙(도는 시간대, 하루의 시작, 진전 없이 이어진 횟수). 연구에서 옮겼습니다. 무엇을 진전으로 볼지는
  플랫폼이 정합니다.
- `auto/pace.ts`: 통합 화면이 정한 배분(`<알림 폴더>/pace.json`). 플랫폼은 새 자동 작업 앞에서 `AutoGate.hold()` 를 봅니다.
- `jobs/queue.ts`, `jobs/lanes.ts`: `holds` 옵션과 `wake`. 막은 작업은 줄에 두고 뒤의 작업을 먼저 돌립니다. 더하기만 해 호환을 깨지 않습니다.

## 0.13.0 (2026-12-24)

- `platform/timetable.ts`: 요일과 시각으로 정한 예약의 판정(`isDue`, `nextRun`). 개발의 루틴에서 옮겼고, 연구의 새 논문 자동 검색이 함께
  씁니다. 더하기만 해 호환을 깨지 않습니다.

## 0.12.0 (2026-12-24)

- `jobs/lanes.ts` 의 `JobLanes`: 같은 작업 표 위에서 나란히 도는 작업 줄 여럿. 대화처럼 바로 답해야 하는 종류를 긴 작업과 따로
  돌립니다. 쓰는 쪽은 `JobQueue` 처럼 다룹니다. 더하기만 해 호환을 깨지 않습니다.

## 0.11.0 (2026-12-23)

- `product/tokens.ts`: 포인트 색(`--accent`, `--accent2`)은 제품이 고릅니다. `product:check` 는 있는지만 봅니다.

## 0.10.0 (2026-12-23)

- `usage/plan-reader.ts`, `usage/plan-usage.ts`, `usage/known-plan.ts`, `api/usage.ts`, `claude/plan-limits.ts`, `claude/silent-session.ts`: 구독
  사용률 읽기를 dev-agent 에서 옮겼습니다. 이제 세 플랫폼이 같은 값을 보입니다.
- 오류와 안내의 문구를 다듬었습니다(`packages/ui/WORDING.md`). 문구를 글자로 견주는 곳이 있으면 고칩니다. 한도 오류는
  「리셋」 대신 「초기화」로 적습니다.

## 0.9.0 (2026-12-23)

- `product/db-generate.ts`: 세 제품에 같은 것이 있던 마이그레이션 만들기 스크립트를 옮겼습니다. 더하기만 해 호환을 깨지 않습니다.

## 0.8.0 (2026-12-23)

통합 틀(`apps/platform`)이 쓰는 부품을 더한 판입니다. 더하기만 해 호환을 깨지 않습니다.

- `platform/run-mode.ts`: 실행 방식 `shell`. 틀이 띄운 플랫폼은 화면의 「재시작」이 됩니다.
- `platform/peers.ts` 의 `findPlatform`: 플랫폼 하나가 떠 있는지 확인하고 포트와 pid 를 줍니다.
- `product/build-executable.ts` 의 `moreAppDirs`: 화면 앱이 둘인 제품을 묶습니다.
- `http/loopback-forward.ts`: 폰 허브에서 옮긴 중계. 본문을 흐름으로도 보냅니다.

## 0.7.0 (2026-12-22)

research, video 의 운영 기능(연구 보드, 영상 보드의 「운영 기능」)에 쓰는 부품을 더한 판입니다. dev-agent 에서 옮겼고 dev 의 코드는
그대로 둡니다. 더하기만 해 호환을 깨지 않습니다. 쓰지 않는 제품은 고칠 것이 없습니다.

- `maintain/*`, `http/maintain-routes.ts`, `api/maintain.ts`: 「플랫폼 관리」. 소스 저장소를 작업 폴더로 한 Claude 세션이 플랫폼
  자체를 고칩니다. 쓰려면 `maintain/schema.ts` 의 `maintainTurn` 을 제품 스키마가 다시 내보내고 마이그레이션을 만듭니다.
- `http/system-control.ts`: 화면의 「재시작」(종료 코드 10), 「끄기」.
- `boot/self-check.ts`: 실행 파일의 `--check`.
- `product/build-executable.ts`, `product/notices.ts`, `product/check-systemd.sh`, `platform/embedded-files.ts`: 제품을 실행 파일
  하나로 묶기.
- 사용법은 README 「운영 기능」, 규칙은 `.claude/rules/maintain.md` 에 있습니다.

## 0.6.0 (2026-12-22)

연구실(research)과 강의 영상(video)에서 겹치던 코드를 옮긴 판입니다(개발 보드 「core: 연구실, 강의 영상 코드에서 겹치는 부분을
core 로 옮기기」). 더하기만 해 호환을 깨지 않습니다. 쓰지 않는 제품은 고칠 것이 없습니다.

- `events/change-feed.ts` 의 `ChangeFeed<T>`: 알림 하나를 여러 구독자에게 보내고 던지는 구독자만 뺍니다. `JobEvents` 가 이것을
  물려받습니다(동작과 로그 글은 같습니다). research, video 의 `RecordEvents` 를 바꿀 수 있습니다.
- `claude/resume.ts` 의 `resumeOrRestart`: 이어 쓸 세션이 없어졌으면 새 세션으로 한 번 더 돌립니다. research 의 작업 처리기와
  연구실, video 의 단계 작업에 있던 같은 코드입니다.
- `http/download-name.ts` 의 `contentDisposition`, `safeFileStem`, `rfc5987`: 내려받는 파일의 한글 이름.
- `platform/capture.ts` 의 `capture` 가 셋째 인자 `{ cwd }` 를 받습니다.
- `jobs/schema.ts` 의 `isFinished`, `jobs/views.ts` 의 `queueView`, `api/jobs.ts` 의 `QueueView`.
- `claude/runner.ts` 의 타입 `RunClaude`(실행기 하나의 모양).
- README 「서버 모듈 이름」: 세 제품의 서버에서 같은 일을 하는 파일과 함수의 이름.

## 0.5.0 (2026-12-20)

제품 틀과 점검 스크립트를 더한 판입니다(개발 보드 「core: 제품 틀, 점검 스크립트」). 기존 모듈은 바꾸지 않아 호환을 깨지
않습니다. 쓰지 않는 제품은 고칠 것이 없습니다.

- `product/template/`: 세 제품이 같게 두는 `.gitignore` 필수 줄, `.gitattributes`, PR 틀, `ci.yml`, `claude-md-rules.md`
  (core 자신의 파일과 같음을 시험이 본다), CLAUDE.md 뼈대, 화면 공통 토큰 `tokens.css`.
- `product/product-check.ts`: 제품 CI 에서 `bun run product:check` 로 돌리는 점검 13가지(README 「제품 틀과 점검」).
  `--skip`, `--allow-env-prefix`, `--root`, `--product` 를 받는다.
- `product/tokens.ts`: CSS 토큰 블록 읽기, WCAG 대비 계산. 토큰 틀의 `--text`, `--text2`, `--muted`, `--ok` 는 모든 면에서
  4.5:1 이상이다(밝은 `--ok` 는 research, video 의 `#047857`).
- 2026-12-20 의 세 제품 main 에 돌린 결과: research, video 는 `product:check` CI 단계만 더하면 통과한다. dev 는 설정 키 접두어
  (옛 키), `.env.example` 과 틀이 다름(의도), 밝은 `--ok`(`#059669`, 3.3:1), 작업 공간 오류 본문 `{ error }` 하나가 걸린다.

## 0.4.1 (2026-12-20)

`thisProgram` 이 폴더 함수도 받는 판입니다(개발 보드 「[core] thisProgram 이 폴더 함수도 받기(늦은 풀기)」). 호환을 깨지 않습니다.

- `thisProgram(() => string[])` 처럼 함수를 주면 「재시작 적용」을 볼 때마다 불러 그때의 폴더를 봅니다. `bun link` 로 잇던
  core 를 `bun install` 로 되돌려 core 자리가 바뀌어도 따라갑니다. 함수가 던지면 그 차례는 읽은 폴더가 없는 것으로 봅니다.
- 새 타입 `SourceDirs`(폴더 하나, 폴더 목록, 함수)를 내보냅니다. 폴더와 폴더 목록은 0.4.0 과 같게 동작합니다.
- dev 는 `maintain/program.ts` 의 `devProgram` 을 `thisProgram(sourceDirs)` 로 줄일 수 있습니다.

## 0.4.0 (2026-12-19)

포맷, 린트 한 벌을 더한 판입니다(개발 보드 「포맷·린트 한 벌(Prettier+ESLint)을 네 저장소에」). 기존 모듈은 바꾸지 않았습니다
(core 소스의 포맷만 바뀌었습니다). 쓰지 않는 제품은 고칠 것이 없습니다.

### 1. `lint/eslint.ts`, `lint/prettier.json`

- `forgesteadLint({ parser, simpleImportSort }, { ignores })` 는 ESLint flat config 배열을 돌려줍니다. 규칙은 `curly: all`,
  `simple-import-sort/imports`, `simple-import-sort/exports` 셋입니다. 이 파일은 아무것도 가져오지 않습니다 — ESLint,
  `typescript-eslint`, `eslint-plugin-simple-import-sort` 는 쓰는 저장소가 devDependencies 로 받아 넘깁니다.
- Prettier 는 `package.json` 에 `"prettier": "@forgestead/agent-core/lint/prettier.json"` 으로 겁니다. 작은따옴표, 2칸, 140자,
  끝 쉼표 `all`, LF 입니다.
- 설정 파일은 `eslint.config.ts` 로 두고 `bun --bun eslint .` 로 돌립니다(TS 설정을 Bun 이 읽습니다).

### 2. core 의 포맷

core 도 같은 설정을 쓰고 CI(Ubuntu)가 `bun run lint` 를 돌립니다. 처음 적용한 포맷 변경은 따로 한 커밋입니다.

## 0.3.0 (2026-12-19)

dev 엔진을 core 실행기로 옮기는 데 필요한 것을 더한 판입니다(개발 보드 「dev 엔진을 core 실행기(runClaude)로 옮기기」).
내보내는 이름을 옮기거나 지우지 않았고, 새 옵션을 주지 않으면 `runClaude` 의 동작은 0.2.0 과 같습니다. 연구·영상은 고칠 것이 없습니다.

### 1. 한 차례 실행 `runClaudeOnce`

`runClaudeOnce(request, deps, { sessionId, resume, model })` 는 Claude Code 를 정확히 한 번 돌립니다. 모델 대체와 한도 판정을 하지
않고, result 가 오면 오류 결과, 한도 신호(`limit`), 끼어들기 중단(`aborted`)도 던지지 않고 `ClaudeAttempt` 로 돌려줍니다(`raw`,
`cliVersion`, `modelMissing` 포함). result 없이 끝난 실패(상한, 샌드박스, 이어 쓸 세션 없음, 그 밖)는 `runClaude` 와 같이 던집니다.
`runClaude` 는 이것 위에서 돕니다. 답 없이 끝난 실행인지 보는 `unanswered(result)` 도 내보냅니다.

### 2. 요청 옵션

모두 선택이고 기본값은 0.2.0 의 동작입니다.

| 옵션 | 하는 일 |
|---|---|
| `sessionId` | 새 세션의 id(없으면 실행기가 만든다). `resumeSessionId` 가 이긴다 |
| `permissionMode` | `default`, `bypassPermissions` 를 더 받는다. `bypassPermissions` 면 `allowDangerouslySkipPermissions` 를 함께 준다 |
| `defaultDisallowed: false` | 기본 금지 목록을 더하지 않고 요청의 `disallowedTools` 만 쓴다(금지 목록을 스스로 정하는 dev) |
| `isolated: false` | `settingSources`, `settings.autoMemoryEnabled` 를 주지 않는다(SDK 기본, 사용자·프로젝트 설정을 싣는다) |
| `skills` | 슬래시 명령을 끄지 않고 그 스킬만 연다(dev PR 리뷰의 `/code-review`) |
| `teams` | 세션 환경의 팀 끄기를 넣지 않는다 |
| `blockCredentials: false` | 사용자의 git·gh 인증을 끊지 않는다 |
| `toolDetail: false` | 활동 이벤트의 도구 상세를 끈다(dev 화면 꼴) |
| `guard` | 범위 지킴: PreToolUse 훅이 도구 호출마다 묻고, 글을 돌려주면 그 이유로 거부한다 |
| `ask` | 확인 후 실행: 허용 목록을 비우고 훅과 `canUseTool` 로 묻는다. 답을 기다리는 동안 무응답 상한을 세지 않는다 |
| `onMessage` | 스트림 메시지를 그대로 받는다 |

`guard` 와 `ask` 를 함께 주면 띄우기 전에 `TypeError` 를 던집니다. 두 문은 dev `sdk-agent.ts` 의 `#guardScope`, `#gateWithAsk`
를 옮긴 것입니다.

### 3. 파일 나누기

`claude/runner.ts`(435줄)를 셋으로 나눴습니다. 옵션 만들기와 두 문은 `claude/runner-options.ts`, 요청과 결과 타입은
`claude/runner-types.ts` 에 있고 `runner.ts` 가 다시 내보냅니다. 가져오는 경로는 그대로 `runner.ts` 입니다.

## 0.2.0 (2026-12-19)

제품들이 기다리던 core 항목을 묶은 판입니다. 내보내는 이름을 옮기거나 지우지 않았고 기본 동작도 그대로입니다. 다만 작업 줄에
표가 하나 더해져 작업 줄을 쓰는 제품(research, video)은 마이그레이션을 만들어야 합니다. 아래 「올릴 때 고칠 것」을 봅니다.

### 1. `listen` 에 요청 본문 상한 옵션

`listen(port, initial?, options?)` 의 셋째 인자 `{ maxRequestBodySize }` 로 Bun 의 요청 본문 상한을 바꿉니다. 주지 않으면
지금처럼 Bun 기본값(128MB)입니다. 넘는 요청은 처리기에 오지 않고 413 이고, 양의 정수가 아니면 포트를 잡기 전에 `RangeError` 입니다.
`ListenOptions` 타입을 새로 내보냅니다. video 의 자료 200MB(설계 6.4)가 이것을 씁니다.

### 2. 아주 긴 Bash 명령의 도구 상세가 지나치게 줄던 것

따옴표가 많은 17,000자 명령이 상세에 1,648자만 남았고, 20,000자 명령은 미리보기로 넘어가 명령이 빠졌습니다(agent-core PR #1 3차
검수의 보류 1건). 넘친 길이(이스케이프한 JSON 글자 수)를 원래 글자 수에서 빼던 탓입니다. 남길 길이를 이분 탐색으로 정해
상한(18,000자)을 거의 다 씁니다. 상한과 「온전한 JSON」 계약은 그대로입니다(`test/tool-detail.test.ts`).

### 3. 사용량 한도 멈춤을 재시작 뒤에도 유지

`JobQueue` 의 멈춤이 메모리에만 있어, 서버를 다시 띄우면 풀리고 리셋 전의 다음 작업이 한도에 한 번 더 걸려 FAILED 됐습니다.
이제 멈춤을 새 표 `job_queue_pause`(행 하나)에 남깁니다.

- `pause` 가 쓰고, `resume`(손으로, 리셋 시각에)이 지웁니다.
- `start()` 가 리셋 전이면 되살리고(`queue` 메시지도 냅니다) 지났으면 지웁니다. `start()` 전에 건 `pause` 가 있으면 그것을 둡니다.
- 남기거나 읽거나 지우지 못해도(표가 없음, DB 잠김) 로그만 남기고 메모리의 멈춤으로 돕니다. 마이그레이션 전에도 줄은 돕니다.
- 새로 내보내는 것: `jobs/schema.ts` 의 `jobQueuePause`, `JobStore` 의 `savePause`, `loadPause`, `clearPause`.

### 4. `coreSourceDir()`

`platform/running-build.ts` 의 `coreSourceDir()` 가 core 의 소스 폴더(`src`, 링크를 푼 실제 경로)를 돌려줍니다. 소스로 돌 때
core 판만 바뀐 것도 「재시작 필요」로 잡으려면 `thisProgram([제품 src, coreSourceDir()])` 로 넘깁니다. dev 의
`maintain/program.ts` 에 있던 모듈 해석 찾기를 옮겼습니다.

### 5. 제품 기동 공통 코드

세 제품의 `main.ts`, `boot/`, `http/respond.ts` 에 복사돼 있던 코드를 옮겼습니다. 동작은 dev 의 것과 같습니다.

- `boot/startup.ts`: `fatal`, `exitOnUnhandled`(처리되지 않은 예외와 거부를 로그에 남기고 1 로 끝냄), `listenOrExit`(이미 쓰는
  포트면 안내를 남기고 1 로 끝냄, `inUseHint`, `maxRequestBodySize`), `openOrExit`. 끝내는 함수는 시험이 바꿉니다(`Exit`).
- `boot/shutdown.ts`: dev 의 `makeShutdown`, `SHUTDOWN_DEADLINE_MS`, `ShutdownStep`. 단계 하나가 실패해도 다음 단계를 돌리고,
  15초 안에 끝나지 않아도 요청한 코드로 끝냅니다. 여러 번 불려도 한 번만 돕니다.
- `boot/env-file.ts`: `ENV_FILE`, `ensureEnvFile(home, template, fileName?)`(없으면 틀로 만들고 600, 실패해도 던지지 않음).
- `http/respond.ts`: `errorResponse(err, method, path, { classify?, serverErrorText? })`(400 `InputError`, `ParamError`, 404
  `NotFoundError`, 409 `ConflictError`, 413 `PayloadTooLargeError`, 그 밖 500 고정 글과 로그), `errorBody`, `checkContentLength`,
  `SERVER_ERROR_TEXT`. 제품 오류는 `classify` 가 먼저 고릅니다(video 의 단계 전이 오류는 `InputError` 를 물려받고 409 입니다).
  500 이상을 고르면 글을 숨깁니다.
- `api/errors.ts`: 오류 응답 본문 타입 `ErrorBody`(`{ ok: false, result }`). 아무것도 가져오지 않습니다.

### 6. 비밀 경로 항목(정리만)

개발 보드의 「HOME_SECRET_PATHS 에 git XDG 자격 증명, 셸 읽기 좁히기, pip 함정 기록」 중 git XDG 자격 증명은 0.1.3 에서 했고,
pip 함정(`--use-deprecated=legacy-certs`)은 이미 `.claude/rules/claude-runner.md` 「샌드박스」에 있습니다. 셸 읽기 좁히기
(`denyRead ~/` + `allowRead`)를 core 로 올리는 것은 셸을 쓰는 제품이 research 하나뿐이라 이번에 하지 않았습니다. 둘째 제품이
생길 때 research `jobs/shell-reads.ts` 를 옮깁니다. 코드 변경은 없습니다.

### 올릴 때 고칠 것

모든 제품

- `package.json` 의 태그를 `#v0.2.0` 으로 바꾸고 `bun install` 로 잠금 파일을 새로 만듭니다.
- (선택) 진입점의 `fatal`, `listenOrExit`, `openOrExit`, 끄기, `.env` 틀을 `boot/*` 로 바꿉니다. 안 바꿔도 돕니다.

research, video(작업 줄)

- `db/schema.ts` 의 다시 내보내기에 `jobQueuePause` 를 더하고 `bun run db:generate job_queue_pause` 로 마이그레이션을 만듭니다.
  안 만들어도 줄은 돌지만, 멈춤을 남기지 못한다는 경고가 로그에 남고 재시작으로 멈춤이 풀립니다.
- 표 목록을 박아 둔 시험(`test/db.test.ts`)에 `job_queue_pause` 를 더합니다.

video

- `REQUEST_BODY_MAX_BYTES` 를 `listenOrExit` 의 `maxRequestBodySize` 로 넘기면 자료 상한을 설계값 200MB 로 올릴 수 있습니다.

dev

- `boot/shutdown.ts` 와 그 시험은 core 로 옮겼으니 지웁니다. `maintain/program.ts` 의 `coreSourceDir` 는 core 것을 씁니다.

## 0.1.3 (2026-12-15)

내보내는 이름을 옮기거나 지우지 않았고, 제품이 부르는 `announcePlatform`, `peerRoutes`, `peerOptionsFromEnv`,
`AnnounceHandle` 은 그대로입니다. 제품 코드는 태그만 올리면 돕니다. 다만 응답과 알림 파일에 칸이 더해져 제품 시험 몇 개가
깨집니다. 아래 「제품이 할 일」을 봅니다.

### 1. 떠 있는 플랫폼 확인에 증명 더하기(nonce + HMAC)

0.1.2 의 남은 위험: 알림 파일의 pid 가 다른 프로세스로 다시 쓰이면, 그 포트에서 `{ id: 'research' }` 로 답하는 아무 프로그램이나
「떠 있음」이 되었습니다(dev #44 검수에서 재현). 이제 확인 호출이 알림 토큰을 아는지 봅니다.

- 묻는 쪽은 `GET /api/platforms/self?nonce=<16진수 소문자 32자>` 로 부릅니다. nonce 는 부를 때마다 새로 만듭니다.
- 답하는 쪽은 자기가 쓴 알림(파일의 pid 가 자기이고 포트가 자기 포트)의 토큰으로
  `HMAC-SHA256(토큰, "forgestead-peer-v1\n<id>\n<포트>\n<nonce>")` 을 16진수로 `proof` 에 더합니다. 토큰은 0600 알림 파일
  (내 것인 0700 폴더)에만 있어 다른 사용자는 모릅니다. 포트가 글에 들어 있어 진짜 제품에 물어 받은 증명을 다른 포트에서
  옮겨 써도 맞지 않습니다.
- 알림 파일에 `"proof": "hmac-sha256"` 칸을 더합니다(증명 표시). 이 칸이 있는 알림은 맞는 증명이 온 답만 「떠 있음」입니다.
  비교는 시간 상수(`timingSafeEqual`)입니다. 칸이 있는데 토큰이 없거나 꼴이 틀리면 부르지 않고 꺼짐입니다.
- nonce 꼴이 틀리거나 둘 이상이면 400 이고 계산하지 않습니다. nonce 가 없으면 예전 모양(`{ id, name, version }`)으로 답합니다.
- 응답은 예전처럼 제품이 라우터 앞에 둔 접근 보호(Host 확인) 뒤에서 나갑니다. 토큰은 로그, 응답, 오류 글에 나오지 않습니다.
- 같은 제품이 이미 떠 있는지 보는 `announcePlatform` 의 확인에도 같은 규칙을 씁니다.

새로 내보내는 것

- `platform/peer-proof.ts`: `PROOF_SCHEME`(`'hmac-sha256'`), `NONCE_PARAM`(`'nonce'`), `newNonce()`, `isNonce(raw)`,
  `selfProbePath(nonce)`, `proofOf(token, id, port, nonce)`, `proofMatches(token, id, port, nonce, got)`.
  증명하는 글은 판이 다른 제품 사이의 약속이라 `test/peer-proof.test.ts` 가 값을 박아 둡니다(Python `hmac` 으로 구한 값).
- `platform/peers.ts`: `selfIdentity(self, opts, nonce?)`. 자기 소개에 증명을 더한 것입니다. `peerRoutes` 가 씁니다.
- `platform/peer-file.ts`: `isToken(raw)`. `Announcement` 에 `proof: boolean`(파일에 `proof` 칸이 있는가, 값과 무관)을 더했습니다.
- `api/peers.ts`: `PlatformIdentity` 에 `proof?: string` 을 더했습니다(선택 칸).

섞인 판의 동작(세 제품은 함께 올리지만 한 제품만 먼저 올릴 수 있습니다)

| 묻는 쪽 | 답하는 쪽(알림을 쓴 제품) | 결과 |
|---|---|---|
| 0.1.3 | 0.1.3(알림에 `proof` 칸 있음) | 증명이 맞아야 떠 있음. pid 재사용 행세는 꺼짐 |
| 0.1.3 | 0.1.2(알림에 `proof` 칸 없음) | 예전처럼 `id` 만 보고 떠 있음. 검증 없음(0.1.2 의 남은 위험이 그 알림에만 남는다) |
| 0.1.2 | 0.1.3 | nonce 없이 부르므로 예전 모양으로 답하고 떠 있음. 검증 없음(묻는 쪽이 0.1.2 라 증명을 보지 않는다. 그 제품의 메뉴에는 pid 재사용 행세 위험이 그대로) |
| 0.1.2 | 0.1.2 | 예전 그대로(검증 없음) |

옛 판 알림을 꺼짐으로 보지 않은 까닭: 한 제품만 먼저 올렸을 때 떠 있는 옛 제품이 메뉴에서 사라지면 기능이 줄어듭니다.
위험은 0.1.2 와 같은 크기로 옛 판이 낀 쪽(옛 판이 쓴 알림, 옛 판이 묻는 메뉴)에만 남고, 세 제품이 0.1.3 으로 올라가면 사라집니다.

### 2. 찾기를 끈 인스턴스: 목록 응답에 `discovery`

`GET /api/platforms` 의 응답이 `{ platforms, discovery }` 가 됩니다. `discovery` 는 이 인스턴스가 다른 플랫폼을 찾는가
(`FORGESTEAD_PEERS` 가 꺼짐이 아님)입니다. 칸을 더하기만 했습니다(`PlatformsResponse.discovery?: boolean`).
0.1.3 서버는 늘 보내지만 0.1.2 서버의 응답에는 없으므로 타입은 선택 칸입니다. 없으면 켜짐으로 봅니다.
화면 문구는 각 제품이 넣습니다(아래 「제품이 할 일」).

### 3. 꺼진 직후 2초 동안 링크로 남던 것

목록을 2초 동안 두는 동안(`PLATFORMS_CACHE_MS`) 꺼진 제품이 메뉴에 링크로 남았습니다(재현). 이제 둔 목록을 쓰기 전에
다른 제품의 알림 상태(파일 유무, pid, 포트, 토큰, 증명 표시, pid 생존)를 다시 재고, 둔 때와 다르면 다시 확인합니다.
새로 뜬 제품(새 알림)도 2초를 기다리지 않고 보입니다. 파일 읽기와 pid 확인이라 쌉니다.

### 4. dev 이전에서 나온 것

- `platform/running-build.ts`: `thisProgram(sourceDir: string | readonly string[])`. 폴더를 여럿 주면 그중 가장 늦게 고친
  시각을 봅니다(못 읽는 폴더는 건너뜀). 제품 `src` 와 core `src` 를 함께 넘기면 core 판만 바뀐 것도 「재시작 필요」로 잡습니다.
  한 폴더를 넘기는 기존 호출은 그대로 돕니다.
- `package.json`: `@modelcontextprotocol/sdk` peer 를 `peerDependenciesMeta` 로 선택으로 둡니다. core 에서 쓰는 곳은
  `testing/fake-claude.ts` 하나이고, `test/imports.test.ts` 가 `src/testing/` 밖에서 가져오지 않는지 지킵니다.
  Agent SDK 0.3.336 이 이 패키지를 peer 로 요구하므로 제품은 그대로 둡니다.
- `api/*.ts` 는 같은 폴더 파일만 가져온다는 규칙을 `.claude/rules/api.md` 에 적고, `test/imports.test.ts` 가 소스 글로 지킵니다.
  화면 묶음이 이 파일을 가져가므로 서버 코드가 딸려 가지 않게 하려는 것입니다.

### 5. 홈 비밀 자리

세션이 git 자격 증명과 알림 토큰을 읽지 못하게 합니다. 두 목록을 함께 고쳤습니다.

- `claude/path-rules.ts` 의 `HOME_SECRET_PATHS`(샌드박스 `denyRead` 꼴)에 `~/.config/git/credentials`(git XDG 자격 증명)와
  `~/.forgestead`(세 제품의 플랫폼 알림 폴더, 1 로 토큰이 증명의 열쇠가 됨)를 더했습니다. 10곳에서 12곳이 됩니다.
- `claude/denied-tools.ts` 의 `SECRET_READS`(실행기가 모든 실행에 거는 `Read` 도구 금지, 기본 금지 목록의 일부)를
  `HOME_SECRET_PATHS` 와 같은 열두 자리로 맞췄습니다. 8곳에서 12곳이 됩니다. 새로 막는 것은 `Read(~/.gnupg/**)`,
  `Read(~/.pypirc)`, `Read(~/.config/git/credentials)`, `Read(~/.forgestead/**)` 입니다. 앞의 둘은 샌드박스 목록에만 있던 것입니다.
- 두 목록이 같은 자리를 같은 차례로 덮는지 `test/path-rules.test.ts` 가 봅니다. 한쪽에 더하면 다른 쪽에도 더합니다.
- `FORGESTEAD_RUN_DIR` 로 홈 밖에 옮긴 알림 폴더는 어느 목록에도 들지 않습니다.

제품에 미치는 영향

- research, video: core 실행기(`runClaude`)로 도는 모든 세션의 `Read` 도구가 새 네 자리를 읽지 못합니다(기본 금지는 허용보다
  우선입니다). research, video 의 서버 시험을 이 판(네 자리 포함)으로 돌려 이것으로 새로 깨지는 시험이 없음을 확인했습니다.
  깨지는 것은 아래 「제품이 할 일」의 `discovery` 와 research 의 `denyRead` 목록뿐입니다.
- research: 셸 샌드박스 금지 `SHELL_SECRET_PATHS` 가 `HOME_SECRET_PATHS` 를 가져다 씁니다. 두 자리는 `SHELL_EXTRA_SECRETS` 에
  이미 있어 그대로 올리면 `SANDBOX_DENY_READ` 에 두 번 듭니다(막는 범위는 같음).
- dev: core 실행기와 이 두 목록을 쓰지 않습니다(자기 `agent/claude/tools.ts` 의 `REVIEW_SECRET_READS`). 이 판으로 막히는 dev
  세션은 없습니다. 아래 「제품이 할 일」의 dev 항목을 봅니다.

### 제품이 할 일

모든 제품

- `package.json` 의 core 태그를 `#v0.1.3` 으로 올립니다. 1 과 3 은 코드 변경 없이 동작합니다.
- `peerRoutes` 와 `announcePlatform` 에 같은 `self`(실제로 연 포트)와 같은 `opts` 를 계속 넘깁니다. 지금 세 제품 모두 그렇습니다.
  0.1.3 부터는 포트나 알림 폴더가 다르면 자기 소개에 증명이 붙지 않아 다른 제품에 꺼짐으로 보입니다(0.1.2 에서는 표시만 어긋났다).
- 시험: `GET /api/platforms` 응답을 `toEqual({ platforms: [...] })` 로 보는 시험에 `discovery: true` 를 더합니다
  (dev, research, video 의 `server/test/peers.test.ts`).
- 시험: 손으로 심은 알림(`proof` 칸 없음)과 증명 없이 답하는 가짜 서버로 「떠 있음」을 보는 시험은 옛 판 알림으로 다뤄져 그대로
  통과합니다. 진짜 `announcePlatform` 으로 알린 가짜 서버라면 core `peerRoutes` 를 달거나 `selfIdentity` 로 답해야 떠 있음입니다.
- 화면: `discovery === false` 이면 다른 플랫폼 줄 대신(또는 함께) 「다른 플랫폼 찾기를 꺼 두었습니다(FORGESTEAD_PEERS=off)」를
  보입니다. `discovery` 가 없는 응답(0.1.2 서버)은 켜진 것으로 봅니다. `!res.discovery` 로 보면 칸이 없는 응답을 꺼짐으로
  잘못 봅니다. `isPlatformsResponse` 는 칸이 더해져도 통과합니다. 꼴을 확인하려면 「없거나 boolean」으로 봅니다.

research

- `jobs/shell-reads.ts` 의 `SHELL_EXTRA_SECRETS` 에서 `~/.config/git/credentials`, `~/.forgestead` 를 뺍니다.
  `test/job-kinds.test.ts` 의 `denyRead` 기대 목록에서 두 줄을 core 몫(`~/.pypirc` 다음)으로 옮깁니다.

dev

- core 실행기를 쓰지 않으므로 `SECRET_READS` 가 dev 세션을 막아 주지 않습니다. 같은 자리를 막으려면 dev 의 금지 목록
  (`agent/claude/tools.ts` 의 `REVIEW_SECRET_READS`, 리뷰 밖 세션의 금지)에 `Read(~/.gnupg/**)`, `Read(~/.pypirc)`,
  `Read(~/.config/git/credentials)`, `Read(~/.forgestead/**)` 를 더합니다. 3.8.2 의 읽기 범위 좁히기와 함께 봅니다.
- (선택) `maintain/program.ts` 의 `devProgram` 이 직접 하던 두 폴더 보기를 `thisProgram([DEV_SOURCE_DIR, coreSourceDir()])`
  로 줄일 수 있습니다.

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
