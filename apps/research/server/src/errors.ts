/**
 * 찾을 수 없는 대상(404). 입력이 잘못된 것은 core `InputError`(400)를 쓴다.
 */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

/** 지금 상태와 부딪치는 요청(409): 예) 재계획이 도는 실험의 승인. 끝난 뒤 다시 하면 된다. */
export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}
