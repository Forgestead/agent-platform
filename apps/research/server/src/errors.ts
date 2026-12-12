/**
 * 찾을 수 없는 대상(404). 입력이 잘못된 것은 core `InputError`(400)를 쓴다.
 */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}
