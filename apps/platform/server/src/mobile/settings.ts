import { badInput } from './errors.ts';
import { JsonFile } from './json-file.ts';

export const SETTINGS_FILE = 'settings.json';

/** 「모바일 연동」 화면에서 바꾸는 설정 */
export interface MobileSettingsValue {
  /** 폰이 여는 웹앱 주소(`https://…`, 끝에 `/` 없음). 정하지 않았으면 null */
  readonly publicUrl: string | null;
  /** 상태를 바꾸는 폰 요청에 본인 확인(패스키)을 요구한다 */
  readonly confirmRequired: boolean;
}

const DEFAULTS: MobileSettingsValue = { publicUrl: null, confirmRequired: true };

/** 모바일 연동 설정(`<dir>/settings.json`). 다시 띄우지 않고 바로 적용된다. */
export class MobileSettings {
  readonly #file: JsonFile;
  #value: MobileSettingsValue;

  constructor(dir: string | null) {
    this.#file = new JsonFile(dir, SETTINGS_FILE);
    this.#value = parse(this.#file.read());
  }

  get(): MobileSettingsValue {
    return this.#value;
  }

  update(patch: { readonly publicUrl?: unknown; readonly confirmRequired?: unknown }): MobileSettingsValue {
    const next: MobileSettingsValue = {
      ...this.#value,
      ...(patch.publicUrl === undefined ? {} : { publicUrl: publicUrlOf(patch.publicUrl) }),
      ...(patch.confirmRequired === undefined ? {} : { confirmRequired: boolOf(patch.confirmRequired) }),
    };
    this.#set(next);
    return next;
  }

  flush(): Promise<void> {
    return this.#file.flush();
  }

  #set(next: MobileSettingsValue): void {
    this.#value = next;
    this.#file.write(next);
  }
}

function parse(raw: unknown): MobileSettingsValue {
  if (typeof raw !== 'object' || raw === null) {
    return DEFAULTS;
  }
  const r = raw as Record<string, unknown>;
  let publicUrl: string | null = null;
  try {
    publicUrl = publicUrlOf(r.publicUrl);
  } catch {
    // 손으로 고친 잘못된 주소는 없는 것으로 본다
  }
  return {
    publicUrl,
    // 분명히 false 라고 적혔을 때만 끈다
    confirmRequired: r.confirmRequired !== false,
  };
}

function boolOf(raw: unknown): boolean {
  if (typeof raw !== 'boolean') {
    throw badInput('켬 또는 끔이어야 합니다.');
  }
  return raw;
}

/**
 * 웹앱 주소를 출처(`https://이름[:포트]`)로 다듬는다. 웹 푸시, 서비스 워커, 패스키는 HTTPS 에서만 되므로 HTTPS 만 받는다.
 * 이 PC 의 브라우저로 시험할 때만 `http://localhost:포트` 를 받는다. 빈 글과 null 은 지우기다.
 */
export function publicUrlOf(raw: unknown): string | null {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw badInput('주소는 https://로 시작해야 합니다(예 https://my-mac.tail1234.ts.net).');
  }
  const local = url.protocol === 'http:' && url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !local) {
    throw badInput('모바일의 웹앱은 HTTPS 주소에서만 됩니다. https://로 시작하는 주소를 입력하세요.');
  }
  if (url.username !== '' || url.password !== '' || (url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') {
    throw badInput('주소에는 이름과 포트만 입력하세요(뒤에 경로 없이).');
  }
  return url.origin;
}
