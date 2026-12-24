# agent-core

Forgestead 에이전트 플랫폼(dev-agent, research-agent, video-agent)이 함께 쓰는 공통 코어입니다.
Bun 위에서 도는 TypeScript 소스를 빌드 없이 그대로 내보냅니다.

- 이 PC 에 설치된 Claude Code 를 Claude Agent SDK 로 한 번 돌리는 실행기(`runClaude`)
- 한 번에 하나씩 도는 Claude 작업 줄(`JobQueue`)과 그 테이블
- dev-agent 에서 옮긴 플랫폼 부품: 자식 프로세스 환경, 프로세스 트리, 로그, `.env` 읽기, SQLite 열기와 마이그레이션,
  HTTP(127.0.0.1 띄우기, 접근 보호, SSE, 정적 파일)
- 떠 있는 플랫폼 찾기(`listPlatforms`): 화면의 전환 메뉴가 다른 제품이 떠 있는지 알 수 있게 한다
- 제품 시험용 가짜 Claude Agent SDK(`testing/fake-claude.ts`)

## 가져오기

이 저장소의 플랫폼은 작업 공간 패키지로 받습니다. 따로 배포하지 않습니다.

```json
{
  "dependencies": {
    "@forgestead/agent-core": "workspace:*",
    "@anthropic-ai/claude-agent-sdk": "0.3.336",
    "@modelcontextprotocol/sdk": "^1.29.0",
    "drizzle-orm": "0.45.4",
    "hono": "^4.10.0"
  }
}
```

- SDK, MCP SDK, drizzle-orm, hono 는 peerDependencies 입니다. 버전은 제품이 고정합니다.
  MCP SDK 는 선택입니다(`peerDependenciesMeta`). core 에서는 가짜 SDK(`testing/fake-claude.ts`)만 씁니다.
- 제품의 `tsconfig.json` 은 `moduleResolution: "bundler"`, `allowImportingTsExtensions: true` 여야 합니다.
- 가져올 때는 core 안의 경로를 그대로 씁니다(`exports` 가 `{"./*": "./src/*"}`).

```ts
import { runClaude } from '@forgestead/agent-core/claude/runner.ts';
import { cleanEnv, registerSecretKeys } from '@forgestead/agent-core/platform/child-env.ts';
```

## 모듈

