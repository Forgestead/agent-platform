---
paths:
  - "src/jobs/**"
  - "test/jobs-*.test.ts"
  - "test/support/jobs-db.ts"
---

# 작업 줄 (`src/jobs/`)

연구, 영상 제품이 똑같이 쓰는 한 번에 하나씩 도는 Claude 작업이다.

## 테이블

- `jobs/schema.ts` 의 `job`, `job_event`, `job_queue_pause` 는 제품 스키마가 다시 내보낸다.
  그래야 제품의 `drizzle-kit generate` 가 마이그레이션에 넣는다.
- 컬럼을 바꾸면 호환을 깬다. 제품이 새 마이그레이션을 만들어야 하므로 `CHANGELOG.md` 에 적는다.
- 시험은 `test/support/jobs-db.ts` 가 drizzle-kit 으로 그 자리에서 만든 SQL 로 메모리 DB 를 연다.

## 저장 (`JobStore`)

- 상태를 바꾸는 메서드는 바뀌었는지를 돌려준다. 이미 끝난 작업을 다시 닫지 않는다.
- `noteRun` 은 토큰과 비용을 더한다. 모르는 비용(null)은 더하지 않는다. 세션은 마지막 것이다.
- 이벤트의 한 줄 요약은 400자, 본문은 20,000자에서 자른다. 본문은 앞과 끝을 남긴다.

## 큐 (`JobQueue`)

- 동시 1. 넣은 차례대로 돈다. `start()` 전에는 받아 두기만 한다.
- `start()` 는 앞 프로세스에서 RUNNING 으로 남은 작업을 FAILED(`재시작으로 끊김`)로 닫는다.
- 중단: 줄 선 작업은 바로 ABORTED, 도는 작업은 `ctx.signal` 로 알린다.
  중단을 듣지 않고 끝난 처리기도 ABORTED 로 닫는다.
- `UsageLimitError`: 그 작업을 FAILED(한도 글과 리셋 시각)로 닫고 리셋 시각까지 줄을 멈춘다.
  도는 작업은 그대로 둔다. `resume()` 으로 바로 다시 돌린다.
- `pause(until, reason)` 은 같은 멈춤을 밖에서 건다. `start()` 전에 부르면 멈춘 채 시작한다.
- 멈춤은 `job_queue_pause`(행 하나)에 남는다(0.2.0). `pause` 가 쓰고 `resume`(손으로, 리셋 시각에)이 지운다.
  `start()` 가 리셋 전이면 되살리고 지났으면 지운다. `start()` 전에 건 `pause` 가 있으면 그것을 둔다.
  되살리지 않으면 리셋 전의 다음 작업이 한도로 한 번 더 FAILED 된다.
- 멈춤을 남기거나 읽거나 지우지 못해도(표가 없음, DB 잠김) 로그만 남기고 메모리의 멈춤으로 돈다.
- 실행 결과 기록: 처리기는 성공한 실행만 `ctx.noteRun(run)` 으로 남긴다.
  `ClaudeRunError`, `UsageLimitError` 로 끝난 실행의 `run` 은 큐가 남긴다.
  같은 `run` 객체는 한 번만 더한다(`WeakSet`). 처리기가 기록하고 다시 던져도 두 번 더하지 않는다.
- 저장소가 던져도(토큰 기록, 닫기, 다시 읽기, 줄 선 수 읽기) 로그를 남기고 닫기와 다음 작업을 계속한다.
  줄 선 수를 읽지 못하면 쉬는 것으로 보고 `idle()` 을 기다리는 쪽을 풀어 준다.
  오류로 닫기까지 실패하면 그 작업은 RUNNING 으로 남고, 다음 기동의 `start()` 가 닫는다.
- `ctx.emit(kind, message, detail?, meta?)` 의 `meta.toolUseId` 는 `job_event.tool_use_id` 에 남는다.
  실행기의 `onActivity` 를 그대로 `ctx.emit` 에 이으면 된다.
- 리셋 타이머는 기다림을 푸는 타이머라 `unref` 하지 않는다. 24.8일보다 길면 나눠 기다린다.
- `close()` 는 도는 작업을 중단해 끝나기를 기다린다. 줄 선 작업은 다음 기동에 돈다.

## 줄 여럿 (`JobLanes`)

- 같은 표를 종류로 나눠 줄마다 하나씩 나란히 돌린다. 적은 종류는 곁줄, 나머지는 원래 줄이다. 연구와 영상이 쓴다.
- 작업 종류를 아는 줄에서만 중단한다. 줄의 `abort` 를 따로 부르면 다른 줄에서 도는 작업을 끝난 것으로 닫는다.
- 끊긴 작업 정리와 멈춤 기록은 원래 줄만 한다. 그래서 `start()` 는 원래 줄을 먼저 돌린다. 곁줄이 먼저 돌면 방금 시작한
  작업이 끊긴 작업으로 닫힌다.
- 멈춤과 재개는 모든 줄이 함께하고 `queue` 알림은 합친 상태로 한 번 나간다.
- 합친 상태의 `running` 은 하나뿐이다. 도는 수는 `runningCount()` 로 센다.

## 구독 (`JobEvents`)

- 메시지는 `job`(상태, 토큰), `activity`(이벤트), `queue`(멈춤, 재개) 셋이다.
- 구독자가 던지면 그 구독자만 뺀다(`events/change-feed.ts` 의 `ChangeFeed`). 제품의 기록 변경 알림도 이것으로 만든다.
- 끝난 상태인지는 `jobs/schema.ts` 의 `isFinished`, 줄 상태의 응답 모양은 `jobs/views.ts` 의 `queueView` 를 쓴다.
