import { log } from '@forgestead/agent-core/log.ts';
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

import { badInput, ConfirmNeededError, conflict } from '../errors.ts';
import type { MobileSettings } from '../settings.ts';
import type { Device, DeviceStore, Passkey } from './store.ts';

/**
 * 본인 확인(패스키: Face ID, 지문, 기기 암호). 폰이 상태를 바꾸는 요청을 보내려면 최근에 확인했어야 한다.
 *
 * - 확인은 허브가 검증한다. 요청마다 붙는 기기 서명과 따로라서, 잠기지 않은 폰을 주운 사람이 화면만 열어 승인할 수 없다.
 * - 한 번 확인하면 {@link GRANT_MS} 동안 그 기기의 요청을 받는다(기록은 메모리에만). 기기를 지우면 함께 지운다.
 * - 패스키는 기기마다 하나이고, 이미 있으면 폰에서 바꿀 수 없다. 바꾸려면 PC 관리 화면에서 초기화한다.
 */
export const GRANT_MS = 10 * 60_000;
const CHALLENGE_TTL_MS = 3 * 60_000;
const RP_NAME = 'Forgestead';

type Kind = 'register' | 'verify';

export class ConfirmService {
  readonly #store: DeviceStore;
  readonly #settings: MobileSettings;
  readonly #now: () => number;
  readonly #challenges = new Map<string, { readonly kind: Kind; readonly challenge: string; readonly until: number }>();
  readonly #grants = new Map<string, number>();

  constructor(store: DeviceStore, settings: MobileSettings, now: () => number = Date.now) {
    this.#store = store;
    this.#settings = settings;
    this.#now = now;
  }

  /** 지금 주소에서 쓸 수 있는 패스키가 있다. */
  registered(device: Device): boolean {
    return this.#passkey(device) !== null;
  }

  /** 상태를 바꾸는 요청 앞에서 부른다. 최근 확인이 없으면 {@link ConfirmNeededError}. */
  require(device: Device): void {
    if (!this.#settings.get().confirmRequired) {
      return;
    }
    if ((this.#grants.get(device.id) ?? 0) > this.#now()) {
      return;
    }
    throw new ConfirmNeededError(this.registered(device) ? 'verify' : 'register');
  }

  async registerOptions(device: Device): Promise<unknown> {
    if (this.registered(device)) {
      throw conflict('본인 확인이 이미 등록돼 있습니다. 바꾸려면 PC 관리 화면에서 초기화하세요.');
    }
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: this.#rp().id,
      userName: device.name,
      userID: new TextEncoder().encode(device.id),
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
    });
    this.#challenge(device.id, 'register', options.challenge);
    return options;
  }

  async register(device: Device, response: unknown): Promise<void> {
    const challenge = this.#take(device.id, 'register');
    if (this.registered(device)) {
      throw conflict('본인 확인이 이미 등록돼 있습니다.');
    }
    const rp = this.#rp();
    const result = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      requireUserVerification: true,
    }).catch((e: unknown) => this.#failed(device.id, e));
    if (!result.verified) {
      throw badInput('본인 확인을 등록하지 못했습니다.');
    }
    const { credential } = result.registrationInfo;
    this.#store.setPasskey(device.id, {
      id: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      transports: credential.transports ?? [],
      rpId: rp.id,
    });
    this.#grant(device.id);
    log.info(`본인 확인을 등록했습니다: ${device.id}`);
  }

  async verifyOptions(device: Device): Promise<unknown> {
    const passkey = this.#passkey(device);
    if (passkey === null) {
      throw new ConfirmNeededError('register');
    }
    const options = await generateAuthenticationOptions({
      rpID: passkey.rpId,
      userVerification: 'required',
      allowCredentials: [{ id: passkey.id, transports: [...passkey.transports] as never }],
    });
    this.#challenge(device.id, 'verify', options.challenge);
    return options;
  }

  async verify(device: Device, response: unknown): Promise<void> {
    const challenge = this.#take(device.id, 'verify');
    const passkey = this.#passkey(device);
    if (passkey === null) {
      throw new ConfirmNeededError('register');
    }
    const rp = this.#rp();
    const result = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      requireUserVerification: true,
      credential: {
        id: passkey.id,
        publicKey: new Uint8Array(Buffer.from(passkey.publicKey, 'base64url')),
        counter: passkey.counter,
        transports: [...passkey.transports] as never,
      },
    }).catch((e: unknown) => this.#failed(device.id, e));
    if (!result.verified) {
      throw badInput('본인 확인에 실패했습니다.');
    }
    this.#store.setPasskey(device.id, { ...passkey, counter: result.authenticationInfo.newCounter });
    this.#grant(device.id);
  }

  /** PC 관리 화면의 초기화: 패스키를 지운다. 폰은 다음 요청 때 다시 등록한다. */
  reset(id: string): boolean {
    this.forget(id);
    return this.#store.setPasskey(id, null);
  }

  /** 지운 기기의 확인 기록을 잊는다. */
  forget(id: string): void {
    this.#grants.delete(id);
    this.#challenges.delete(id);
  }

  #passkey(device: Device): Passkey | null {
    const url = this.#settings.get().publicUrl;
    return device.passkey !== null && url !== null && device.passkey.rpId === new URL(url).hostname ? device.passkey : null;
  }

  #rp(): { readonly id: string; readonly origin: string } {
    const url = this.#settings.get().publicUrl;
    if (url === null) {
      throw conflict('PC 관리 화면에서 웹앱 주소를 먼저 입력하세요.');
    }
    return { id: new URL(url).hostname, origin: url };
  }

  #challenge(id: string, kind: Kind, challenge: string): void {
    this.#challenges.set(id, { kind, challenge, until: this.#now() + CHALLENGE_TTL_MS });
  }

  /** 한 번만 쓴다. */
  #take(id: string, kind: Kind): string {
    const c = this.#challenges.get(id);
    this.#challenges.delete(id);
    if (c === undefined || c.kind !== kind || c.until <= this.#now()) {
      throw badInput('본인 확인 시간이 지났습니다. 다시 시도하세요.');
    }
    return c.challenge;
  }

  #grant(id: string): void {
    this.#grants.set(id, this.#now() + GRANT_MS);
  }

  #failed(id: string, e: unknown): never {
    log.warn(`본인 확인 실패(${id}): ${e instanceof Error ? e.message : String(e)}`);
    throw badInput('본인 확인에 실패했습니다.');
  }
}
