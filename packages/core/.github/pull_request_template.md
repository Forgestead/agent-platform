<!-- 제목: type(scope): 한국어 제목 (버전) — 규칙은 CLAUDE.md 「Git」. 비는 절은 "없음"이라고 적는다. -->

## 요약

<!-- 무엇을 왜 바꿨는지 1~3줄 -->

## 변경 내용

<!-- 제품이 쓰는 공개 API(새 export, 동작 변화, 호환 깨짐)를 먼저, 그다음 내부 변경 -->
-

## 확인

<!-- 돌린 것과 결과. 실패가 있으면 무엇인지, main 에서도 실패하는지 -->
- [ ] `SLOW_TESTS=1 bun test`·`bun run typecheck`:
- [ ] `bun run smoke`(SDK·Claude Code 를 올렸거나 실행기 옵션을 바꿨을 때 — 토큰을 쓴다):
- [ ] 문서: 바꾼 이름·동작에 맞춰 `CLAUDE.md`·`.claude/rules/`·README·`CHANGELOG.md` 를 고쳤다(해당 없음이면 그렇게 적는다)
- [ ] 코드 리뷰(코드를 바꿨을 때): 결과는 PR 코멘트로 남긴다
- 직접 확인한 것:

## 주의·남은 일

<!-- 버전(`package.json` 의 번호), 호환을 깨면 CHANGELOG 의 「올릴 때 고칠 것」, 테이블(`jobs/schema.ts`) 변경, 제품이 할 일, 이번에 하지 않은 것 -->
- 없음

## 관련

<!-- Closes #번호, 관련 PR(제품 저장소의 것 포함) -->
- 없음
