---
paths:
  - "src/platform/peers.ts"
  - "src/platform/peer-file.ts"
  - "src/platform/peer-proof.ts"
  - "src/platform/loopback-http.ts"
  - "src/http/peer-routes.ts"
  - "src/api/peers.ts"
  - "test/peers.test.ts"
  - "test/peers-list.test.ts"
  - "test/peer-file.test.ts"
  - "test/peer-routes.test.ts"
  - "test/peer-proof.test.ts"
  - "test/support/fake-peer.ts"
  - "test/loopback-http.test.ts"
---

# 떠 있는 플랫폼 찾기 (`src/platform/peers.ts`)

제품(dev, research, video)이 서로 떠 있는지 알아낸다. 화면의 전환 메뉴가 쓴다. 화면 컴포넌트는 core 에 두지 않는다.

## 알리기

뜬 제품은 `announcePlatform` 으로 `<runDir>/<id>.json` 을 쓴다. 기본 폴더는 `~/.forgestead/run` 이다.

- 알림 파일이 없으면 떠 있지 않은 것으로 본다. 기본 포트를 추측해 부르지 않는다.
  포트는 제품마다 `.env` 로 바꿀 수 있고, 기본 포트에는 무관한 서버가 떠 있을 수 있다.
- 같은 제품이 이미 떠 있으면 덮어쓰지 않는다. 먼저 뜬 살아 있는 것이 메뉴에 남는다.
  조건은 있는 알림의 pid 가 살아 있고, 포트가 내 것과 다르고, 그 포트가 같은 id 로 답하는 것이다.
- 나중에 뜬 것은 다시 띄울 때까지 메뉴에 보이지 않는다. 먼저 것이 끝나도 다시 알리지 않는다.
- 자기 포트를 가리키는 알림은 확인 없이 덮어쓴다. 앞 실행이 남긴 것이다. 확인하면 자기가 답해 덮어쓰지 못한다.
- `close()` 는 파일의 pid 와 토큰이 이 알림의 것일 때만 지운다. pid 만 보면 같은 pid 의 다른 알림을 지운다.
- 쓰기는 뒤에서 한다. `close()` 가 먼저 불리면 쓰지 않거나 쓴 것을 지운다. 결과는 `written` 으로 안다.
- 잘못된 `self`(표에 없는 id, 범위 밖 포트)는 던진다. 파일과 네트워크의 실패는 던지지 않고 로그만 남긴다.
- 죽은 제품이 남긴 남의 파일은 치우지 않는다. 찾는 쪽이 pid 와 확인 호출로 걸러 낸다.
- 함수는 환경을 읽지 않는다. 옵션은 `peerOptionsFromEnv(env)` 로 만들어 넘긴다.
  `FORGESTEAD_RUN_DIR` 는 절대 경로만 받는다. 상대 경로는 제품마다 띄운 폴더가 달라 서로 다른 곳을 본다.

## 알림 파일 (`src/platform/peer-file.ts`)

알림 폴더는 같은 사용자의 어떤 프로세스든 쓸 수 있다. 파일의 값은 아래만 믿는다.

- 폴더는 `runDirUsable` 이 참일 때만 쓰고 읽는다. 진짜 폴더(링크 아님)여야 한다.
  POSIX 에서는 내 것이고 그룹과 남이 쓸 수 없어야 한다. 있던 폴더의 권한을 고쳐 주지 않는다. 경고만 한다.
- 주소는 `peerUrl` 로만 받는다. `http://127.0.0.1:<1~65535>/` 꼴이 아니면 버린다.
  `new URL()` 로 바꾸지 않는다. `127.1`, `2130706433` 같은 다른 표기와 자격 증명이 든 주소가 통과한다.
- 화면에 내는 이름은 `PLATFORMS` 표의 것이다. 버전, 시각, 토큰은 꼴이 맞을 때만 내보내고 아니면 null 이다.
- 파일은 `O_NOFOLLOW`, `O_NONBLOCK` 으로 열고 `fstat` 으로 보통 파일인지 본 뒤 4096바이트까지만 읽는다.
  `lstat` 뒤에 이름으로 다시 열지 않는다. 그 사이에 링크나 이름 붙은 파이프로 바꿔치기할 수 있다.