| 경로 | 하는 일 |
|---|---|
| `claude/runner.ts` | `runClaude(request, deps?)`: Claude Code 한 번 실행. 격리, 기본 금지, 환경, 샌드박스, 한도, 상한, 중단, 모델 대체. 오류로 끝난 결과의 오류 `ClaudeRunError`(토큰이 `run` 에 있음, `types.ts` 가 아니라 여기서 가져옴) |
| `claude/runner-options.ts`, `claude/runner-types.ts` | 실행기의 SDK 옵션 만들기, 범위 지킴(`guard`)과 확인 후 실행(`ask`)의 훅, 요청과 한 차례 결과 타입. 가져올 때는 `runner.ts` 가 다시 내보내는 이름을 쓴다. 한 차례만 돌리는 `runClaudeOnce`(모델 대체, 한도 판정 없이 결과를 돌려줌)는 dev 엔진이 쓴다 |
| `claude/denied-tools.ts` | 기본 금지 목록 `DEFAULT_DISALLOWED_TOOLS`, `mergeDisallowed` |
| `claude/path-rules.ts` | 파일 도구를 작업 폴더 안으로 묶는 허용 규칙 `inWorkDir`, 샌드박스 읽기 금지 자리 `HOME_SECRET_PATHS` |
| `claude/startup-failure.ts` | 샌드박스 기본값, 시작 실패 판정(샌드박스를 쓸 수 없음, 이어 쓸 세션 없음) |
| `claude/types.ts` | 활동 이벤트 타입(`Listener`, `ActivityMeta`), 실행 결과 `ClaudeRunResult`, `AgentError`, `AgentTimeoutError`, `UsageLimitError`, `SandboxUnavailableError` |
| `claude/resume.ts` | `resumeOrRestart(session, run, { signal, onRestart })`: 세션을 이어 돌리고, 이어 쓸 세션이 없어졌으면 새 세션으로 한 번 더 |
| `claude/stream.ts` | SDK 스트림 해석(활동 글, 한도 신호, 결과). `toolDetail` 을 켜면 도구 id·입력을 싣는다 |
| `claude/tool-detail.ts` | 도구 상세 JSON(18,000자 이하로 줄여도 온전한 JSON, Bash 명령은 상한 안이면 전체) |
| `claude/session-env.ts` | 세션 환경 값(Gradle 데몬 끄기, Bash 도구 상한, 팀 기능 끄기) |
| `claude/locator.ts`, `claude/probe.ts` | Claude Code 찾기, 버전 확인 |
| `jobs/schema.ts` | `job`, `job_event`, `job_queue_pause` 테이블(제품 스키마가 다시 내보냄) |
| `jobs/store.ts`, `jobs/events.ts`, `jobs/queue.ts` | 작업 저장, 구독, 동시 1 작업 줄 |
| `platform/timetable.ts` | 요일과 시각으로 정한 예약: `isDue`, `nextRun`, `dayList`(이 PC 의 시간대). 도는 것은 `platform/schedule.ts` 의 `repeat` |
| `jobs/lanes.ts` | `JobLanes`: 종류로 나눠 나란히 도는 작업 줄 여럿(대화를 긴 작업과 따로) |
| `jobs/views.ts`, `api/jobs.ts` | 줄 상태의 응답 모양 `queueView`, `QueueView` |
| `events/change-feed.ts` | `ChangeFeed<T>`: 알림 하나를 여러 구독자에게(던지는 구독자만 뺀다). `JobEvents` 와 제품의 기록 변경 알림이 쓴다 |
| `maintain/service.ts`, `maintain/schema.ts` | 「플랫폼 관리」: 제품의 소스 저장소를 작업 폴더로 한 Claude 세션이 요청을 처리한다(`MaintainService`, 테이블 `maintainTurn`) |
| `maintain/repo.ts`, `maintain/session.ts` | 소스 저장소 찾기, 상태 읽기, 푸시. 세션의 도구 권한과 프롬프트 |
| `http/maintain-routes.ts`, `api/maintain.ts` | `/api/maintain*` 라우트와 응답 모양. 화면이 쓰는 순수 함수 `applyMaintainChange`, `repoSummary` |
| `http/system-control.ts` | 화면의 「재시작」, 「끄기」: `systemControlRoutes(app, control)`, 종료 코드 `EXIT_RESTART`(10) |
| `testing/fake-claude.ts`, `testing/messages.ts` | 가짜 SDK, 가짜 실행기, 스트림 메시지 만들기 |
| `platform/*` | 자식 환경(`cleanEnv`), 자격 차단, 프로세스 트리, OS 차이, 같은 경로, 타이머, 주기 작업 등 |
| `platform/running-build.ts` | 띄운 뒤 프로그램이 바뀌었는지(`thisProgram(소스 폴더, 폴더 목록 또는 볼 때마다 부르는 폴더 함수)`). 실행 파일이면 파일, 소스면 폴더들의 가장 늦은 고친 시각. core 의 소스 폴더 `coreSourceDir()` |
| `platform/peers.ts` | 떠 있는 플랫폼 찾기: 알리기 `announcePlatform`, 상태 `listPlatforms`, 자기 소개 `platformIdentity`, `selfIdentity`(증명 포함), 옵션 `peerOptionsFromEnv` |
| `platform/peer-file.ts` | 알림 파일: 읽기 `readAnnouncement`, 주소 검사 `peerUrl`, 폴더 확인 `runDirUsable`, `pidAlive`, 임시 파일로 쓰기 `writeFileAtomic` |
| `platform/peer-proof.ts` | 확인 호출의 증명: `newNonce`, `isNonce`, `proofOf`(HMAC-SHA256), `proofMatches`(시간 상수 비교) |
| `platform/loopback-http.ts` | `loopbackGet(port, path, signal)`: 127.0.0.1 의 포트에 보내는 작은 GET(프록시 환경변수를 타지 않는다) |
| `log.ts`, `config/env.ts` | 로그(파일 돌려 쓰기), `.env` 읽기 |
| `db/database.ts`, `db/migrate.ts` | SQLite 열기(문장 관리), 마이그레이션 적용, 사본 |
| `http/*` | `listen`(요청 본문 상한 선택), 접근 보호, 요청 값, SSE, 정적 파일, 실행 파일에 넣은 화면 |
| `http/respond.ts` | 오류 → 응답 `errorResponse`(400, 404, 409, 413, 500), `NotFoundError`, `ConflictError`, `PayloadTooLargeError`, `errorBody`, `checkContentLength` |
| `http/download-name.ts` | 내려받는 파일 이름: `contentDisposition(이름, { type, ascii })`, `safeFileStem`, `rfc5987` |
| `boot/startup.ts` | 진입점 부품: `fatal`, `exitOnUnhandled`, `listenOrExit`, `openOrExit` |
| `boot/shutdown.ts` | `makeShutdown(steps, exit)`: 끄는 단계를 돌린 뒤 반드시 요청한 코드로 끝낸다(15초 상한) |
| `boot/self-check.ts` | 실행 파일의 `--check`: `checkHome`, `selfCheck(port)` |
| `platform/embedded-files.ts` | 실행 파일에 넣은, 화면이 아닌 파일: `embeddedFiles()` |
| `boot/env-file.ts` | `ensureEnvFile(home, template)`: 첫 기동의 `.env` 틀(600) |
| `http/peer-routes.ts` | `peerRoutes(app, { self, opts })`: `GET /api/platforms`, `GET /api/platforms/self` 를 Hono 앱에 단다 |
| `usage/plan-reader.ts`, `usage/plan-usage.ts` | 구독 사용률(5시간, 7일) 읽기와 저장. 응답 모양은 `api/usage.ts` |
| `usage/limit-text.ts` | 한도 안내 문구 판별과 리셋 시각 읽기 |
| `api/platform.ts` | 연동 상태 타입 |
| `api/errors.ts` | 오류 응답 본문 타입 `ErrorBody`(`{ ok: false, result }`) |
| `lint/eslint.ts`, `lint/prettier.json` | 네 저장소가 함께 쓰는 포맷, 린트 설정 한 벌. `forgesteadLint({ parser, simpleImportSort }, { ignores })`(ESLint flat config, 규칙: `curly: all`, 가져오기 차례), Prettier 는 `package.json` 의 `"prettier": "@forgestead/agent-core/lint/prettier.json"` |
| `api/peers.ts` | 플랫폼 표 `PLATFORMS`, 화면과 함께 쓰는 타입 `PlatformStatus`, `PlatformsResponse`, `PlatformIdentity`. `api/` 는 같은 폴더 밖을 가져오지 않는다 |
| `product/build-executable.ts`, `product/notices.ts`, `product/check-systemd.sh` | 제품을 실행 파일 하나로 묶기, 서드파티 목록, 만든 실행 파일이 systemd 유닛으로 뜨고 다시 뜨는지 보기 |
| `product/db-generate.ts` | 제품의 `bun run db:generate <이름>`: drizzle-kit 으로 마이그레이션을 만들고 목록 `src/db/migrations/index.ts` 를 다시 쓴다 |
| `product/product-check.ts`, `product/template/` | 제품 틀(세 제품이 같게 두는 `.gitignore`, `.gitattributes`, PR 틀, `ci.yml`, `claude-md-rules.md`, CLAUDE.md 뼈대, 화면 토큰)과 제품 CI 에서 돌리는 점검 `product:check`. 아래 「제품 틀과 점검」 |

