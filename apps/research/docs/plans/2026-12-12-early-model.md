# research-agent 초기 모델 구현 계획

> 실행: 이 계획을 작업 단위로 차례대로 한다. 단계는 체크박스(`- [ ]`)로 표시한다.
> 기준 설계: agent-core `docs/specs/2026-12-12-core-split-and-early-platforms.md` 5장(연구)과 7장(공통 규칙).

**목표:** 대학원생이 연구 폴더를 등록하면 참고 문헌 분석, 내 연구와 비교, 문헌 검색, 실험 계획과 실행을
Claude 작업으로 돌리고, 그 결과를 구조화된 기록으로 남겨 표, 카드, 차트, 타임라인으로 한눈에 보는 로컬 앱을 만든다.

**구조:** `server/`(Bun, Hono, SQLite, drizzle)가 기록 저장, 맞춤 도구(앱 안 MCP 서버 `research`), 작업 8종을
core `jobs` 작업 줄과 `runClaude` 로 돌린다. `web/`(React 19, Vite)은 한 문서 안 탭 네 개와 상단 작업 줄 서랍을 그리고,
`/api/events` SSE 하나로 실시간을 받는다. 공통 부품은 `@forgestead/agent-core` v0.1.0 을 태그로 받는다.

**기술:** TypeScript strict, Bun 1.3.14, Hono 4, drizzle-orm 0.45.4 + drizzle-kit 0.31.11, Claude Agent SDK 0.3.336,
zod 4, React 19.3, Vite 8.

## 전역 제약

- 포트 8780, DB `research-agent.db`, 로그 `logs/research-agent.log`, 홈 = `bun run dev` 를 돌린 `server/`.
- 서버는 core `listen` 으로만 띄운다(127.0.0.1). 접근 보호는 core `checkAccess`.
- `.env` 자동 읽기를 끈다: 모든 `.ts` 실행 스크립트에 `--no-env-file`, 설정은 core `readEnvFile`. 첫 기동 때 `.env` 틀(600).
- 자식 환경은 core `cleanEnv()`. 기다림을 푸는 타이머 `unref`, `AbortSignal.timeout()` 금지(core `deadline` 사용).
- 경로 비교는 core `realPath`/`sameFile`.
- core 를 고치지 않는다. 의존은 `github:Forgestead/agent-core#v0.1.0`.
- 문자열 리터럴이 든 코드는 Write/Edit 도구로 쓴다.
- 커밋 메시지에 `Co-Authored-By`, `Generated with` 줄을 넣지 않는다. 한국어 Conventional Commits.

## 설계 완료 조건 각 줄 -> 담당 작업

| 완료 조건(설계 5.7) | 담당 작업 |
|---|---|
| 5.2 의 도구 9개, 도구마다 입력 검사와 서버 동작 시험 | 작업 4 (`test/tools-*.test.ts`) |
| 5.3 의 작업 8종이 도구, 권한, 상한, 세션 규칙대로 실행기에 요청(가짜 실행기 시험) | 작업 5, 6 (`test/job-kinds.test.ts`, `test/handlers-*.test.ts`) |
| 셸은 `EXP_RUN` 에만, `EXP_RUN` 은 샌드박스 설정, Windows 에서는 접수하지 않음(시험) | 작업 5, 6, 7 (`test/job-kinds.test.ts`, `test/experiment-service.test.ts`) |
| 5.4 서버 기능 시험: 등록 | 작업 2 (`test/project-service.test.ts`) |
| 5.4: PDF 검사, 이름 정리 | 작업 3 (`test/pdf-file.test.ts`) |
| 5.4: 후보 내려받기 거부 조건(사설 주소, 크기, 형식), 링크만 | 작업 3 (`test/download.test.ts`, `test/candidate-service.test.ts`) |
| 5.4: bib/노트 다시 쓰기 | 작업 3 (`test/bib.test.ts`) |
| 5.4: 실험 상태 전이 | 작업 7 (`test/experiment-service.test.ts`) |
| 5.4: 명령 타임라인 추출 | 작업 7 (`test/commands.test.ts`) |
| 5.4: 파일 미리보기와 폴더 밖 거부 | 작업 7 (`test/files.test.ts`) |
| 5.4: SSE | 작업 8 (`test/http-events.test.ts`) |
| 5.5 화면 네 개와 상단 작업 줄, 실제 API, 화면 `typecheck`, `build` | 작업 9, 10 |
| `bun run research:smoke` (haiku): PDF 분석(`save_paper_analysis`), macOS 실험 계획, 승인, 실행(`record_experiment_result`), 한 번 통과 | 작업 11 |
| README, CLAUDE.md, `.env.example`, `.gitignore`, CI(Ubuntu) 통과 | 작업 1, 12 |

