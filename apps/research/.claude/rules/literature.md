---
paths:
  - "server/src/reference/**"
  - "server/src/jobs/prompts.ts"
  - "server/test/literature-run.test.ts"
  - "web/src/screens/literature/**"
---

# 선행연구 찾기와 비교

사용법은 `README.md` 의 문헌 「한눈에」에 있다.

## 찾기

- 단계(찾기, 추가, 분석, 비교)는 `literature_run` 에 적고 `literature-run.ts` 가 작업이 끝나는 알림으로 잇는다. 재시작하면 `resume` 이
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
- 비교할 문헌은 `compare-targets.ts` 한 곳이 정한다. 0.19.0 전 기록(`overlap` 이 null)은 다시 비교할 대상이다.
- PDF 가 없는 문헌은 초록 요약으로 비교하고 `basis: ABSTRACT` 로 남긴다. 화면은 원문을 본 것과 구분해 보인다.
