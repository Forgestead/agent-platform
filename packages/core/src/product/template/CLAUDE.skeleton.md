<!--
Forgestead 제품 CLAUDE.md 의 뼈대(core @forgestead/agent-core/product/template/CLAUDE.skeleton.md).
절 이름과 순서를 세 제품이 같게 둔다. 내용은 제품마다 쓴다. 쓸 것이 없는 절은 빼고, 「결정」과 「함정」이 길면
.claude/rules/<주제>.md 로 옮긴다. 이 주석은 블록 HTML 주석이라 컨텍스트에 실리지 않는다.
<제품>, <Product> 는 바꿔 쓴다.
-->

# <Product> Agent - Claude 작업 가이드

<Product> Agent 는 (한 문장 소개). 이 문서는 이 저장소에서 작업하는 Claude 와 사람이 먼저 알아야 할 것만 적는다.
쓰는 법은 `README.md` 에 있다.

## 확인 명령

```bash
cd server && bun run typecheck && bun run test
cd server && bun run test test/<파일>.test.ts
cd web && bun run typecheck && bun run test && bun run build
cd server && bun run lint && cd ../web && bun run lint   # 포맷, 린트(core lint/ 한 벌). 고치기는 bun run format
cd server && bun run product:check                      # 제품 틀 점검(core product-check)
```

- 시험은 `bun run test`(`bun test --no-env-file`)로 돌린다. 맨 `bun test` 는 `.env` 를 먼저 읽는다.

## 경로 표기

백엔드는 `server/`, 화면 앱은 `web/` 이다. `src/…`, `test/…`, `scripts/…` 는 `server/` 아래, `web/…` 는 화면 앱이다.
공통 코어는 `server/node_modules/@forgestead/agent-core/` 에 설치된다.

## 공통 코어

- `@forgestead/agent-core` 는 태그(`github:Forgestead/agent-core#v<판>`)로만 받는다. 브랜치, 커밋 해시, 로컬 링크로
  바꾸지 않는다.
- core 를 이 저장소에서 고치지 않는다. 모자란 것은 제품에서 얇게 감싸고 PR 본문의 「주의, 남은 일」에 적는다.
- core 함정을 따른다: 서버는 core `listen` 으로만 띄운다. 자식 프로세스 환경은 core `cleanEnv()` 로 만든다.
  기다리는 타이머에 `unref` 나 `AbortSignal.timeout()` 을 쓰지 않는다. `.ts` 를 실행하는 스크립트는 `bun --no-env-file`
  로 돌린다. 경로 비교는 core `sameFile`, `realPath` 로 한다.

## 결정

- (저장소를 읽어서는 알 수 없는 결정. 한 항목에 한 결정)
- 설정 키는 `src/config/` 한 곳에서 정하고 제품 키는 `<제품>_AGENT_*` 로 짓는다. 루트 `.env.example` 은
  `src/boot/env.template` 과 글자까지 같게 둔다.
- HTTP 오류 본문은 `{ ok: false, result: '이유' }` 다. 라우트에서 오류 본문을 직접 만들지 않고 던진다.

## 시험

- 시험은 메모리 DB, 임시 홈, core `fakeRunner` 로 돈다. 실제 Claude 를 부르지 않는다.
- 새 기능은 실패하는 시험을 먼저 쓴다.

## 코드 규칙

- TypeScript strict, 2칸 들여쓰기, 작은따옴표를 쓴다. 주석, 사용자 메시지, 문서는 한국어, 식별자는 영어로 쓴다.
- 파일이 400줄을 넘으면 책임별로 나눈다.
- 문자열 리터럴이 든 코드는 셸의 sed, heredoc 이 아니라 Edit, Write 도구로 쓴다.

## Git

- 브랜치는 `<접두어>/<영문 요약>`(`feature/`, `fix/`, `refactor/`, `docs/`, `test/`, `ci/`, `chore/`)으로 만든다.
  main 에 바로 올리지 않고 PR 로 올린다. force push, rebase 를 하지 않는다.
- 커밋 메시지는 Conventional Commits 를 한국어로 쓴다. `Co-Authored-By` 줄과 `Generated with` 줄을 넣지 않는다.
- 커밋 전에 `git status` 로 `.env`, `*.db`, `server/static/app/` 가 들어가지 않았는지 본다.
- PR 본문은 `.github/pull_request_template.md` 의 절을 따른다.

## 함정

- (실측으로 확인한 것. 다시 겪지 않게 무엇을 하지 않는지 적는다)

## 이 문서를 고칠 때

`CLAUDE.md` 나 `.claude/rules/` 를 고칠 때는 `.claude/rules/claude-md-rules.md`(agent-core 와 같은 파일)의 규칙과
확인 명령을 따른다.
