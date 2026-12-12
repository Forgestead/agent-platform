---
paths:
  - "server/**"
name: server
description: >-
  Video Agent 서버(server/)의 작업 처리, 맞춤 도구, 단계 기록, 올리기를 고칠 때 지키는 규칙.
---

# 서버 규칙

## 작업 처리

- 작업은 core 작업 줄(`JobQueue`)로만 돌린다. 처리기는 `src/jobs/handlers.ts` 에서 `registerHandlers` 로 단다.
- 자료 분석은 자료 하나에 작업 하나다. 끝나면(완료, 실패, 중단) `AssetService.finishFromJob` 이 자료 상태를 맞춘다.
- 단계 작업(기획, 대본, 장면, 다시 하기)은 그 단계의 마지막 세션을 이어 쓴다(`stageSessionOf`). 세션이 없다는 오류면
  새 세션으로 한 번 더 돈다.
- 단계 작업은 저장 도구를 불러 판을 남기거나 질문만 남겨야 끝난 것이다. 둘 다 없으면 실패로 끝낸다.
- 처리기마다 도구 서버를 새로 만든다(`createVideoServer`). 도구는 그 작업의 프로젝트, 단계, 자료만 볼 수 있다.

## 프롬프트

- 시스템 프롬프트 덧붙임과 작업 글은 `src/jobs/prompt.ts` 한 곳에서 만든다. 설명 글 전체는
  `BRIEFS_MAX_CHARS` 까지만 싣고, 넘치면 잘랐다고 적는다.
- 다시 하기는 고칠 판의 md, 전체 피드백, 항목 코멘트(항목 이름은 `itemLabel`)를 함께 싣는다.
- 질문은 같은 단계에 같은 글이 있으면(열림, 답함 모두) 새로 만들지 않고 있는 것을 돌려준다.

## 기록과 판

- 판은 단계마다 1부터 센다. 판 번호와 판 id 를 섞어 쓰지 않는다(API 주소의 `versions/:vid` 는 id).
- 앞 판 대비 바뀐 항목은 `src/stage/diff.ts` 가 항목 키로 센다. 키는 `meta:<필드>`, `message:<번호>`,
  `section:<id>`, `scene:<번호>` 이고, 화면의 코멘트 키와 같아야 한다.
- 대본 읽는 시간은 공백을 뺀 글자 수 / 7 이다(`src/stage/reading-time.ts`). 배정 초보다 길면 `overflow`.
- 판을 저장하면 `outputs/<단계>.v<판>.md` 를 다시 쓴다.

## 올리기

- 형식 검사(확장자, 파일 머리, 크기, 옛 `.ppt` 안내, UTF-8)는 `src/upload/check.ts` 에서만 한다.
- 같은 이름은 `이름 (2).pdf` 처럼 번호를 붙인다. PPTX 는 뽑은 글 `<파일>.pptx.md` 와 이름이 겹치지 않게 함께 센다.
- 프로젝트 파일을 내주는 주소(`/api/projects/:id/files/*`)는 `materials/`, `briefs/`, `outputs/` 안만 열고,
  core `serveStatic` 으로 내준다(링크를 푼 실제 경로가 프로젝트 폴더 안인지 본다).
