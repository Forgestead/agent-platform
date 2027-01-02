# 통합 틀 - Claude 작업 가이드

플랫폼(개발, 연구, 영상)을 켜고 지켜보며 주소 하나로 이어 주는 틀이다. 쓰는 법은 `README.md` 에 있다.

## 배치

- `server/src/platforms/`: 켜고 끄고 지켜보기(`supervisor.ts`), 설치된 것 찾기(`programs.ts`), 릴리스에서 받아
  설치하고 올리기(`releases.ts`, `installer.ts`, `install-files.ts`)
- `server/src/http/`: 접근 확인과 API(`app.ts`), 플랫폼으로 넘기기(`gateway.ts`), 문서에 메뉴 끼우기(`pages.ts`)
- `server/src/agents/`: 에이전트와 팀의 저장, 에이전트가 고를 스킬과 MCP 목록
- `web/src/rail/`: 왼쪽 메뉴. 틀과 플랫폼의 화면에 같은 묶음(`/app/rail.js`)이 들어간다
- `server/src/mobile/`: 모바일 연동(문서와 코드에서 허브라고도 부른다). 폰 등록과 서명 확인, 본인 확인, 중계, 웹 푸시
- `phone/`: 폰 웹앱(홈 화면에 추가해 쓴다). 빌드 결과는 `server/static/phone/`. 설계는 `docs/specs/` 에 있다
- 플랫폼과 주고받는 모양과 화면 주소 규칙은 `packages/contract` 에 있다

## 확인 명령

```bash
cd apps/platform/server && bun run typecheck && bun run lint && bun run test
cd apps/platform/web && bun run typecheck && bun run lint && bun run test && bun run build
cd apps/platform/phone && bun run typecheck && bun run lint && bun run test && bun run build
cd apps/platform/server && bun run build && ./dist/agent-platform --check   # 실행 파일. 두 화면을 먼저 빌드한다
```

폰 웹앱은 「모바일」의 주소를 `http://localhost:8801` 로 저장하면 이 PC 의 Chromium 에서 등록부터 눌러 볼 수 있다(패스키는 DevTools 의
가상 인증기).

사람이 쓰는 플랫폼을 이어받지 않게, 확인할 때는 임시 `AGENT_PLATFORM_HOME` 과 `FORGESTEAD_RUN_DIR` 로 띄운다.

## 결정

- 플랫폼의 코드를 가져오지 않는다. 떠 있는지는 알림 파일과 확인 호출(core `findPlatform`)로, 상태는 약속한 주소로만 안다.
- 플랫폼은 자기가 `/` 에 있는 줄 안다. 앞부분은 틀이 떼고 붙이고, 화면 코드는 `@forgestead/contract/base.ts` 의 `appUrl` 을 쓴다.
- 접근 확인(core `checkAccess`)을 지난 요청만 넘긴다. Origin 이 없던 요청에 Origin 을 붙이지 않는다. 플랫폼은 그것으로 화면이 아닌
  도구의 요청을 막는다.
- 플랫폼마다 스위치는 활성화 하나다(`Supervisor.setEnabled`). 켜기와 틀을 켤 때 함께 켜기를 따로 두지 않는다. 플랫폼이 스스로 꺼진 것(종료
  코드 0)은 활성화를 바꾸지 않는다. PC 를 끌 때도 0 으로 끝나 다음에 켜지지 않게 된다.
- 알림은 `src/notices.ts` 한 곳이 모은다. 일의 알림은 플랫폼이 자기 기록에서 만들고, 플랫폼 자체의 일(활성화, 설치, 업데이트,
  비정상 종료)은 틀이 `<틀 홈>/notices.json` 에 남긴다. 꺼진 플랫폼은 마지막으로 받은 알림, 아이콘, 색을 보인다.
