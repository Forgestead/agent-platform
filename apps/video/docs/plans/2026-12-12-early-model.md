# video-agent 초기 모델 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 자료(PDF·PPTX·이미지)와 설명(TXT·MD)을 넣으면 Claude 가 맞춤 도구로 기획 -> 대본 -> 장면 기록을 남기고,
사람이 단계마다 검토(승인/피드백)하는 영상 기획 플랫폼의 첫 판을 만든다.

**Architecture:** `server/` 는 Bun·Hono·SQLite(drizzle) 위에 agent-core v0.1.0 의 실행기(`runClaude`)와 작업 줄
(`JobQueue`)을 얹는다. Claude 는 셸·쓰기 도구 없이 읽기와 맞춤 도구 5개(`mcp__video__*`, 실행마다 새 앱 안 MCP 서버)만
받는다. 단계 전이는 순수 함수 상태 기계(`stage/machine.ts`) 하나에 모으고, 서비스가 그 결정을 DB 에 한 트랜잭션으로 적용한다.
`web/` 은 React 19·Vite 한 문서 앱이고 SSE 하나(`/api/events`)로 작업·기록 변화를 받는다.

**Tech Stack:** TypeScript strict, Bun 1.3.14, Hono 4, SQLite(`bun:sqlite` + drizzle-orm 0.45.4, drizzle-kit 0.31.11),
Claude Agent SDK 0.3.336, `@forgestead/agent-core#v0.1.0`, zod 4, fflate 0.8, React 19.3 + Vite 8.

## Global Constraints

- 포트 8790, DB `video-agent.db`, 로그 `logs/video-agent.log`, 홈 = `bun run dev` 를 돌린 폴더(`server/`),
  프로젝트 폴더 = 홈의 `projects/<id>/`(`materials/`, `briefs/`, `outputs/`).
- core 는 태그 `github:Forgestead/agent-core#v0.1.0` 로만 받는다. core 를 고치지 않는다. 결함은 `main` 에게 알린다.
- 서버는 core `listen` 으로만(127.0.0.1), 접근 보호는 core `checkAccess`, 자식 환경은 core `cleanEnv()`,
  `.env` 자동 읽기 끔(`--no-env-file` 을 모든 `.ts` 실행 스크립트에, 설정은 core `readEnvFile`), 첫 기동 때 `.env` 틀(600).
- 기다림을 푸는 타이머에 `unref`·`AbortSignal.timeout()` 을 쓰지 않는다. 경로 비교는 `sameFile`/`realPath`.
- Claude 에게 셸·쓰기 도구를 주지 않는다: 모든 작업 `permissionMode: 'dontAsk'`, 허용 목록은 읽기(`Read`, `Glob`, `Grep`)
  + 그 작업의 맞춤 도구(+ `PLAN` 만 `WebSearch`, `WebFetch`), 금지 목록에 `Bash`, `Edit`, `Write`, `NotebookEdit`, `MultiEdit`.
- 상한: 단계(PLAN/SCRIPT/SCENES/REVISE) 30분, 자료 분석 20분, 무응답 10분.
- 대본 읽는 시간: 한국어 초당 7자, 공백(띄어쓰기·줄바꿈·탭) 제외, 문장부호 포함. 구성의 초를 넘으면 넘침.
- 코드: 2칸 들여쓰기, 작은따옴표, 주석·메시지·문서 한국어, 식별자 영어, 파일 하나 400줄 안팎. 문자열 리터럴은 Write/Edit 도구로 쓴다.
- 시험: `bun test`(메모리 DB + core `fakeRunner`/`fakeClaude`). 실제 Claude 는 `bun run video:smoke`(haiku)만, CI 에 넣지 않는다.
- Git: 브랜치 `feature/early-model`, 한국어 Conventional Commits, `Co-Authored-By`·`Generated with` 줄 없음, 모듈마다 작게 커밋.