## 쓰는 법

### Claude 한 번 돌리기

```ts
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { inWorkDir } from '@forgestead/agent-core/claude/path-rules.ts';
import { runClaude } from '@forgestead/agent-core/claude/runner.ts';

// 앱 안 MCP 서버는 실행마다 새로 만드는 것이 안전합니다(차례로 도는 실행에 다시 넘기는 것은 실측으로 되지만,
// 한 인스턴스는 한 번에 한 연결만 받으므로 동시에 도는 두 실행에는 넘기지 않습니다)
const research = createSdkMcpServer({
  name: 'research',
  tools: [tool('save_paper_analysis', '분석을 저장한다', { paperId: z.string(), score: z.number() }, save)],
});

const run = await runClaude({
  cwd: '/abs/work/p1',
  prompt: '논문을 분석하고 save_paper_analysis 로 저장하라.',
  permissionMode: 'dontAsk',
  // 파일 도구는 이름만 주지 않고 작업 폴더 안으로 묶는다: ['Read(./**)', 'Grep(./**)']
  allowedTools: [...inWorkDir('Read', 'Grep'), 'mcp__research__save_paper_analysis'],
  mcpServers: { research },
  timeoutMs: 30 * 60_000,
  idleTimeoutMs: 10 * 60_000,
  signal,
  onActivity: ctx.emit,
});
```

