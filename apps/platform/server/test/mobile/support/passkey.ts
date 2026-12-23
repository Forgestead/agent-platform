import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from 'node:crypto';

import { PUBLIC_URL } from './hub.ts';

const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64url');
const sha = (b: string | Uint8Array): Buffer => createHash('sha256').update(b).digest();

/** 시험용 패스키(ES256): 브라우저와 기기의 인증기가 만드는 답을 흉내 낸다. */
export class TestPasskey {
  readonly #key: KeyObject;
  readonly #cose: Buffer;
  #counter: number;

  constructor(
    readonly id: string = b64(randomBytes(16)),
    counter = 0,
  ) {
    this.#counter = counter;
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.#key = privateKey;
    const { x, y } = publicKey.export({ format: 'jwk' });
    // COSE: {1: 2, 3: -7, -1: 1, -2: x, -3: y}
    this.#cose = Buffer.concat([
      Buffer.from('a5010203262001215820', 'hex'),
      Buffer.from(x!, 'base64url'),
      Buffer.from('225820', 'hex'),
      Buffer.from(y!, 'base64url'),
    ]);
  }

  register(challenge: string, origin: string): object {
    const id = Buffer.from(this.id, 'base64url');
    const auth = Buffer.concat([this.#head(0x45), Buffer.alloc(16), Buffer.from([0, id.length]), id, this.#cose]);
    // CBOR: {fmt: "none", attStmt: {}, authData: bytes}
    const attestation = Buffer.concat([
      Buffer.from('a363666d74646e6f6e656761747453746d74a068617574684461746158', 'hex'),
      Buffer.from([auth.length]),
      auth,
    ]);
    return this.#answer({ clientDataJSON: b64(client('webauthn.create', challenge, origin)), attestationObject: b64(attestation) });
  }

  verify(challenge: string, origin: string): object {
    const data = client('webauthn.get', challenge, origin);
    const auth = this.#head(0x05);
    const signature = sign('sha256', Buffer.concat([auth, sha(data)]), this.#key);
    return this.#answer({ clientDataJSON: b64(data), authenticatorData: b64(auth), signature: b64(signature) });
  }

  #head(flags: number): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(++this.#counter);
    return Buffer.concat([sha(new URL(PUBLIC_URL).hostname), Buffer.from([flags]), counter]);
  }

  #answer(response: object): object {
    return { id: this.id, rawId: this.id, type: 'public-key', clientExtensionResults: {}, response };
  }
}

function client(type: string, challenge: string, origin: string): Buffer {
  return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), 'utf8');
}