설계 5.1~5.6 의 나머지 요구(파일 규칙, 시스템 프롬프트 덧붙임, 데이터 표)는 아래 작업의 「요구」 줄에 적었다.

## 파일 구조

```text
server/
  package.json  tsconfig.json  drizzle.config.ts  .bun-version
  scripts/db-generate.ts            마이그레이션 만들기(dev 와 같은 방식)
  scripts/research-smoke.ts         실제 Claude(haiku) 확인
  src/main.ts                       기동(로그, .env 틀, listen, DB, 조립)
  src/app-info.ts                   앱 이름, 버전, 파일 이름, 포트 기본값
  src/boot/env-template.ts  env.template  services.ts(조립)
  src/config/config.ts              .env + OS 환경 -> AppConfig
  src/db/schema.ts                  테이블 + core job, jobEvent 다시 내보내기
  src/db/migrations/                drizzle-kit 결과 + index.ts
  src/api/                          서버와 화면이 함께 쓰는 타입, 상수(아무것도 가져오지 않음)
  src/events/record-events.ts       기록 변경 알림(SSE 로 나감)
  src/project/                      등록, 목록, RESEARCH.md 읽기 쓰기, 질문 한 줄 뽑기
  src/reference/                    PDF 검사, 이름 정리, 저장, 내려받기(사설 주소 거부), bib/노트, 참고 문헌, 후보
  src/record/                       발견, 할 일, 비교, 차별점
  src/experiment/                   실험 상태, plan.md, 명령 타임라인, 파일 미리보기
  src/tools/                        맞춤 도구 9개(createSdkMcpServer + tool + zod)
  src/jobs/                         작업 종류 표, 프롬프트, 시스템 프롬프트 덧붙임, 처리기, 접수
  src/http/                         Hono 앱, 라우트, SSE
  test/                             bun test (메모리 DB + core fakeRunner)
web/
  package.json  tsconfig.json  vite.config.ts  index.html
  src/main.tsx  src/App.tsx  src/styles/  src/lib/  src/ui/  src/screens/{overview,library,experiments,chat}/
.github/workflows/ci.yml
README.md  CLAUDE.md  .env.example  .gitignore
```

## 공통 인터페이스

```ts
// src/api/research.ts (화면과 함께 씀)
export const STAGES = ['TOPIC', 'LITERATURE', 'HYPOTHESIS', 'DESIGN', 'EXPERIMENT', 'ANALYSIS', 'WRITING'] as const;
export const JOB_KINDS = ['OVERVIEW', 'ANALYZE', 'COMPARE', 'SEARCH', 'CHAT', 'EXP_PLAN', 'EXP_RUN', 'STATUS'] as const;
export type ReferenceStatus = 'NEW' | 'ANALYZING' | 'DONE' | 'FAILED' | 'LINK_ONLY';
export type ExperimentStatus = 'PLANNED' | 'APPROVED' | 'RUNNING' | 'DONE' | 'FAILED' | 'ABORTED';

// src/jobs/kinds.ts
export interface KindSpec {
  readonly kind: JobKind; readonly label: string;
  readonly builtins: readonly string[];            // Read, Grep, Glob, WebSearch, WebFetch, Edit, Write, Bash
  readonly researchTools: readonly ResearchToolName[];
  readonly writesResearchMd: boolean;              // Edit/Write 를 RESEARCH.md 경로 규칙으로만
  readonly permissionMode: 'dontAsk' | 'acceptEdits';
  readonly sandbox: boolean;                       // EXP_RUN 만
  readonly timeoutMs: number;                      // EXP_RUN 2시간, CHAT 30분, 나머지 20분
  readonly session: 'new' | 'project' | 'experiment';
}
export const IDLE_TIMEOUT_MS = 10 * 60_000;
export function requestFor(spec: KindSpec, args: RequestArgs): ClaudeRunRequest;

// src/tools/research-tools.ts
export function createResearchServer(ctx: ToolContext): McpSdkServerConfigWithInstance; // 실행마다 새로
```