## 설계 완료 조건 -> 담당 작업

| 설계 6.7 / 7 완료 조건 | 담당 작업 | 근거가 될 시험·파일 |
|---|---|---|
| 6.2 도구 5개(`save_material_notes`, `save_plan`, `save_script`, `save_scenes`, `ask_question`) | 작업 7 | `server/src/tools/video-tools.ts` |
| 도구마다 입력 검사 시험 | 작업 7 | `test/video-tools.test.ts` 「입력 검사」 묶음 |
| 도구마다 서버 동작 시험 | 작업 7 | `test/video-tools.test.ts` 「서버 동작」 묶음 |
| 6.3 작업 5종이 표의 도구·권한·상한대로 실행기에 요청(가짜 실행기 시험) | 작업 8 | `test/job-requests.test.ts` |
| 6.3 세션 규칙(단계 세션 이어 쓰기, 자료 분석은 새 세션) | 작업 8 | `test/job-requests.test.ts` 「세션」 |
| 6.3 시스템 프롬프트 덧붙임 다섯 가지 | 작업 8 | `test/prompt.test.ts` |
| 셸·쓰기 도구가 없다 | 작업 8 | `test/job-requests.test.ts` 「셸·쓰기 도구 없음」 |
| 6.4 올리기 검사: 형식·머리 바이트·크기·옛 `.ppt` 거부와 안내 | 작업 3 | `test/upload-check.test.ts` |
| 6.4 파일 이름 정리와 겹침 번호, 설명 UTF-8 | 작업 3 | `test/file-names.test.ts`, `test/upload-check.test.ts` |
| 6.4 PPTX 글 뽑기(시험에서 만든 PPTX, 노트 포함, 숫자 순, 깨진 파일, 슬라이드 없음) | 작업 4 | `test/pptx.test.ts` |
| 6.4 단계 전이: 승인 -> 다음 단계 접수 | 작업 5, 6 | `test/stage-machine.test.ts`, `test/stage-service.test.ts` |
| 6.4 피드백 -> 새 판, 앞 판 `SUPERSEDED` | 작업 5, 6 | 같은 두 파일 |
| 6.4 앞 단계 재수정 시 뒤 단계 `STALE` | 작업 5, 6 | 같은 두 파일 |
| 6.4 자료 분석이 끝나기 전 기획 거부 | 작업 5, 6 | 같은 두 파일 |
| 6.4 읽는 시간 | 작업 5 | `test/reading-time.test.ts` |
| 6.4 단계 md 생성(`outputs/<단계>.v<판>.md`) | 작업 6 | `test/stage-markdown.test.ts`, `test/stage-service.test.ts` |
| 6.4 피드백: 전체 글 + 항목별 코멘트, 질문 답 `question.answer` | 작업 6, 9 | `test/stage-service.test.ts`, `test/http-stage.test.ts` |
| 6.4 SSE | 작업 9 | `test/http-events.test.ts` |
| 6.5 화면 ① 프로젝트 보드 | 작업 11 | `web/src/screens/board/` |
| 6.5 화면 ② 자료(올리기, 자료 카드, 설명 목록·편집기) | 작업 11 | `web/src/screens/materials/` |
| 6.5 화면 ③ 기획 ④ 대본 ⑤ 장면 | 작업 12 | `web/src/screens/plan/`, `script/`, `scenes/` |
| 6.5 검토 막대(판 고르기, 상태, 승인, 피드백 전체+카드별, 확인할 것, 판 사이 바뀐 수) | 작업 12 | `web/src/review/` |
| 6.5 상단 작업 줄과 실시간 활동 서랍 | 작업 10 | `web/src/shell/TopBar.tsx`, `web/src/shell/JobDrawer.tsx` |
| 6.5 빈 상태 안내 | 작업 11, 12 | 각 화면의 `Empty` |
| 화면 앱 `typecheck`·`build` 통과 | 작업 10~12 | CI `web` 단계 |
| `bun run video:smoke`(haiku, 작은 PDF·PPTX·설명 -> 자료 분석, 기획 1판, 도구 호출, 쓰기 도구 없음) 한 번 통과 | 작업 13 | `server/scripts/video-smoke.ts` |
| README, CLAUDE.md, `.env.example`, `.gitignore`, CI(Ubuntu) 통과 | 작업 1, 14 | 루트 파일, `.github/workflows/ci.yml` |
| 7장: 저장소 구성, 127.0.0.1, 접근 보호, 홈, `.env` 틀(600), cleanEnv, `unref` 금지, listen | 작업 1, 2, 9 | `test/config.test.ts`, `test/http-app.test.ts` |

