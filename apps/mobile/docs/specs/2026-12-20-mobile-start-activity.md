# 폰에서 작업 시작, research 와 video 의 작업 알림

> 2026-12-22: 전용 앱(Expo)을 버리고 웹앱으로 바꿨다. 앱, Expo 푸시, 평문 HTTP 접속에 관한 내용은 지난 기록이다.
> 지금의 설계는 `2026-12-22-phone-web-app.md` 에 있다.

모바일 보드 「Expo 모바일 앱」의 셋째 단계 설계다(2026-12-20). 확인 대기와 푸시(`2026-12-19-mobile-confirm-push.md`) 위에
얹는다. 세 제품은 고치지 않고, 제품 화면이 이미 쓰는 API 를 허브 중계로 부른다.

## 알림(허브)

허브의 감시(`hub/src/push/watcher.ts`)가 제품마다 알릴 거리를 읽는다. 알릴 거리는 (id, 상태) 쌍이고, 제품마다 따로
기억한다. 제품이 처음 보이면(허브를 띄운 뒤, 알림을 켠 기기가 생긴 뒤, 제품이 다시 뜬 뒤가 아니라 처음 읽은 때) 그 목록은
기준으로만 삼는다. 제품이 꺼져 읽지 못하면 그 제품의 기억은 그대로 둔다.

| 제품 | 읽는 곳 | 알릴 거리 |
|---|---|---|
| dev | `GET /api/agent/overview?limit=50` | 확인 대기 세션(설계, 변경, 병합). 앞 단계와 같다 |
| research | `GET /api/projects`, 프로젝트마다(id 큰 것부터 30개) `GET /api/projects/:id/jobs?limit=20` | 끝난 작업(`DONE`, `FAILED`). `EXP_PLAN` 의 `DONE` 은 「실험 계획 승인」 |
| video | `GET /api/jobs?limit=50` | 끝난 작업. `PLAN`, `SCRIPT`, `SCENES`, `REVISE` 의 `DONE` 은 「판 승인」 |

- 알리지 않는 것: 중단(`ABORTED`, 사람이 한 일), 줄에 있거나 도는 작업, research 대화(`CHAT`, `CHAT_RUN`, 화면에서
  주고받는 일).
- 글은 제품마다 한 통이고 종류별 건수만 적는다. 예: 제목 「Research Agent」, 본문 「확인할 일이 생겼습니다(실험 계획 승인
  1건). 작업이 끝났습니다(완료 2건).」 작업 제목은 Expo, Apple, Google 을 지나므로 넣지 않는다.
- `data`: dev 는 `{ screen: 'confirm' }`, research, video 는 `{ screen: 'activity', platform }`(허브 `PushData`).
- 읽는 요청은 중계와 같은 소켓 클라이언트(`readProductJson`, `src/push/product-read.ts`)로 127.0.0.1 에 보낸다.

## 작업 보기(앱, research 와 video)

- 화면: `app/src/app/activity.tsx?platform=research|video`. 첫 화면의 「작업 보기」나 알림으로 연다. 계산은
  `app/src/lib/activity.ts` 의 순수 함수다.
- research: 프로젝트 목록 뒤 프로젝트마다(id 큰 것부터 10개) 최근 작업 10개와 실험 목록을 읽는다. video: 프로젝트
  목록과 전체 작업 목록 둘.
- 줄: 도는 작업을 먼저, 그다음 끝난 시각이 최근인 순으로 50개. 실패면 오류 글, video 의 판을 만든 작업이 끝났으면
  「PC 화면에서 판을 보고 승인하거나 피드백하세요」.
- research 의 승인 대기 실험(`PLANNED`)은 폰에서 승인한다: 확인 창, 본인 확인 뒤 `POST /api/experiments/:id/approve`.
  승인하면 PC 의 샌드박스에서 실행이 바로 시작된다(research 가 실행을 거부하는 OS 면 그 이유가 그대로 온다).
- video 의 판 승인은 판(기획, 대본, 장면표)을 읽고 해야 하므로 폰에서 하지 않는다.
- 줄에 있거나 도는 작업은 「멈추기」(확인 창, 본인 확인 뒤 `POST /api/jobs/:id/abort`). 두 제품 다 `aborted` 로 답한다.

## 작업 시작(앱, dev)

- 화면: `app/src/app/start.tsx`(루틴, 대상 프로젝트), `app/src/app/issues.tsx?project=owner/repo`(열린 이슈). 계산은
  `app/src/lib/dev-start.ts`. dev 화면과 같은 API, 같은 폼 본문이다.

| 할 일 | 읽기 | 보내기 |
|---|---|---|
| 루틴 즉시 실행 | `GET /api/routines` | `POST /api/routines/run` `id=N` |
| 이슈 시작 | `GET /api/issues-projects`, `GET /api/issues-list?project=` | `POST /api/issues-start` `project=…&number=N` |

- 시작 버튼 규칙은 dev 화면의 `issueAction` 과 같다: 세션이 돌거나 끝난 이슈(`DONE`), 처리하지 않는 작성자의 이슈는
  버튼이 없고, 지난 세션이 있으면 「다시 시작」, 보관된 저장소는 잠근다. 확인 글은 `startConfirm` 과 같은 내용이다.
- 폰은 대상 프로젝트만 보여 주므로, 대상에 추가되는 시작(대상 밖 저장소)은 폰에서 일어나지 않는다.
- 보내기 전에 본인 확인을 한다. 결과는 dev 가 돌려준 `{ ok, result }` 의 글을 그대로 보인다.

## 남은 것

- 「짧은 요청」(폰에서 질의나 이슈 등록)과 사용량 보기는 보드 범위에 있지만 이번에 하지 않았다.
- 실기기 확인(개발 빌드, `eas init` 의 projectId, iOS 푸시 키)은 사람이 한다.
