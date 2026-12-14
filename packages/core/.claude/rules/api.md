---
paths:
  - "src/api/**"
  - "test/imports.test.ts"
---

# 응답 모양 파일 (`src/api/`)

`src/api/*.ts` 는 서버와 제품의 화면이 함께 쓰는 타입과 상수 파일이다. 화면 묶음(Vite)이 이 파일을 가져간다.

- `src/api/` 의 파일은 같은 폴더의 파일(`./peers.ts` 꼴)만 가져온다.
  패키지, `node:` 모듈, `../` 경로를 가져오면 서버 코드가 화면 묶음에 딸려 간다.
- 타입만 쓰는 가져오기(`import type`)도 같은 규칙이다. 화면의 타입 검사가 서버 모듈을 읽게 된다.
- 응답에 칸을 더할 때는 더하기만 한다. 칸을 지우거나 뜻을 바꾸면 제품 화면의 모양 확인(`isPlatformsResponse` 같은 것)이 깨진다.
- 지키는 시험은 `test/imports.test.ts` 다. 고친 뒤 `bun test test/imports.test.ts` 를 돌린다.