파일 도구를 허용 목록에 이름만 넣으면 작업 폴더 밖도 읽히고 써졌습니다(`dontAsk` 의 `Read`, `Glob`, `Grep` 과
`acceptEdits` 의 `Write` 를 macOS, Claude Code 2.1.346 에서 실측). `inWorkDir(...)` 가 만드는 `Tool(./**)` 규칙은 작업 폴더
안만 허용하고 `../`, 밖의 절대 경로를 거부했습니다(`/**` 도 같게 동작했습니다). `Edit` 는 `Write` 와 같은 규칙 계열이라
받지만 밖 편집은 따로 재지 않았습니다. 이 다섯(`WORK_DIR_TOOLS`) 밖의 이름을 주면 던집니다.

셸을 여는 실행은 샌드박스와 함께 씁니다. 샌드박스는 기본으로 작업 폴더 밖 읽기를 막지 않으므로(research smoke 실측),
홈의 비밀 자리는 `filesystem.denyRead` 에 `HOME_SECRET_PATHS` 를 넣어 막습니다. `Read` 도구는 실행기의 기본 금지
(`SECRET_READS`)가 같은 자리를 이미 막습니다. 금지 목록의 `Read(~/...)` 규칙이 denyRead
로 합쳐지는지는 재지 않았습니다. 경로 꼴은 샌드박스의 것입니다(`~/` 는 홈 기준, `/` 는 절대 경로 — 권한 규칙의 `//` 와
다릅니다). 목록에 없는 자리는 그대로 읽히니 제품이 더할 자리는 뒤에 붙입니다.

```ts
import { HOME_SECRET_PATHS, inWorkDir } from '@forgestead/agent-core/claude/path-rules.ts';

const run = await runClaude({
  cwd: '/abs/work/p1',
  prompt: '실험을 돌려 결과를 results.csv 에 남겨라.',
  permissionMode: 'acceptEdits',
  allowedTools: ['Bash', ...inWorkDir('Read', 'Grep', 'Glob', 'Edit', 'Write')],
  // enabled, failIfUnavailable 은 비우면 true 로 채운다. 띄울 수 없으면 SandboxUnavailableError
  sandbox: { allowUnsandboxedCommands: false, filesystem: { denyRead: [...HOME_SECRET_PATHS] } },
  timeoutMs: 60 * 60_000,
  idleTimeoutMs: 10 * 60_000,
});
```

실패는 오류 종류로 나뉩니다: `UsageLimitError`(리셋 시각 `until`, 결과를 받았으면 토큰이 `run` 에 있음), `AgentTimeoutError`,
`SandboxUnavailableError`, `ClaudeRunError`(오류로 끝난 결과, 토큰이 `run` 에 있음), 그 밖의 `AgentError`(중단이면 `aborted: true`).

`onActivity` 의 TOOL 이벤트는 `detail` 에 도구 id·이름·입력 JSON 을 싣고, TOOL 과 TOOL_RESULT 의
넷째 인자 `meta.toolUseId` 로 짝을 알려 줍니다(「실행한 명령」 화면용). 상세는 늘 18,000자 이하의 온전한 JSON 이라
저장해도 `JSON.parse` 됩니다. 넘치면 긴 글을 앞뒤만 남겨 줄이고 `"truncated": true` 를 붙입니다(Bash 명령은 상한 안이면 전체). 무응답 상한은 어떤 메시지든 오면 되돌립니다 —
출력 없는 긴 명령 동안에도 SDK 가 약 30초마다 `tool_progress` 를 보내므로 45초 이상으로 둡니다.

### 작업 줄

```ts
// 제품의 db/schema.ts
export { job, jobEvent, jobQueuePause } from '@forgestead/agent-core/jobs/schema.ts';

// 조립
const store = new JobStore(database.db);
const events = new JobEvents();
const queue = new JobQueue(store, events);
queue.handle('ANALYZE', async (job, ctx) => {
  const run = await runClaude({ ...request(job), signal: ctx.signal, onActivity: ctx.emit });
  // 성공한 실행만 noteRun 으로 남긴다. ClaudeRunError·UsageLimitError 로 끝난 실행의 run 은 큐가 기록한다(같은 run 은 한 번만)
  ctx.noteRun(run);
  return { text: run.text };
});
queue.start(); // 앞 프로세스에서 RUNNING 으로 남은 작업을 「재시작으로 끊김」으로 닫고 줄을 돌린다
queue.submit('ANALYZE', 'p1', '논문 분석', { paperId: 7 });
```