## 파일 구조

```text
server/
  package.json, tsconfig.json, .bun-version, drizzle.config.ts, bun.lock
  scripts/db-generate.ts            마이그레이션 생성 + migrations/index.ts 쓰기
  scripts/video-smoke.ts            실제 Claude(haiku) 확인
  src/main.ts                       진입점(홈, 로그, .env 틀, listen, DB, 서비스, 종료)
  src/boot/env-template.ts, env.template
  src/boot/services.ts              조립(저장소, 작업 줄, 처리기, 라우트)
  src/config/config.ts              설정 읽기(OS 환경 먼저, 그다음 .env)
  src/db/schema.ts                  project, asset, stage_output, question, setting + core job, job_event
  src/db/migrations/                drizzle-kit 결과 + index.ts
  src/db/open.ts                    openVideoDatabase / openVideoMemoryDatabase
  src/api/types.ts                  화면과 함께 쓰는 응답 타입(아무것도 가져오지 않는다)
  src/api/stage-data.ts             기획·대본·장면 기록 타입과 종류 이름(아무것도 가져오지 않는다)
  src/upload/check.ts               올리기 검사(형식, 머리 바이트, 크기, .ppt 안내, UTF-8)
  src/upload/file-names.ts          파일 이름 정리, 겹침 번호
  src/upload/pptx.ts                PPTX 글 뽑기(fflate), 마크다운
  src/upload/pdf-pages.ts           PDF 쪽 수 어림
  src/project/project-service.ts    프로젝트 만들기·목록(요약)·이름 바꾸기·지우기
  src/asset/asset-service.ts        자료·설명 올리기, 설명 편집, 다시 분석, 지우기
  src/stage/machine.ts              단계 전이 상태 기계(순수 함수)
  src/stage/reading-time.ts         읽는 시간
  src/stage/markdown.ts             단계 md 만들기
  src/stage/diff.ts                 판 사이 바뀐 항목
  src/stage/stage-service.ts        판 저장, 승인, 피드백, 단계 실행, 질문, 프로젝트 단계 다시 계산
  src/tools/video-tools.ts          맞춤 도구 5개(zod), 작업 종류별 서버 만들기
  src/jobs/requests.ts              작업 종류 -> 실행기 요청(도구, 권한, 상한, 세션)
  src/jobs/prompt.ts                시스템 프롬프트 덧붙임, 작업 글
  src/jobs/handlers.ts              작업 줄 처리기(자료 분석, 단계, 다시 하기)
  src/events/record-events.ts       기록 변경 알림(SSE 로 함께 보냄)
  src/http/app.ts                   Hono 앱, 접근 보호, 화면 주소, 정적 파일, 오류
  src/http/project-routes.ts, asset-routes.ts, stage-routes.ts, job-routes.ts, events-route.ts, file-routes.ts
  test/support/harness.ts           메모리 DB + 임시 홈 + fakeRunner 로 서비스 조립
  test/support/fixtures.ts          시험용 PDF·PPTX·PNG 바이트
web/
  package.json, tsconfig.json, vite.config.ts, index.html
  src/main.tsx, src/styles/ui.css, src/styles/screens.css
  src/lib/api.ts, events.ts, format.ts, route.ts, store.ts
  src/shell/App.tsx, TopBar.tsx, JobDrawer.tsx, ProjectTabs.tsx
  src/review/ReviewBar.tsx, Questions.tsx, CommentBox.tsx, review-state.ts
  src/screens/board/, materials/, plan/, script/, scenes/
  src/ui/icons.tsx, toast.tsx, Empty.tsx, Timeline.tsx
.github/workflows/ci.yml
README.md, CLAUDE.md, .env.example, .gitignore, .claude/rules/(server.md, web.md)
```