- 플랫폼에 딸리지 않은 것(테마, Claude Code 상태, 사용량, 버전, 알림)은 틀의 화면에 둔다. 플랫폼은 통합 틀 안에서 그것을 그리지 않는다.
- Claude Code 상태(`server/src/claude.ts`)는 `claude auth status` 로만 본다. 인증 파일이나 키체인을 읽지 않고, 이메일은 화면에 넘기지 않는다.
- 설정은 기본, 플랫폼, 에이전트, 하네스 탭으로 나누고 열린 탭은 주소의 `#platforms` 처럼 남긴다. 플랫폼의 설치와 활성화는 「플랫폼」에 있고
  왼쪽 메뉴에 따로 두지 않는다. 옛 주소 `/platforms` 는 `/settings#platforms` 로 보낸다.
- 설정의 네 탭은 폭, 머리, 여백이 같다. `web/src/styles/settings.css` 한 곳에서 정하고 탭의 CSS 에서 다시 정하지 않는다. 탭의 첫 줄은 `.set-bar` 다.
- 플랫폼 탭은 Forgestead 에 연결된 플랫폼(위)과 설치할 수 있는 플랫폼(아래)이다. 검색은 아래에 있는 것만 찾는다. 설명과 제거는 가운데 창에 있다.
  켜진 적이 없는 플랫폼은 소개서를 주지 못하므로 소개, 아이콘, 색은 `packages/contract/src/catalog.ts` 에서 읽는다. 플랫폼을 더하면 여기에도
  적는다(`tests/catalog.test.ts` 가 소개서와 견준다). 아직 나오지 않은 플랫폼은 같은 파일의 `PLANNED` 에
  적고, 누를 수 없는 카드로 보인다. 개발을 시작한 것만 「개발 중」이고 나머지는 「공개 예정」이다.
- 켜고 끄는 API 는 화면에서 온 요청만 받는다. 플랫폼 안에서 도는 Claude 가 다른 플랫폼을 끄지 못하게 하려는 것이다.
- 한 번도 뜨지 못한 플랫폼은 다시 띄우지 않는다. 떠 있다가 죽은 것만 간격을 늘려 다시 띄운다.
- 자동 진행의 배분(`server/src/pace/`)은 플랫폼에 시키지 않고 알림 폴더의 `pace.json` 에 적기만 한다. 플랫폼은 새 자동 작업 앞에서 그것을
  보고 스스로 쉰다(core `auto/pace.ts`). 사람이 시킨 작업과 이미 시작한 작업에는 걸지 않는다. 틀이 꺼지면 막지 않는다. HTTP 로 보내지
  않는다: 플랫폼의 상태를 바꾸는 요청은 화면에서 온 것만 받는다. 따르는 플랫폼은 상태에 `hold` 를 낸다(없으면 옛 버전).
- 에이전트와 팀(`server/src/agents/`, 화면 `web/src/screens/Agents.tsx`)은 틀이 관리하고 `<틀 홈>/agents.json` 에 둔다. 플랫폼에는 배분처럼
  알림 폴더의 `agents.json` 에 적기만 하고(core `team/file.ts` 의 `readTeams` 로 읽는다), 어느 팀을 쓸지는 플랫폼이 정한다. 아직 읽는 플랫폼이 없다.
- 기본 에이전트는 core `team/builtin.ts` 에 있고 수정하지 못한다(복제해서 쓴다). 처음 넣어 주는 팀은 사용자의 것이라 수정하고 삭제한다.
  리더의 성격은 에이전트가 아니라 팀에 둔다. 검증 에이전트는 리더가 되지 못한다: 일을 나눈 에이전트가 검증하면 독립된 검증이 아니다.
