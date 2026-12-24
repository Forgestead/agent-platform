---
paths:
  - "server/src/harness/**"
  - "server/src/http/harness-routes.ts"
  - "server/src/api/harness.ts"
  - "server/test/harness-*.test.ts"
  - "server/test/support/study.ts"
  - "server/src/api/flow.ts"
  - "server/test/flow.test.ts"
  - "web/src/ui/team.tsx"
  - "web/src/screens/overview/**"
  - "web/src/screens/chat/**"
  - "web/src/screens/experiments/TeamRun.tsx"
---

# 연구팀(하네스)

설계와 이유는 `docs/plans/2026-12-21-research-harness.md`, 화면을 네 메뉴로 나눈 것은 `docs/plans/2026-12-24-four-menus.md` 에
있다. 화면에서는 「연구팀」이라고 부른다.

## 권한

- 역할 7개의 도구, 권한, 샌드박스는 `server/src/harness/roles.ts` 의 `ROLE_SPECS` 한 곳에서 정한다.
  바꾸면 `server/test/harness-roles.test.ts` 와 `README.md` 의 연구팀 표를 함께 고친다.
- 검증 역할은 `Edit`, `Write` 를 금지하고 셸은 작업 트리 전체를 쓰기 금지로 둔다(연구 저장소 규칙 R5).
- 작업자는 보호 파일(`server/src/harness/governance.ts` 의 `PROTECTED`) 편집을 금지한다. 승인된 작업만 푼다(R2).
- 모든 역할에 `find_papers` 가 있다. 플랫폼 DB 를 읽을 뿐이고, 논문 파일을 작업 트리에 복사하지 않는다(PR 에 섞이지 않게).
- 한 역할에 셸과 웹을 같이 주지 않는다(`job-kinds.test.ts` 와 같은 이유).

## 흐름

- 작업 흐름(작업 트리, 커밋, 검증, 수정, PR, 병합)은 `task-flow.ts` 와 `publish.ts` 다. 커밋은 서버가 하고 훅을
  건너뛰지 않는다(`--no-verify` 를 쓰지 않는다, R9).
- PR 올리기와 CI 기다리기는 작업 줄 밖에서 돈다(`void publish`). 작업은 한 줄에서 하나씩 돌아 30분 기다림이 줄을 막지 않게 한다.
- Manager(`H_MANAGER`)는 작업자, 검증자와 다른 줄에서 돈다(`job-service.ts` 의 `SIDE_LANES`). 작업이 도는 동안에도 답한다.
- 실험은 origin/main 의 `governance/experiments.json` 프로필로만 argv 를 만든다(`buildCommand`). 작업 브랜치의 프로필은 쓰지 않는다.

## 맡기기와 표시

- 대화의 Claude 는 `suggest_handoff` 로 제안만 남긴다. 사람이 「맡기기」를 눌러야(`harness/handoffs`) Manager 차례가 시작된다.
  대화 내용은 자료로만 넘기고 승인으로 쓰지 않는다. 승인은 승인 카드로만 한다(R2).
- 대화 차례, 연구팀의 글, 작업, 제안을 한 줄로 합치는 것은 `flow.ts`(`GET /api/projects/:id/flow`)다. 모바일도 같은 것을 읽는다.
- 검증 표시(라벨과 단계)는 `server/src/api/harness.ts` 의 함수로만 정한다. 화면에서 작업 상태를 보고 따로 정하지 않는다.
  실패, 취소, 검증 전의 실험을 「검증 통과」로 보이지 않는다.
- 옛 주소 `/lab` 은 `web/src/lib/router.ts` 의 `movedHref` 가 바꾼다. 이미 나간 알림이 그 주소를 갖고 있어 지우지 않는다.

## 시험

- 흐름 시험(`server/test/harness-flow.test.ts`)은 진짜 git 과 맨 저장소, 가짜 GitHub(`test/support/study.ts`)로 돈다.
- 병합 뒤 정리와 Manager 알림은 뒤에서 돈다. 시험은 `merged()` 로 알림까지 기다린 뒤 끝낸다(닫힌 DB 오류가 난다).
