import { generateKeyPairSync, type KeyObject, randomBytes, sign } from 'node:crypto';

import { HEADER_DEVICE, HEADER_NONCE, HEADER_SIGNATURE, HEADER_TIME, signedText } from '../../../src/mobile/devices/signature.ts';

/** 시험용 기기: Ed25519 열쇠를 만들고 요청에 서명한다(웹앱이 할 일과 같다). */
export class TestDevice {
  readonly publicKey: string;
  readonly #privateKey: KeyObject;
  id = '';

  constructor() {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    this.publicKey = publicKey.export({ format: 'jwk' }).x!;
    this.#privateKey = privateKey;
  }

  /** 서명한 요청. `edit` 로 서명 뒤 머리글을 바꿔 볼 수 있다. */
  request(
    method: string,
    pathWithQuery: string,
    opts: { body?: string; time?: number; nonce?: string; headers?: Record<string, string>; signPath?: string } = {},
  ): Request {
    const body = new TextEncoder().encode(opts.body ?? '');
    const time = String(opts.time ?? Date.now());
    const nonce = opts.nonce ?? randomBytes(16).toString('base64url');
    const text = signedText(method, opts.signPath ?? pathWithQuery, time, nonce, body);
    const signature = sign(null, Buffer.from(text, 'utf8'), this.#privateKey).toString('base64url');
    return new Request(`http://hub.test${pathWithQuery}`, {
      method,
      headers: {
        [HEADER_DEVICE]: this.id,
        [HEADER_TIME]: time,
        [HEADER_NONCE]: nonce,
        [HEADER_SIGNATURE]: signature,
        ...(body.length > 0 ? { 'content-type': 'application/json' } : {}),
        ...opts.headers,
      },
      ...(body.length > 0 ? { body } : {}),
    });
  }
}

export function pairRequest(body: Record<string, unknown>, headers: Record<string, string> = {}): Request {
  return new Request('http://hub.test/device/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}
