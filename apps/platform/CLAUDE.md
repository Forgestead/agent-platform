# 통합 틀 - Claude 작업 가이드

플랫폼(개발, 연구, 영상)을 켜고 지켜보며 주소 하나로 이어 주는 틀이다. 쓰는 법은 `README.md` 에 있다.

## 배치

- `server/src/platforms/`: 켜고 끄고 지켜보기(`supervisor.ts`), 설치된 것 찾기(`programs.ts`)
- `server/src/http/`: 접근 확인과 API(`app.ts`), 플랫폼으로 넘기기(`gateway.ts`), 문서에 메뉴 끼우기(`pages.ts`)
- `web/src/rail/`: 왼쪽 메뉴. 틀과 플랫폼의 화면에 같은 묶음(`/app/rail.js`)이 들어간다
- `server/src/mobile/`: 모바일 연동(문서와 코드에서 허브라고도 부른다). 폰 등록과 서명 확인, 본인 확인, 중계, 웹 푸시
- `phone/`: 폰 웹앱(홈 화면에 추가해 쓴다). 빌드 결과는 `server/static/phone/`. 설계는 `docs/specs/` 에 있다
- 플랫폼과 주고받는 모양과 화면 주소 규칙은 `packages/contract` 에 있다

## 확인 명령

```bash
cd apps/platform/server && bun run typecheck && bun run lint && bun run test
cd apps/platform/web && bun run typecheck && bun run lint && bun run test && bun run build
cd apps/platform/phone && bun run typecheck && bun run lint && bun run test && bun run build
```

폰 웹앱은 「모바일」의 주소를 `http://localhost:8801` 로 저장하면 이 PC 의 Chromium 에서 등록부터 눌러 볼 수 있다(패스키는 DevTools 의
가상 인증기).

사람이 쓰는 플랫폼을 이어받지 않게, 확인할 때는 임시 `AGENT_PLATFORM_HOME` 과 `FORGESTEAD_RUN_DIR` 로 띄운다.

## 결정

- 플랫폼의 코드를 가져오지 않는다. 떠 있는지는 알림 파일과 확인 호출(core `findPlatform`)로, 상태는 약속한 주소로만 안다.
- 플랫폼은 자기가 `/` 에 있는 줄 안다. 앞부분은 틀이 떼고 붙이고, 화면 코드는 `@forgestead/contract/base.ts` 의 `appUrl` 을 쓴다.
- 접근 확인(core `checkAccess`)을 지난 요청만 넘긴다. Origin 이 없던 요청에 Origin 을 붙이지 않는다. 플랫폼은 그것으로 화면이 아닌
  도구의 요청을 막는다.
- 켜고 끄는 API 는 화면에서 온 요청만 받는다. 플랫폼 안에서 도는 Claude 가 다른 플랫폼을 끄지 못하게 하려는 것이다.
- 한 번도 뜨지 못한 플랫폼은 다시 띄우지 않는다. 떠 있다가 죽은 것만 간격을 늘려 다시 띄운다.
- 상태는 화면이 몇 초마다 읽는다. SSE 를 쓰지 않는다. 주소가 하나라 브라우저의 출처당 연결 상한(6개)을 플랫폼 화면과 나눠 쓴다.
- 답을 흘리는 중에는 요청의 신호로 중계를 끊지 않는다. Bun 이 버린 흐름에 오류를 내면 틀이 죽는다(Bun 1.3.14 실측).

## 모바일 연동의 결정

- 문이 둘이다. 틀의 화면과 관리 API(`/api/mobile`)는 8700, 폰의 웹앱과 기기 API(`/device/…`)는 8801. 관리 API 를 폰의 문에 붙이지
  않는다. 이 PC 와 밖은 머리글이 아니라 어느 문으로 들어왔는지로 나눈다.
- 둘 다 127.0.0.1 에만 붙는다. 밖으로는 `tailscale serve` 가 HTTPS 로 폰의 문만 잇는다. 인터넷에 여는 `funnel` 은 쓰지 않는다.
- 폰에서 막을 요청은 플랫폼의 소개서(`phone`)가 정한다. 소개서를 읽지 못하면 넘기지 않는다. 틀에 플랫폼별 목록을 두지 않는다.
- 중계는 틀이 기억하는 포트를 쓰지 않고 그때마다 플랫폼을 다시 확인한다(`mobile/peers.ts`).
- 폰은 Ed25519 공개 키와 패스키 공개 키만 맡긴다. 틀이 저장하는 비밀은 웹 푸시 열쇠(`<홈>/mobile/vapid.json`) 하나다.
- 서명할 글은 `server/src/mobile/devices/signature.ts` 와 `phone/src/lib/signing.ts` 가 글자까지 같아야 한다. 바꾸면 둘 다 고치고
  `FSH1` 의 판을 올린다. `phone/test/hub.test.ts` 가 맞춰 본다.
- 폰의 비밀 열쇠는 꺼낼 수 없는 WebCrypto 열쇠로 만들어 IndexedDB 에만 둔다.
- 폰이 상태를 바꾸는 요청은 틀이 본인 확인을 요구한다(428). 화면에서만 묻는 확인으로 바꾸지 않는다.
- 푸시 글에는 건수만 넣는다(Apple, Google 을 지나고 잠금 화면에 보인다).
- 응답 모양은 `server/src/api/mobile.ts` 한 곳이다. 플랫폼의 응답은 쓰는 칸만 `phone/src/lib/{dev,research,video}.ts` 에 적는다.
  dev 의 POST 는 폼(`hub.form`), research 와 video 는 JSON(`hub.act`)이다.

## 한계

플랫폼들이 한 출처를 쓰므로 브라우저 저장소와 권한을 나눠 쓴다. 한 플랫폼 화면의 스크립트는 다른 플랫폼의 API 를 부를 수 있다.
사람이 만든 HTML 이나 SVG 를 그대로 내주는 자리에는 CSP `sandbox` 를 건다.