한도(`UsageLimitError`)에 걸리면 그 작업을 FAILED 로 닫고 리셋 시각까지 줄을 멈춥니다. `queue.resume()` 은 바로 다시 돌리고,
`queue.pause(until, reason)` 은 같은 멈춤을 밖에서 겁니다(`start()` 전에 부르면 멈춘 채 시작합니다). 멈춤은
`job_queue_pause` 표에 남아, 다시 띄운 프로세스의 `start()` 가 리셋 시각까지 멈춘 채로 시작합니다(0.2.0).

SSE 라우트는 `sseResponse((channel) => events.subscribe((m) => channel.send(m.type, JSON.stringify(m))))` 처럼 씁니다.

### 제품 시험에서 가짜 SDK 쓰기

```ts
import { runClaude } from '@forgestead/agent-core/claude/runner.ts';
import { callsTools, fakeClaude } from '@forgestead/agent-core/testing/fake-claude.ts';

// 「Claude 가 save_paper_analysis 를 이 입력으로 불렀다」: 처리기가 실제로 돌고, 권한과 입력 검사도 거친다
const fake = fakeClaude(callsTools([['mcp__research__save_paper_analysis', { paperId: 'p1', score: 4 }]], '저장했습니다.'));
const run = await runClaude(request, fake.deps);
expect(fake.calls[0]!.tools[0]).toMatchObject({ allowed: true, isError: false });
expect(fake.calls[0]!.options.disallowedTools).toContain('PowerShell');
```

서비스가 실행기를 함수로 받는다면 `fakeRunner((req, tools) => ...)` 가 더 간단합니다.

### 떠 있는 플랫폼 찾기

제품(dev, research, video)이 서로 떠 있는지 알아 화면의 전환 메뉴를 만듭니다. 뜰 때 `~/.forgestead/run/<id>.json` 에
자기 주소를 적습니다. 다른 제품은 그 알림의 pid 가 살아 있고, 그 포트의 `GET /api/platforms/self?nonce=…` 가 같은 `id` 와
알림의 토큰으로 만든 증명(`proof`)으로 답할 때만 떠 있는 것으로 봅니다(0.1.3). 제품 코드는 바꿀 것이 없습니다.

```ts
import { envValue } from '@forgestead/agent-core/config/env.ts';
import { listen } from '@forgestead/agent-core/http/listen.ts';
import { peerRoutes } from '@forgestead/agent-core/http/peer-routes.ts';
import {
  ENV_PEERS,
  ENV_RUN_DIR,
  announcePlatform,
  peerOptionsFromEnv,
  type PlatformSelf,
} from '@forgestead/agent-core/platform/peers.ts';

const listener = listen(config.port); // 포트를 먼저 잡는다. 알림에는 실제로 연 포트를 적는다
const self: PlatformSelf = { id: 'research', version: VERSION, port: listener.port };
const peers = peerOptionsFromEnv({
  [ENV_RUN_DIR]: envValue(process.env, fileEnv, ENV_RUN_DIR),
  [ENV_PEERS]: envValue(process.env, fileEnv, ENV_PEERS),
});
peerRoutes(app, { self, opts: peers }); // GET /api/platforms, GET /api/platforms/self
listener.serve(handler);
const announced = announcePlatform(self, peers); // 요청을 받기 시작한 뒤에 알린다. 바로 돌아오고 던지지 않는다
// 끝날 때(SIGINT, SIGTERM, 재시작): announced.close();
// 알림이 적혔는지 알아야 하면: await announced.written (true 면 적혔다)
```

`peerRoutes` 와 `announcePlatform` 에는 같은 `self`(실제로 연 포트)와 같은 `opts` 를 줍니다. 자기 소개의 증명은 자기가 쓴
알림(포트와 알림 폴더가 같은 것)의 토큰으로 만들기 때문입니다. 포트나 알림 폴더가 다르면 증명 없이 답해 다른 제품에 꺼짐으로
보입니다(0.1.3 부터. 0.1.2 에서는 표시만 어긋났습니다).