## 작업

### 작업 1: 뼈대, 설정, `.env` 틀, 저장소 필수 파일

**Files:** `server/package.json`, `tsconfig.json`, `.bun-version`, `drizzle.config.ts`, `src/config/config.ts`,
`src/boot/env-template.ts`, `src/boot/env.template`, `.gitignore`, `.env.example`, `test/config.test.ts`

**Interfaces:**
- Produces: `loadConfig(osEnv: EnvMap, fileEnv: ReadonlyMap<string,string>, home: string): AppConfig`
  `AppConfig = { home, port, projectsDir, model: string|null, effort: string|null, claudeExecutable: string|null,
  access: AccessConfig, staticDir: string|null, version }`. `ensureEnvFile(home): boolean`.

- [ ] 시험: 기본값(포트 8790, 모델 null), OS 환경이 `.env` 보다 먼저, 잘못된 포트는 기본값과 경고, `.env` 틀은 600 권한이고
      있으면 건드리지 않는다.
- [ ] 구현, `bun test test/config.test.ts` 통과, 커밋 `chore: 서버 뼈대와 설정·.env 틀 추가`.

### 작업 2: DB 스키마와 마이그레이션

**Files:** `src/db/schema.ts`, `src/db/migrations/*`, `src/db/open.ts`, `scripts/db-generate.ts`, `test/db.test.ts`

**Interfaces:**
- Produces: 테이블 `project(id, name, folder, stage, created_at)`, `asset(id, project_id, kind, file, mime, pages,
  extracted_file, status, analysis, job_id, error, created_at)`, `stage_output(id, project_id, stage, version, data, status,
  feedback, job_id, created_at)`, `question(id, project_id, stage, text, why, answer, status, job_id, created_at, answered_at)`,
  `setting(key, value)`, core `job`, `job_event`. `openVideoDatabase(home)`, `openVideoMemoryDatabase()`.

- [ ] 시험: 메모리 DB 에 모든 테이블이 있고 `job_event.tool_use_id` 가 있다, 프로젝트를 지우면 자료·판·질문이 함께 지워진다,
      `(project_id, stage, version)` 은 하나뿐이다, `schema.ts` 와 마이그레이션이 어긋나지 않는다(drizzle-kit 으로 다시 만든 SQL 과 비교).
- [ ] `bun run db:generate init`, 커밋 `feat(db): 영상 스키마와 첫 마이그레이션`.

### 작업 3: 올리기 검사와 파일 이름

**Files:** `src/upload/check.ts`, `src/upload/file-names.ts`, `src/upload/pdf-pages.ts`, `test/support/fixtures.ts`,
`test/upload-check.test.ts`, `test/file-names.test.ts`

**Interfaces:**
- Produces: `checkMaterial(name, bytes): MaterialType('pdf'|'pptx'|'image')+mime` (던짐: `InputError`),
  `checkBrief(name, bytes): string`(UTF-8 글, BOM 제거), `MATERIAL_MAX_BYTES = 200MB`, `BRIEF_MAX_BYTES = 1MB`,
  `OLD_PPT_MESSAGE`, `cleanFileName(name): string`, `uniqueFileName(dir, name): string`, `pdfPageCount(bytes): number|null`.

