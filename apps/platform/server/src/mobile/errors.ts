/** 허브의 HTTP 오류. 처리기는 던지고 `http/respond.ts` 가 응답으로 바꾼다. */
export class HubError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 428 | 502,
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

/** 상태를 바꾸려면 본인 확인(패스키)이 먼저다. 웹앱은 428 을 받으면 확인을 거쳐 다시 보낸다. */
export class ConfirmNeededError extends HubError {
  constructor(readonly passkey: 'verify' | 'register') {
    super(428, passkey === 'verify' ? '본인 확인이 필요합니다.' : '이 기기의 본인 확인(Face ID, 지문)을 먼저 등록하세요.');
    this.name = 'ConfirmNeededError';
  }
}
