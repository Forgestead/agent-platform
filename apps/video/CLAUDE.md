# Video Agent - Claude 작업 가이드

Video Agent 는 유튜브 영상을 주제 후보부터 기획, 대본, 제작, 업로드까지 Claude 와 함께 만드는 개인 설치형 플랫폼이다.
이 문서는 이 저장소에서 작업하는 Claude 와 사람이 먼저 알아야 할 것만 적는다. 쓰는 법은 `README.md` 에 있다.

## 확인 명령

고친 뒤 아래를 돌린다. 모두 저장소 루트 기준이다.

```bash
cd server && bun run typecheck && bun run test    # 서버 타입 검사, 시험
cd server && bun run test test/<파일>.test.ts     # 시험 파일 하나
cd web && bun run typecheck && bun run test && bun run build   # 화면 앱(빌드 결과는 server/static/app)
cd server && bun run product:check                 # 제품 틀 점검(core product-check, CI 도 돌린다)
cd server && bun run lint && cd ../web && bun run lint  # 포맷, 린트(core lint/ 한 벌). 고치기는 bun run format
```

- 화면 앱을 확인하기 전 순서(서버 의존 설치가 먼저)는 `.claude/rules/web.md` 에 있다.
- 시험은 `bun run test`(`bun test --no-env-file`)로 돌린다. 맨 `bun test` 는 Bun 이 `.env` 를 먼저 읽어 그 값이
  시험 프로세스 환경에 섞인다(core 함정과 같은 이유).

- `cd server && bun run demo` 는 가짜 Claude 로 화면 전체를 띄운다(포트 8790, 임시 홈). 화면을 고치면 이것으로 본다.
- `cd server && bun run video:smoke` 는 실제 Claude(haiku)를 부른다. 토큰을 쓰므로 실행기, 작업 요청, 맞춤 도구,
  프롬프트를 바꿨을 때만 돌린다.
- `cd server && bun run db:generate` 는 `src/db/schema.ts` 를 바꾼 뒤 마이그레이션과 `src/db/migrations/index.ts` 를
  만든다. 마이그레이션 SQL 을 손으로 고치지 않는다.

## 경로 표기

백엔드는 `server/`, 화면 앱은 `web/` 이다. 이 문서와 `.claude/rules/` 에서 `src/…`, `test/…`, `scripts/…` 는
`server/` 아래, `web/…` 는 화면 앱이다. 공통 코어는 `server/node_modules/@forgestead/agent-core/` 에 설치된다.

## 공통 코어

- `@forgestead/agent-core` 는 이 저장소의 `packages/core/` 다(`workspace:*`). 함께 쓸 것은 core 에 더하고, 공개 API 를
  바꾸면 쓰는 곳을 같은 PR 에서 고친다. 다른 플랫폼(`apps/`)의 코드는 가져오지 않는다.
- core 함정을 따른다.
  - 서버는 core `listen` 으로만 띄운다(127.0.0.1, 유휴 끊기 없음).
  - 자식 프로세스 환경은 core `cleanEnv()` 로 만든다.
  - 기다리는 타이머에 `unref` 나 `AbortSignal.timeout()` 을 쓰지 않는다.
  - `.ts` 를 실행하는 스크립트는 모두 `bun --no-env-file` 로 돌린다(`.env` 가 Bun 에 먼저 읽히지 않게).
  - 경로 비교는 글자로 하지 않고 core `sameFile`, `realPath` 를 쓴다.
- core 의 작업 기록 스키마(`job`, `job_event`, `job_queue_pause`)는 `src/db/schema.ts` 가 다시 내보낸다.

## 결정

- Claude 는 파일을 쓰지 않는다. 기록은 맞춤 도구(`src/tools/`)로만 남기고, 단계 문서(md)는
  서버가 기록에서 만든다(`src/stage/markdown.ts`).
