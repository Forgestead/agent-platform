---
paths:
  - "package.json"
  - "src/config/**"
  - "scripts/**"
  - ".github/workflows/**"
---

# `.env` 읽기 (`src/config/env.ts`)

Bun 의 자동 `.env` 읽기는 끈다. Bun 은 값 안의 `$이름` 을 환경변수로 풀어 버린다.
실측으로 `B=pa$HOME` 이 `pa/Users/...` 가 되었다. 토큰과 비밀번호가 조용히 바뀐다.

- `.env` 는 `config/env.ts` 의 `readEnvFile` 이 읽는다. 따옴표로 감싼 값 안의 ` #` 은 주석으로 자르지 않는다.
- 값을 고를 때는 `envValue(osEnv, fileEnv, key)` 를 쓴다. OS 환경변수가 `.env` 보다 먼저다.
- `.ts` 를 실행하는 `package.json` 스크립트는 모두 `--no-env-file` 을 붙인다.
  `test/child-env.test.ts` 가 이 저장소의 `package.json` 과 자식 Bun 실행을 확인한다.
- 자식으로 Bun 을 띄울 때도 `process.execPath --no-env-file <파일>` 을 쓴다. `bunx` 를 쓰지 않는다.
- 제품의 빌드는 `--no-compile-autoload-dotenv` 를 붙인다.
