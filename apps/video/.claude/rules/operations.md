---
paths:
  - "server/src/boot/**"
  - "server/src/main.ts"
  - "server/scripts/build.ts"
  - "server/release/**"
  - ".github/workflows/**"
  - "server/src/http/system-routes.ts"
  - "web/src/shell/Maintain*.tsx"
  - "web/src/shell/*maintain*.ts"
  - "web/src/styles/maintain.css"
---

# 플랫폼 관리, 재시작, 실행 파일

세션의 권한, 저장소 찾기, 라우트는 core `maintain/`, `http/system-control.ts` 에 있다(core 규칙 `maintain.md`). 이 저장소는
`server/src/boot/services.ts` 에서 조립만 한다.

- `appProgram()`(`boot/program.ts`)은 `main.ts` 가 가장 먼저 부른다. 늦으면 그 사이 바뀐 파일이 기준이 되어
  「재시작 적용」이 뜨지 않는다.
- `VIDEO_AGENT_RUN_MODE` 는 OS 환경변수만 본다. `.env` 에 적은 값으로 감시자가 있다고 믿으면 「재시작」이 앱을 끄기만 한다.
  그래서 `ENV_KEYS` 에 넣지 않고 `RUN_MODE_KEY` 로 따로 둔다.
- 「재시작」은 작업 줄이나 관리 세션이 도는 동안(`services.busy()`) 거부된다.
- 관리 세션은 제품의 작업 줄과 따로 돈다. 사용량 한도에 걸리면 작업 줄도 멈춘다(`onLimit`).
- 화면은 `maintain` 실시간 알림으로 바뀐다. 주기로 묻지 않는다. 저장소 상태는 창을 열 때, 요청이 끝날 때, 창으로 돌아올 때 읽는다.
- 재시작 뒤에는 실시간 연결이 다시 붙을 때 `SystemStatus.startedAt` 이 바뀌었는지 보고 화면을 새로 연다.
- 창의 모양(`web/src/styles/maintain.css`, `Maintain*.tsx`)은 research 와 같은 파일이고 dev 와 같은 모양이다. 고치면 함께 고친다.
- 실행 파일은 `server/scripts/build.ts` 가 core `product/build-executable.ts` 로 만든다. 릴리스는 `tag.yml` 이 main 의 CI 뒤에 태그를
  만들고 `release.yml` 을 부른다. 손으로 태그를 만들지 않는다. 교차 빌드한 파일을 macOS, Windows,
  Linux ARM64 러너에서 띄워 본 뒤에 릴리스에 올린다. 워크플로는 저장소 루트에 있다.
- 렌더러가 읽는 글꼴과 수식 파일은 `src/render/assets.ts` 로만 찾는다. 실행 파일에는 `node_modules` 가 없어 넣어 둔 파일을 임시
  폴더에 풀어 쓴다. 렌더러에 새 파일이 필요하면 `renderAssetFiles()` 에 더한다.
- `server/patches/` 의 playwright-core 패치는 지우지 않는다. 원본은 `package.json`, `browsers.json` 을 `__dirname` 에서 만든 경로로
  읽는데, Bun 이 그 값을 빌드한 PC 의 절대 경로로 굳혀 다른 PC 에서 기동하자마자 죽었다(0.19.0). playwright-core 를 올리면
  `bun patch` 로 다시 만들고, `node_modules` 를 치운 채 실행 파일의 `--check` 와 렌더를 확인한다.
