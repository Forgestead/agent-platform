# job-kit

작업을 돌릴 때 함께 쓰는 작은 함수 모음. 밖에서 쓰는 것은 `src/index.ts` 에서 내보낸다.

- `retry`: 실패하면 다시 부른다.
- `Cache`: 개수와 시간에 상한이 있는 캐시.

런타임 의존은 두지 않는다. 확인: `npm run typecheck && npm test`