- 작업 종류별 도구, 권한, 상한, 세션은 `src/jobs/kinds.ts` 한 곳에서 정한다. 금지 목록(Bash, Edit, Write,
  NotebookEdit, MultiEdit)과 `dontAsk` 를 빼지 않는다. `test/job-kinds.test.ts` 가 이를 확인한다.
- 읽기 도구는 이름(`Read`)이 아니라 경로 규칙(`READ_RULES` = core `inWorkDir('Read', 'Glob', 'Grep')`, `Read(./**)` 꼴)으로
  허용한다. 이름만 주면 `dontAsk` 에서도 프로젝트 폴더 밖이 읽힌다(Claude Code 2.1.346 실측). 규칙을 바꾸면
  `bun run video:smoke` 의 「읽기 범위」를 본다.
- 맞춤 도구의 입력 검사는 서버가 한다(자료 소속, PPTX 슬라이드 번호, 겹치는 id, 승인된 앞 단계의 구성). 검사에
  걸리면 도구 결과의 `isError` 로 Claude 에게 이유를 돌려준다. 던지지 않는다. PDF 쪽 수는 어림이라 쪽 번호를
  거부하는 데 쓰지 않는다.
- 단계 전이(실행, 승인, 피드백, 낡음)는 `src/stage/machine.ts` 의 순수 함수가 정한다. 서비스와 화면은 그 결과
  (`StageView.actions` 의 거절 이유)를 그대로 쓰고 같은 판단을 다시 하지 않는다.
- 제작 방식(`project.production`)이 대본 다음을 정한다: `SHOOT` 이면 장면, `AI` 면 영상 작업(`src/lecture/production.ts`), null 이면
  사람이 고를 때까지 기다린다. 대본으로 만든 영상과 사람이 넣은 완성 파일도 자료에서 나눈 영상과 같은 `episode` 행(`source` 가 `SCRIPT`,
  프로젝트에 하나)이라 업로드, 채널, 통계가 한 길이다.
- 프로젝트 하나가 유튜브 재생목록 하나다. 그 안의 영상은 자료를 한 번 넣을 때마다 생기는 묶음(`video_group`)으로 나뉘고, 묶음 없는 영상(직접 적은
  주제, 완성 파일)은 끝에 온다. 묶음 이름과 차례 번호는 시청자에게 보이지 않는다(표지, 제목, 설명에 쓰지 않는다). 코드의 `lecture`, `episode` 는
  옛 이름이고 화면에는 「재생목록」, 「영상」이라고 적는다. 설계: `docs/specs/2027-01-01-playlist.md`
- 영상의 단계와 지금 할 일은 `src/api/video-steps.ts` 한 곳에서 정한다. 재생목록의 줄, 영상 화면, 프로젝트 카드, 통합 틀의 상태가 함께 쓴다.
- 내용 검증(`CHECK`, `src/check/`)은 대본을 쓴 세션을 잇지 않는 새 세션이고 읽기 도구와 `save_check` 만 쓴다. 근거는 사람이
  넣은 설명, 자료, 답뿐이다(에이전트가 쓴 기획과 자료 분석은 근거가 아니다). 옮긴 글이 대본에 없으면 도구가 거절한다.
  기록은 지금 내용에 대한 것 하나다: 편의 내용이 바뀌면 지운다. 검증 뒤의 진행은 `EpisodeChecks.afterCheck` 가 정한다.
- 이야기(`episode.story`, `src/lecture/story-writer.ts`)는 노트로 쓰는 편의 `EPISODE` 작업 안에서 화면보다 먼저 짠다. 시청자 점검은 새 세션이고
  노트, 읽기 도구, 짠 사람의 의도(질문, 반전, 결론)를 주지 않는다. 주면 처음 보는 사람이 아니게 된다. 답은 첫머리에서 말하고(사용자 결정), 말투는 존댓말이라
  `save_story` 가 「~다」로 끝난 문장을 거절한다. 반전(`twist`)은 없을 수 있다. 점검이 실패해도 대본은 이어 간다. 사람이
  적은 경험(`episode.experience`)은 내용 검증의 근거다.
