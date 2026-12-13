---
paths:
  - "src/platform/peers.ts"
  - "src/platform/loopback-http.ts"
  - "src/http/peer-routes.ts"
  - "src/api/peers.ts"
  - "test/peers.test.ts"
  - "test/peers-list.test.ts"
  - "test/peer-routes.test.ts"
  - "test/loopback-http.test.ts"
---

# 떠 있는 플랫폼 찾기 (`src/platform/peers.ts`)

제품(dev, research, video)이 서로 떠 있는지 알아낸다. 화면의 전환 메뉴가 쓴다. 화면 컴포넌트는 core 에 두지 않는다.

## 알림 파일

뜬 제품은 `announcePlatform` 으로 `<runDir>/<id>.json` 을 쓴다. 기본 폴더는 `~/.forgestead/run` 이다.

- 알림 파일이 없으면 떠 있지 않은 것으로 본다. 기본 포트를 추측해 부르지 않는다.
  포트는 제품마다 `.env` 로 바꿀 수 있고, 기본 포트에는 무관한 서버가 떠 있을 수 있다.
- `close()` 는 파일의 pid 가 자기 것일 때만 지운다. 같은 제품을 둘 띄우면 나중 것이 파일을 덮어쓴다.
- 쓰기와 지우기는 던지지 않는다. 전환 메뉴 때문에 제품 기동이 막히면 안 된다.
- 죽은 제품이 남긴 파일은 치우지 않는다. 찾는 쪽의 확인 호출이 걸러 낸다.
- 함수는 환경을 읽지 않는다. 옵션은 `peerOptionsFromEnv(env)` 로 만들어 넘긴다.

## 심어 놓은 파일

알림 폴더는 같은 사용자의 어떤 프로세스든 쓸 수 있다. 파일의 값은 아래만 믿는다.

- 주소는 `peerUrl` 로만 받는다. `http://127.0.0.1:<1~65535>/` 꼴이 아니면 버린다.
  `new URL()` 로 바꾸지 않는다. `127.1`, `2130706433` 같은 다른 표기와 자격 증명이 든 주소가 통과한다.
- 화면에 내는 이름은 `PLATFORMS` 표의 것이다. 파일과 응답에서는 버전(`[0-9A-Za-z.+-]` 40자 이하)만 내보낸다.
- 파일은 보통 파일이고 4096바이트 이하일 때만 읽는다. 링크, 폴더, 이름 붙은 파이프는 읽지 않는다.
- 떠 있다고 보는 조건은 그 포트의 `GET /api/platforms/self` 가 200 이고 응답의 `id` 가 그 제품인 것이다.

## 확인 호출

확인 호출은 `platform/loopback-http.ts` 의 `loopbackGet` 으로 보낸다. `fetch` 와 `node:http` 를 쓰지 않는다.

- Bun 1.3.14 는 `HTTP_PROXY` 가 있으면 127.0.0.1 로 가는 요청도 프록시로 보냈다. 요청마다 끄는 옵션은 없었다.
- Bun 은 프록시 변수를 처음 쓸 때 읽어 둔다. 그래서 `test/loopback-http.test.ts` 는 자식 프로세스로 확인한다.
  그 시험의 `fetch` 쪽 기대가 깨지면 Bun 이 바뀐 것이다. 그때 `fetch` 로 돌아갈지 정한다.
- `loopbackGet` 은 포트와 경로만 받는다. 주소를 받게 고치지 않는다. 리다이렉트를 따르는 코드를 넣지 않는다.
- 제한 시간은 `platform/deadline.ts` 의 `withDeadline` 으로 건다. 기본값은 700ms 다.

## 라우트

`http/peer-routes.ts` 의 `peerRoutes` 가 `GET /api/platforms`, `GET /api/platforms/self` 를 단다.

- dev 에 연동 상태를 주는 `GET /api/platform` 이 있다. 그 경로와 `platformRoutes` 라는 이름은 쓰지 않는다.
- 자기 소개는 id, 이름, 버전만 준다. 포트, pid, 경로를 더하지 않는다.

## 시험

시험은 `runDir` 을 임시 폴더로 주거나 `enabled: false` 로 끈다. 실제 `~/.forgestead` 에 쓰지 않는다.

- 고친 뒤 `bun test test/peers.test.ts test/peers-list.test.ts test/peer-routes.test.ts test/loopback-http.test.ts` 를 돌린다.
- 진짜 서버가 필요하면 `listen(0)` 으로 띄우고 `server.stop(true)` 로 닫는다.
