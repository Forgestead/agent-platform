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
- 채팅(`CHAT`)과 유튜브 업로드(`UPLOAD`)는 저마다 곁줄에서 돌아 대본 작성, 렌더와 나란히 간다. 나머지는 한 줄에서 하나씩이다.
  업로드는 줄에 있기만 해도 편이 `UPLOADING` 이라, 화면은 `EpisodeView.uploadWaiting` 으로 기다리는 것을 가린다.
- 자료 분석은 자료 하나에 작업 하나다. 끝나면(완료, 실패, 중단) `AssetService.finishFromJob` 이 자료 상태를 맞춘다.
- 단계 작업(기획, 대본, 장면, 다시 하기)은 그 단계의 마지막 세션을 이어 쓴다(`stageSessionOf`). 세션이 없다는 오류면
  새 세션으로 한 번 더 돈다.
- 단계 작업은 저장 도구를 불러 판을 남기거나 질문만 남겨야 끝난 것이다. 둘 다 없으면 실패로 끝낸다.
- 처리기마다 도구 서버를 새로 만든다(`createVideoServer`). 도구는 그 작업의 프로젝트, 단계, 자료만 볼 수 있다.

## 채팅

- 채팅 차례 하나가 작업 하나(`CHAT`)다. core `JobLanes` 의 곁줄에서 돌아 긴 렌더 중에도 답한다.
  중단은 `services.abortJob` 으로 한다(맞는 줄을 고른다). 사용량 한도로 멈춤과 풀기는 모든 줄이 함께한다.
- 채팅은 전용 도구(`src/tools/chat-tools.ts`)로만 고친다. 도구는 바꿀 칸만 받고 합치기는 서버(`src/chat/chat-edits.ts`)가
  한다. 말하지 않은 곳이 바뀔 수 없게 하려는 것이라, 전체를 다시 저장하는 도구를 채팅에 주지 않는다.
- 승인, 영상 만들기, 유튜브 올리기, 작업 중단은 채팅 도구로 만들지 않는다. 사람이 단추로 한다.
- 채팅이 고친 판은 새 판(승인 대기)이고 같은 차례의 다음 수정은 그 판에 든다(`decideChatEdit`). 누가 만든 판인지는
  `StageService.authorOf` 로 가린다.
- 도는 작업에 막힌 수정은 `continue_after_job` 으로 미루고, 그 작업이 끝나면 `ChatService` 가 같은 말을 다시 넣는다.
  기다림과 새 대화의 경계는 `setting` 표의 `chat.wait:<id>`, `chat.reset:<id>` 다.
- 편을 고치면 도는 렌더를 멈추고, 차례가 끝날 때 한 번 다시 만든다(`EpisodeService.afterChatEdit`).

## 프롬프트

- 시스템 프롬프트 덧붙임과 작업 글은 `src/jobs/prompts.ts` 한 곳에서 만든다. 설명 글 전체는
  `BRIEFS_MAX_CHARS` 까지만 싣고, 넘치면 잘랐다고 적는다.
- 다시 하기는 고칠 판의 md, 전체 피드백, 항목 코멘트(항목 이름은 `itemLabel`)를 함께 싣는다.
- 분류 지침은 모든 작업의 「영상 설정」에, 목표 길이는 기획 단계(기획, 기획 다시 하기)에만 싣는다. 자료와 설명의
  코멘트는 `사람의 코멘트:` 줄로 싣는다. 분류, 목표 길이, 코멘트가 없는 프로젝트의 프롬프트에는 이 줄들이 없다.
- 프롬프트에 싣는 단계 문서에는 「만들 때 설정」 줄을 넣지 않는다(`stageMarkdown` 의 `withSettings` 는 폴더 문서만).
  기획 다시 하기에서 고칠 판을 만들 때 있던 분류나 목표 길이를 지금 지웠으면 「지금은 … 없다」 줄로 알린다
  (이어 쓰는 세션에 옛 지침이 남아 있다).
- 기획 작업 글에 「피드백」이라는 말을 넣지 않는다. 시험과 시연의 가짜 Claude 가 그 말로 다시 하기를 가린다.
- 질문은 같은 단계에 같은 글이 있으면(열림, 답함 모두) 새로 만들지 않고 있는 것을 돌려준다.

## 기록과 판

- 판은 단계마다 1부터 센다. 판 번호와 판 id 를 섞어 쓰지 않는다(API 주소의 `versions/:vid` 는 id).
- 앞 판 대비 바뀐 항목은 `src/stage/diff.ts` 가 항목 키로 센다. 키는 `meta:<필드>`, `message:<번호>`,
  `section:<id>`, `scene:<번호>` 이고, 화면의 코멘트 키와 같아야 한다.
- 대본 읽는 시간은 공백을 뺀 글자 수 / 프로젝트의 말하기 속도(`project.speech_rate`, 비우면 7)다
  (`src/stage/reading-time.ts`, 글자 세기는 `src/api/reading.ts`). 배정 초보다 길면 `overflow`. 잰 속도는 판의
  `charsPerSec` 에 찍고, 속도를 바꾸면 `retimeScripts` 가 그 프로젝트의 모든 대본 판을 다시 잰다.
- 판을 저장하면 `outputs/<단계>.v<판>.md` 를 다시 쓴다.
- 직접 고친 판(대본만)은 `jobId` 가 null 이다. 전이는 `decideEdit`(피드백과 같은 조건), 틀(구성 id, 차례) 검사와 상한은
  `src/stage/script-edit.ts` 와 `SCRIPT_EDIT_LIMITS` 다. 다시 하기 프롬프트는 그 판이 사람이 고친 판임을 알린다.

## 올리기

- 형식 검사(확장자, 파일 머리, 크기, 옛 `.ppt` 안내, UTF-8)는 `src/upload/check.ts` 에서만 한다.
- 같은 이름은 `이름 (2).pdf` 처럼 번호를 붙인다. PPTX 는 뽑은 글 `<파일>.pptx.md` 와 이름이 겹치지 않게 함께 센다.
- 프로젝트 파일을 내주는 주소(`/api/projects/:id/files/*`)는 `materials/`, `briefs/`, `outputs/` 안만 열고,
  core `serveStatic` 으로 내준다(링크를 푼 실제 경로가 프로젝트 폴더 안인지 본다).