- 쓸 때는 `writeFileAtomic` 을 쓴다. 임시 이름은 무작위이고 `wx` 로 만든다.
  이름을 맞힐 수 있으면 그 자리에 심은 링크가 가리키는 파일을 덮어쓴다(0.1.2 리뷰에서 재현).
- 이름 바꾸기가 `EPERM`, `EBUSY`, `EACCES` 면 `platform/sleep.ts` 의 `sleep` 으로 기다려 세 번까지 다시 한다.

## 찾기

떠 있다고 보는 조건은 넷이다. 알림 파일이 있다. 그 pid 가 살아 있다(`pidAlive`).
그 포트의 `GET /api/platforms/self?nonce=<새 nonce>` 가 200 이고 응답의 `id` 가 그 제품이다.
알림에 증명 표시(`proof` 칸)가 있으면 응답의 `proof` 가 알림의 토큰으로 맞는다.

- pid 가 죽은 알림은 부르지 않는다. 죽은 제품의 포트를 차지한 프로세스가 그 제품 행세를 하는 길을 좁힌다.
- pid 가 다시 쓰여 살아 있는 것으로 보여도, 그 포트의 프로그램은 토큰을 몰라 증명을 만들지 못한다(0.1.2 의 남은 위험).
  토큰은 0600 파일, 내 것인 0700 폴더에만 있다. 같은 사용자의 프로세스는 읽을 수 있다. 보안 경계는 사용자다.
- 증명 표시가 있는데 토큰이 없거나 꼴이 틀리면 부르지 않고 꺼짐이다. 표시 없는 옛 알림처럼 다루면 행세를 막지 못한다.
- 증명 표시가 없는 알림(0.1.2 제품이 쓴 것)은 예전처럼 `id` 만 본다. 판이 섞여도 옛 제품이 꺼짐으로 보이지 않게 한다.
  그 알림에는 0.1.2 의 남은 위험이 그대로 남는다. 0.1.2 제품이 묻는 메뉴도 증명을 보지 않아 같다.
  세 제품이 0.1.3 으로 올라가면 사라진다.
- pid 이름 공간이 다른 컨테이너가 폴더를 함께 쓰면 서로의 pid 를 죽은 것으로 본다.
- `timeoutMs` 가 양의 유한한 수가 아니면 기본값 700ms 를 쓴다.

## 증명 (`src/platform/peer-proof.ts`)

- nonce 는 확인 호출마다 `newNonce()`(16진수 소문자 32자)로 만든다. 받는 쪽은 `isNonce` 로 꼴만 받는다.
- 증명은 HMAC-SHA256 이다. 열쇠는 알림 토큰 글, 글은 `forgestead-peer-v1`, id, 포트, nonce 를 줄바꿈으로 이은 것이다.
  포트가 들어 있어 행세하는 프로그램이 진짜 제품에 물어 받은 증명을 옮겨 써도 맞지 않는다.
- 이 글의 꼴은 판이 다른 제품 사이의 약속이다. 바꾸면 섞인 판에서 서로 꺼짐으로 본다.
  `test/peer-proof.test.ts` 가 Python `hmac` 으로 구한 값을 박아 둔다.
- 비교는 `proofMatches` 의 `timingSafeEqual` 로 한다. 받은 값의 꼴(16진수 소문자 64자)을 먼저 본다.
- 토큰은 로그, 응답, 오류 글에 넣지 않는다. 목록을 둘지 정하는 알림 상태 글(`peer-routes.ts`)에도 들지만 비교에만 쓴다.

## 확인 호출 (`src/platform/loopback-http.ts`)

확인 호출은 `loopbackGet` 으로 보낸다. `fetch` 와 `node:http` 를 쓰지 않는다.

- Bun 1.3.14 는 `HTTP_PROXY` 가 있으면 127.0.0.1 로 가는 요청도 프록시로 보냈다. 요청마다 끄는 옵션은 없었다.
- Bun 은 프록시 변수를 처음 쓸 때 읽어 둔다. 그래서 `test/loopback-http.test.ts` 는 자식 프로세스로 확인한다.
  그 시험의 `fetch` 쪽 기대가 깨지면 Bun 이 바뀐 것이다. 그때 `fetch` 로 돌아갈지 정한다.
