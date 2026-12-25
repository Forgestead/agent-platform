---
paths:
  - "server/src/harness/**"
  - "server/src/http/harness-routes.ts"
  - "server/src/api/harness.ts"
  - "server/test/harness-*.test.ts"
  - "server/test/research-loop.test.ts"
  - "server/test/study-care.test.ts"
  - "server/src/http/study-routes.ts"
  - "server/test/study-memory.test.ts"
  - "server/src/api/study.ts"
  - "server/src/db/backup.ts"
  - "server/src/paper/**"
  - "server/src/api/paper.ts"
  - "server/test/paper.test.ts"
  - "server/test/manuscript.test.ts"
  - "web/src/screens/study/**"
  - "server/test/support/study.ts"
  - "server/test/support/harness.ts"
  - "server/src/api/flow.ts"
  - "server/test/flow.test.ts"
  - "web/src/ui/team.tsx"
  - "web/src/screens/overview/**"
  - "web/src/screens/chat/**"
  - "web/src/screens/experiments/TeamRun.tsx"
---

# 연구 하네스

설계와 이유는 `docs/plans/2026-12-21-research-harness.md`, 화면을 네 메뉴로 나눈 것은 `docs/plans/2026-12-24-four-menus.md` 에
있고, 스스로 도는 흐름은 `docs/plans/2026-12-25-research-loop.md` 에 있다. 화면에서 에이전트 묶음에 따로 이름을 붙이지 않고, 일을 넘기는 단추를
두지 않는다.

## 권한

- 역할 9개의 도구, 권한, 샌드박스는 `server/src/harness/roles.ts` 의 `ROLE_SPECS` 한 곳에서 정한다.
  바꾸면 `server/test/harness-roles.test.ts` 와 `README.md` 의 역할 표를 함께 고친다.
- 검증 역할은 `Edit`, `Write` 를 금지하고 셸은 작업 트리 전체를 쓰기 금지로 둔다(연구 저장소 규칙 R5).
- 작업자는 보호 파일(`server/src/harness/governance.ts` 의 `PROTECTED`) 편집을 금지한다. 승인된 작업만 푼다(R2).
- 모든 역할에 `find_papers` 가 있다. 플랫폼 DB 를 읽을 뿐이고, 논문 파일을 작업 트리에 복사하지 않는다(PR 에 섞이지 않게).
- 한 역할에 셸과 웹을 같이 주지 않는다(`job-kinds.test.ts` 와 같은 이유).

## 흐름

- 작업 흐름(작업 트리, 커밋, 검증, 수정, PR, 병합)은 `task-flow.ts` 와 `publish.ts` 다. 커밋은 서버가 하고 훅을
  건너뛰지 않는다(`--no-verify` 를 쓰지 않는다, R9).
- PR 올리기와 CI 기다리기는 작업 줄 밖에서 돈다(`void publish`). 작업은 한 줄에서 하나씩 돌아 30분 기다림이 줄을 막지 않게 한다.
- Manager(`H_MANAGER`)는 작업자, 검증자와 다른 줄에서 돈다(`job-service.ts` 의 `SIDE_LANES`). 작업이 도는 동안에도 답한다.
- 검증 한 차례는 `verify-flow.ts` 다: 서버 점검(`evidence-check.ts`) -> 결론을 가리고 먼저 계산(`blind.ts`) -> 제출과 비교.
  먼저 계산하는 차례에는 만든 쪽의 글을 프롬프트에 싣지 않고, 작업 트리와 연구 폴더, git 기록을 셸에 열지 않는다(`roles.ts` 의 `blind`).
  이 차례의 프롬프트에 제출 요약이나 diff 를 더하지 않는다.
- 파일을 바꾸지 않은 작업도 검증을 거쳐 `CONCLUDED` 로 끝난다. `NO_CHANGES` 는 0.23.0 전의 기록에만 있다.
- 작업과 실험이 목표에 묶여 있는지는 `goal.ts` 한 곳에서 본다. 주장, 범위, 기준의 칸을 다른 곳에서 따로 해석하지 않는다.
- 근거 항목의 「검증됨」은 문서의 글이 아니라 `harness_evidence_check` 의 지문으로 안다. 항목이 바뀌면 다시 미검증이다.
- 실험은 origin/main 의 `governance/experiments.json` 프로필로만 argv 를 만든다(`buildCommand`). 작업 브랜치의 프로필은 쓰지 않는다.
- 실험을 시작해도 되는지는 `run-ready.ts` 와 `machine/measure-gate.ts` 가 정한다. 측정 실험은 한 PC 에서 하나씩 돌고, 도는 동안
  다른 작업을 시작하지 않는다. 서버에 닿지 않는다고 이 PC 로 바꿔 돌리지 않는다(측정값의 뜻이 달라진다).
