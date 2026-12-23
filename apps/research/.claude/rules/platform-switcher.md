---
paths:
  - "server/src/config/peers.ts"
  - "server/src/api/peers.ts"
  - "server/src/main.ts"
  - "server/src/http/app.ts"
  - "server/test/peers.test.ts"
  - "server/test/support/http.ts"
  - "web/src/shell/TopBar.tsx"
---

# 플랫폼 전환 메뉴

상단바 브랜드 옆의 「플랫폼 전환」 단추다. 이 PC 에 떠 있는 Dev Agent, Video Agent 로 옮겨 간다.
메뉴는 세 플랫폼이 함께 쓰는 부품(`packages/ui`)이다.
찾는 규칙(알림 파일, pid, 확인 호출)은 core 규칙 `peers.md` 에 있다.

## 서버

- `config/peers.ts` 의 `peersConfig` 가 `FORGESTEAD_RUN_DIR`, `FORGESTEAD_PEERS` 를 읽는다. 세 제품이 같이 쓰는 키다.
- `http/app.ts` 의 `createApi` 가 core `peerRoutes` 를 단다. 경로는 `GET /api/platforms`, `GET /api/platforms/self` 다.
  자기 소개의 포트는 `createHandler` 에 넘긴 `port`(실제로 연 포트)다.
- `main.ts` 는 `listener.serve` 뒤에 `announcePlatform` 을 부른다.
- 끝낼 때 `close()` 를 부르는 곳은 둘이다. `shutdown` 의 첫 줄과 `process.on('exit')` 다.
  - `shutdown` 은 SIGINT, SIGTERM 에서 돈다. 처리되지 않은 예외는 `exit` 처리기가 지운다.
  - SIGHUP 처리기는 달지 않는다. 달면 nohup 의 무시 설정을 덮어써, nohup 으로 띄운 서버가 터미널을 닫을 때 꺼진다(0.5.0 회귀).
    터미널 창을 닫아 끝나면 알림이 남고, 다른 제품은 죽은 pid 로 꺼짐 처리한다. 다음 기동이 덮어쓴다.

## 사람이 쓰지 않는 인스턴스

시험과 화면 확인 인스턴스는 사용자의 알림 폴더 `~/.forgestead/run/` 에 쓰지 않는다.
사용자의 알림을 덮어쓰거나 다른 제품의 메뉴에 보이지 않게 하려는 것이다.

- `httpRig` 는 기본으로 찾기를 끈다(`peers.enabled` false). 켜는 시험은 0700 임시 폴더를 `runDir` 로 준다.
- `test/peers.test.ts` 는 `main.ts` 를 셸의 `FORGESTEAD_*` 를 지운 환경과 임시 `FORGESTEAD_RUN_DIR` 로 띄운다.
- `scripts/` 의 smoke 는 `createServices` 만 쓰고 HTTP 를 띄우지 않아 알리지 않는다.
- 앱을 띄우는 시험이나 스크립트를 새로 만들면 `FORGESTEAD_PEERS=off` 나 임시 `FORGESTEAD_RUN_DIR` 를 준다.

앱은 Claude 세션의 환경에 이 키를 더하지 않는다. 세션이 도는 연구 폴더의 명령에 값이 새어 들어가기 때문이다.

## 화면

- 메뉴는 `packages/ui` 의 `PlatformSwitcher` 다. 모양, 문구, 키보드 동작, 이 PC 판정의 규칙은 그 폴더의 `CLAUDE.md` 에 있다.
- `web/src/shell/TopBar.tsx` 의 `Switcher` 가 이 화면의 것을 넘긴다.
- 작업 줄 서랍, 창(새 프로젝트, 프로젝트 설정, 연구 개요, 플랫폼 관리)이 열리거나 화면을 옮기면 닫는다.

## 시험과 화면 확인

- `server/test/peers.test.ts`: 설정 키, 라우트, 끈 인스턴스, 실제 기동의 알림 쓰기와 지우기.
  - 지우기는 SIGTERM, 처리되지 않은 예외(`exit` 처리기만 지우는 길) 둘을 본다.
  - SIGHUP 은 POSIX 에서 nohup 으로 띄워 보내도 살아 있고 알림이 남는지 본다. 처리기를 다시 달면 실패한다.
  - 예외는 `test/support/throw-later.ts` 를 `--preload` 로 불러 트리거 파일로 던진다. `bun test` 가 띄운 자식은
    SIGUSR1, SIGUSR2 처리기가 돌지 않아 신호로 부르지 않는다.
- 떠 있는 제품을 화면에서 볼 때는 임시 `FORGESTEAD_RUN_DIR` 로 research 를 띄우고 가짜 제품을 함께 띄운다.
  - 가짜 제품은 그 폴더에 `dev.json` 을 쓰고 `GET /api/platforms/self` 에 `{ id: 'dev' }` 로 답하는 작은 서버다.
  - 알림의 pid 는 살아 있는 것이어야 한다. 죽은 pid 의 알림은 꺼짐으로 보인다.
- 메뉴 스크린샷은 여는 움직임(130ms)이 끝난 뒤에 찍는다. 바로 찍으면 메뉴가 반투명으로 찍힌다.
