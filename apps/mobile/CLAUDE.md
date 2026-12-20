# agent-mobile - Claude 작업 가이드

agent-mobile 은 Forgestead 플랫폼들(dev, research, video)을 폰에서 보는 모바일 앱과, 폰을 PC 에 잇는 허브다.
이 문서는 이 저장소에서 작업하는 Claude 와 사람이 먼저 알아야 할 것만 적는다. 쓰는 법은 `README.md` 에 있다.

## 배치

- `hub/`: PC 에서 도는 허브(Bun, Hono). 기기 페어링, 서명 확인, 제품으로 중계. 설계는
  `docs/specs/2026-12-19-device-pairing.md` 에 있다.
- `app/`: Expo 앱(Expo Router, 화면은 `src/app/`, 화면이 아닌 코드는 `src/lib/`). Expo 쪽 지침은 `app/AGENTS.md`.

## 확인 명령

```bash
cd hub && bun install --frozen-lockfile && bun run typecheck && bun run test
cd hub && bun run test test/<파일>.test.ts
cd app && npm ci && npm run typecheck && bun test
```

- 앱의 패키지는 npm(`package-lock.json`)으로 받는다. Expo 패키지는 `npx expo install` 로 SDK 에 맞는 판을 고른다.
- 앱 시험은 `src/lib/` 의 순수 코드만 `bun test` 로 본다. 화면은 기기나 에뮬레이터에서 본다.
- 허브 시험은 `bun run test`(`bun test --no-env-file`)로 돌린다. 맨 `bun test` 는 `.env` 를 먼저 읽는다.
- Bun 은 `hub/.bun-version`(1.3.14)과 맞춘다. CI 는 허브와 앱 시험 모두 그 판으로 돈다.

## 공통 코어

- `@forgestead/agent-core` 는 태그(`github:Forgestead/agent-core#v0.1.3`)로만 받는다. 브랜치, 커밋 해시, 로컬 링크로
  바꾸지 않는다. core 를 이 저장소에서 고치지 않는다. 모자란 것은 허브에서 얇게 감싸고 설계 문서와 PR 에 적는다.
- core 함정을 따른다: 로컬 서버는 core `listen` 으로 띄운다. 기다리는 타이머에 `unref`, `AbortSignal.timeout()` 을
  쓰지 않는다. `.ts` 를 실행하는 스크립트는 `bun --no-env-file` 로 돌린다.

## 결정

- 세 제품은 바꾸지 않는다. 제품은 127.0.0.1 에만 붙고, 밖으로 열리는 문은 허브의 밖 리스너 하나다.
- 리스너가 둘이다. 로컬(core `listen`, 관리 화면과 관리 API)과 밖(`src/http/external-listen.ts`, 기기 API 만).
  밖 리스너가 `Bun.serve` 를 직접 부르는 유일한 곳이다. 관리 API 를 밖 리스너에 붙이지 않는다.
- 이 PC 와 밖은 머리글이 아니라 어느 리스너로 들어왔는지로 나눈다.
- 관리 API 의 상태 변경은 core `checkAccess` 뒤에 `fromPage` 까지 본다(`src/http/local-app.ts`).
- 기기는 Ed25519 공개 키만 맡긴다. 허브는 비밀을 저장하지 않는다. 서명 글과 머리글은 허브
  `hub/src/devices/signature.ts` 와 앱 `app/src/lib/signing.ts` 둘이 글자까지 같아야 한다. 바꾸면 둘 다 고치고
  `FSH1` 의 판을 올린다. `app/test/signing.test.ts` 가 허브로 만든 값과 맞춰 본다.
- 앱의 비밀 열쇠는 `expo-secure-store`(`WHEN_UNLOCKED_THIS_DEVICE_ONLY`)에만 둔다. 무작위 바이트는 `expo-crypto` 로
  만든다(React Native 에는 안전한 `getRandomValues` 가 없다).
- 제품으로 가는 요청은 `src/http/loopback-forward.ts` 의 소켓 클라이언트로만 보낸다. Bun 의 `fetch`, `node:http` 는
  `HTTP_PROXY` 가 있으면 127.0.0.1 로 가는 요청도 프록시로 보낸다(core `loopback-http.ts` 실측).
- 폰에서 막는 경로(`blockedForDevice`)와 넘기는 머리글 목록은 `src/http/proxy.ts` 한 곳이다.
- 확인 답, 작업 시작, 실험 승인, 작업 멈추기는 본인 확인(`app/src/lib/biometric.ts`) 뒤에만 보낸다.
  푸시 글에는 건수만 넣는다(Expo, Apple, Google 을 지난다). 알림 거리와 작업 시작: `docs/specs/2026-12-20-mobile-start-activity.md`
  평문 HTTP 허브 주소는 앱의 `cleartextAllowed` 가 좁힌다. 설계: `docs/specs/2026-12-19-mobile-confirm-push.md`
- 설정 키는 `src/config.ts` 의 `ENV_KEYS` 한 곳이다. `hub/.env.example` 을 함께 고친다.
- 허브 응답 모양은 `hub/src/api/hub.ts` 에 둔다. 앱은 `app/src/lib/hub-client.ts` 에 같은 모양을 따로 적는다
  (앱 묶음이 허브 폴더를 읽지 않게). 하나를 바꾸면 다른 하나도 고친다.

## 시험

- 시험은 메모리 기기 목록(`test/support/hub.ts` 의 `testHub`)과 처리기 직접 호출로 돈다. 포트를 열지 않는다.
  예외는 중계 시험의 가짜 제품(`test/support/fake-product.ts`)으로, 127.0.0.1 의 빈 포트와 임시 알림 폴더를 쓴다.
- 새 기능은 실패하는 시험을 먼저 쓴다.

## 코드 작성

- TypeScript strict, 들여쓰기 2칸, 작은따옴표를 쓴다. 주석, 사용자 메시지, 문서는 한국어, 식별자는 영어로 쓴다.
- 파일이 400줄을 넘으면 책임별로 나눈다.
- 문자열 리터럴이 든 코드는 셸의 sed, heredoc 이 아니라 편집 도구로 쓴다(따옴표와 한글이 깨지지 않게).

## Git

- 브랜치는 `<접두어>/<영문 요약>`(`feature/`, `fix/`, `refactor/`, `docs/`, `test/`, `ci/`, `chore/`)으로 만든다.
  main 에 바로 올리지 않고 PR 로 올린다. force push, rebase 를 하지 않는다.
- 커밋 메시지는 Conventional Commits 를 한국어로 쓴다. 예: `feat(hub): 기기 해제를 더한다`.
- 커밋 메시지에 `Co-Authored-By` 줄과 `Generated with` 줄을 넣지 않는다.
- 커밋 전에 `git status` 로 `.env`, `devices.json`, `logs/` 가 들어가지 않았는지 본다. PR 본문은
  `.github/pull_request_template.md` 의 절을 따른다.

## 이 문서를 고칠 때

`CLAUDE.md` 나 `.claude/rules/` 를 고칠 때는 `.claude/rules/claude-md-rules.md` 의 규칙을 따른다.