- 영상 검증(`REVIEW`, `src/review/`)은 렌더 앞에서 돈다. 정지 화면은 영상과 같은 쪽을 찍고(`src/render/inspect.ts`), 잴 수 있는 것은
  프로그램이 재고, 나머지를 새 세션이 `Read` 로 본다. 본 장면을 모두 적지 않으면 도구가 거절한다. 지적을 반영하는 작업은
  지적한 장면만 바꿀 수 있고 내레이션은 바꾸지 못한다(`repairProblems`). 저절로 반영하는 것은 `REVIEW_FIXES_MAX` 번까지다.
  사람이 영상을 만들라고 하는 길은 `EpisodeService.make`(검증부터), `render` 는 검증을 건너뛴다.
- 공개 준비(`PUBLISH`, `src/publish/`)는 영상이 나온 뒤(`EpisodePublish.afterVideo`) 새 세션이 후보를 `save_publish_kit` 으로 남기고 서버가
  썸네일을 그린다(`src/render/thumbnail.ts`, 영상과 같은 장면 쪽). 고른 것은 `episode.kit` 하나에 있고 업로드가 그것을 읽는다. 영상이나 화면이
  바뀌면 지운다. 실패해도 편은 `RENDERED` 로 남아 후보 없이 업로드할 수 있다. 사람의 확인을 건너뛰는 것은 `approvePublish` 를 끄고
  `autoUpload` 를 켰을 때뿐이다.
- 쇼츠(`SHORT`, `src/publish/short-*.ts`)는 `episode.short` 하나에 있고 편의 상태와 따로 돈다(만드는 동안 썸네일과 제목을 고른다). Claude 는
  본편의 장면 id 와 새 박자만 주고, 3D 의 내용은 서버가 본편에서 옮긴다. 세로는 `CoverInfo.tall` 하나로 정하고 쪽의 `__TALL` 을 `stage/kit.ts`
  가 읽는다. 올린 쇼츠의 공개 범위는 따로 기록하지 않고 본편을 따른다(`src/youtube/follow-short.ts`). 본편이 바뀌면 지운다.
  찍기 전에 다른 세션이 정지 화면을 보고 두 번까지 고친다(`checkVideo`). 남은 지적은 `short.video.issues` 에 두고 자동 업로드를 미룬다.
- 3D 설계의 시각은 본편 박자에 맞춘 초다. 쇼츠와 썸네일은 박자가 짧아 `src/render/motion.ts` 가 움직임을 빠르게 돌려 맞춘다. 본편은 그대로다.
- 예약 공개는 유튜브의 `publishAt` 이 한다. 서버가 시각에 맞춰 공개로 바꾸지 않는다. `PublishWatch` 는 시각이 지난 뒤 공개됐는지
  읽어 기록만 맞춘다. 지난 시각을 보내면 유튜브가 바로 공개하므로 서버가 먼저 거절한다(`scheduleEpisode`).
- 유튜브에서 직접 올린 영상은 `src/youtube/direct-videos.ts` 만 다룬다. DB 에 남기지 않고 볼 때마다 유튜브에서 읽는다. 이 플랫폼에서
  올린 영상은 편 주소(`/api/episodes/:id/…`)로만 고친다(`directVideoId` 가 거절한다). 섞으면 편 기록이 유튜브와 어긋난다.
- 유튜브에서 영상을 내리는 것은 `src/youtube/remove-video.ts` 만 한다(편, 직접 올린 영상, 프로젝트 삭제). 내리면 편은 업로드하기 전으로
  돌아간다. 프로젝트 삭제에서 내리지 못한 영상이 있으면 프로젝트를 남긴다(기록이 없어지면 다시 내릴 수 없다).
