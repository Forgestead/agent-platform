/**
 * 떠 있는 플랫폼 확인 호출의 증명. 알림 파일의 pid 가 다른 프로세스로 다시 쓰이면, 그 포트에서 id 만 맞춰 답하는
 * 아무 프로그램이나 그 제품으로 보였다(0.1.2 의 남은 위험). 그래서 묻는 쪽이 nonce 를 주고, 답하는 쪽은 자기 알림 파일의
 * 토큰으로 HMAC 을 돌려준다. 토큰은 0600 알림 파일(0700 폴더)에만 있어 다른 사용자는 모른다.
 *
 * - 묻는 쪽: `GET /api/platforms/self?nonce=<16진수 32자>`. 알림 파일에서 읽은 토큰으로 {@link proofMatches} 한다.
 * - 답하는 쪽: 자기가 쓴 알림의 토큰으로 {@link proofOf} 를 `proof` 에 더한다. nonce 가 없으면 예전 모양으로 답한다.
 * - 증명하는 글: `forgestead-peer-v1`, id, 포트, nonce 를 줄바꿈으로 잇는다. 포트를 넣어 다른 포트의 답을 옮겨 쓰지 못하게 한다.
 *   판이 다른 제품끼리도 같아야 하므로 바꾸지 않는다(`test/peer-proof.test.ts` 가 값을 박아 둔다).
 * - 토큰은 로그, 응답, 오류 글에 넣지 않는다.
 *
 * `proof` 라는 이름은 세 곳에서 뜻이 다르다(파일과 응답의 칸 이름은 판 사이의 약속이라 바꾸지 않는다).
 * - 알림 파일의 `proof` 칸: 방식 이름 글({@link PROOF_SCHEME}, `"hmac-sha256"`). 이 제품이 증명을 붙여 답한다는 표시다.
 * - `Announcement.proof`(`peer-file.ts`): boolean. 읽은 알림 파일에 그 칸이 있는가(값과 무관).
 * - `PlatformIdentity.proof`(`api/peers.ts`, 자기 소개 응답의 칸): 이번 nonce 로 만든 HMAC, 16진수 소문자 64자.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { PLATFORM_SELF_PATH, type PlatformId } from '../api/peers.ts';
import { isToken } from './peer-file.ts';

/** 알림 파일의 `proof` 칸에 적는 값. 이 칸이 있는 알림을 쓴 제품은 nonce 가 오면 증명을 붙여 답한다. */
export const PROOF_SCHEME = 'hmac-sha256';
/** 확인 호출에서 nonce 를 싣는 질의 이름 */
export const NONCE_PARAM = 'nonce';

const NONCE = /^[0-9a-f]{32}$/;
const PROOF = /^[0-9a-f]{64}$/;
const DOMAIN = 'forgestead-peer-v1';

/** 확인 호출마다 새로 만든다(16바이트, 16진수 소문자 32자). */
export function newNonce(): string {
  return randomBytes(16).toString('hex');
}

/** 받을 수 있는 nonce 인가: 16진수 소문자 32자만. 그 밖의 글로는 계산하지 않는다. */
export function isNonce(raw: unknown): raw is string {
  return typeof raw === 'string' && NONCE.test(raw);
}

/** 확인 호출의 경로: `/api/platforms/self?nonce=<nonce>`. 틀린 꼴의 nonce 는 던진다. */
export function selfProbePath(nonce: string): string {
  if (!isNonce(nonce)) {
    throw new TypeError('nonce 는 16진수 소문자 32자여야 합니다.');
  }
  return `${PLATFORM_SELF_PATH}?${NONCE_PARAM}=${nonce}`;
}

/**
 * 증명: HMAC-SHA256(토큰, 증명하는 글)의 16진수 소문자 64자. 열쇠는 토큰 글(ASCII) 그대로다.
 * 토큰(16진수 32자), nonce, 포트(1~65535)의 꼴이 틀리면 던진다. 오류 글에 값을 넣지 않는다.
 */
export function proofOf(token: string, id: PlatformId, port: number, nonce: string): string {
  if (!isToken(token)) {
    throw new TypeError('증명의 열쇠(알림 토큰)의 꼴이 틀렸습니다.');
  }
  if (!isNonce(nonce)) {
    throw new TypeError('nonce 는 16진수 소문자 32자여야 합니다.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError('포트는 1~65535 의 정수여야 합니다.');
  }
  return createHmac('sha256', token).update(`${DOMAIN}\n${id}\n${port}\n${nonce}`).digest('hex');
}

/**
 * 받은 증명이 맞는가. 시간 상수로 비교한다. 받은 값의 꼴이 틀렸거나(글이 아님, 길이, 대문자) 이쪽의 토큰이나 nonce 가
 * 틀린 꼴이면 계산하지 않고 false 다. 던지지 않는다.
 */
export function proofMatches(token: string, id: PlatformId, port: number, nonce: string, got: unknown): boolean {
  if (
    typeof got !== 'string' ||
    !PROOF.test(got) ||
    !isToken(token) ||
    !isNonce(nonce) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    return false;
  }
  return timingSafeEqual(Buffer.from(proofOf(token, id, port, nonce), 'hex'), Buffer.from(got, 'hex'));
}