- [ ] 시험: PDF·PPTX·PNG·JPG·WEBP 통과, 확장자와 머리가 다르면 거부, `.ppt` 는 PPTX 로 저장해 달라는 안내, 크기 넘침 거부,
      빈 파일 거부, 설명 `.txt`·`.md` 만, UTF-8 아니면 거부, 1MB 넘침 거부, 이름의 경로 문자·제어 문자·앞 점 제거,
      Windows 예약 이름, 너무 긴 이름 자르기, 겹치면 `이름 (2).확장자`.
- [ ] 커밋 `feat(upload): 올리기 검사와 파일 이름 정리`.

### 작업 4: PPTX 글 뽑기

**Files:** `src/upload/pptx.ts`, `test/pptx.test.ts`

**Interfaces:**
- Produces: `extractPptx(bytes: Uint8Array): PptxText` (`{ slides: { no, texts: string[], notes: string[] }[] }`, 던짐:
  `InputError`), `pptxMarkdown(file: string, text: PptxText): string` (`## 슬라이드 N` 마다 글 목록과 `발표자 노트`).

- [ ] 시험(시험 안에서 `zipSync` 로 만든 PPTX): 슬라이드 순서는 파일 이름 숫자 순(slide10 이 slide2 뒤), 문단마다 한 줄,
      XML 문자 참조 풀기, 발표자 노트는 rels 로 짝짓고 본문 자리 글만(쪽 번호 빼기), 깨진 zip 거부, 슬라이드 없는 zip 거부,
      너무 큰 항목 거부, 마크다운 모양.
- [ ] 커밋 `feat(upload): PPTX 슬라이드 글과 발표자 노트 뽑기`.

### 작업 5: 단계 상태 기계, 읽는 시간, 판 비교

**Files:** `src/api/stage-data.ts`, `src/stage/machine.ts`, `src/stage/reading-time.ts`, `src/stage/diff.ts`,
`test/stage-machine.test.ts`, `test/reading-time.test.ts`, `test/stage-diff.test.ts`

**Interfaces:**
- Produces(`machine.ts`): `type StageName = 'PLAN'|'SCRIPT'|'SCENES'`, `type OutputStatus = 'DRAFT'|'APPROVED'|'SUPERSEDED'|'STALE'`,
  `interface VersionRow { id, stage, version, status, jobId }`, `interface Snapshot { versions: VersionRow[], materials:
  { id, file, status }[], briefs: number, activeJobs: { id, kind }[] }`,
  `decideSave(s, stage, jobId): SaveDecision`, `decideApprove(s, stage, versionId): ApproveDecision`,
  `decideFeedback(s, stage, versionId): FeedbackDecision`, `decideRun(s, stage): RunDecision`,
  `projectStage(s): ProjectStage('MATERIAL'|'PLAN'|'SCRIPT'|'SCENES'|'DONE')`, `currentVersion(s, stage)`,
  잘못된 전이는 `TransitionError extends InputError`.
- Produces: `readingSeconds(text): number`, `scriptTiming(sections)`, `diffVersions(stage, before, after): VersionDiff`.

- [ ] 시험(전이마다 하나 이상): 자료 분석 중·실패·자료 없음이면 기획 거부, 첫 저장은 1판 DRAFT, 다음 저장은 새 판과
      앞 판 SUPERSEDED, 같은 작업의 두 번째 저장은 같은 판 고치기, 앞 단계 새 판이면 뒤 단계 현재 판 STALE,
      DRAFT 만 승인, 승인하면 다음 단계 접수(장면 승인은 접수 없음), STALE·SUPERSEDED 승인 거부, 앞 단계가 승인이 아니면
      뒤 단계 실행 거부, 도는 단계 작업이 있으면 승인·피드백·실행 거부, 피드백은 DRAFT·APPROVED·STALE 현재 판에만,
      프로젝트 단계 계산 다섯 경우, 읽는 시간(공백 제외 7자/초), 넘침, 판 비교(추가·삭제·변경 수와 항목별 표시).
