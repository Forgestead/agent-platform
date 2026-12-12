/** 찾는 것이 없다(HTTP 404). 글은 화면에 그대로 보인다. */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}
