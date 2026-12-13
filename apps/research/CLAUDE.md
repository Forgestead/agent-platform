# Research Agent - Claude 작업 가이드

Research Agent 는 연구 폴더 하나를 프로젝트로 등록해, Claude 가 문헌 분석, 비교, 검색, 실험 계획과 실행을 하고
그 결과를 구조화된 기록으로 남기는 로컬 앱이다. 사용법, 화면, 권한은 `README.md` 에 있다.
구현 계획은 `docs/plans/2026-12-12-early-model.md` 에 있다.

## 배치

- `server/`: Bun, Hono, SQLite(drizzle). 포트 8780. 홈은 서버를 띄운 폴더(`process.cwd()`)다.
- `web/`: React, Vite. `bun run build` 결과는 `server/static/app/` 에 놓이고 커밋하지 않는다.
- 화면은 응답 타입을 `@api/*` 로 `server/src/api/` 에서 가져온다. `server/src/api/` 의 파일은 같은 폴더의 파일만
  가져온다. 그래야 화면 타입 검사가 서버 의존 없이 돈다.
- 공통 기능은 `@forgestead/agent-core`(`github:Forgestead/agent-core#v0.1.0`)다. core 는 이 저장소에서 고치지 않는다.
  core 의 결함이나 부족한 API 는 core 저장소 이슈로 남긴다.

## 확인 명령

```bash
cd server && bun run typecheck && bun run test
cd server && bun test --no-env-file test/job-kinds.test.ts
cd web && bun run typecheck && bun run test && bun run build
```

- Bun 명령에는 `--no-env-file` 을 붙인다. 앱이 `.env` 를 직접 읽고 OS 환경변수를 먼저 쓰는데, Bun 이 `.env` 를
  자동으로 읽으면 그 순서가 깨진다. `package.json` 스크립트에는 이미 붙어 있다.
- `bun run research:smoke` 는 실제 Claude(haiku)로 돌아 토큰을 쓴다. CI 에 넣지 않는다. 권한 표(`KINDS`),
  `RESEARCH.md` 경로 규칙, 샌드박스 설정을 바꾼 뒤에 한 번 돌린다.
- CI 는 `.github/workflows/ci.yml` 이다(Ubuntu, 위 명령과 같다).

## 작업과 권한

- 작업 8종의 도구, 권한, 상한, 세션은 `server/src/jobs/kinds.ts` 의 `KINDS` 한 곳에서 정한다. 바꾸면
  `server/test/job-kinds.test.ts`, `server/test/handlers-requests.test.ts`, `README.md` 의 표를 함께 고친다.
- 셸(`Bash`)은 `EXP_RUN` 에만 준다. 실험 화면의 「실행한 명령」은 `EXP_RUN` 작업의 `job_event` 만 읽는다.
- `EXP_RUN` 밖의 파일 쓰기는 `Edit(/RESEARCH.md)`, `Write(/RESEARCH.md)` 뿐이다. `/` 는 작업 폴더 기준이고,
  smoke 로 실측한 형식이다. 노트, bib, `plan.md` 는 Claude 가 아니라 서버가 기록에서 만든다.
- 읽기(`Read`, `Grep`, `Glob`)와 `EXP_RUN` 의 편집(`Edit`, `Write`)은 `Tool(./**)` 규칙으로만 허용한다. 도구 이름만
  허용하면 폴더 밖이 읽히고 `EXP_RUN` 이 폴더 밖에 쓴다(Claude Code 2.1.346 실측). 규칙을 바꾸면
  `bun run research:smoke -- rules --baseline` 으로 다시 잰다.
- `EXP_RUN` 은 Windows 에서 거부한다(`runBlockedReason`). 샌드박스 `filesystem` 에는 `denyRead`(`SANDBOX_DENY_READ`,
  홈의 비밀 자리, `~/` 꼴)만 넣고 `allowWrite` 는 넣지 않는다(기본 쓰기 범위가 작업 폴더). 샌드박스는 기본으로 읽기를
  막지 않는다. denyRead 의 절대, `~/` 꼴 거부는 smoke `rules` 단계로 2.1.346 에서 실측했다.
- 맞춤 도구(`server/src/tools/`)는 실행마다 새 MCP 서버로 만든다. 도구가 받는 경로는 실제 경로로 프로젝트
  폴더 안인지 확인한다.
- 기록 도구 없이 끝난 작업은 `server/src/jobs/job-service.ts` 의 맞추기(`#reconcile`)가 상태를 바꾼다. 처리기에서
  상태를 따로 맞추지 않는다.
  - 분석: 참고 문헌을 `FAILED` 로(중단도 같다). 앞 분석이 있으면(다시 분석) `DONE` 을 지키고 이유를 남긴다.
  - 실행: 실험을 `FAILED` 로, 중단이면 `ABORTED` 로.

## DB

- 제품 스키마 `server/src/db/schema.ts` 는 core `jobs/schema.ts` 를 다시 내보낸다.
- 스키마를 고치면 `cd server && bun run db:generate` 로 `server/src/db/migrations/` 의 SQL 과 `index.ts` 를 만들고
  함께 커밋한다. 마이그레이션 파일을 손으로 고치지 않는다.

## 시험

- 서버 시험은 메모리 DB 와 core `fakeRunner` 로 돈다. 실제 Claude 를 부르지 않는다.
- 공용 준비 코드는 `server/test/support/jobs.ts`(`jobRig`), `server/test/support/http.ts`(`httpRig`)다.
- `fakeRunner` 는 도구가 오류일 때만 `TOOL_RESULT` 를 낸다. 성공한 Bash 결과가 필요한 시험은 이벤트를 직접 넣는다.
- HTTP 시험의 Host 헤더는 `127.0.0.1:8780` 이다. 다른 Host 는 core `checkAccess` 가 403 으로 막는다.

## 코드 관례

- TS strict, 2칸 들여쓰기, 작은따옴표를 쓴다. 주석, 메시지, 문서는 한국어, 식별자는 영어로 쓴다.
- 400줄이 넘는 파일은 나눈다.
- 문자열 리터럴이 든 코드는 heredoc, `sed` 대신 Edit, Write 도구로 쓴다. 한국어와 따옴표가 깨진다.
- 상태, 출처, 기록 도구의 화면 라벨은 `server/src/api/research.ts` 의 `*_LABELS` 를 쓴다. 화면에 따로 적지 않는다.
- 입력 오류는 core `InputError` 나 `ParamError`(400), 없는 대상은 `server/src/errors.ts` 의 `NotFoundError`(404),
  지금 상태와 부딪치는 요청은 `ConflictError`(409)로 던진다. `server/src/http/respond.ts` 가 응답으로 바꾼다.
- 오류 응답 본문은 core 접근 거부(403)와 같은 `{ ok: false, result }`(`ErrorBody`)다. 500 은 고정 글을 보내고 원문은
  로그에만 남긴다. 라우트에서 오류 본문을 직접 만들지 않고 던진다.

## Git

- 브랜치는 `feature/<이름>`, 커밋은 한국어 Conventional Commits(`feat(jobs): ...`)로 쓴다.
- 커밋 메시지에 `Co-Authored-By` 줄을 넣지 않는다.
- 파일은 경로를 적어 `git add` 한다. `.env`, `*.db`, `logs/` 는 커밋하지 않는다.