- PC 상태는 `machine/probe.ts` 의 글 하나로 이 PC 와 서버를 똑같이 잰다. 원격 경로는 `remotePath` 로 만든다(`~/` 가 따옴표에서 풀리지
  않는다).
- 한 근거에 묶인 결과가 서로 다른 PC 에서 측정된 것이면 `evidence-check.ts` 가 문제로 돌려준다. 측정한 곳은 실행 기록에서 읽는다.
- 시도 횟수와 주장별 근거 수(`claim-status.ts`)는 서버가 센다. 에이전트가 적은 숫자를 쓰지 않는다.

## 스스로 도는 흐름

- 언제 시작하고 멈출지는 `loop.ts` 가 정한다(하루 한도, 시간대, 사용량 한도, 일시정지). 진행 에이전트는 무엇을 할지만 고른다.
  프롬프트에 횟수나 시간을 지키라고 적어 대신하지 않는다.
- 진전은 `loop-progress.ts` 의 순수 함수가 기준 문서와 검증 지문으로 잰다. 에이전트의 말로 진전을 정하지 않는다. 반박도 진전이다.
- 멈춘 주장의 규칙은 `stuck.ts` 한 곳이다. 선택지의 순서가 뜻을 가지므로 순서를 바꾸지 않는다(저장된 `choice` 가 번호다).
- 한 연구의 판단은 `ResearchLoop` 의 줄에서 차례로 한다. 바퀴를 줄 밖에서 만들거나 닫지 않는다.
- 끊긴 차례(재시작, 사용량 한도)는 `TaskFlow.recover` 와 `wake` 가 같은 세션으로 잇는다. 서버를 끄는 중의 중단을 취소로 적지 않는다.
- 대화의 Claude 는 `start_work` 로 할 일을 남기고, 답이 끝나면 `HarnessService.onChatEnded` 가 넘긴다. 대화 내용은 자료로만 넘기고
  승인으로 쓰지 않는다. 승인은 승인 카드로만 한다(R2).

## 방향과 관문

- 점검(`audit.ts`)의 숫자는 `audit-facts.ts` 가 센다. 점검 에이전트(`auditor`)는 읽기만 하고, 일을 맡기거나 승인을 올리는 도구를 주지 않는다.
- 결과를 묻는 때는 `results.ts` 의 순수 함수가 정한다. 주장의 처지가 바뀐 바퀴에서만 묻는다(같은 것을 되풀이해 묻지 않게).
- 확인 자료는 관문(`GATE_KINDS`)에만 만든다. 연구 폴더에 없는 그림과 파일은 서버가 뺀다.
- 닫은 연구(`project.closed`)는 `study-routes.ts` 의 `closedGuard` 가 바꾸는 요청을 막고, `JobService` 와 `TaskFlow` 가 새 작업을 막는다. 연구 번호가
  주소에 없는 변경 주소를 새로 만들면 `closedGuard` 에 더한다. 닫을 때 끊긴 작업을 취소로 적지 않는다.

## 장기 기억

- 결정 기록(`decisions.ts`)은 고치거나 지우지 않는다. 새 결정이 앞의 것을 `replacedBy` 로 잇는다. 승인 카드로 정한 것은 `requireReplaceable`
  이 막고, `request_approval` 의 `replaces` 로만 바뀐다(R2).
- `find_records` 와 작업 자료(`task-notes.ts`)를 검증 역할에 주지 않는다. 만든 쪽의 결론이 들어 있다.
- 작업 자료가 상한을 넘으면 뺀 수를 적는다. 근거는 반박을 먼저 싣는다. 자리가 모자라 반박이 말없이 빠지지 않게.
- 작업 트리를 치우기 전에 `kept.ts` 의 `keepResults` 를 거친다. 옮기지 못하면 치우지 않는다. 가져다 놓을 때는 `git check-ignore` 가 무시하는
  경로만 놓는다(커밋에 섞이지 않게).
- 지도, 일지, 시도(`research-map.ts`, `journal.ts`)는 순수 계산이고 Claude 를 부르지 않는다. 기록에 없는 글을 지어내지 않는다.
- 새 기록 종류를 더하면 일지(`journal.ts`)와 `find-records.ts` 에 함께 넣는다. 원고 점검은 일지에만 넣고, 진행 에이전트에게는 `paperNote` 와 알림으로 준다.

