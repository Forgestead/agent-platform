/** 허브의 HTTP 오류. 처리기는 던지고 `http/respond.ts` 가 응답으로 바꾼다. */
export class HubError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 502,
    message: string,
  ) {
    super(message);
    this.name = 'HubError';
  }
}

export const badInput = (message: string): HubError => new HubError(400, message);
export const notFound = (message: string): HubError => new HubError(404, message);
export const conflict = (message: string): HubError => new HubError(409, message);

/** 기기 인증 실패. 까닭은 응답에 적지 않는다(로그에만). */
export const AUTH_FAILED = '기기 인증에 실패했습니다.';
export class AuthError extends HubError {
  constructor(readonly reason: string) {
    super(401, AUTH_FAILED);
    this.name = 'AuthError';
  }
}