- [ ] 커밋 `feat(stage): 단계 전이 상태 기계와 읽는 시간·판 비교`.

### 작업 6: 프로젝트·자료·단계 서비스와 단계 md

**Files:** `src/project/project-service.ts`, `src/asset/asset-service.ts`, `src/stage/markdown.ts`,
`src/stage/stage-service.ts`, `src/events/record-events.ts`, `test/support/harness.ts`, `test/project-service.test.ts`,
`test/asset-service.test.ts`, `test/stage-service.test.ts`, `test/stage-markdown.test.ts`

**Interfaces:**
- Consumes: 작업 2~5.
- Produces: `ProjectService.create(name)/list()/get(id)/rename/remove`, `AssetService.addMaterial(projectId, name, bytes)`,
  `addBrief(projectId, name, bytes)`, `writeBrief(projectId, name, text)`, `updateBrief(id, text)`, `retry(id)`, `remove(id)`,
  `StageService.save(projectId, stage, jobId, data)`, `approve(projectId, stage, versionId)`,
  `feedback(projectId, stage, versionId, { text, comments })`, `run(projectId, stage)`, `ask(projectId, stage, jobId, q)`,
  `answer(questionId, text)`, `view(projectId, stage)`. 모든 변경은 `RecordEvents.publish({ projectId, what })`.

- [ ] 시험: 프로젝트 폴더 셋 만들기, 자료 올리면 파일·행·MATERIAL 접수, PPTX 면 `<파일>.pptx.md` 와 쪽 수, 설명 쓰기·고치기,
      저장하면 `outputs/plan.v1.md`, 승인하면 SCRIPT 접수, 피드백 저장(전체 글 + 항목 코멘트)과 REVISE 접수, 질문 답 저장.
- [ ] 커밋 `feat(core): 프로젝트·자료·단계 서비스와 단계 문서`(모듈마다 나눠 커밋).

### 작업 7: 맞춤 도구 5개

**Files:** `src/tools/video-tools.ts`, `test/video-tools.test.ts`

**Interfaces:**
- Produces: `VIDEO_SERVER = 'video'`, `TOOL_NAMES`, `toolName(t) = 'mcp__video__' + t`,
  `createVideoServer(ctx: ToolContext, tools: readonly VideoTool[]): McpSdkServerConfigWithInstance`,
  `ToolContext = { projectId, jobId, stage: StageName|null, assetId: number|null, services }`.

- [ ] 시험(`callSdkTool`, `fakeRunner`): 도구마다 잘못된 입력은 `isError` 와 이유(빈 요약, 없는 자료 id, 다른 작업의 자료,
      쪽 번호 넘침, 겹친 구성 id, 기획에 없는 구성 id, 겹친 장면 번호, 0초), 맞는 입력은 저장(분석, 새 판, 읽는 시간, 질문).
- [ ] 커밋 `feat(tools): 영상 맞춤 도구 다섯`.

### 작업 8: 작업 요청, 프롬프트, 처리기

**Files:** `src/jobs/requests.ts`, `src/jobs/prompt.ts`, `src/jobs/handlers.ts`, `test/job-requests.test.ts`,
`test/prompt.test.ts`, `test/job-handlers.test.ts`

**Interfaces:**
- Produces: `JOB_SPECS: Record<JobKind, JobSpec>`(도구, 상한, 세션 규칙), `requestFor(kind, …): ClaudeRunRequest`,
  `systemAppend(projectId, stage, revise?)`, `registerHandlers(queue, deps)`.

- [ ] 시험(가짜 실행기 `fakeRunner`): 다섯 종류의 허용 목록·금지 목록·`dontAsk`·상한·`cwd`(프로젝트 폴더)·모델,
      어느 요청에도 `Bash`·`Edit`·`Write`·`NotebookEdit` 허용 없음과 금지 있음, 자료 분석은 새 세션, 단계·다시 하기는
      같은 세션 이어 쓰기, 없는 세션이면 새 세션으로 한 번 더, 덧붙임 다섯 가지, 도구를 안 부르면 실패, 질문만 남기면 완료,
      작업이 끝나면 자료 상태 맞추기(실패·중단).