- 유튜브 API 의 거절(`YouTubeApiError`, `GoogleAuthError`)은 409 로 이유를 화면에 보인다. 이 오류의 글에 토큰을 싣지 않는다.
- 공개한 영상의 성과(`episode.performance`)는 `PerformanceService` 만 쓴다. 기획, 주제 나누기, 주제 후보 추천(`IDEAS`, 묶음 0)이 시작할 때
  12시간 넘은 것을 다시 읽고, 읽지 못해도 앞의 것으로 돈다. 프롬프트에 싣는 글은 `performance-prompt.ts` 한 곳에서 만든다.
- 완성 파일은 조각으로 나눠 받아 디스크에 바로 쓴다(`src/upload/own-video.ts`). 큰 파일 때문에 요청 본문 상한을 올리지 않는다.
- 프로젝트 설정(분류, 목표 길이)을 바꿀 수 있는지도 `machine.ts` 의 `decideSettings` 가 정한다(단계 작업이 줄에 있거나
  돌면 409). 분류는 `src/api/stage-data.ts` 의 `CATEGORIES` 와 라벨 표, Claude 에게 가는 지침은 `src/jobs/prompts.ts` 의
  `CATEGORY_GUIDES` 에 더한다. 프로젝트 이름과 코멘트의 길이, 목표 길이의 범위와 허용 폭, 코멘트 다듬기는
  `src/api/limits.ts` 의 상수와 함수를 서버와 화면이 함께 쓴다(같은 값을 따로 두지 않는다).
- 기획 판에는 서버가 만들 때의 설정을 찍는다(`PlanData.madeWith`, Claude 입력이 아니다). 설정이 바뀌어도 판을 낡게
  하지 않는다. 화면이 어긋남을 알리고(`web/src/screens/plan/settings-notice.ts`) 이미 있는 피드백 흐름으로 다시 한다.
- 타임코드(`0:25~0:40`, 누적 시작)는 `src/api/timecode.ts` 한 곳에서 만든다. 화면과 장면표 CSV 가 같은 누적
  규칙(`spans`)을 쓰고, CSV 의 시작과 끝 칸만 늘 `h:mm:ss`(`clockTime`)다. 스프레드시트가 `0:53` 을 53분으로 읽는다.
- 내보내기(장면표 CSV, 낭독 글, 단계 문서)는 `src/stage/export.ts` 가 기록에서 그때 만든다. `stageMarkdown` 은
  프롬프트에도 실리므로 내보내기 모양을 바꾸려고 고치지 않는다. CSV 칸은 `csvCell` 로 수식 시작을 막는다(앞 공백 뒤의
  `= + - @` 와 전각, 탭, CR, LF).
- 화면과 함께 쓰는 응답 타입은 `src/api/` 에 둔다. 이 폴더는 같은 폴더의 파일과 core `api/` 의 응답 파일만
  가져온다(`web/` 이 경로 별칭 `@api` 로 직접 읽는다, `test/api-contract.test.ts`).
- 화면 주소는 `src/api/screens.ts` 한 곳에서 정한다. 서버(`src/http/app.ts`)와 화면 개발 서버(`web/vite.config.ts`)가
  함께 쓴다.
- 위 막대 「플랫폼 전환」 메뉴는 세 플랫폼이 함께 쓰는 부품(`packages/ui`)이다. 상세: `.claude/rules/platform-switcher.md`
- 「플랫폼 관리」(렌치, Alt+M)와 재시작은 core `maintain/` 을 조립만 한다. 실행 파일 배포와 함께 상세:
  `.claude/rules/operations.md`
- 실시간 알림은 연결 하나(`GET /api/events`)로 보낸다. 기록이 바뀌면 `src/events/record-events.ts` 로 알리고, 화면은
  그 알림으로 다시 읽는다. 화면에서 주기적으로 묻지 않는다.
- HTTP 오류는 `src/http/respond.ts` 가 바꾼다: 입력 400, 없음 404, 단계 전이 409, 크기 413, 그 밖 500(로그).
  본문은 `{ ok: false, result: '이유' }` 다.
