---
paths:
  - "server/src/config/peers.ts"
  - "server/src/api/peers.ts"
  - "server/src/main.ts"
  - "server/src/http/app.ts"
  - "server/scripts/demo-peers.ts"
  - "server/test/peers.test.ts"
  - "web/src/shell/PlatformSwitcher.tsx"
  - "web/src/shell/platform-switch.ts"
  - "web/src/styles/platform-switch.css"
  - "web/test/platform-switch.test.ts"
name: platform-switcher
description: >-
  위 막대 「플랫폼 전환」 메뉴(이 PC 에 떠 있는 Dev, Research Agent 로 옮겨 가기)의 서버와 화면을 고칠 때 지키는 규칙.
---

# 플랫폼 전환 메뉴

위 막대 브랜드 옆의 「플랫폼 전환」 단추는 이 PC 에 떠 있는 Dev Agent, Research Agent 로 옮겨 간다.
세 제품이 같은 모양, 문구, 키보드 동작, 이 PC 판정을 쓴다. 바꾸면 dev, research 도 함께 바꾼다.
찾는 규칙(알림 파일, pid, 확인 호출)은 core 규칙 `peers.md` 에 있다.

## 서버

- `src/config/peers.ts` 의 `peersConfig` 가 `FORGESTEAD_RUN_DIR`, `FORGESTEAD_PEERS` 를 읽는다. 세 제품이 같이 쓰는 키다.
- `src/http/app.ts` 가 core `peerRoutes` 를 단다. 경로는 `GET /api/platforms`, `GET /api/platforms/self` 다.
  자기 소개의 포트는 `config.port` 다. `main.ts` 가 그 값을 실제로 연 포트로 바꿔 넘긴다.
- `src/main.ts` 는 `listener.serve` 뒤에 `announcePlatform` 을 부른다. 알림을 쓰는 곳은 여기 하나다.
- 알림 파일을 지우는 곳은 둘이다. 정리 단계의 첫 항목 「플랫폼 알림」과 `process.on('exit')` 다.
  - 정리 단계는 SIGINT, SIGTERM 에서 돈다.
  - SIGHUP 처리기는 달지 않는다. 달면 nohup 의 SIGHUP 무시를 덮어써, nohup 으로 띄운 서버가 터미널을 닫을 때 꺼진다.
    터미널 창을 닫아 끝나면 알림이 남는다. 다른 제품은 죽은 pid 로 꺼짐으로 보고 다음 기동이 덮어쓴다.
  - 처리되지 않은 예외는 `fatal` 의 `process.exit(1)` 뒤 `exit` 처리기가 지운다.

## 찾기를 끈 인스턴스

앱을 띄우는 시험, 스크립트, 화면 확인 인스턴스는 찾기를 끄거나(`FORGESTEAD_PEERS=off`) 임시 알림 폴더
(`FORGESTEAD_RUN_DIR`)로 띄운다. 기본 알림 폴더 `~/.forgestead/run` 은 사용자의 것이다. 지금 끈 곳은 아래와 같다.

- 시험의 `harness` 는 기본으로 끈다. 켜는 시험은 0700 임시 폴더를 `peers.runDir` 로 준다.
- `bun run demo` 는 `scripts/demo-peers.ts` 로 끈다. `FORGESTEAD_*` 는 보지 않는다.
  메뉴를 화면으로 확인할 때만 `VIDEO_AGENT_DEMO_RUN_DIR` 에 임시 폴더(절대 경로)를 준다.
  그때 시연은 그 폴더를 읽고 자기 소개에 답한다. 알림은 쓰지 않는다.
- `video:smoke` 는 `scripts/smoke-config.ts` 의 `smokeConfig` 로 끈다. `--serve` 로 띄워도 같다.
- `test/peers.test.ts` 는 `main.ts` 를 셸의 `FORGESTEAD_*` 를 지운 환경, 임시 HOME, 임시 알림 폴더로 띄운다.
- Claude 작업의 도구는 셸이 없고 프로젝트 폴더 안만 읽는다(`src/jobs/requests.ts`). 알림 폴더에 닿지 않는다.

## 화면

- `web/src/shell/PlatformSwitcher.tsx` 가 그린다. 줄의 모양은 `web/src/shell/platform-switch.ts` 의 `switchView` 가
  정한다.
  제품마다 다른 것은 `SELF_ID`(`video`) 하나다.
- 목록은 메뉴를 열 때마다 한 번 부른다. 주기 조회는 없다. 서버가 응답을 2초 동안 둔다.
  - 열린 동안 창이 다시 보이거나(`visibilitychange`) 초점을 얻으면(`focus`) 한 번 다시 부른다. 0.5초 안의 둘은 하나다.