화면은 `GET /api/platforms` 의 `{ platforms, discovery }`(`api/peers.ts` 의 `PlatformsResponse`)를 받아 줄마다 그립니다.

- `current` 면 지금 제품, `running` 이 false 면 고르지 못하게 둡니다. 고르면 `url` 로 옮깁니다.
- `discovery` 가 false 면 이 인스턴스가 찾기를 꺼 둔 것입니다(`FORGESTEAD_PEERS=off`). 다른 제품이 꺼진 것과 구별해
  「다른 플랫폼 찾기를 꺼 두었습니다」처럼 알립니다. 0.1.2 서버의 응답에는 없으므로 `discovery === false` 일 때만 꺼진 것으로 봅니다.
- `url` 은 늘 `http://127.0.0.1:<port>/` 이고 서버가 도는 PC 의 주소입니다. 화면은 `location.hostname` 이 `127.0.0.1` 또는
  `localhost` 일 때만 전환을 켭니다. 그 밖(허용 호스트, 터널로 연 화면)에서는 브라우저 쪽 PC 의 127.0.0.1 로 가게 되므로
  다른 플랫폼을 비활성으로 둡니다. `localhost` 로 열었으면 `http://localhost:<port>/` 로 옮겨도 됩니다.
- 목록은 서버가 2초 동안 두고 동시에 온 요청은 조회 하나를 함께 씁니다. 초점이 올 때마다 불러도 됩니다.
  그동안 알림 파일이 사라졌거나 바뀌었거나 그 pid 가 죽었으면 둔 목록을 쓰지 않고 다시 확인합니다.

알아 둘 것

- 알림 파일이 없으면 떠 있지 않은 것으로 봅니다. 기본 포트를 추측해 부르지 않습니다.
- 같은 제품을 둘 띄우면 먼저 뜬 것이 메뉴에 남습니다. 나중 것은 알리지 않고 로그만 남기며, 먼저 것이 끝나도
  다시 띄울 때까지 메뉴에 보이지 않습니다.
- 죽은 제품이 남긴 알림은 pid 확인과 확인 호출(제한 시간 700ms, `id` 와 증명 대조)이 걸러 냅니다. pid 가 다른 프로세스로
  다시 쓰여 살아 있어 보여도, 그 포트의 프로그램은 알림의 토큰(0600 파일에만 있음)을 몰라 증명을 만들지 못합니다.
  다음에 그 제품이 뜨면 덮어씁니다.
- 판이 섞여도 서로 찾습니다. 0.1.2 제품이 쓴 알림(증명 표시 `proof` 칸 없음)은 예전처럼 `id` 만 보고, 0.1.2 제품이
  nonce 없이 부르면 예전 모양으로 답합니다. 두 경우 모두 검증이 없어 0.1.2 의 남은 위험(pid 재사용 행세)이 그대로 남습니다.
  옛 판이 쓴 알림과 옛 판 제품의 메뉴에만 남고, 세 제품이 0.1.3 으로 올라가면 사라집니다.
- 알림 폴더는 같은 사용자의 프로세스가 쓸 수 있으므로 주소는 `http://127.0.0.1:<1~65535>/` 꼴만 받고,
  화면에 보이는 이름은 파일이 아니라 표(`PLATFORMS`)의 것입니다. 폴더가 링크이거나, 남의 것이거나, 그룹이나 남이 쓸 수
  있으면(POSIX) 경고하고 알리지도 찾지도 않습니다.
- `FORGESTEAD_RUN_DIR` 로 폴더를 바꿉니다. 절대 경로로 적습니다(앞의 `~/` 는 홈으로 풉니다. 그 밖의 상대 경로는 경고하고
  기본 폴더를 씁니다). 세 제품에 같은 값을 줘야 서로 찾습니다.
- `FORGESTEAD_PEERS=off` 로 끕니다. 알리지도 찾지도 않고 `GET /api/platforms/self` 도 404 입니다.
  제품의 시험과 e2e, 데모 인스턴스는 이것(또는 `enabled: false`, 임시 폴더)으로 띄웁니다.
- 잘못된 `self`(표에 없는 id, 1~65535 밖의 포트)는 `peerRoutes`, `announcePlatform`, `listPlatforms` 가 던집니다.
  파일과 네트워크의 실패는 던지지 않습니다.

### 제품 진입점