- [ ] 커밋 `feat(jobs): 작업 종류별 실행기 요청과 처리기`.

### 작업 9: HTTP 와 SSE, 진입점

**Files:** `src/http/*.ts`, `src/boot/services.ts`, `src/main.ts`, `test/http-*.test.ts`

- [ ] 시험: 접근 보호(다른 Origin POST 403), 화면 주소는 앱 문서, 프로젝트 만들기·목록, 자료 올리기(multipart, 413, 거부 글),
      설명 쓰기·고치기, 단계 보기·승인·피드백·실행·질문 답, 작업 목록·이벤트·중단, 파일 내려주기(폴더 밖 거부),
      `/api/events` 가 작업·활동·기록 메시지를 보낸다.
- [ ] 실제로 `bun run dev` 를 띄워 `/api/system/status` 확인. 커밋 `feat(http): API·SSE·진입점`.

### 작업 10~12: 화면 앱

- 작업 10: `web/` 뼈대(dev 의 색·간격·글꼴을 옮겨 적음), 상단바(브랜드, 프로젝트 고르기, 단계 탭, 작업 줄 단추, 테마),
  작업 서랍(작업 목록, 실시간 활동, 중단, 줄 멈춤 재개), SSE 구독, 토스트.
- 작업 11: ① 프로젝트 보드(카드: 이름, 단계 진행, 검토 대기, 열린 질문 수, 새 프로젝트, 빈 상태),
  ② 자료(올리기 영역, 자료 카드: 종류 아이콘·이름·쪽 수·분석 상태·요약·핵심 포인트 칩·쓸 만한 곳, 다시 분석, 지우기,
  설명 목록과 편집기, 「기획 시작」과 못 하는 이유).
- 작업 12: 검토 막대(판 고르기, 상태, 승인, 피드백 전체 + 카드별 코멘트, 확인할 것 질문 카드와 답, 바뀐 항목 수와 표시),
  ③ 기획(대상·목표·길이·말투 칩, 핵심 메시지 카드, 구성 타임라인 막대, 쓸 자료 링크), ④ 대본(구성마다 한 줄 표, 읽는 시간,
  넘침, 총 길이), ⑤ 장면(스토리보드 격자, 전체 타임라인 막대). 각 화면 빈 상태.
- 화면마다 Playwright 로 열어 스크린샷을 `scratchpad/screens/video-agent/` 에 남긴다. 차트 전에 `dataviz` 스킬을 읽는다.
- 커밋 화면마다 `feat(web): …`.

### 작업 13: smoke

**Files:** `server/scripts/video-smoke.ts`

- [ ] 임시 홈, 스크립트가 만든 작은 PDF·PPTX·설명 md, 실제 `runClaude`(haiku). 확인: MATERIAL 마다 `save_material_notes`
      호출(활동 이벤트), 자료 DONE, PLAN 이 `save_plan` 을 불러 기획 1판, 모든 요청에 쓰기 도구 허용 없음. 비용 출력.
- [ ] 한 번 통과할 때까지만 돌린다. 커밋 `test(smoke): 실제 Claude 로 자료 분석과 기획 1판 확인`.

### 작업 14: 문서, CI, PR

- [ ] `README.md`(실행 법, 화면 설명, 권한), `CLAUDE.md`(200줄 미만, 작성 규칙 검증 명령 통과), `.claude/rules/`,
      `.github/workflows/ci.yml`(Ubuntu: 서버 typecheck·test, 화면 typecheck·build).
- [ ] 완료 조건 대조, PR(요약 / 변경 내용 / 확인 / 주의·남은 일 / 관련), CI 통과까지 고침, 보고서.