- 에이전트 탭은 팀이 놓인 공간(위, `web/src/screens/Space.tsx`)과 에이전트 목록(아래, `Dock.tsx`)이고 설정은 가운데 창(`web/src/ui/modal.tsx`)으로
  연다. 공간은 끌어서 이동하고 휠과 두 손가락으로 확대한다(`web/src/lib/use-camera.ts`). 끌기는 포인터로 직접 처리한다(`use-grab.ts`).
  에이전트의 모습은 분야의 색, 선 아이콘, 무늬다(`web/src/ui/orb.tsx`). 얼굴 그림은 유치해 보여 쓰지 않는다.
- 구역은 팀을 목적별로 모아 보는 것이고 기능은 없다. 플랫폼별 칸이 아니며 플랫폼에 전달하지 않는다. 구역의 크기는 저장하지 않고 안의 팀에서
  구한다. 자리를 정하는 규칙(자동 정렬, 비키기)은 모두 `web/src/lib/team-layout.ts` 에 있다. 하나라도 옮기면 나머지의 보이던 자리도 적는다.
- 에이전트의 스킬과 MCP 는 이름만 저장한다. 고를 목록은 소개서에 `harness` 를 적은 플랫폼의 `/api/shell/harness` 에서 읽는다. 이름과 설명만
  받고 본문, 주소, 명령은 받지 않는다(비밀이 들어 있을 수 있다). 「하네스」 탭은 아직 비어 있다.
- 하루 사용량은 구독의 7일 비율이 그날 늘어난 만큼이다(`usage-day.json`). 계정 전체의 값이라 플랫폼별로 나눌 수 없다. 사용량을 모르면
  사용량으로는 막지 않는다.
- 상태는 화면이 몇 초마다 읽는다. SSE 를 쓰지 않는다. 주소가 하나라 브라우저의 출처당 연결 상한(6개)을 플랫폼 화면과 나눠 쓴다.
- 답을 흘리는 중에는 요청의 신호로 중계를 끊지 않는다. Bun 이 버린 흐름에 오류를 내면 틀이 죽는다(Bun 1.3.14 실측).

## 설치와 업데이트의 결정

- 설치하는 폴더(`Config.platformsDir`)를 `~/.forgestead` 안에 두지 않는다. 플랫폼의 Claude 세션은 그 안을 읽지 못해, 플랫폼 홈 안의
  저장소 사본과 프로젝트에서 도는 작업이 모두 자기 폴더를 못 읽는다.
- 받는 곳은 이 저장소의 릴리스(`<플랫폼>-v<판>`)뿐이다. 릴리스에 적힌 크기와 sha256 이 맞는 파일만 쓴다.
- 토큰은 api.github.com 에만 보낸다. 파일이 있는 다른 호스트로 넘어갈 때 빼고, 플랫폼의 환경에도 넣지 않는다.
- 받은 것은 임시 홈에서 `--check` 를 지나야 제자리에 놓는다. 그때까지 쓰던 판은 그대로 돈다.
- 켜고 끄기와 바꾸기는 `Supervisor` 의 같은 줄에 선다(`replace`). 바꾼 뒤 켜지지 않으면 앞의 실행 파일과 DB 를 되돌린다.
- 플랫폼의 포인트 색은 소개서의 `accent` 다. 왼쪽 메뉴와 플랫폼 아이콘에만 쓰고, 틀의 화면은 틀의 색, 틀의 메뉴 칸은 무채색으로 둔다.
  상태(성공, 경고, 오류)를 이 색으로 나타내지 않는다. 폰의 색은 `phone/src/styles/theme.css` 의 `data-platform`, `data-tint` 다.
- 홈의 「프로젝트」는 상태의 `projects` 를 그대로 그린다. 무엇이 프로젝트이고 단계가 몇 개인지는 플랫폼이 정한다: 연구, 이슈가 열린
  저장소와 최근에 쓴 코드 폴더(개발의 workspace), 끝나지 않은 영상. 틀에 단계 이름을 적지 않는다. 이 칸을 모르는 옛 판만 있으면 보이지 않는다.
