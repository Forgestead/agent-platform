/**
 * 올리기 크기 상한. 서버(검사 `upload/check.ts`, HTTP 상한 `http/project-routes.ts`, 상태 API)와 화면(자료 화면의 안내와
 * 올리기 전 검사)이 모두 이 상수를 쓴다. 이 폴더 규칙대로 아무것도 가져오지 않는다.
 */

/**
 * HTTP 요청 본문 상한: Bun 기본값 128MB. core `listen` 에 본문 상한 옵션이 없어, 이보다 큰 본문은 처리기에 오기 전에
 * Bun 이 413 으로 끊는다(실측, `test/upload-limit.test.ts`). core 가 옵션을 내면 설계값(자료 200MB)에 맞춰 올린다.
 */
export const REQUEST_BODY_MAX_BYTES = 128 * 1024 * 1024;
/** 파일 하나를 올린 multipart 요청에서 파일 말고 붙는 몫(경계, 머리, 파일 이름). 실측은 1KB 안팎, 넉넉히 둔다. */
export const MULTIPART_MARGIN_BYTES = 1024 * 1024;
/**
 * 자료 파일 하나의 최대 크기(127MB). 파일 하나를 올린 요청이 본문 상한 안에 드는 값이다 — 128MB 꼭 맞는 파일은
 * multipart 머리 때문에 본문이 상한을 넘어 받을 수 없다(실측). 설계(6.4)는 200MB 다.
 */
export const MATERIAL_MAX_BYTES = REQUEST_BODY_MAX_BYTES - MULTIPART_MARGIN_BYTES;
/** 설명 파일 하나의 최대 크기(1MB). */
export const BRIEF_MAX_BYTES = 1024 * 1024;
