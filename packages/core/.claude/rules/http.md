---
paths:
  - "src/http/**"
  - "test/listen.test.ts"
  - "test/access-control.test.ts"
  - "test/static.test.ts"
  - "test/sse.test.ts"
  - "test/respond.test.ts"
---

# HTTP (`src/http/`)

## 서버 띄우기

서버는 `http/listen.ts` 의 `listen(port, handler)` 로만 띄운다. `Bun.serve` 를 직접 부르지 않는다.

- 127.0.0.1 에만 붙는다.
- 응답 흐름의 `cancel` 이나 요청의 `signal` 안에서 소켓을 바로 닫지 않는다. 손님이 떠날 때 Windows 의 Bun 1.3.14 가
  세그폴트로 죽는다(실측). `setImmediate` 로 미룬다(`loopback-forward.ts`).
- Bun 의 기본 유휴 제한 10초가 조용한 연결을 끊는다. 실측으로 12초는 넘기고 16초에 끊겼다.
  SSE 연결과 오래 걸리는 요청이 끊기므로 `listen` 이 `idleTimeout: 0` 으로 끈다.
- 이것을 잡는 시험은 `test/listen.test.ts` 이고 17초 걸린다. `SLOW_TESTS=1` 일 때만 돌고, CI 는 켠다.
- 포트를 이미 쓰고 있으면 `PortInUseError` 를 던진다. 제품은 포트를 DB 보다 먼저 잡는다.
- 셋째 인자 `{ maxRequestBodySize }` 로 요청 본문 상한을 바꾼다. 없으면 Bun 기본 128MB 이고, 넘으면 처리기에 오지 않고 413 이다.
  양의 정수가 아니면 포트를 잡기 전에 `RangeError` 다. 제품 진입점은 `boot/startup.ts` 의 `listenOrExit` 로 부른다.

## 오류 응답

`http/respond.ts` 의 `errorResponse` 가 오류를 `{ ok: false, result }`(`api/errors.ts` 의 `ErrorBody`)로 바꾼다.
400(`InputError`, `ParamError`), 404, 409, 413 은 글을 그대로, 그 밖은 500 고정 글이고 원문과 스택은 로그에만 남긴다.
제품 오류는 `classify` 로 고르며, 500 이상을 고르면 글을 숨긴다.

## 접근 보호

`http/access-control.ts` 의 `checkAccess(req, rules)` 를 라우터 앞에서 부른다. Hono 미들웨어로 옮기지 않는다.
경로 표기(`/api;x/...`, `/%61pi/...`)와 무관하게 모든 요청이 지나가게 하려는 것이다.

- 허용 목록은 `accessConfig(originsCsv, hostsCsv)` 로 만든다. 제품은 자기 설정 키의 값을 넘긴다.
- Host 확인: 모든 요청. 루프백, 허용 호스트, 허용 오리진의 호스트가 아니면 403. DNS rebinding 을 막는다.
- Origin 확인: GET, HEAD, OPTIONS 가 아닌 요청. 루프백이거나 허용 오리진이어야 한다.
  Origin 이 없는 요청(curl)은 통과한다. 그것도 막아야 하는 라우트만 `fromPage(req)` 를 본다.

## 요청 값

요청 값은 `http/params.ts` 의 `Params` 로 읽는다. 빠진 필수 값과 잘못된 숫자는 `ParamError`(400)다.
경로의 id 는 `pathId` 로 읽는다. 받을 수 없는 입력은 `platform/input-error.ts` 의 `InputError` 를 던진다.

## SSE

`http/sse.ts` 의 `sseResponse(open)` 를 쓴다. 20초마다 ping 을 보내고, 밀린 것이 5,000건을 넘으면 끊는다.
작업 줄의 구독은 `JobEvents.subscribe` 를 `open` 안에서 부르고, 돌려받은 해지 함수를 정리 함수로 돌려준다.

## 정적 파일

- `http/static.ts` 의 `serveStatic` 은 링크를 푼 실제 경로로 폴더 안인지 다시 확인한다.
- `resolveInside` 는 경로 글자만 본다. 다른 곳에서 쓸 때도 실제 경로 확인을 함께 넣는다.
- 실행 파일에 넣은 화면은 `registerEmbeddedStatic` 으로 등록하고 `serveEmbedded` 로 내준다.
