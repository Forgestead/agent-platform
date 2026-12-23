import { describe, expect, test } from 'bun:test';

import { isNonce, newNonce, NONCE_PARAM, PROOF_SCHEME, proofMatches, proofOf, selfProbePath } from '../src/platform/peer-proof.ts';

const TOKEN = '0123456789abcdef0123456789abcdef';
const NONCE = 'fedcba9876543210fedcba9876543210';

describe('nonce', () => {
  test('16진수 소문자 32자이고 부를 때마다 다르다', () => {
    const made = Array.from({ length: 20 }, () => newNonce());
    for (const nonce of made) {
      expect(nonce).toMatch(/^[0-9a-f]{32}$/);
      expect(isNonce(nonce)).toBe(true);
    }
    expect(new Set(made).size).toBe(made.length);
  });

  test('꼴이 틀리면 받지 않는다(아무 글이나 받아 계산하지 않는다)', () => {
    for (const bad of [
      '',
      'abc',
      NONCE.toUpperCase(),
      `${NONCE}0`,
      NONCE.slice(1),
      `${NONCE.slice(1)}g`,
      ` ${NONCE.slice(1)}`,
      `${NONCE.slice(1)}\n`,
      'x'.repeat(10_000),
    ]) {
      expect(isNonce(bad), JSON.stringify(bad.slice(0, 40))).toBe(false);
    }
    for (const bad of [null, undefined, 42, {}, [NONCE]]) {
      expect(isNonce(bad)).toBe(false);
    }
  });

  test('확인 호출의 경로는 자기 소개 경로에 nonce 를 질의로 붙인 것이다', () => {
    expect(NONCE_PARAM).toBe('nonce');
    expect(selfProbePath(NONCE)).toBe(`/api/platforms/self?nonce=${NONCE}`);
    expect(() => selfProbePath('a b')).toThrow(TypeError);
  });
});

describe('증명', () => {
  test('알림 파일에 적는 방식 이름', () => {
    expect(PROOF_SCHEME).toBe('hmac-sha256');
  });

  test('HMAC-SHA256(토큰, forgestead-peer-v1 / id / 포트 / nonce)의 16진수 64자다(제품 사이의 약속이라 값을 박아 둔다)', () => {
    // 판이 다른 제품끼리도 같아야 한다. 바꾸면 섞인 판에서 서로를 꺼진 것으로 본다
    // 기대값은 이 저장소 밖(Python hmac)에서 구했다: 열쇠는 토큰 글(ASCII), 글은 넷을 줄바꿈으로 이은 것
    expect(proofOf(TOKEN, 'research', 18780, NONCE)).toBe('b321143fb87627ac3c0eeba60e03bb3069ab525d4f1355655531ee5fe68a4ad2');
  });

  test('토큰, id, 포트, nonce 중 하나만 달라도 다르다', () => {
    const base = proofOf(TOKEN, 'research', 18780, NONCE);
    expect(proofOf('f'.repeat(32), 'research', 18780, NONCE)).not.toBe(base);
    expect(proofOf(TOKEN, 'video', 18780, NONCE)).not.toBe(base);
    expect(proofOf(TOKEN, 'research', 18781, NONCE)).not.toBe(base);
    expect(proofOf(TOKEN, 'research', 18780, '0'.repeat(32))).not.toBe(base);
  });

  test('꼴이 틀린 토큰, nonce, 포트는 던진다. 오류 글에 토큰이 나오지 않는다', () => {
    const secretish = 'abcdef0123456789abcdef012345678Z';
    for (const call of [
      () => proofOf(secretish, 'research', 18780, NONCE),
      () => proofOf(TOKEN, 'research', 18780, 'nope'),
      () => proofOf(TOKEN, 'research', 0, NONCE),
      () => proofOf(TOKEN, 'research', 70000, NONCE),
    ]) {
      let message = '';
      try {
        call();
      } catch (e) {
        message = e instanceof Error ? e.message : String(e);
      }
      expect(message).not.toBe('');
      expect(message).not.toContain(secretish);
      expect(message).not.toContain(TOKEN);
    }
  });

  test('맞는 증명만 받는다. 꼴이 틀린 답은 던지지 않고 false 다', () => {
    const right = proofOf(TOKEN, 'research', 18780, NONCE);
    expect(proofMatches(TOKEN, 'research', 18780, NONCE, right)).toBe(true);
    for (const got of [
      undefined,
      null,
      42,
      '',
      right.toUpperCase(),
      right.slice(1),
      `${right}0`,
      `${right.slice(1)}g`,
      // 한 글자만 다른 것: 앞 절반만 비교하는 구현을 잡는다(끝 글자, 첫 글자, 가운데 뒤쪽)
      `${right.slice(0, 63)}${right[63] === '0' ? '1' : '0'}`,
      `${right[0] === '0' ? '1' : '0'}${right.slice(1)}`,
      `${right.slice(0, 40)}${right[40] === '0' ? '1' : '0'}${right.slice(41)}`,
      'f'.repeat(64),
      proofOf(TOKEN, 'research', 18781, NONCE),
      proofOf(TOKEN, 'video', 18780, NONCE),
      proofOf('f'.repeat(32), 'research', 18780, NONCE),
    ]) {
      expect(proofMatches(TOKEN, 'research', 18780, NONCE, got), String(got)).toBe(false);
    }
    // 묻는 쪽의 nonce 나 토큰이 틀린 꼴이면 계산하지 않고 false
    expect(proofMatches(TOKEN, 'research', 18780, 'nope', right)).toBe(false);
    expect(proofMatches('nope', 'research', 18780, NONCE, right)).toBe(false);
  });
});