세 제품의 `main.ts` 에 복사돼 있던 기동 코드입니다(0.2.0). 순서는 그대로 둡니다: 파일 로그 → `.env` 틀 → 설정 → 포트 → DB →
서비스 → 요청 받기 → 알리기.

```ts
import { ENV_FILE, ensureEnvFile } from '@forgestead/agent-core/boot/env-file.ts';
import { makeShutdown } from '@forgestead/agent-core/boot/shutdown.ts';
import { exitOnUnhandled, listenOrExit, openOrExit } from '@forgestead/agent-core/boot/startup.ts';
import TEMPLATE from './boot/env.template' with { type: 'text' };

startFileLog(home, { file: LOG_FILE });
exitOnUnhandled(); // 처리되지 않은 예외와 거부: 스택을 로그에 남기고 1 로 끝낸다
ensureEnvFile(home, TEMPLATE);
const config = loadConfig(process.env, readEnvFile(join(home, ENV_FILE)), home);
const listener = listenOrExit(config.port, {
  inUseHint: `실행 중인 ${APP_NAME} 를 끄거나 .env 의 ${ENV_KEYS.port} 를 바꾸세요.`,
  maxRequestBodySize: 200 * 1024 * 1024, // 선택. 없으면 Bun 기본값(128MB)
});
const database = openOrExit(() => openAppDatabase(home));
// ...
const shutdown = makeShutdown(
  [
    { name: '플랫폼 알림', run: () => announced.close() },
    { name: '작업 줄', run: () => services.stop() },
    { name: '서버', run: () => listener.server.stop(true) },
    { name: 'DB', run: () => database.close() },
  ],
  (code) => process.exit(code),
);
process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
```

라우트의 오류는 `http/respond.ts` 의 오류를 던지고, 앱의 오류 처리기에서 `errorResponse(err, method, path, { classify })` 로
바꿉니다. 제품만의 오류(예: 단계 전이 409)는 `classify` 가 상태를 고릅니다. 500 은 고정 글을 보내고 원문은 로그에만 남깁니다.

### 운영 기능: 플랫폼 관리, 재시작, 실행 파일

research, video 가 함께 쓰는 기능입니다(0.7.0). 세 조각을 제품에 답니다.

```ts
// db/schema.ts: 테이블을 다시 내보내고 db:generate 로 마이그레이션을 만든다
export { maintainTurn } from '@forgestead/agent-core/maintain/schema.ts';

// main.ts 의 맨 앞(파일이 바뀌었는지의 기준이라 다른 초기화보다 먼저)
const program = thisProgram(sourceDir, dirs);

// 조립: supervised 는 감시자(systemd 유닛)가 <접두어>_RUN_MODE 로 알려 준다(platform/run-mode.ts)
const maintain = new MaintainService({ db, run, appName, serverPackage, home, repoDir, repoEnvKey, port, model, effort,
  program, supervised, limitedUntil: () => queue.pausedUntil, onLimit: (until, reason) => queue.pause(until, reason) });
maintain.start(); // 끌 때 await maintain.close()

// 라우트(접근 보호 뒤에)
maintainRoutes(app, maintain);
systemControlRoutes(app, { supervised, busy: () => services.busy(), exit: (code) => void shutdown(code) });
```

요청의 상태와 활동은 `maintain.changes.subscribe(…)` 로 받아 제품의 SSE 로 보냅니다. 화면은 `applyMaintainChange` 로 반영합니다.

실행 파일은 제품의 `scripts/build.ts` 가 `buildExecutable({ serverDir, name, appName, files, argv })` 를 불러 만듭니다. 화면 앱을 먼저
빌드해야 하고, Vite 에 `build.license: { fileName: '.vite/license.json' }` 이 있어야 합니다. 만든 파일은 `<실행 파일> --check` 로
뜨는지 봅니다.

### 제품 틀과 점검

세 제품(dev, research, video)이 같게 두기로 한 파일은 `product/template/` 에 있습니다(0.5.0).