---

### 작업 1: 저장소 뼈대

**파일:** `server/package.json`, `server/tsconfig.json`, `server/.bun-version`, `server/drizzle.config.ts`,
`server/scripts/db-generate.ts`, `server/src/db/schema.ts`, `server/src/db/migrations/*`, `server/src/app-info.ts`,
`.gitignore`, `.env.example`, `.github/workflows/ci.yml`, `server/test/db.test.ts`

**요구:** 설계 5.6 의 테이블 전부. `project`(id, name, root 유일, stage, question, positioning JSON, chat_session_id,
allowed_domains JSON, created_at), `reference`(설계 칸 + note), `candidate`, `comparison`(reference_id 유일),
`experiment`, `finding`, `todo`, `setting`, core `job`·`job_event`(다시 내보냄, `tool_use_id` 포함).
기록 표에는 남긴 작업을 가리키는 `job_id` 를 둔다(대화의 「이번에 남긴 기록」과 활동 타임라인).

- [ ] 의존 설치: `@forgestead/agent-core#v0.1.0`, SDK 0.3.336, `@modelcontextprotocol/sdk ^1.29.0`, drizzle-orm 0.45.4, hono ^4.10.0, zod ^4
- [ ] 스키마를 쓰고 `bun run db:generate init` 으로 마이그레이션을 만든다
- [ ] 시험: 메모리 DB 를 열면 표 10개와 `job_event.tool_use_id` 가 있다
- [ ] `bun test`, `bun run typecheck` 통과 후 커밋 `chore: 서버 뼈대와 DB 스키마`

### 작업 2: 프로젝트 등록

**파일:** `src/project/project-service.ts`, `src/project/research-md.ts`, `src/events/record-events.ts`, `test/project-service.test.ts`

**요구(5.4):** 폴더 경로는 있는 디렉터리여야 하고 실제 경로로 저장, 같은 폴더(실제 경로, `sameFile`) 중복 등록 거부, 이름.
폴더가 없어지면 목록에 「폴더 없음」(`missing: true`). RESEARCH.md 읽기, 쓰기, 「연구 질문」 한 줄 뽑기.

시험: 없는 경로 거부, 파일 경로 거부, 링크를 따라간 같은 폴더 중복 거부, 실제 경로 저장, 폴더를 지우면 `missing`,
질문 줄 뽑기(`## 연구 질문` 아래 첫 줄), RESEARCH.md 쓰기가 기록 알림을 낸다.

### 작업 3: 참고 문헌과 후보

**파일:** `src/reference/pdf-file.ts`, `src/reference/net-guard.ts`, `src/reference/download.ts`, `src/reference/bib.ts`,
`src/reference/reference-service.ts`, `src/reference/candidate-service.ts`, 시험 5개

**요구(5.4):**
- PDF 올리기: 확장자 `.pdf`, `%PDF` 머리, 최대 100MB, 이름 정리(경로 문자 제거, 겹치면 `-2`, `-3`), `references/` 저장,
  `reference` 생성, `ANALYZE` 접수.
- 후보 「추가」: PDF 주소가 있으면 내려받기. `http`·`https` 만, DNS 를 푼 뒤 사설·루프백·링크 로컬·CGNAT·IPv6 ULA·IPv4 대응
  IPv6 주소 거부, 리다이렉트 5회(매번 다시 검사), 최대 100MB(Content-Length 와 실제 받은 양), `%PDF` 머리, 상한 60초(core `deadline`).
  받으면 올리기와 같은 흐름. 없거나 실패하면 `LINK_ONLY` 참고 문헌, 이유를 `note` 에 남겨 화면에 보인다.
- 「무시」는 `DISMISSED`. 같은 주소나 제목의 후보는 하나로 합친다.
- `references.bib`, `references/notes/<키>.md` 는 기록에서 서버가 다시 만든다. bib 의 인용 키는 참고 문헌 키로 맞춘다.

시험: 확장자, 머리, 크기, 이름 정리(경로 문자, 빈 이름, 겹침), 사설 주소 표, DNS 로 푼 사설 주소 거부, 스킴 거부,
리다이렉트 6회 거부, 리다이렉트로 사설 주소, Content-Length 초과, 흐름 중 초과, 머리 아님, 상한 초과(가짜 fetch),
링크만 흐름, 합치기, bib 다시 쓰기(키 맞춤, 정렬), 노트 md 내용.