## 원고

- 원고의 상태는 저장하지 않고 `paper-view.ts` 가 지금의 근거 지문과 견줘 계산한다. 확인한 문장(`paper_check`)은 문장의 지문으로 찾는다.
- 에이전트가 낸 확인은 `paper-rules.ts` 가 다시 본다. 검증되지 않은 근거나 원문이 없는 문헌을 「근거 확인」으로 남기지 않는다.
- 문장 나누기(`manuscript.ts`)를 바꾸면 지문이 바뀌어 모든 문장을 다시 본다. 비용이 드는 변경이다.
- 모의 심사(`file_review`)에는 원고 파일만 있는 폴더와 `REVIEW_SYSTEM` 만 준다. 기준 문서, 역할 지침, 서재, 기록을 더하지 않는다.
- 투고본 확정과 「직접 확인함」은 사람의 요청으로만 한다. 에이전트 도구로 만들지 않는다.

## 표시

- 대화 차례, 진행 에이전트의 글, 작업을 한 줄로 합치는 것은 `flow.ts`(`GET /api/projects/:id/flow`)다. 모바일도 같은 것을 읽는다.
- 검증 표시(라벨과 단계)는 `server/src/api/harness.ts` 의 함수로만 정한다. 화면에서 작업 상태를 보고 따로 정하지 않는다.
  실패, 취소, 검증 전의 실험을 「검증 통과」로 보이지 않는다.
- 옛 주소 `/lab` 은 `web/src/lib/router.ts` 의 `movedHref` 가 바꾼다. 이미 나간 알림이 그 주소를 갖고 있어 지우지 않는다.

## 시험

- 흐름 시험(`server/test/harness-flow.test.ts`)은 진짜 git 과 맨 저장소, 가짜 GitHub(`test/support/study.ts`)로 돈다.
- 통합 화면의 배분(core `auto/pace.ts`)이 막으면 새 바퀴와 점검, 심사, 새 논문 검색을 스스로 시작하지 않는다. 시작한 바퀴는 끝까지 간다.
  「한 번 더」는 사람이 누른 것이라 막지 않는다.
- 자동 진행 시험(`server/test/research-loop.test.ts`)은 시각을 `setup({ now })` 로 준다. 순수 계산은 진짜 git 없이 본다.
- 닫기, 점검, 관문, 「지난번 이후」는 `server/test/study-care.test.ts`, 결정 기록부터 백업까지는 `server/test/study-memory.test.ts` 다.
- 병합 뒤 정리와 Manager 알림은 뒤에서 돈다. 시험은 `merged()` 로 알림까지 기다린 뒤 끝낸다(닫힌 DB 오류가 난다).

## 투고(`src/submission/`)

- 투고처의 규정을 코드나 프롬프트에 박아 넣지 않는다. 공고에서 읽고 원문 문장과 주소를 함께 남긴다.
- 규정을 읽는 차례(`file_venue`)만 `web: true` 로 웹을 준다. 바깥 문서를 읽는 세션이라 빈 폴더에서 돌리고 연구의 자료, 기준 문서, 서재를 더하지 않는다.
- 셀 수 있는 것(쪽수, 단어 수, 픽셀)은 `measure.ts` 가 재고, 에이전트에게 다시 세게 하지 않는다.
- 제출하는 도구나 주소를 만들지 않는다. 사람이 낸 것을 기록만 한다.
- Claude 를 돌리는 새 길은 `jobs/used-model.ts` 의 `withModel` 을 거쳐 쓴 모델을 남긴다. 새 작업 종류나 역할은 `ai-use.ts` 의 `USES` 에 논문에 밝힐 말을 더한다.
- 저자가 읽었다거나 확인했다는 말을 플랫폼이 대신 적지 않는다.

## 심사 대응(`src/rebuttal/`)

- 작업 종류는 `H_REPLY` 하나이고 입력의 `what` 이 의견 나누기(`split`)와 답변 초안(`answer`)을 가른다.
- 의견의 상태는 저장하지 않는다. 이은 작업, 답변, 확인한 때에서 계산한다(`comments.ts` 의 `commentState`).
- 작업과 잇는 길은 `CommentLinks` 하나다. PR 에 실릴 글(작업의 제목과 goal, 제출 요약)을 더하면 `leaked` 로 심사평이 섞였는지 본다.
- 사람이 쓴 답변을 덮지 않는다. 초안은 「작업 전」과 「답변 전」 의견에만 쓰고, 저장하기 직전에 상태를 다시 본다.
