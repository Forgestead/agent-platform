---
paths:
  - "src/platform/**"
  - "src/claude/**"
  - "src/jobs/**"
  - "scripts/**"
---

# 플랫폼 부품 (`src/platform/`)

dev-agent `server/src/platform/` 에서 옮긴 부품이다. 아래 함정은 dev 에서 실측한 것이다.

## 자식 프로세스 환경

자식 프로세스를 띄우는 코드는 환경을 `platform/child-env.ts` 의 `cleanEnv()` 로 만든다.
`cleanEnv()` 는 앱 비밀 변수를 대소문자 무시로 뺀다. 앱이 일부러 넣는 값은 정리 뒤에 얹는다.

- 비밀 이름은 dev 목록 `SECRET_KEYS` 에 제품이 `registerSecretKeys(...)` 로 더한다.
  제품은 기동 때, 설정을 읽기 전에 한 번 부른다.
- 등록은 모듈 전역이다. 시험은 다른 시험과 겹치지 않는 이름(`CORE_TEST_*`)을 쓴다.
- 한 번만 더 지울 이름은 `cleanEnv(env, extra)` 의 둘째 인자로 준다. 등록하지 않는다.
- Agent SDK 는 `env` 를 주지 않으면 `process.env` 를 통째로 넘긴다.

`test/child-env.test.ts` 가 `src/`, `scripts/` 의 파일을 확인한다.

- 대상은 Bun spawn, 셸 `$`, `child_process`, Claude Agent SDK 중 하나를 쓰는 파일이다.
- 파일에 `cleanEnv` 라는 글자가 있는지만 본다. 호출마다 환경을 넘겼는지는 리뷰에서 본다.

## 자격 차단

`platform/credential-block.ts` 의 `blockCredentials(env, emptyGhConfigDir(prefix))` 가 사용자의 git, gh 인증을
실수로 쓰지 않게 하는 환경을 만든다.

- 얹는 값: 빈 `credential.helper`, `core.askPass`(`GIT_CONFIG_COUNT=2`), `GIT_TERMINAL_PROMPT=0`,
  `GIT_SSH_COMMAND=false`, 빈 임시 `GH_CONFIG_DIR`.
- 지우는 변수: `GIT_ASKPASS`, `SSH_ASKPASS`, `GIT_CONFIG_KEY_n`, `GIT_CONFIG_VALUE_n`, `GIT_CONFIG_PARAMETERS`,
  `SSH_AUTH_SOCK`, `SSH_AGENT_PID`, `GH_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`.
- 차단은 다른 값을 모두 얹은 뒤 마지막에 건다. 얹는 값의 `${GH_TOKEN}` 으로 토큰이 되살아나지 않게 하려는 것이다.
- `emptyGhConfigDir` 의 접두어 기본값은 dev 의 `dev-agent-gh-` 다. 실행기는 `agent-core-gh-` 를 쓴다.

보안 경계가 아니다. 같은 사용자로 도는 프로세스는 `~/.netrc`, `git -c credential.helper=...`,
키체인 도우미, `~/.config/gh` 직접 읽기로 돌아갈 수 있다.

## 프로세스 트리

`platform/process-tree.ts` 의 `killTree` 는 부모 번호를 따라 자손을 찾아 죽인다.
프로세스 그룹째 죽이는 것으로는 Claude Code 도구가 띄운 명령에 닿지 않는다. 다른 그룹에 띄우기 때문이다.

- 유닉스: 부모가 죽으면 자손의 부모 번호가 바뀐다. 그래서 죽이기 전에 목록을 뜬다.
- Windows: 부모가 죽어도 부모 번호가 남고 pid 를 다시 쓴다. 그래서 `CreationDate` 를 함께 읽고,
  부모보다 먼저 만들어진 프로세스는 자손으로 보지 않는다. 이것을 빼면 무관한 프로세스를 죽일 수 있다.
- 끝난 프로세스의 남은 자손은 `killOrphansOf(pid, startedAt)` 로 정리한다.
- 목록 조회의 상한은 10초다.

## OS 차이

OS 차이는 `platform/os.ts` 의 `viaShell`, `shellLine` 으로 다룬다. `cmd /c` 를 직접 쓰지 않는다.

## 같은 경로 판정

두 경로가 같은 곳인지는 글자로 비교하지 않고 `platform/real-path.ts` 의 `sameFile` 로 본다.
실제 경로는 `realPath`, `realPathOr` 로 구한다.

- Bun 의 `realpathSync` 는 Windows 의 짧은 이름(`C:\Users\RUNNER~1\...`)을 펴지 않는다.
  Windows 의 임시 폴더가 짧은 이름이라 CI 에서 경로 비교가 어긋났다.
- 시험에서 기대 경로를 만들 때도 `realPath` 를 쓴다.

## 타이머

기다림을 푸는 타이머를 `unref()` 하지 않는다. `AbortSignal.timeout()` 도 쓰지 않는다.
Windows 의 Bun 은 `unref` 한 타이머만 남은 기다림을 풀지 않았다. CI 의 시험이 15분 상한까지 멈췄다.

- 상한은 `platform/deadline.ts` 의 `deadline`, `withDeadline` 을 쓴다. 보통 타이머로 끊고, 끝나면 지운다.
- `unref` 는 아무도 기다리지 않는 타이머에만 쓴다. 예: `platform/schedule.ts` 의 `repeat`.

## 주기 작업

주기 작업은 `platform/schedule.ts` 의 `repeat` 을 쓴다.

- 앞 실행이 끝난 뒤 다음을 건다. 그래서 겹치지 않는다.
- 던진 예외는 로그로만 남기고 계속 돈다.

## 실행 방식

`platform/run-mode.ts` 의 `detectRunMode(env, key)` 는 기본으로 `DEV_AGENT_RUN_MODE` 를 읽는다.
제품은 자기 변수 이름을 `key` 로 준다.
