/** 파일 이름으로 쓰는 프로젝트 이름의 상한(글자). */
const FILE_NAME_CHARS = 80;

/**
 * 내려받는 파일 이름의 몸통: 파일 이름에 못 쓰는 글자(`\ / : * ? " < > |` 와 제어 문자)는 `_` 로 바꾸고, 앞뒤의 빈칸과 점은
 * 뗀다. 남는 것이 없으면 `fallback`.
 */
export function safeFileStem(name: string, fallback: string): string {
  const safe = [...name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').replace(/^[\s.]+|[\s.]+$/g, '')].slice(0, FILE_NAME_CHARS).join('');
  return safe === '' ? fallback : safe;
}

/** `filename*` 값(RFC 5987): `encodeURIComponent` 가 두는 `' ( ) *` 도 막는다. */
export function rfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}
