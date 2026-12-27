---
paths:
  - "server/src/reference/**"
  - "server/src/jobs/prompts.ts"
  - "server/src/record/evidence.ts"
  - "server/src/project/claim-check.ts"
  - "server/test/evidence.test.ts"
  - "server/test/literature-run.test.ts"
  - "web/src/screens/literature/**"
---

# 선행연구 찾기와 비교

사용법은 `README.md` 의 문헌 「한눈에」에 있다.

## 찾기

- 단계(찾기, 추가, 분석, 비교, 원문 검증)는 `literature_run` 에 적고 `literature-run.ts` 가 작업이 끝나는 알림으로 잇는다. 재시작하면 `resume` 이
  잇는다. 한 프로젝트에 한 번에 하나만 돈다.
- 사람이 누르지 않고 서재에 넣으므로 `acceptVerified` 가 먼저 확인한다: 주소의 서지 정보와 제목이 맞거나, 주소로 묻지 못하면 PDF 가
  받아져야 한다. 확인하지 못하면 후보로 남긴다. 이 확인을 건너뛰는 길을 만들지 않는다.
- arXiv 는 3초에 한 번만 묻기를 부탁한다. 논문 사이의 쉼(`PAUSE_MS`)을 줄이지 않는다.
- 이어서 돌리는 분석은 `quiet` 로 접수한다. 논문마다 완료 알림을 띄우지 않는다.

## git 제외

- 논문 PDF, 노트, 서버가 만든 bib 를 `info/exclude` 로 제외하는 곳은 `git-exclude.ts` 하나다. `references/` 전체를 제외하지 않는다. 사람이
  만든 파일까지 조용히 빠진다.
- 노트는 폴더 규칙(`references/notes/`)으로 적는다. `references/notes/*` 로 적으면 Claude 의 Grep(ripgrep)이 path 를 주어도 노트를 건너뛴다.
- 이미 추적하는 파일은 경고만 한다. `git rm`, 커밋, 이력 고치기를 서버가 하지 않는다.
- git 이 실패해도 등록과 기록은 막지 않는다.

## 비교

- 비교 기준(`project.compare_axes`)은 비교표의 열이다. 새 문헌만 비교할 때는 `set_comparison_axes` 를 주지 않는다. 기준이 바뀌면 앞
  비교의 칸이 빈다.
- 비교할 문헌은 `compare-targets.ts` 한 곳이 정한다. 0.19.0 전 기록(`overlap` 이 null)과 0.22.0 전 기록(`supports` 가 남음)은
  다시 비교할 대상이다.
- PDF 가 없는 문헌은 초록 요약으로 비교하고 `basis: ABSTRACT` 로 남긴다. 화면은 원문을 본 것과 구분해 보인다.
- 다시 비교할 때 원문과 견줘 본 판단(`settledEvidence`, 「근거 아님」 포함)은 `save_comparison` 의 `keep` 이나 `drop` 으로 하나씩 정하게 한다. 서버가 자동으로 남기지
  않는다. 주장의 문장이 바뀌면 맞던 판단도 틀릴 수 있다.

## 본문

- 쪽별 본문(`paper_text`)은 DB 에만 둔다. 저작물이라 연구 폴더, 노트, 작업 트리에 쓰지 않는다.
- 뽑기는 `pdf-text.ts`, 저장과 찾기는 `paper-text.ts` 하나다. 뽑는 방법을 바꾸면 이미 뽑은 본문도 다시 뽑히게 한다.
- 인용문 대조(`findQuote`)는 다시 보라고 알리기만 한다. 뽑은 본문이 틀릴 수 있어 저장을 막거나 「확인됨」으로 바꾸지 않는다.
- 원문 검증은 본문이 아니라 PDF 를 읽는다. 표와 수식도 PDF 로 읽는다.

## 원문 검증과 방향 점검

- 비교 기록의 판단(`evidence`)은 주장, 뒷받침이나 어긋남, 원문 문장, 쪽을 갖는다. 처음 판단과 고친 판단을 둘 다 남긴다.
- 검증(`VERIFY`)은 비교한 세션과 다른 새 세션이고 읽기만 한다. 처음 매긴 겹침 점수를 알려 주지 않는다(따라 매긴다).
- 검증한 뒤 비교나 PDF 가 바뀌지 않았으면 다시 검증하지 않는다(`sourceStamp`). 검증하는 동안 비교가 바뀌면 결과를 받지 않는다.
- 상태(확인됨, 해석이 다름, 확인 전, 원문 없음)는 `evidence.ts` 한 곳에서 정한다. 확인하지 않은 판단을 확인한 것처럼 보이지 않는다.
- 에이전트가 문헌을 볼 때는 `find_papers`(`paper-lookup.ts`)를 쓴다. 검증 상태를 함께 준다.
- 방향 점검(`CLAIM_CHECK`)은 제안만 남긴다. 실험이나 작업으로 시작하는 것은 사람이 누른다. 편수는 Claude 가 아니라 기록에서 센다.
- 주장의 상태는 확인된 같은 종류의 기록이 있어야 저장된다(`#checkStandings`). 해석이 다르면 검증이 고친 뜻으로 센다(`readStance`).
