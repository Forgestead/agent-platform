---
paths:
  - "server/src/harness/**"
  - "server/src/http/harness-routes.ts"
  - "server/src/api/harness.ts"
  - "server/test/harness-*.test.ts"
  - "server/test/support/study.ts"
  - "web/src/screens/lab/**"
---

# 연구실(하네스)

설계와 이유는 `docs/plans/2026-12-21-research-harness.md` 에 있다.

## 권한

- 역할 7개의 도구, 권한, 샌드박스는 `server/src/harness/roles.ts` 의 `ROLE_SPECS` 한 곳에서 정한다.
  바꾸면 `server/test/harness-roles.test.ts` 와 `README.md` 의 연구실 표를 함께 고친다.
- 검증 역할은 `Edit`, `Write` 를 금지하고 셸은 작업 트리 전체를 쓰기 금지로 둔다(연구 저장소 규칙 R5).
- 작업자는 보호 파일(`server/src/harness/governance.ts` 의 `PROTECTED`) 편집을 금지한다. 승인된 작업만 푼다(R2).
- 한 역할에 셸과 웹을 같이 주지 않는다(`job-kinds.test.ts` 와 같은 이유).

## 흐름

- 작업 흐름(작업 트리, 커밋, 검증, 수정, PR, 병합)은 `task-flow.ts` 와 `publish.ts` 다. 커밋은 서버가 하고 훅을
  건너뛰지 않는다(`--no-verify` 를 쓰지 않는다, R9).
- PR 올리기와 CI 기다리기는 작업 줄 밖에서 돈다(`void publish`). 작업은 한 줄에서 하나씩 돌아 30분 기다림이 줄을 막지 않게 한다.
- Manager(`H_MANAGER`)는 작업자, 검증자와 다른 줄에서 돈다(`job-service.ts` 의 `SIDE_LANES`). 작업이 도는 동안에도 답한다.
- 실험은 origin/main 의 `governance/experiments.json` 프로필로만 argv 를 만든다(`buildCommand`). 작업 브랜치의 프로필은 쓰지 않는다.

## 시험

- 흐름 시험(`server/test/harness-flow.test.ts`)은 진짜 git 과 맨 저장소, 가짜 GitHub(`test/support/study.ts`)로 돈다.
- 병합 뒤 정리와 Manager 알림은 뒤에서 돈다. 시험은 `merged()` 로 알림까지 기다린 뒤 끝낸다(닫힌 DB 오류가 난다).
