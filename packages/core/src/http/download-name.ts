/**
 * 내려받는 파일의 이름(`Content-Disposition`). 한글 이름은 `filename*`(RFC 5987, UTF-8 퍼센트 인코딩)로 준다.
 * research, video 의 내려받기 라우트에 같은 코드가 있던 것을 옮겼다.
 */

/** 파일 이름 몸통의 상한(글자). */
const STEM_CHARS = 80;

/**
 * 이름에서 파일 이름의 몸통을 만든다: 파일 이름에 못 쓰는 글자(`\ / : * ? " < > |` 와 제어 문자)는 `_` 로 바꾸고, 앞뒤의 빈칸과
 * 점은 떼고, 80자에서 자른다. 남는 것이 없으면 `fallback`.
 */
export function safeFileStem(name: string, fallback: string): string {
  const safe = [...name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').replace(/^[\s.]+|[\s.]+$/g, '')].slice(0, STEM_CHARS).join('');
  return safe === '' ? fallback : safe;
}

/** `filename*` 값(RFC 5987): `encodeURIComponent` 가 두는 `' ( ) *` 도 막는다. */
export function rfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export interface DispositionOptions {
  /** `attachment`(내려받기, 기본) 또는 `inline`(브라우저가 연다). */
  readonly type?: 'attachment' | 'inline';
  /**
   * `filename*` 을 모르는 옛 클라이언트에 주는 ASCII 이름. 없으면 `filename` 을 넣지 않는다.
   * ASCII 가 아닌 글자, 제어 문자, 따옴표, 역슬래시는 `_` 로 바꾼다.
   */
  readonly ascii?: string;
}

/** `Content-Disposition` 머리글 값. */
export function contentDisposition(name: string, options: DispositionOptions = {}): string {
  const { type = 'attachment', ascii } = options;
  const plain = ascii === undefined ? '' : ` filename="${ascii.replace(/[^\x20-\x7e]|["\\]/g, '_')}";`;
  return `${type};${plain} filename*=UTF-8''${rfc5987(name)}`;
}
