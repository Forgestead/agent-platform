---
paths:
  - "server/src/config/peers.ts"
  - "server/src/api/peers.ts"
  - "server/src/main.ts"
  - "server/src/http/app.ts"
  - "server/test/peers.test.ts"
  - "server/test/support/http.ts"
  - "web/src/shell/PlatformSwitcher.tsx"
  - "web/src/shell/platform-switch.ts"
  - "web/test/platform-switch.test.ts"
---

# 플랫폼 전환 메뉴

상단바 브랜드 옆의 「플랫폼 전환」 단추다. 이 PC 에 떠 있는 Dev Agent, Video Agent 로 옮겨 간다.
세 제품이 같은 모양, 같은 문구, 같은 키보드 동작의 메뉴를 쓴다. 바꾸면 dev, video 도 함께 바꾼다.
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

- `shell/PlatformSwitcher.tsx` 가 그린다. 줄의 모양은 `shell/platform-switch.ts` 의 `switchView` 가 정한다.
  제품마다 다른 것은 `SELF_ID`(`research`) 하나다.
- 목록은 메뉴를 열 때마다 한 번 부른다. 주기 조회는 없다. 서버가 응답을 2초 동안 둔다.
  - 메뉴가 열린 동안 창이 다시 보이거나(`visibilitychange`) 초점을 얻으면(`focus`) 한 번 다시 부른다. 0.5초 안은 하나로.
- 작업 줄 서랍, 창(새 프로젝트, 프로젝트 설정, 연구 개요)이 열리거나 화면(`active`)을 옮기면 닫는다.
  초점이 메뉴 안이었으면 서랍이나 창이 열리기 전에 단추로 옮겨 둔다. 닫으면 브라우저가 단추로 돌려준다.
- 고를 수 없는 줄은 점과 이름만 흐리게 한다. 상태 글은 muted 그대로다(대비 4.5:1 이상).
- 줄의 초점은 투명 윤곽선(`outline-offset: -2px`)과 안쪽 그림자로 그린다. 고대비에서 윤곽선이 보인다.
- 응답은 `isPlatformsResponse` 로 모양을 본 뒤 그린다. 모양이 다르면 불러오기 실패로 본다.
  `discovery` 는 없거나(core 0.1.2 서버) boolean 이어야 한다.
- 응답의 `discovery` 가 `false` 면(서버가 `FORGESTEAD_PEERS=off`) `psnote warn` 안내 `DISCOVERY_OFF_NOTE` 를 보이고,
  다른 줄은 `unknown`, 점 `off`, 상태 글 `DISCOVERY_OFF_TEXT` 로 그린다. 꺼짐 글(`OFF_TEXT`)은 「실행하면 옮겨 갈 수
  있다」고 잘못 안내하므로 쓰지 않는다. 칸이 없으면 켜짐으로 본다(`=== false` 로만 본다).
- 떠 있는 다른 제품만 `href` 가 있는 보통 링크다. 화면 안 이동(`navigate`)을 거치지 않는다.
- 이 PC 에서 연 화면일 때만 링크를 켠다(`isLocalPage`).
  - 호스트 이름이 `127.0.0.1` 또는 `localhost` 여야 한다.
  - 응답의 지금 줄 `port` 가 화면을 연 포트와 같아야 한다. SSH 포트 포워딩처럼 다른 기기에서 `localhost` 로 연 화면을
    가려낸다. 화면 개발 서버(5180)도 포트가 달라 다른 제품을 고를 수 없다.
  - 아니면 다른 제품을 모두 비활성으로 두고 안내한다.
- 주소는 `switchHref` 가 정한다. `localhost` 로 열었으면 `http://localhost:<port>/`, `127.0.0.1` 이면 응답의 `url` 이다.
- 비활성 줄은 `aria-disabled="true"` 이고 초점은 받는다. 화면 읽기에서 꺼진 제품도 들리게 하려는 것이다.
- 600px 이하에서는 메뉴가 상단바 아래에 화면 폭으로 열린다. 프로젝트 고르기 메뉴도 같다.

## 시험과 화면 확인

- `web/test/platform-switch.test.ts`: `switchView`, `switchHref`, `isLocalPage`, `pageAddress`, `isPlatformsResponse`.
- `server/test/peers.test.ts`: 설정 키, 라우트, 끈 인스턴스, 실제 기동의 알림 쓰기와 지우기.
  - 지우기는 SIGTERM, 처리되지 않은 예외(`exit` 처리기만 지우는 길) 둘을 본다.
  - SIGHUP 은 POSIX 에서 nohup 으로 띄워 보내도 살아 있고 알림이 남는지 본다. 처리기를 다시 달면 실패한다.
  - 예외는 `test/support/throw-later.ts` 를 `--preload` 로 불러 트리거 파일로 던진다. `bun test` 가 띄운 자식은
    SIGUSR1, SIGUSR2 처리기가 돌지 않아 신호로 부르지 않는다.
- 떠 있는 제품을 화면에서 볼 때는 임시 `FORGESTEAD_RUN_DIR` 로 research 를 띄우고 가짜 제품을 함께 띄운다.
  - 가짜 제품은 그 폴더에 `dev.json` 을 쓰고 `GET /api/platforms/self` 에 `{ id: 'dev' }` 로 답하는 작은 서버다.
  - 알림의 pid 는 살아 있는 것이어야 한다. 죽은 pid 의 알림은 꺼짐으로 보인다.
- 메뉴 스크린샷은 여는 움직임(130ms)이 끝난 뒤에 찍는다. 바로 찍으면 메뉴가 반투명으로 찍힌다.