- 설정 키는 `src/config/config.ts` 의 `ENV_KEYS` 한 곳에서 정하고, 제품 키는 `VIDEO_AGENT_*` 로 짓는다. 키 이름을
  바꾸면 한 판(minor) 동안은 새 키가 비었을 때 옛 키를 읽고 경고하고, 그다음 판에서 읽기를 뺀다. 읽기를 뺀 옛 키는
  `RETIRED_KEYS` 에 남겨 값이 있으면 경고만 한다(지금은 0.2.0 에서 바꾼 `VIDEO_PORT`, `VIDEO_MODEL`, `VIDEO_EFFORT`).
  경고에 설정 값을 찍지 않는다. 루트 `.env.example` 은 `src/boot/env.template` 과 글자까지 같게 둔다
  (`test/config.test.ts`).
- 자료 최대 크기는 `src/api/limits.ts` 의 `MATERIAL_MAX_BYTES`(200MB) 하나다. 검사, HTTP 상한, 화면 안내와 올리기
  전 검사가 이 상수를 쓴다(화면은 `@api/limits.ts` 로 직접). 요청 본문 상한은 여기에 multipart 몫을 더한
  `REQUEST_BODY_MAX_BYTES` 이고 `main.ts` 가 core `listen` 의 `maxRequestBodySize` 로 넘긴다. 넘기지 않으면 Bun 기본값
  128MB 라 큰 자료가 처리기에 오기 전에 413 이 된다.
- 앞 작업에 이어 자동으로 넣는 편 작업에는 입력에 `auto: true` 를 적는다. 통합 화면의 배분이 막으면 그 작업만 줄에서 기다린다
  (`src/jobs/pace.ts`). 사람이 누른 작업에는 적지 않는다. 설정의 시간대와 하루 한도(core `auto/limits.ts`)도 여기서 본다. 하루
  한도는 새로 쓰는 편만 센다. 시작한 편은 업로드까지 마친다.

## 시험

- 시험은 메모리 DB, 임시 홈, core `fakeRunner` 로 서비스를 조립한다(`test/support/harness.ts`). 시험용 PDF, PPTX,
  이미지 바이트는 `test/support/fixtures.ts` 가 만든다. 시험에서 실제 Claude 를 부르지 않는다.
- HTTP 시험은 `test/support/http.ts` 의 `client` 로 처리기를 직접 부른다(포트를 열지 않는다).
- 앱을 띄우는 시험이나 스크립트를 만들 때 지킬 알림 폴더 규칙은 `.claude/rules/platform-switcher.md` 에 있다.
- 새 기능은 실패하는 시험을 먼저 쓴다.

## 코드 작성

- TypeScript strict, 들여쓰기 2칸, 작은따옴표를 쓴다.
- 주석, 사용자 메시지, 문서는 한국어로, 식별자는 영어로 쓴다.
- 파일이 400줄을 넘으면 책임별로 나눈다.
- 문자열 리터럴이 든 코드는 셸의 sed, heredoc 이 아니라 편집 도구로 쓴다(따옴표와 한글이 깨지지 않게).

## Git

- 브랜치는 `<접두어>/<영문 요약>` 으로 만든다. 접두어는 `feature/`, `fix/`, `refactor/`, `docs/`, `test/`, `ci/`,
  `chore/` 중 하나다. main 에 바로 올리지 않고 PR 로 올린다. force push, rebase 를 하지 않는다.
- 커밋 메시지는 Conventional Commits 를 한국어로 쓴다. 예: `feat(web): 장면 화면에 범례를 더한다`.
- 커밋 메시지에 `Co-Authored-By` 줄과 `Generated with` 줄을 넣지 않는다.
- 커밋 전에 `git status` 로 `server/.env`, `*.db`, `server/projects/`, `server/static/app/` 가 들어가지 않았는지 본다.
- PR 본문은 `.github/pull_request_template.md` 의 절을 따른다.

## 이 문서를 고칠 때

`CLAUDE.md` 나 `.claude/rules/` 를 고칠 때는 `.claude/rules/claude-md-rules.md`(agent-core 와 같은 파일)의 규칙과
확인 명령을 따른다.
