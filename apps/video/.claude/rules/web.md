---
paths:
  - "web/**"
name: web
description: >-
  Video Agent 화면 앱(web/, React/Vite)을 고칠 때 지키는 규칙: 자료 읽기, 검토 막대, 차트 색.
---

# 화면 앱 규칙

## 구성

- 화면 앱은 React 19 와 Vite 이고, 빌드 결과는 `server/static/app` 에 놓인다(`base` 는 `/app/`).
- 기본 꼴(카드, 단추, 칩)은 `packages/ui` 의 `base.css` 에 있고, `src/styles/ui.css` 는 색 토큰과 영상의 꼴이다.
  이 제품에만 있는 모양은 `src/styles/video.css` 에 둔다.
- 서버 응답 타입은 `@api/types.ts`, `@api/stage-data.ts`, `@api/peers.ts` 에서 가져온다. 화면에서 같은 타입을 다시
  정의하지 않는다.
- 화면의 타입 검사, 시험, 빌드, 개발 서버 전에 `server/` 에서 `bun install` 을 먼저 한다.
  `@api/peers.ts` 가 core 파일(`server/node_modules/@forgestead/agent-core/`)을 다시 내보내기 때문이다.
- 상단바의 탭은 어느 화면에서나 프로젝트 목록, 작업 보드, 채널이고, 설정은 오른쪽 톱니바퀴(`packages/ui` 의 `settings/`)다. 「작업 보드」는 프로젝트 안에서 켜지고, 밖에서 누르면 마지막에 보던 프로젝트 화면을 연다(`src/lib/work-board.ts`). 프로젝트마다 달라지는 것(이름, 단계, 설정)은
  `src/shell/ProjectHead.tsx` 에 둔다.
- 단계의 상태와 글은 `server/src/api/flow.ts` 한 곳에서 정하고 보드 카드와 프로젝트 화면이 함께 쓴다. 잠금과 그 이유는 서버가 준
  `ProjectSummary.locks`(`server/src/project/progress.ts`)를 그대로 쓴다. 만든 것이 있는 단계는 잠그지 않는다.
- 위 막대에 부품을 더하면 360~1600px 를 1px 간격으로 훑어 넘침 0 을 본다. 넘침은
  `scrollWidth <= documentElement.clientWidth` 로 잰다.
  - 페이지 세로 스크롤바(앱 10px)가 없는 조건과 있는 조건을 둘 다 본다. 미디어 쿼리 폭은 스크롤바를 포함한다.
    Playwright 는 기본으로 스크롤바를 숨기므로 있는 조건은 `ignoreDefaultArgs: ['--hide-scrollbars']` 로 띄운다.
  - 작업 줄 한가함, 바쁨, 멈춤(대기 두 자리, 세 자리), 80자 이름, 연결 끊김 칩, 보드, 없는 프로젝트를 본다.
  - 폭별 규칙은 `src/styles/video.css` 에 있다.
- Alt 단축키는 `src/shell/shortcuts.ts` 의 `altShortcutKey` 로만 판별하고(dev, research 와 같은 규칙), 단축키를
  실행할 때만 `preventDefault` 한다. macOS 는 Option 이고, 입력 칸 안에서는 글자 입력이 우선이다.

## 자료 읽기

- 유튜브 연결 상태는 `src/lib/youtube.ts` 의 `useYouTube` 로만 읽는다. 끊긴 것은 서버가 알아내 기록 알림(`youtube`)으로 알린다.
- 서버 자료는 `useLoad(key, load, refreshOn)`(`src/lib/use-load.ts`)로 읽고, `refreshOn` 으로 실시간 알림을 받아
  다시 읽는다. 주기적으로 묻지 않는다.
- 실시간 연결은 `src/lib/events.ts` 의 하나만 쓴다. 새 `EventSource` 를 만들지 않는다.
- API 호출은 `src/lib/api.ts` 의 `api` 로만 한다. 실패는 `toastError` 로 서버의 `result` 글을 보여 준다.
- 브라우저 저장소는 `src/lib/storage.ts` 의 `readText`, `writeText` 로만 쓰고, 열쇠는 그 파일의 `KEYS` 에 둔다.
- 작업 끝 알림(토스트, 탭 제목의 `(N)`)은 `src/shell/JobAlerts.tsx` 한 곳이 낸다(판단은 `src/lib/job-done.ts`).
  화면마다 작업 끝 토스트를 따로 띄우지 않는다.
- 클립보드는 `src/lib/clipboard.ts` 의 `copyText` 로 쓴다. 단계 문서는 `MdView` 로 그리고 HTML 로 넣지 않는다.
- 상단바, 화면, 활동 서랍, 채팅은 `src/ui/Guard.tsx` 로 따로 감싼다. 새 큰 영역도 감싸 한 곳의 오류가 앱을 내리지 않게 한다.

## 채팅 패널

- `src/chat/ChatPanel.tsx` 하나다. 화면을 가리지 않는 패널이라 `dialog` 로 바꾸지 않는다(결과를 보며 시킨다).
- 보고 있는 화면(`screen`)을 글과 함께 보낸다. 서버가 「3번째 장면」이 무엇인지 그것으로 가린다.
- 위 막대에 단추를 더하지 않는다(폭이 모자란다). 여는 자리는 오른쪽 아래 단추와 Alt+C 다.

## 검토 막대

- 승인, 피드백, 다시 만들기 버튼은 `StageView.actions` 의 거절 이유가 있으면 끄고, 그 이유를 `title` 로 보인다.
  화면에서 단계 전이를 따로 판단하지 않는다.
- 항목 코멘트 키는 서버 `src/stage/diff.ts` 의 항목 키와 같게 쓴다(`section:<id>` 등).
- 코멘트와 전체 피드백 초안은 판 id 별로 `sessionStorage` 에 둔다(`KEYS.reviewPrefix`, `KEYS.reviewTextPrefix`).

## 차트

- 차트를 고치기 전에 dataviz skill 을 읽는다.
- 범주 색은 `--series-1` 부터 `--series-8` 을 정해진 순서로 쓴다. 8개를 넘으면 새 색을 만들지 않고 한 색으로
  그린다(`seriesColor`).
- 색은 순위가 아니라 대상에 붙인다. 장면 종류 색은 `SHOT_TYPES` 의 순서로 고정한다.
- 글자는 계열 색으로 칠하지 않는다. 넘침 같은 상태는 상태색에 아이콘과 글을 함께 단다.
- 막대와 띠에는 마우스와 키보드 초점 모두에서 설명(`tipHandlers`)을 단다.