### 작업 4: 맞춤 도구 9개

**파일:** `src/tools/research-tools.ts`, `src/tools/schemas.ts`, `src/record/record-service.ts`, `src/experiment/experiment-service.ts`(생성, 결과 기록),
`test/tools-papers.test.ts`, `test/tools-experiments.test.ts`, `test/tools-records.test.ts`

**요구(5.2):** `save_paper_analysis`, `save_comparison`, `save_positioning`, `add_candidate`, `propose_experiment`,
`record_experiment_result`, `record_finding`, `add_todo`, `set_stage`. zod 로 입력 검사, 잘못되면 이유를 돌려준다.
경로 입력(`record_experiment_result.artifacts`)은 실험 폴더 기준 상대 경로이고 실제 경로가 프로젝트 폴더 안이어야 한다.
`propose_experiment` 는 `experiments/<번호 3자리>-<이름>/plan.md` 를 쓰고 `PLANNED`.
서버 인스턴스는 실행마다 새로 만든다.

시험(도구마다): 입력 검사 실패가 `isError` 와 이유, 정상 입력의 서버 동작(DB, 파일), 다른 프로젝트의 id 거부, 폴더 밖 경로 거부.
core `fakeRunner` 의 `tools.call` 로 부른다.

### 작업 5: 작업 종류 표와 요청 만들기

**파일:** `src/jobs/kinds.ts`, `src/jobs/context-prompt.ts`, `src/jobs/prompts.ts`, `test/job-kinds.test.ts`, `test/context-prompt.test.ts`

**요구(5.3):** 표 그대로. 허용 목록은 최소. 셸(`Bash`)은 `EXP_RUN` 만, 나머지는 `disallowedTools` 에 `Bash` 를 더한다.
`EXP_RUN` 은 `acceptEdits` + `sandbox: { enabled, failIfUnavailable, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
network: { allowedDomains }, filesystem: { allowWrite: [프로젝트 폴더] } }`.
(구현에서 바뀜: `allowWrite` 는 넣지 않고 `filesystem: { denyRead }` 만 넘긴다 — 기본 쓰기 범위에 작업 폴더가 들어 있다.
함께 열리는 Claude Code 공용 임시 폴더 대신 실행마다 임시 폴더를 `CLAUDE_CODE_TMPDIR` 로 준다. 실측은 README 「권한과
샌드박스」.) RESEARCH.md 쓰기는 `Edit(<규칙>)`, `Write(<규칙>)` 만
(규칙 꼴은 작업 11 에서 실측해 상수와 시험으로 고정). 상한: `EXP_RUN` 2시간, `CHAT` 30분, 나머지 20분, 무응답 10분.
시스템 프롬프트 덧붙임: 연구 개요 요약, 참고 문헌 목록(키, 제목, 분석 여부), 최근 발견 5개, 열린 할 일, 「긴 글 대신 기록 도구,
답은 5줄 이내」.

시험: 8종 각각의 `allowedTools`, `disallowedTools`, `permissionMode`, `sandbox`, `timeoutMs`, `idleTimeoutMs`,
덧붙임 내용.

### 작업 6: 작업 처리기와 접수

**파일:** `src/jobs/handlers.ts`, `src/jobs/job-service.ts`, `test/handlers-*.test.ts`

**요구:** core `JobQueue` 에 8종 처리기를 붙인다. 세션: `CHAT` 은 프로젝트마다 하나를 이어 쓰고(없는 세션이면 새로),
`EXP_PLAN` -> `EXP_RUN` -> 피드백 재계획은 실험마다 하나, 나머지는 새 세션. 작업이 끝나면 기록 상태를 맞춘다
(분석 기록 없이 끝난 `ANALYZE` 는 참고 문헌 `FAILED`, 기록 없이 끝난 `EXP_RUN` 은 실험 `FAILED`, 중단은 `ABORTED`).

시험: 가짜 실행기로 8종을 접수해 요청 내용 확인, 세션 이어 쓰기(같은 프로젝트의 둘째 대화, 같은 실험의 재계획과 실행),
없는 세션이면 새 세션으로 한 번 더, 상태 맞추기.

### 작업 7: 실험 서비스