- `loopbackGet` 은 포트와 경로만 받는다. 주소를 받게 고치지 않는다. 리다이렉트를 따르는 코드를 넣지 않는다.
- 제한 시간은 `platform/deadline.ts` 의 `withDeadline` 으로 건다.

## 라우트 (`src/http/peer-routes.ts`)

`peerRoutes` 가 `GET /api/platforms`, `GET /api/platforms/self` 를 단다.
제품은 `peerRoutes` 와 `announcePlatform` 에 같은 `self`(실제로 연 포트)와 같은 `opts` 를 넘긴다.
포트나 알림 폴더가 다르면 자기 알림을 알아보지 못해 증명 없이 답하고, 다른 제품에 꺼짐으로 보인다.

- dev 에 연동 상태를 주는 `GET /api/platform` 이 있다. 그 경로와 `platformRoutes` 라는 이름은 쓰지 않는다.
- 자기 소개는 id, 이름, 버전만 준다. 포트, pid, 경로를 더하지 않는다.
- `nonce` 가 하나 오면 `selfIdentity` 가 증명을 더한다. 자기가 쓴 알림(파일의 pid 가 이 프로세스, 포트가 `self.port`)의
  토큰으로만 만든다. 알림을 쓰지 않은 인스턴스는 증명 없이 답한다.
- `nonce` 가 없으면 예전 모양으로 답한다(0.1.2 가 묻는 호출). 꼴이 틀리거나 둘 이상이면 400 이고 계산하지 않는다.
- 응답은 제품이 라우터 앞에 둔 접근 보호(Host 확인) 뒤에서 나간다. core 라우트가 따로 확인하지 않는다.
- 꺼 둔 인스턴스(`enabled: false`)에는 자기 소개를 달지 않는다(404).
  데모나 e2e 가 남은 알림의 포트에 떠서 진짜 제품으로 보이지 않게 하려는 것이다.
- 목록 응답에 `discovery`(찾기가 켜졌는지)를 늘 싣는다. 화면이 찾기를 꺼 둔 것과 다른 제품이 꺼진 것을 구별한다.
  타입은 선택 칸이다(0.1.2 응답에는 없다). 없으면 켜짐으로 본다.
- 목록은 2초 동안 두고, 진행 중인 조회는 함께 쓴다. 다른 사이트도 이 GET 을 일으킬 수 있다(응답은 못 읽는다).
  그동안 다른 제품의 알림 상태(파일 유무, pid, 포트, 토큰, 증명 표시, pid 생존)가 바뀌면 둔 목록을 쓰지 않는다.
  꺼진 제품이 2초 동안 링크로 남았다(dev #44 검수에서 재현).
- `url` 은 서버가 도는 PC 의 `http://127.0.0.1:<port>/` 다. 화면은 `location.hostname` 이 `127.0.0.1` 또는
  `localhost` 일 때만 전환을 켠다. 그 밖(허용 호스트, 터널)에서는 다른 플랫폼을 비활성으로 둔다.
  `localhost` 로 열었으면 `http://localhost:<port>/` 로 옮겨도 된다.

## 시험

시험은 `runDir` 을 임시 폴더로 주거나 `enabled: false` 로 끈다. 실제 `~/.forgestead` 에 쓰지 않는다.

- 고친 뒤 `bun test peer` 를 돌린다(이름에 `peer` 가 든 시험 다섯: peers, peers-list, peer-file, peer-routes, peer-proof).
  확인 호출을 고쳤으면 `bun test test/loopback-http.test.ts` 도 돌린다.
- 진짜 제품처럼 증명을 붙여 답하는 가짜 확인 호출은 `test/support/fake-peer.ts` 의 `provingPeer` 다.
  증명 없이 답하는 가짜는 0.1.2 제품이나 행세하는 프로그램 역할이다.
- 시험의 알림 폴더는 `mkdirSync(dir, { mode: 0o700 })` 로 만든다. umask 가 002 인 곳에서 폴더 확인에 걸리지 않게 한다.
- 심는 알림의 pid 는 `process.pid`(살아 있음)나 `0x7fffffff`(어떤 OS 에서도 없음)를 쓴다.
- 링크, 이름 붙은 파이프, 권한 시험은 `process.platform !== 'win32'` 일 때만 돌린다.
- 진짜 서버가 필요하면 `listen(0)` 으로 띄우고 `server.stop(true)` 로 닫는다.
