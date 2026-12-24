---
paths:
  - "server/src/setup/**"
  - "server/src/http/setup-routes.ts"
  - "server/src/api/setup.ts"
  - "server/test/setup-*.test.ts"
  - "web/src/screens/start/**"
---

# 새 연구 시작하기

사용법은 `README.md` 의 「새 연구 시작하기」에 있다.

## 단계

- 단계(`BRIEF`, `CLAIM`, `DOCS`, `DONE`)는 저장하지 않고 `setup-store.ts` 의 `stepOf` 가 기록에서 셈한다.
- 핵심 주장은 사람만 정한다. Claude 에게는 주장을 확정하는 도구를 주지 않고, 추천도 화면에 표시만 한다(미리 고르지 않는다).
- 파일은 사람이 「기준 문서 만들기」를 누를 때 서버가 쓴다. `CLAIMS`, `DIRECTION` 에 편집 도구와 셸을 주지 않는다.
- 반대 검토(`setup-review.ts`)는 후보를 만든 세션이 아닌 새 세션이 한다. 추천과 추천 이유를 주지 않는다. 기다리지 않고 다음 단계로 갈 수 있고,
  주장이나 초안이 바뀌면 지난 검토를 지운다.
- 실측 증거의 파일은 도구가 폴더에 있는지 확인하고, 없으면 거절 이유를 돌려준다.

## 기준 문서와 훅

- 만드는 글은 `render.ts`, 그대로 복사하는 파일은 `template/*.template` 이다. 실행 파일에 실리도록 `template-files.ts` 가
  글로 가져온다. 틀을 더하면 그 파일에도 더한다.
- 틀은 어느 연구에나 쓰는 것이다. 특정 연구의 이름, 경로, 사람 이름을 넣지 않는다.
- `governance/` 의 형식은 하네스(`server/src/harness/governance.ts`)가 읽는 형식과 같아야 한다.
- 만들기는 커밋까지 한 묶음이다. 실패하면 `build.ts` 가 만든 것을 되돌린다. 훅을 건너뛰지 않는다(`--no-verify` 금지).

## 시험

- `server/test/setup-build.test.ts` 는 진짜 git 과 python 으로 훅까지 돌린다. 단계는 `setup-flow.test.ts` 다.