**파일:** `src/experiment/experiment-service.ts`, `src/experiment/plan-md.ts`, `src/experiment/commands.ts`, `src/experiment/files.ts`,
`test/experiment-service.test.ts`, `test/commands.test.ts`, `test/files.test.ts`

**요구(5.4):** 승인(`PLANNED` -> `APPROVED` -> `EXP_RUN` 접수), 피드백(같은 세션으로 `EXP_PLAN` 재접수), 상태 전이 표,
Windows 에서 승인 거부(이유). 「실행한 명령」 = 그 실험 `EXP_RUN` 작업의 `job_event` 중 Bash TOOL 과 TOOL_RESULT 를
`tool_use_id` 로 짝지어 명령, 출력 끝 20줄, 걸린 시간. 파일 미리보기: 그림(`png`, `jpg`, `jpeg`, `svg`)은 이미지,
`csv` 는 앞 50행 표, 그 밖은 이름과 크기. 파일 내려주기는 실제 경로가 프로젝트 폴더 안일 때만.

### 작업 8: HTTP API 와 SSE

**파일:** `src/http/app.ts`, `src/http/*-routes.ts`, `src/http/events-route.ts`, `src/config/config.ts`, `src/boot/*`, `src/main.ts`,
`test/http-*.test.ts`

**요구:** 모든 화면이 쓰는 API, `/api/events` 하나(core `sseResponse` + `JobEvents` + 기록 변경), 접근 보호, 화면 앱 내주기.
시험: 라우트별 정상과 거부, SSE 로 작업, 활동, 기록 변경 이벤트가 나간다.

### 작업 9: 화면 셸과 상단

**파일:** `web/*`, `web/src/ui/TopBar.tsx`, `web/src/ui/JobDrawer.tsx`, `web/src/lib/*`

**요구(5.5):** 프로젝트 고르기, 작업 줄 단추(도는 것, 줄 선 것 수), 누르면 줄과 실시간 활동 서랍. 빈 상태(프로젝트 없음) 안내와 등록 양식.
dev 화면의 색, 간격, 글꼴을 옮겨 적는다. 차트 전에 `dataviz` 스킬을 읽는다.

### 작업 10: 화면 네 개

**파일:** `web/src/screens/overview/*`, `library/*`, `experiments/*`, `chat/*`

**요구(5.5):** 설계 5.5 의 요소 전부. 현황(질문 한 줄과 「개요」, 단계 바, 숫자 타일, 발견 카드와 출처 이동, 할 일 체크와 추가,
지표 차트(지표 골라 막대, 선), 최근 활동 타임라인, 「현황 정리」), 문헌(서재 표와 펼친 노트, 비교(관련도 막대, 관계 칩,
같은 점과 다른 점 표, 차별점과 공백 카드, 「비교하기」), 검색(키워드, 후보 카드, 「추가」, 「무시」)), 실험(목록 카드와 지표 비교 차트,
상세(계획, 승인과 피드백, 명령 타임라인, 파일 미리보기, 지표 표, 결론), 「새 실험」), 대화(목록과 입력, 「이번에 남긴 기록」 칩,
실시간 활동 접기). 긴 글은 접고, 기록이 생기면 해당 카드에 잠깐 표시. 빈 상태(문헌 없음, 실험 없음) 안내.
확인: `bun run typecheck`, `bun run build`, 서버를 띄워 Playwright 로 화면마다 스크린샷.

### 작업 11: smoke

**파일:** `server/scripts/research-smoke.ts`, `server/test/fixtures/tiny-paper.pdf`

**요구:** 임시 연구 폴더, 작은 PDF -> `ANALYZE` 가 `save_paper_analysis` 호출, macOS 에서 작은 실험(파이썬 한 줄로 숫자 계산해 CSV)
계획 -> 승인 -> 실행이 `record_experiment_result` 호출, `RESEARCH.md` 경로 규칙이 다른 파일 쓰기를 막는다. haiku, 한 번 통과까지.

### 작업 12: 문서, CI, PR

**파일:** `README.md`(실행 법, 화면 설명, 권한과 샌드박스), `CLAUDE.md`(200줄 미만, 검증 명령 통과), `.github/workflows/ci.yml`

- [ ] 완료 조건 표를 한 줄씩 대조, 누락을 마저 한다
- [ ] PR 을 열고 CI 통과까지 고친다
- [ ] 보고 `report-research-agent.md`