- 홈 카드의 바로 가기는 소개서의 `shortcuts`(네 개까지)다. 틀에 플랫폼의 화면 이름을 적지 않는다. 없는 옛 판은 칸을 비운다.
- 전체 검색(`server/src/search.ts`)은 검색어를 켜진 플랫폼에 보내고 받은 것을 나눠 보이기만 한다. 무엇을 찾고 어느 화면으로 보낼지는
  플랫폼의 `src/shell/search.ts` 가, 맞추고 줄 세우는 규칙은 `packages/contract` 의 `build-search.ts` 가 정한다. 결과의 주소는 열었을 때
  그 기록이 보이는 것만 준다(대화 화면이 최근 것만 보이면 검색도 그만큼만).
- 플랫폼 사이 보내기는 틀이 받을 곳만 알려 준다(`server/src/receivers.ts`). 내용은 보내는 화면이 받는 플랫폼의 `/api/shell/receive` 로
  바로 보낸다. 무엇을 받는지는 소개서의 `receives` 에, 받아서 무엇을 할지는 받는 플랫폼에 있다.
- 제거는 실행 파일만 지운다. 플랫폼의 기록을 지우는 길을 화면에 두지 않는다.
- 틀은 자기 실행 파일을 바꾸지 않는다. 새 판이 나왔다고 알리기만 한다.
- `src/reflect-metadata.ts` 를 `main.ts` 의 첫 줄에서 빼지 않는다. 소스에서는 되고 실행 파일만 죽는다.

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
- 무엇을 어떤 글로 알릴지는 플랫폼이 상태(`turns`, `notices` 의 `push`, `pushKind`)로 정한다(`mobile/push/status-source.ts`). 틀은
  플랫폼의 다른 API 를 읽지 않는다. 기다리는 일은 한 번만 보내고 재촉하지 않는다. 작업은 큰 것의 끝과 실패만 보낸다(2027-01-01). 보내지
  않는 작업에도 `pushKind` 는 준다. 통합 화면이 끝난 작업을 세는 데 쓴다.
- 푸시 글에는 할 일과 알림의 제목을 넣는다(2026-12-25 에 건수만에서 바꿨다). 내용은 기기의 열쇠로 암호화해 Apple, Google 은 읽지 못한다.
  알림 아이콘은 플랫폼 색의 `phone/public/notice-<플랫폼>.png` 다. iOS 는 앱 아이콘만 보이므로 제목 앞에 색 동그라미를 붙인다.
- 알림 하나를 누르면 그 일의 화면이 열린다. 틀은 PC 화면 주소를 그대로 담아 보내고(`#/<플랫폼>/open/<id>/<주소>`), 폰의 `lib/open.ts` 가
  폰 화면으로 바꾼다. 폰에 화면을 더하면 거기에 짝을 더한다.
- 화면이 스스로 보내는 상태 변경 요청은 `hub.ask` 로 보낸다. 링크를 열기만 했는데 본인 확인 창이 뜨지 않게 한다.
- 폰의 홈과 설정이 쓰는 사용량, 버전, 확인할 일의 수는 `GET /device/overview` 하나로 받는다(`mobile/overview.ts`, 약속한 상태만 읽는다).
  어느 플랫폼이 켜져 있든 같은 모양이어야 하는 것은 플랫폼 API 가 아니라 여기에 더한다.
- 응답 모양은 `server/src/api/mobile.ts` 한 곳이다. 플랫폼의 응답은 쓰는 칸만 `phone/src/lib/{dev,research,video}.ts` 에 적는다.
  dev 의 POST 는 폼(`hub.form`), research 와 video 는 JSON(`hub.act`)이다.

## 한계

플랫폼들이 한 출처를 쓰므로 브라우저 저장소와 권한을 나눠 쓴다. 한 플랫폼 화면의 스크립트는 다른 플랫폼의 API 를 부를 수 있다.
사람이 만든 HTML 이나 SVG 를 그대로 내주는 자리에는 CSP `sandbox` 를 건다.