| 틀 | 제품의 자리 | 점검 |
|---|---|---|
| `gitignore.txt`, `gitattributes.txt` | `.gitignore`, `.gitattributes` | 틀의 줄이 모두 있다(제품 줄은 더해도 된다) |
| `pull_request_template.md` | `.github/pull_request_template.md` | `##` 절 이름과 순서(구두점은 보지 않는다) |
| `ci.yml` | `.github/workflows/ci.yml` | 핵심 단계(`.bun-version`, frozen 설치, `product:check`, lint, typecheck, test, build)가 있다 |
| `claude-md-rules.md` | `.claude/rules/claude-md-rules.md` | 글자까지 같다 |
| `CLAUDE.skeleton.md` | `CLAUDE.md` | 뼈대는 점검하지 않는다. `CLAUDE.md` 는 200줄 미만, 120자, 금지 글자를 본다 |
| `tokens.css` | `web/src/styles/ui.css` 맨 앞 두 블록 | 틀의 변수가 모두 같은 값이다. 포인트 색(`--accent`, `--accent2`)은 있는지만 본다(제품 변수는 더해도 된다) |

그 밖의 점검: 필수 파일, core 의존이 `workspace:*`(따로 있는 저장소에서는 설치본과 같은 판의 태그), `server/.bun-version` 과 `@types/bun` 이 core 와 같은 번호,
설정 키가 `<제품>_AGENT_*` 나 공통 키(`ACCESS_ALLOWED_*`, `CLAUDE_EXE_COMMAND`, `FORGESTEAD_*`, `ANTHROPIC_API_KEY`),
`.env.example` 과 `server/src/boot/env.template` 이 같음, `server/src/http/` 에서 4xx, 5xx 로 보내는 JSON 객체 글자에 `result`.

제품 `server/package.json` 에 스크립트를 두고 CI 의 server 작업에서 돌립니다.

```json
{
  "scripts": {
    "product:check": "bun --no-env-file node_modules/@forgestead/agent-core/src/product/product-check.ts"
  }
}
```

- 저장소 루트는 지금 폴더에서 위로 찾고(`--root` 로 줄 수 있다), 제품 이름은 `server/package.json` 의 `<제품>-agent-server`
  에서 뽑습니다(`--product`).
- 아직 맞추지 못한 검사는 `--skip env-template,tokens` 처럼 빼고, 옛 설정 키 접두어는 `--allow-env-prefix ISSUE_,MAINTAIN_`
  처럼 받습니다. 문제가 있으면 줄마다 `[검사] 내용` 을 적고 1 로 끝납니다.

### 서버 모듈 이름

제품의 `server/` 에서 같은 일을 하는 파일과 함수는 같은 이름을 씁니다. 새로 만들거나 나눌 때 이 이름을 따릅니다.

| 하는 일 | 이름 |
|---|---|
| 앱 이름, 버전, 기본 포트, DB와 로그 파일 이름 | `src/app-info.ts` 의 `APP_NAME`, `APP_VERSION`, `DEFAULT_PORT`, `DB_FILE`, `LOG_FILE` |
| 조립 | `src/boot/services.ts` 의 `createServices(config, database, options)`, 타입 `Services`, `ServicesOptions`. `start()`, `stop()` 을 가진다 |
| 작업 종류의 도구, 권한, 상한 표 | `src/jobs/kinds.ts`(시험 `test/job-kinds.test.ts`) |
| 프롬프트 | `src/jobs/prompts.ts` |
| 상태 API, 실시간 이벤트(SSE) | `src/http/system-routes.ts`, `src/http/events-route.ts` |
| 기록 변경 알림 | `src/events/record-events.ts` 의 `RecordEvents` |

작업 줄(`jobs/`)을 쓰지 않는 제품(dev)에는 그 줄이 해당하지 않습니다.

## 함께 고치기

core 와 플랫폼은 한 저장소에 있어 한 PR 에서 함께 고칩니다. core 를 고치면 CI 가 모든 플랫폼을 확인합니다.

## 확인

```bash
bun install --frozen-lockfile
bun test                # SLOW_TESTS=1 bun test 면 오래 걸리는 시험까지
bun run typecheck
bun run smoke           # 실제 Claude Code(haiku). 토큰을 쓰므로 CI 에는 없다
```

## 버전

- 0.x 동안은 minor 가 호환을 깨도 됩니다. 깨면 `CHANGELOG.md` 에 「올릴 때 고칠 것」을 적습니다.
- core 는 따로 태그와 릴리스를 만들지 않습니다. 옛 저장소의 태그는 `core-v<버전>` 으로 옮겨 두었습니다.

## 라이선스

Apache-2.0. `LICENSE`, `NOTICE` 를 보세요.
