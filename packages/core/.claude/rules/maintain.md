---
paths:
  - "src/maintain/**"
  - "src/http/maintain-routes.ts"
  - "src/http/system-control.ts"
  - "src/product/build-executable.ts"
  - "test/maintain*.test.ts"
---

# 플랫폼 관리, 재시작, 실행 파일

연구, 영상 제품이 함께 쓰는 운영 기능이다. dev-agent 의 같은 기능에서 옮겼고, dev 는 자기 코드(메신저, 스킬 등록까지)를 쓴다.

## 플랫폼 관리 세션 (`src/maintain/session.ts`)

- 세션은 소스 저장소를 작업 폴더로 돌고 바로 고친다(worktree 없음). 그래서 한 번에 한 요청만 받는다.
- 푸시와 재시작은 세션이 하지 않는다. 사람이 화면의 버튼으로 한다. 실행기의 기본 금지를 끄지 않는다(`git push` 가 거기 있다).
- 실행기는 저장소의 `CLAUDE.md` 를 싣지 않는다(격리). 그래서 `repoGuide` 가 그 글을 시스템 프롬프트에 넣는다.
- 웹 도구를 주지 않는다. curl 은 `curl -s http://127.0.0.1:<포트>/api/…` 꼴만 허용하고 다른 옵션을 막는다. 셸이 읽은 것을 밖으로
  보내는 길이다.
- `blockCredentials: false` 는 커밋 서명(ssh-agent) 때문이다.
- 저장소는 `server/package.json` 의 이름이 제품 것과 같을 때만 쓴다. 엉뚱한 폴더를 고치지 않는다.
- `maintain_turn` 테이블은 제품 스키마가 다시 내보낸다. 컬럼을 바꾸면 제품이 새 마이그레이션을 만들어야 한다.

## 재시작 (`src/http/system-control.ts`)

- 「재시작」은 종료 코드 10 이다. 감시자(systemd `Restart=on-failure`)가 다시 띄운다. 감시자가 없으면 거부한다.
- 도는 작업이 있으면 재시작을 거부한다.
- `program`(`thisProgram`)은 `main.ts` 가 가장 먼저 만든다. 늦으면 그 사이 바뀐 파일이 기준이 된다.

## 실행 파일 (`src/product/build-executable.ts`)

- 파일은 `with { type: 'file' }` 로 넣는다. 진입점으로 넘기면 Bun 이 HTML, JS 를 묶어 내용이 바뀐다.
- 실행 파일 안의 경로(`/$bunfs`)는 다른 프로그램이 읽지 못한다. Chrome 같은 자식이 읽을 파일은 임시 폴더에 풀어 준다.
- `test/build-executable.test.ts` 는 실제로 묶으므로 `SLOW_TESTS=1` 에서만 돈다.
