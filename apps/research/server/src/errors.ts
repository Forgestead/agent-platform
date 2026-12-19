/**
 * 찾을 수 없는 대상(404)과 지금 상태와 부딪치는 요청(409). core `http/respond.ts` 의 것을 다시 내보낸다(core 0.2.0).
 * 입력이 잘못된 것은 core `InputError`(400)를 쓴다. 409 의 예: 재계획이 도는 실험의 승인. 끝난 뒤 다시 하면 된다.
 */
export { ConflictError, NotFoundError } from '@forgestead/agent-core/http/respond.ts';