- 작업과 활동 서랍이 열리거나 화면을 옮기면(`screenKey`) 메뉴를 닫는다. 메뉴를 열면 서랍을 닫는다.
  서랍(z-index 40)이 위 막대보다 위라 좁은 화면에서 메뉴를 덮기 때문이다.
- 응답은 `isPlatformsResponse` 로 모양을 본 뒤 그린다. 모양이 다르면 불러오기 실패로 본다.
  `discovery` 는 없거나(core 0.1.2 서버) boolean 이어야 한다.
- 응답의 `discovery` 가 `false` 면(서버가 `FORGESTEAD_PEERS=off`) `psnote warn` 안내 `DISCOVERY_OFF_NOTE` 를 보이고,
  다른 줄은 `unknown`, 점 `off`, 상태 글 `DISCOVERY_OFF_TEXT` 로 그린다. 꺼짐 글(`OFF_TEXT`)은 「실행하면 옮겨 갈 수
  있다」고 잘못 안내하므로 쓰지 않는다. 칸이 없으면 켜짐으로 본다(`=== false` 로만 본다).
- 떠 있는 다른 제품만 `href` 가 있는 보통 링크다. 화면 안 이동(`onLink`)을 거치지 않는다.
- 이 PC 에서 연 화면인지는 `isLocalPage` 가 정한다.
  - 호스트가 `127.0.0.1` 또는 `localhost` 이고, 응답의 `current` 줄 `port` 가 화면 포트와 같아야 한다.
  - 화면 포트는 `pageAddress` 가 `location.port` 에서 읽는다. 빈 글이면 https 는 443, 그 밖은 80 이다.
  - `current` 줄이 없거나 `port` 가 null 이면 이 PC 가 아니라고 본다.
  - 부르는 중이거나 실패했으면 호스트 이름만 본다. 어차피 다른 줄은 비활성이다.
  - 아니면 다른 제품을 모두 비활성으로 두고 `REMOTE_NOTE` 를 보인다.
- 화면 개발 서버(5190)로 연 화면은 포트가 달라 옮겨 가지 못한다. 의도한 동작이다.
- 같은 포트 번호로 SSH 포워딩한 화면은 가려내지 못한다. 브라우저는 같은 PC 인지 물어볼 길이 없다.
- 비활성 줄은 `aria-disabled="true"` 이고 초점은 받는다. 흐리게는 점과 이름에만 걸고 상태 글은 그대로 둔다.
- 줄의 초점은 `outline: none` 대신 투명 윤곽선을 둔다. 고대비(forced-colors)에서 윤곽선이 보인다.
- 모양은 `web/src/styles/platform-switch.css` 에 있다. 600px 이하에서는 메뉴가 위 막대 아래에 화면 폭으로 열린다.

## 시험과 화면 확인

- `web/test/platform-switch.test.ts`: `switchView`, `isLocalPage`, `pageAddress`, `switchHref`, `isPlatformsResponse`.
- `server/test/peers.test.ts`: 설정 키, 라우트, 실제 기동의 알림 쓰기와 SIGTERM, 예외 때 지우기.
  - 기동 시험은 빈 포트로 띄워 목록의 지금 줄 `port` 가 실제로 연 포트인지 본다.
  - nohup 으로 띄운 서버가 SIGHUP 뒤에도 살아 있고 알림이 남는지 본다(Windows 는 건너뜀).
  - 시연은 실제로 띄워 셸의 `FORGESTEAD_*` 를 무시하는지 본다. 스모크는 `smokeConfig` 와 그 사용을 본다.
  - 시험이 가르지 못하는 것이 둘이다. 정리 단계의 알림 지우기는 `exit` 처리기가 같은 일을 한다.
    `listener.serve` 뒤에 알리는 순서는 쓰기가 비동기라 앞으로 옮겨도 드러나지 않는다. 고칠 때 이 둘의 순서를 지킨다.
  - 예외 시험은 `test/support/throw-after-announce.ts` 를 미리 싣는다. `--preload` 는 `bun run` 뒤에 둔다.
    `run` 앞에 두면 Bun 1.3.14 는 도움말만 찍고 0 으로 끝난다(실측).
- 떠 있는 제품을 화면에서 볼 때는 `VIDEO_AGENT_DEMO_RUN_DIR` 로 시연을 띄우고 가짜 제품을 함께 띄운다.
  - 가짜 제품은 그 폴더에 `dev.json` 을 쓰고 `GET /api/platforms/self` 에 `{ id: 'dev' }` 로 답하는 작은 서버다.
  - 알림의 pid 는 살아 있는 것이어야 한다. 죽은 pid 의 알림은 꺼짐으로 보인다.
- 메뉴 스크린샷은 여는 움직임(`pop` 130ms)이 끝난 뒤에 찍는다.
